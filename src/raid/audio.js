import { AudioPlayer } from '../vendor/gamekit/audio.js';

const muteKey = 'soulmori:audio:muted';

function tone(hz, end, ms, gain, delay = 0, type = 'sine') {
    return { kind: 'tone', hz, end, ms, gain, delay, type };
}

function noise(hz, ms, gain, delay = 0) {
    return { kind: 'noise', hz, ms, gain, delay };
}

// Soul cues and the clear cadence share the same D major pentatonic motif.
function chime(hz, delay = 0, gain = 0.25) {
    return [tone(hz, hz, 550, gain, delay), tone(hz * 2.01, hz * 2, 200, gain * 0.3, delay)];
}

const cues = {
    dash: {
        category: 'motion',
        layers: [noise(950, 230, 0.65), noise(3200, 130, 0.25, 35), tone(360, 85, 160, 0.13)],
    },
    dodge: {
        category: 'dodge',
        layers: [noise(6600, 100, 0.32), tone(720, 2100, 135, 0.24), ...chime(1175, 55)],
    },
    shot: {
        category: 'bow',
        layers: [
            tone(490, 150, 95, 0.2, 0, 'triangle'),
            noise(4500, 70, 0.26),
            noise(1700, 140, 0.2, 15),
        ],
    },
    scatter: {
        category: 'bow',
        priority: 3,
        layers: [
            tone(285, 80, 210, 0.45, 0, 'triangle'),
            noise(5700, 150, 0.48),
            noise(3700, 220, 0.44, 35),
            noise(2200, 250, 0.4, 65),
        ],
    },
    hit: {
        category: 'impact',
        layers: [noise(2700, 85, 0.35), tone(188, 70, 150, 0.28), tone(1050, 800, 75, 0.08)],
    },
    hurt: {
        category: 'hurt',
        layers: [noise(1650, 225, 0.67), tone(230, 64, 300, 0.5, 0, 'triangle')],
    },
    soulBorn: {
        category: 'soul',
        priority: 5,
        layers: [
            tone(294, 588, 500, 0.15),
            ...chime(587, 40),
            ...chime(880, 140),
            ...chime(1175, 245),
        ],
    },
    soulRecover: {
        category: 'rescue',
        layers: [...chime(880), ...chime(1175, 65)],
    },
    soulLost: {
        category: 'soul',
        layers: [tone(587, 294, 360, 0.2), tone(440, 220, 370, 0.13, 70)],
    },
    warning: {
        category: 'danger',
        layers: [
            tone(220, 330, 240, 0.36, 0, 'triangle'),
            tone(330, 495, 180, 0.27, 85, 'triangle'),
        ],
    },
    slam: {
        category: 'stone',
        layers: [tone(155, 43, 480, 0.6), noise(1450, 340, 0.7), noise(470, 500, 0.62, 50)],
    },
    break: {
        category: 'stone',
        priority: 6,
        gapMs: 0,
        layers: [
            noise(5400, 165, 0.53),
            tone(268, 80, 410, 0.48, 0, 'triangle'),
            noise(2600, 310, 0.46, 60),
            noise(1700, 300, 0.35, 150),
        ],
    },
    clear: {
        category: 'result',
        layers: [
            ...chime(587),
            ...chime(740, 110),
            ...chime(880, 220),
            ...chime(1175, 380, 0.32),
            tone(294, 294, 1200, 0.28, 380),
        ],
    },
    defeat: {
        category: 'result',
        layers: [
            tone(440, 440, 550, 0.24),
            tone(370, 370, 600, 0.22, 160),
            tone(294, 288, 950, 0.23, 340),
        ],
    },
};

// Independent budgets keep a volley from masking a warning or a successful dodge.
const mix = {
    maxVoices: 9,
    categories: {
        bow: { volume: 0.85, max: 2, gapMs: 80, priority: 1 },
        impact: { volume: 0.75, max: 2, gapMs: 65, priority: 1 },
        motion: { volume: 1, max: 1, gapMs: 100, priority: 3 },
        dodge: { volume: 1, max: 1, gapMs: 200, priority: 7 },
        hurt: { volume: 1, max: 1, gapMs: 120, priority: 6 },
        soul: { volume: 0.85, max: 2, gapMs: 100, priority: 2 },
        rescue: { volume: 0.9, max: 3, gapMs: 65, priority: 4 },
        danger: { volume: 1, max: 1, gapMs: 200, priority: 7 },
        stone: { volume: 1, max: 2, gapMs: 120, priority: 3 },
        result: { volume: 1, max: 1, gapMs: 500, priority: 8 },
    },
    sounds: cues,
};

export function createRaidAudio() {
    const player = new AudioPlayer(mix);
    try {
        player.setMuted(globalThis.localStorage?.getItem(muteKey) === '1');
    } catch {
        // Storage can be disabled independently of Web Audio.
    }

    // Pitch changes only after an audible event, never from the simulation RNG.
    const bowCents = [0, -35, 25, 70];
    const rescueCents = [0, 200, 500, 700];
    let shot = 0;
    let rescue = 0;
    let lastRescueMs = -Infinity;

    function play(event, strength = 1) {
        if (!Object.hasOwn(cues, event)) return false;
        if (event === 'soulRecover') {
            const nowMs = performance.now();
            const index =
                nowMs - lastRescueMs < 850 ? Math.min(rescue + 1, rescueCents.length - 1) : 0;
            if (!player.start(event, strength, { detune: rescueCents[index] })) return false;
            rescue = index;
            lastRescueMs = nowMs;
            return true;
        }
        if (event === 'shot') {
            if (!player.start(event, strength, { detune: bowCents[shot] })) return false;
            shot = (shot + 1) % bowCents.length;
            return true;
        }
        if (event === 'scatter') shot = 0;
        return player.play(event, strength);
    }

    return {
        play,
        unlock: () => player.unlock(),
        get muted() {
            return player.muted;
        },
        setMuted(value) {
            player.setMuted(value);
            try {
                globalThis.localStorage?.setItem(muteKey, player.muted ? '1' : '0');
            } catch {
                // The setting still applies for this session.
            }
        },
        reset() {
            player.stopAll();
            shot = 0;
            lastRescueMs = -Infinity;
        },
        dispose: () => player.dispose(),
    };
}
