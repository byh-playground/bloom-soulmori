import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { ActionState, createDOMInput } from '../vendor/gamekit/input.js';
import { RaidInputCodec, WorkerRaidInput } from './raid-input.js';
import { RAID_EDGE } from './network-settings.js';
export class RaidCommandSink {
    #pendingEdge = 0;
    #movingInput = false;
    neutralInput = RaidInputCodec.neutral();
    #heldInput = this.neutralInput;
    #playing;
    #preview;
    #actions;
    #input;
    #flush;
    #dispose;
    #admit;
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
            ? new WorkerRaidInput({ ...inputOptions, send: sendWorkerInput, resetInputs })
            : RaidInputCodec.bridge({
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
        this.#flush = this.#input.flush.bind(this.#input);
        this.#dispose = this.#input.dispose.bind(this.#input);
        this.#admit = this.#input.setAdmission?.bind(this.#input);
    }
    // Input submission is event-driven. Sampling only reads the local command sink.
    sampleInput() {
        if (!this.#playing() || this.#preview) return this.neutralInput;
        this.#actions.consume();
        return Uint8Array.of(this.#heldInput[0], this.#heldInput[1], this.#pendingEdge);
    }
    // The SDK ports are already bound callbacks; keep their actual identity for the pointer listeners.
    get flush() {
        return this.#flush;
    }
    get dispose() {
        return this.#dispose;
    }
    get setAdmission() {
        return this.#admit;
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
export class RaidTouchStick {
    x = 0;
    y = 0;
    #id = null;
    #thumb;
    #node;
    #flush;
    constructor(thumb) {
        this.#thumb = thumb;
    }
    release() {
        this.x = this.y = 0;
        this.#id = null;
        this.#thumb.style.transform = 'translate(0px,0px)';
    }
    bind(flush) {
        this.#flush = flush;
        const stick = document.getElementById('touch-stick');
        this.#node = stick;
        stick.addEventListener('pointerdown', (e) => {
            if (this.#id !== null) return;
            e.preventDefault();
            this.#id = e.pointerId;
            stick.setPointerCapture(e.pointerId);
            this.#setJoy(e);
        });
        stick.addEventListener('pointermove', (e) => {
            if (e.pointerId === this.#id) this.#setJoy(e);
        });
        for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
            stick.addEventListener(ev, (e) => {
                if (e.pointerId === this.#id) {
                    this.release();
                    flush();
                }
            });
    }
    #setJoy(e) {
        const r = this.#node.getBoundingClientRect(),
            radius = r.width * 0.36;
        const dx = e.clientX - r.left - r.width * 0.5,
            dy = e.clientY - r.top - r.height * 0.5;
        const l = fixedMath.hypot(dx, dy),
            f = l > radius ? radius / l : 1;
        this.x = l < radius * 0.12 ? 0 : (dx * f) / radius;
        this.y = l < radius * 0.12 ? 0 : (dy * f) / radius;
        this.#thumb.style.transform = `translate(${this.x * radius}px, ${this.y * radius}px)`;
        this.#flush();
    }
}
class RaidInputLifecycle {
    #ports;
    constructor(ports) {
        this.#ports = ports;
        const { destroyEmotes, commands } = ports;
        const resetInputs = this.reset.bind(this);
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
    }
    reset() {
        const { joy, inputDevice, actions, commands, onlineConfig, onlineReady, clearPinch } =
            this.#ports;
        joy.release();
        inputDevice.releaseAll();
        actions.consume();
        commands.clearEdge();
        if (!onlineConfig || onlineReady()) commands.flush();
        clearPinch();
    }
}
export class RaidCameraGesture {
    #options;
    #zoom;
    #base = null;
    #pointers = new Map();
    constructor(options, zoomLevel) {
        this.#options = options;
        this.#zoom = zoomLevel;
        const { view } = options;
        view.addEventListener(
            'wheel',
            (e) => {
                e.preventDefault();
                this.#setZoom(this.#zoom + e.deltaY * 0.015);
            },
            { passive: false },
        );
        window.addEventListener('resize', this.resizeView.bind(this));

        view.addEventListener('pointerdown', (e) => {
            if (e.pointerType !== 'touch') return;
            view.setPointerCapture(e.pointerId);
            this.#pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (this.#pointers.size === 2)
                this.#base = { distance: Math.max(1, this.#readPinch()), zoom: this.#zoom };
        });
        view.addEventListener('pointermove', (e) => {
            if (!this.#pointers.has(e.pointerId)) return;
            this.#pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (this.#base && this.#pointers.size === 2)
                this.#setZoom(
                    (this.#base.zoom * this.#base.distance) / Math.max(1, this.#readPinch()),
                );
        });
        for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
            view.addEventListener(ev, (e) => {
                this.#pointers.delete(e.pointerId);
                this.#base = null;
            });
    }
    resizeView() {
        const { camera, renderer, referenceArt, artView } = this.#options;
        const asp = window.innerWidth / Math.max(1, window.innerHeight);
        const vertical = this.#zoom * Math.max(1, 0.86 / asp);
        if (referenceArt) {
            camera.aspect = asp;
            camera.fov = artView.fov;
            camera.zoom = 22 / this.#zoom;
        } else {
            camera.left = -vertical * asp;
            camera.right = vertical * asp;
            camera.top = vertical;
            camera.bottom = -vertical;
        }
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    }
    #setZoom(z) {
        this.#zoom = Math.max(12, Math.min(34, z));
        this.resizeView();
    }
    #readPinch() {
        const a = [...this.#pointers.values()];
        return a.length === 2 ? fixedMath.hypot(a[0].x - a[1].x, a[0].y - a[1].y) : 0;
    }

    clearPinch() {
        this.#pointers.clear();
        this.#base = null;
    }
}
export class RaidBrowserControls {
    #bindWorldFocus(view, settings, settingsToggle) {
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

    #bindRaidButtons(view, actions) {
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

    constructor(options, zoomLevel) {
        const { view, settings, settingsToggle } = options;
        const actions = new ActionState();

        const joy = new RaidTouchStick(document.getElementById('stick-thumb'));
        this.#bindWorldFocus(view, settings, settingsToggle);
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
        const lifecycle = new RaidInputLifecycle({
            joy,
            inputDevice,
            actions,
            commands,
            clearPinch: () => camera.clearPinch(),
            onlineConfig: options.onlineConfig,
            onlineReady: options.onlineReady,
            destroyEmotes: options.destroyEmotes,
        });
        const resetInputs = lifecycle.reset.bind(lifecycle);
        joy.bind(commands.flush);
        this.#bindRaidButtons(view, actions);
        const camera = new RaidCameraGesture(options, zoomLevel);
        this.commands = commands;
        this.resizeView = camera.resizeView.bind(camera);
        this.resetInputs = resetInputs;
        this.setWorkerAdmission = commands.setAdmission;
    }
}
