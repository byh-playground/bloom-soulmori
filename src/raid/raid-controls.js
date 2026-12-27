import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { ActionState, createDOMInput } from '../vendor/gamekit/input.js';
import { neutralRaidInput, createRaidInput, createRaidWorkerInput } from './raid-input.js';
import { RAID_EDGE } from './network-settings.js';
class RaidCommandSink {
    #pendingEdge = 0;
    #movingInput = false;
    neutralInput = neutralRaidInput();
    #heldInput = this.neutralInput;
    #playing;
    #preview;
    #actions;
    #input;
    constructor(
        actions,
        joy,
        {
            active,
            canResonate,
            onMovementChange,
            sendOnline,
            onlineConfig,
            playing,
            preview,
            sendWorkerInput,
            resetInputs,
        },
    ) {
        this.#playing = playing;
        this.#actions = actions;
        this.#preview = preview;
        // Local fallback receives the same commands that the online link will submit.
        // The fixed-tick local session consumes a pending action only once per step.
        const inputOptions = {
            actions,
            joystick: joy,
            isActive: () => active(),
            resonanceReady: () => !this.#movingInput && canResonate(),
            onMovement: (moving) => {
                if (moving === this.#movingInput) return;
                this.#movingInput = moving;
                onMovementChange();
            },
        };
        this.#input = sendWorkerInput
            ? createRaidWorkerInput({ ...inputOptions, send: sendWorkerInput, resetInputs })
            : createRaidInput({
                  ...inputOptions,
                  submit: (payload) => {
                      if (onlineConfig) return sendOnline(payload);
                      if (payload[2])
                          this.#pendingEdge =
                              this.#pendingEdge === RAID_EDGE.roll ? this.#pendingEdge : payload[2];
                      else this.#heldInput = payload;
                      return true;
                  },
                  onRejected() {
                      if (!onlineConfig) throw Error('로컬 입력 제출 실패');
                  },
              });
        if (!onlineConfig && !sendWorkerInput) this.#input.flush();
    }
    // Input submission is event-driven. Sampling only reads the local command sink.
    sampleInput() {
        if (!this.#playing() || this.#preview) return this.neutralInput;
        this.#actions.consume();
        return Uint8Array.of(this.#heldInput[0], this.#heldInput[1], this.#pendingEdge);
    }
    // The SDK ports are already bound callbacks; keep their actual identity for the pointer listeners.
    get flush() {
        return this.#input.flush;
    }
    get dispose() {
        return this.#input.dispose;
    }
    get setAdmission() {
        return this.#input.setAdmission;
    }
    get moving() {
        return this.#movingInput;
    }
    clearHeld() {
        this.#heldInput = this.neutralInput;
    }
    clearEdge() {
        this.#pendingEdge = 0;
    }
    takeEdge(packet) {
        const edge = packet[2] && this.#pendingEdge;
        this.#pendingEdge = 0;
        return edge;
    }
}
function bindWorldFocus(view, settings, settingsToggle) {
    view.tabIndex = -1;
    settings.addEventListener('toggle', (event) => {
        if (
            event.newState === 'closed' &&
            !settingsToggle.hidden &&
            document.activeElement === settingsToggle
        )
            view.focus({ preventScroll: true });
    });
}

function bindRaidButtons(view, actions) {
    const dashButton = document.getElementById('dash-button');
    dashButton.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.button === 0) actions.pulse('dash');
    });
    // Native keyboard / assistive activation has no preceding pointer press.
    dashButton.addEventListener('click', (event) => {
        if (event.detail !== 0) return;
        actions.pulse('dash');
        view.focus({ preventScroll: true });
    });
    view.addEventListener('contextmenu', (e) => e.preventDefault());
}

