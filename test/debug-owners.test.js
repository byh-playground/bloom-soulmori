import test from 'node:test';
import assert from 'node:assert/strict';
import { MotionPanel } from '../src/debug/motion-panel.js';
import { RaidCapture } from '../src/debug/raid-capture.js';

function setupPanel() {
    const listeners = new Map();
    const windowListeners = new Map();
    const raf = new Map();
    let request = 0;
    const paints = [];
    class Node {
        children = new Map();
        dataset = {};
        style = { setProperty() {} };
        classList = { toggle() {} };
        width = 0;
        height = 0;
        clientWidth = 320;
        clientHeight = 180;
        value = '1';
        valueAsNumber = 0;
        querySelector(selector) {
            if (!this.children.has(selector)) this.children.set(selector, new Node());
            return this.children.get(selector);
        }
        querySelectorAll(selector) {
            if (!this.children.has(selector)) {
                let result = [];
                if (selector === '[data-offset]')
                    result = [-1, 0, 1].map((offset) =>
                        Object.assign(new Node(), { dataset: { offset: String(offset) } }),
                    );
                else if (selector === '[data-angle]')
                    result = ['game', 'front', 'side'].map((angle) =>
                        Object.assign(new Node(), { dataset: { angle } }),
                    );
                else if (selector === '[data-joint]')
                    result = ['armL', 'armR'].map((joint) =>
                        Object.assign(new Node(), { dataset: { joint } }),
                    );
                else if (selector === 'td') result = [new Node(), new Node(), new Node()];
                this.children.set(selector, result);
            }
            return this.children.get(selector);
        }
        add() {}
        setAttribute() {}
        remove() {
            this.removed = true;
        }
        getContext() {
            return { clearRect() {}, drawImage() {} };
        }
    }
    const panel = new Node(),
        observer = {
            observe() {},
            disconnect() {
                observer.disconnected = true;
            },
        };
    globalThis.document = {
        createElement: (tag) => (tag === 'main' ? panel : new Node()),
        body: { append() {} },
        hidden: false,
        addEventListener: (k, fn) => listeners.set(k, fn),
        removeEventListener: (k, fn) => {
            assert.equal(listeners.get(k), fn);
            listeners.delete(k);
        },
    };
    globalThis.window = {
        devicePixelRatio: 1,
        addEventListener: (k, fn) => windowListeners.set(k, fn),
        removeEventListener: (k, fn) => {
            assert.equal(windowListeners.get(k), fn);
            windowListeners.delete(k);
        },
    };
    globalThis.Option = class {};
    globalThis.ResizeObserver = class {
        observe(...a) {
            observer.observe(...a);
        }
        disconnect() {
            observer.disconnect();
        }
    };
    globalThis.requestAnimationFrame = (fn) => {
        raf.set(++request, fn);
        return request;
    };
    globalThis.cancelAnimationFrame = (id) => raf.delete(id);
    return {
        panel,
        observer,
        raf,
        listeners,
        windowListeners,
        paints,
        paint(_canvas, tick, angle) {
            paints.push([tick, angle]);
            return { width: 300, height: 180 };
        },
    };
}

test('motion panel owns frame cache, clock and input listeners through dispose', () => {
    const f = setupPanel();
    const frames = Array.from({ length: 8 }, (_, i) => ({
        phase: 'IDLE',
        t: 0,
        valid: true,
        parts: 3,
        left: i,
        right: 0,
        probes: { armL: [0, 0, 0], armR: [0, 0, 0] },
    }));
    const panel = new MotionPanel({
        tier: 1,
        kind: 'SLAM',
        roll: 0.5,
        frames,
        attacks: [{ kind: 'SLAM', name: 'slam' }],
        paint: f.paint,
        initialTick: 2,
    });
    assert.equal(panel.tick, 2);
    assert.deepEqual(f.paints, [
        [1, 'game'],
        [2, 'game'],
        [3, 'game'],
    ]);
    panel.seek(3);
    assert.equal(panel.tick, 3);
    assert.deepEqual(f.paints.at(-1), [4, 'game']);
    assert.equal(f.paints.length, 4);
    f.panel.querySelectorAll('[data-angle]')[2].onclick();
    assert.deepEqual(f.paints.slice(-3), [
        [2, 'side'],
        [3, 'side'],
        [4, 'side'],
    ]);
    let prevented = false;
    f.windowListeners.get('keydown')({
        target: { closest: () => null },
        code: 'ArrowRight',
        preventDefault() {
            prevented = true;
        },
    });
    assert.equal(panel.tick, 4);
    assert.ok(prevented);
    f.panel.querySelector('#motion-play').onclick();
    assert.equal(f.raf.size, 1);
    document.hidden = true;
    f.listeners.get('visibilitychange')();
    assert.equal(f.raf.size, 0);
    panel.dispose();
    assert.equal(f.raf.size, 0);
    assert.equal(f.listeners.size, 0);
    assert.equal(f.windowListeners.size, 0);
    assert.ok(f.observer.disconnected);
    assert.ok(f.panel.removed);
});

test('debug capture exposes bound exact external callback API and command order', () => {
    globalThis.window = {};
    const calls = [],
        clock = { simTick: 0, simTimeMs: 0 };
    const body = {
        id: 1,
        hp: 100,
        maxHp: 100,
        root: { position: { toArray: () => [1, 2, 3] } },
        participant: { phase: 'alive', revivesRemaining: 2, profile: { power: 10 } },
    };
    const capture = new RaidCapture({
        clock,
        raid: { status: 'playing' },
        boss: { hp: 20, root: { position: {} } },
        dungeon: null,
        fieldLoot: { drops: [] },
        readPlayer: () => body,
        players: new Map([['p', body]]),
        units: [body],
        artControls: { enabled: true },
        artPost: { aaLabel: 'SMAA' },
        stats: {
            begin() {
                calls.push('begin');
            },
            end() {
                calls.push('end');
            },
        },
        renderFlyingArrows() {
            calls.push('arrows');
        },
        raidWorldPresentation: {
            draw() {
                calls.push('draw');
            },
        },
        makeCheckpoint: () => ({ tick: clock.simTick }),
        loadCheckpoint(data) {
            clock.simTick = data.tick;
        },
        joinPlayer() {},
        launchProfile: {},
        hitUnit(b, n) {
            b.hp -= n;
        },
        advanceRaidTick(commands) {
            calls.push(commands.map((c) => Array.from(c.payload)));
            clock.simTick++;
        },
        advanceSimulation(packet) {
            calls.push(Array.from(packet));
            clock.simTick++;
        },
    });
    capture.install();
    const api = window.__soulmoriCapture;
    const step = api.stepCommands;
    assert.equal(step(2, [{ playerId: 'p', payload: [3, 4, 5] }]).tick, 2);
    assert.deepEqual(calls.slice(-6), [[[3, 4, 5]], [], 'begin', 'arrows', 'draw', 'end']);
    assert.equal(api.hitPlayer('p', 7).playerHp, 93);
    assert.deepEqual(api.checkpoint(), { tick: 2 });
    assert.equal(api.restore({ tick: 1 }).tick, 1);
    assert.throws(() => api.stepCommands(0), RangeError);
});