function bindRaidStick(joy, thumb, flush) {
    const stick = document.getElementById('touch-stick');
    function setJoy(e) {
        const r = stick.getBoundingClientRect(),
            radius = r.width * 0.36;
        const dx = e.clientX - r.left - r.width * 0.5,
            dy = e.clientY - r.top - r.height * 0.5;
        const l = fixedMath.hypot(dx, dy),
            f = l > radius ? radius / l : 1;
        joy.x = l < radius * 0.12 ? 0 : (dx * f) / radius;
        joy.y = l < radius * 0.12 ? 0 : (dy * f) / radius;
        thumb.style.transform = `translate(${joy.x * radius}px, ${joy.y * radius}px)`;
        flush();
    }
    stick.addEventListener('pointerdown', (e) => {
        if (joy.id !== null) return;
        e.preventDefault();
        joy.id = e.pointerId;
        stick.setPointerCapture(e.pointerId);
        setJoy(e);
    });
    stick.addEventListener('pointermove', (e) => {
        if (e.pointerId === joy.id) setJoy(e);
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
        stick.addEventListener(ev, (e) => {
            if (e.pointerId === joy.id) {
                joy.id = null;
                joy.x = joy.y = 0;
                thumb.style.transform = 'translate(0px,0px)';
                flush();
            }
        });
}

function bindRaidInputLifecycle({
    joy,
    inputDevice,
    actions,
    thumb,
    commands,
    onlineConfig,
    onlineReady,
    clearPinch,
    destroyEmotes,
}) {
    function resetInputs() {
        joy.x = joy.y = 0;
        inputDevice.releaseAll();
        actions.consume();
        joy.id = null;
        thumb.style.transform = 'translate(0px,0px)';
        commands.clearEdge();
        if (!onlineConfig || onlineReady()) commands.flush();
        clearPinch();
    }
    window.addEventListener('blur', resetInputs);
    window.addEventListener('pagehide', (event) => {
        resetInputs();
        if (!event.persisted) {
            destroyEmotes();
            commands.dispose();
        }
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) resetInputs();
    });

    return resetInputs;
}

function bindRaidZoom({ view, camera, renderer, referenceArt, artView }, zoomLevel) {
    function resizeView() {
        const asp = window.innerWidth / Math.max(1, window.innerHeight);
        const vertical = zoomLevel * Math.max(1, 0.86 / asp);
        if (referenceArt) {
            camera.aspect = asp;
            camera.fov = artView.fov;
            camera.zoom = 22 / zoomLevel;
        } else {
            camera.left = -vertical * asp;
            camera.right = vertical * asp;
            camera.top = vertical;
            camera.bottom = -vertical;
        }
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    }
    function setZoom(z) {
        zoomLevel = Math.max(12, Math.min(34, z));
        resizeView();
    }
    view.addEventListener(
        'wheel',
        (e) => {
            e.preventDefault();
            setZoom(zoomLevel + e.deltaY * 0.015);
        },
        { passive: false },
    );
    window.addEventListener('resize', resizeView);

    const pinchPointers = new Map();
    let pinchBase = null;
    function readPinch() {
        const a = [...pinchPointers.values()];
        return a.length === 2 ? fixedMath.hypot(a[0].x - a[1].x, a[0].y - a[1].y) : 0;
    }
    view.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'touch') return;
        view.setPointerCapture(e.pointerId);
        pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinchPointers.size === 2)
            pinchBase = { distance: Math.max(1, readPinch()), zoom: zoomLevel };
    });
    view.addEventListener('pointermove', (e) => {
        if (!pinchPointers.has(e.pointerId)) return;
        pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinchBase && pinchPointers.size === 2)
            setZoom((pinchBase.zoom * pinchBase.distance) / Math.max(1, readPinch()));
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
        view.addEventListener(ev, (e) => {
            pinchPointers.delete(e.pointerId);
            pinchBase = null;
        });

    return {
        resizeView,
        clearPinch() {
            pinchPointers.clear();
            pinchBase = null;
        },
    };
}

export function mountRaidControls(options, zoomLevel) {
    const { view, settings, settingsToggle } = options;
    const actions = new ActionState();
    const joy = { x: 0, y: 0, id: null };
    const thumb = document.getElementById('stick-thumb');
    bindWorldFocus(view, settings, settingsToggle);
    const inputDevice = createDOMInput({
        target: view,
        state: actions,
        touchAction: 'none',
        keys: {
            KeyW: 'up',
            ArrowUp: 'up',
            KeyS: 'down',
            ArrowDown: 'down',
            KeyA: 'left',
            ArrowLeft: 'left',
            KeyD: 'right',
            ArrowRight: 'right',
            Space: 'dash',
        },
    });
    const commands = new RaidCommandSink(actions, joy, {
        ...options,
        resetInputs: () => resetInputs(),
    });
    const resetInputs = bindRaidInputLifecycle({
        joy,
        thumb,
        inputDevice,
        actions,
        commands,
        clearPinch: () => clearPinch(),
        onlineConfig: options.onlineConfig,
        onlineReady: options.onlineReady,
        destroyEmotes: options.destroyEmotes,
    });
    bindRaidStick(joy, thumb, commands.flush);
    bindRaidButtons(view, actions);
    const { resizeView, clearPinch } = bindRaidZoom(options, zoomLevel);
    return { commands, resizeView, resetInputs, setWorkerAdmission: commands.setAdmission };
}
