import { AudioPlayer } from '../vendor/gamekit/audio.js';

const muteKey = 'soulmori:audio:muted';

class RaidAudioCue {
    static tone(hz, end, ms, gain, delay = 0, type = 'sine') {
        return { kind: 'tone', hz, end, ms, gain, delay, type };
    }

    static noise(hz, ms, gain, delay = 0) {
        return { kind: 'noise', hz, ms, gain, delay };
    }

    // Soul cues and the clear cadence share the same D major pentatonic motif.
    static chime(hz, delay = 0, gain = 0.25) {
        return [
            RaidAudioCue.tone(hz, hz, 550, gain, delay),
            RaidAudioCue.tone(hz * 2.01, hz * 2, 200, gain * 0.3, delay),
        ];
    }
}

const cues = {
    dash: {
        category: 'motion',
        layers: [
            RaidAudioCue.noise(950, 230, 0.65),
            RaidAudioCue.noise(3200, 130, 0.25, 35),
            RaidAudioCue.tone(360, 85, 160, 0.13),
        ],
    },
    dodge: {
        category: 'dodge',
        layers: [
            RaidAudioCue.noise(6000, 55, 0.28),
            RaidAudioCue.tone(740, 1480, 76, 0.29),
            RaidAudioCue.tone(1175, 1175, 100, 0.13, 33),
        ],
    },
    shot: {
        category: 'bow',
        layers: [
            RaidAudioCue.tone(490, 150, 95, 0.2, 0, 'triangle'),
            RaidAudioCue.noise(4500, 70, 0.26),
            RaidAudioCue.noise(1700, 140, 0.2, 15),
        ],
    },
    scatter: {
        category: 'bow',
        priority: 3,
        layers: [
            RaidAudioCue.tone(285, 80, 210, 0.45, 0, 'triangle'),
            RaidAudioCue.noise(5700, 150, 0.48),
            RaidAudioCue.noise(3700, 220, 0.44, 35),
            RaidAudioCue.noise(2200, 250, 0.4, 65),
        ],
    },
    hit: {
        category: 'impact',
        layers: [
            RaidAudioCue.noise(2700, 85, 0.35),
            RaidAudioCue.tone(188, 70, 150, 0.28),
            RaidAudioCue.tone(1050, 800, 75, 0.08),
        ],
    },
    heavyHit: {
        category: 'specialImpact',
        layers: [
            RaidAudioCue.noise(2900, 75, 0.52),
            RaidAudioCue.tone(164, 63, 160, 0.43, 0, 'triangle'),
        ],
    },
    seedHit: {
        category: 'specialImpact',
        layers: [
            RaidAudioCue.tone(620, 330, 64, 0.24, 0, 'triangle'),
            RaidAudioCue.noise(3200, 48, 0.19),
        ],
    },
    seedBurst: {
        category: 'specialImpact',
        layers: [
            RaidAudioCue.noise(1900, 118, 0.48),
            RaidAudioCue.tone(410, 790, 88, 0.26),
            RaidAudioCue.tone(880, 640, 96, 0.12, 41),
        ],
    },
    quickHit: {
        category: 'specialImpact',
        layers: [
            RaidAudioCue.noise(4450, 40, 0.37),
            RaidAudioCue.tone(660, 355, 51, 0.27, 0, 'triangle'),
        ],
    },
    hurt: {
        category: 'hurt',
        layers: [
            RaidAudioCue.noise(1650, 225, 0.67),
            RaidAudioCue.tone(230, 64, 300, 0.5, 0, 'triangle'),
        ],
    },
    // Each sequence is a single voice. Muting or leaving cancels the whole
    // gesture, including sounds scheduled after the current animation frame.
    tumble: {
        category: 'tumble',
        layers: [
            RaidAudioCue.tone(175, 75, 230, 0.35, 0, 'triangle'),
            RaidAudioCue.noise(1300, 160, 0.39),
            RaidAudioCue.tone(310, 640, 350, 0.16, 45),
            RaidAudioCue.tone(278, 112, 190, 0.29, 420, 'triangle'),
            RaidAudioCue.noise(1150, 95, 0.28, 420),
            RaidAudioCue.tone(350, 160, 145, 0.2, 594, 'triangle'),
            RaidAudioCue.tone(795, 660, 88, 0.12, 528),
            RaidAudioCue.noise(2950, 68, 0.21, 528),
        ],
    },
    soulReturn: {
        category: 'spirit',
        layers: [
            // Overlapping glides gather into a D chord at the halo reveal.
            RaidAudioCue.tone(147, 294, 1300, 0.08),
            RaidAudioCue.tone(220, 440, 1150, 0.1, 350),
            RaidAudioCue.tone(294, 587, 925, 0.14, 650),
            RaidAudioCue.tone(440, 880, 740, 0.18, 875),
            RaidAudioCue.tone(587, 1175, 510, 0.19, 1050),
            ...RaidAudioCue.chime(587, 1200, 0.23),
            ...RaidAudioCue.chime(1175, 1200, 0.19),
            RaidAudioCue.tone(880, 880, 680, 0.12, 1200),
        ],
    },
    soulRevive: {
        category: 'spirit',
        priority: 9,
        layers: [
            RaidAudioCue.tone(1175, 587, 450, 0.14),
            RaidAudioCue.tone(880, 440, 425, 0.17, 110),
            RaidAudioCue.tone(587, 294, 370, 0.22, 205),
            RaidAudioCue.noise(1650, 190, 0.2, 295),
            RaidAudioCue.tone(220, 92, 285, 0.32, 355),
            RaidAudioCue.tone(587, 587, 255, 0.2, 390),
            RaidAudioCue.tone(880, 880, 200, 0.14, 440),
        ],
    },
    wipe: {
        category: 'result',
        layers: [
            // The final character's tumble and return carry the first 1.6 s.
            RaidAudioCue.tone(294, 294, 1000, 0.13, 1600),
            ...RaidAudioCue.chime(440, 1600, 0.13),
            ...RaidAudioCue.chime(587, 1830, 0.15),
            ...RaidAudioCue.chime(880, 2050, 0.12),
            RaidAudioCue.tone(1175, 1175, 360, 0.055, 2240),
        ],
    },
    timeout: {
        category: 'result',
        layers: [
            // Slightly detuned growls, then a low bell with inharmonic partials.
            RaidAudioCue.noise(730, 910, 0.39),
            RaidAudioCue.tone(108, 196, 730, 0.28, 0, 'triangle'),
            RaidAudioCue.tone(113, 203, 700, 0.19, 15, 'triangle'),
            RaidAudioCue.tone(64, 96, 870, 0.072, 50, 'sawtooth'),
            RaidAudioCue.noise(1450, 1100, 0.33, 170),
            RaidAudioCue.tone(143, 53, 1100, 0.33, 190, 'triangle'),
            RaidAudioCue.tone(150, 58, 1000, 0.24, 205, 'triangle'),
            RaidAudioCue.tone(94, 39, 1250, 0.105, 205, 'sawtooth'),
            RaidAudioCue.tone(85, 33, 1150, 0.084, 305, 'sawtooth'),
            RaidAudioCue.tone(78, 54, 850, 0.24, 385),
            RaidAudioCue.tone(147, 147, 1090, 0.32, 710),
            RaidAudioCue.tone(296, 294, 1080, 0.18, 710),
            RaidAudioCue.tone(396, 395, 720, 0.12, 710),
            RaidAudioCue.tone(616, 616, 410, 0.07, 710),
        ],
    },
    soulBorn: {
        category: 'soul',
        priority: 5,
        layers: [
            RaidAudioCue.tone(294, 588, 500, 0.15),
            ...RaidAudioCue.chime(587, 40),
            ...RaidAudioCue.chime(880, 140),
            ...RaidAudioCue.chime(1175, 245),
        ],
    },
    soulRecover: {
        category: 'rescue',
        layers: [...RaidAudioCue.chime(880), ...RaidAudioCue.chime(1175, 65)],
    },
    soulLost: {
        category: 'soul',
        layers: [RaidAudioCue.tone(587, 294, 360, 0.2), RaidAudioCue.tone(440, 220, 370, 0.13, 70)],
    },
    warning: {
        category: 'danger',
        layers: [
            RaidAudioCue.tone(220, 330, 240, 0.36, 0, 'triangle'),
            RaidAudioCue.tone(330, 495, 180, 0.27, 85, 'triangle'),
        ],
    },
    slam: {
        category: 'stone',
        layers: [
            RaidAudioCue.tone(155, 43, 480, 0.6),
            RaidAudioCue.noise(1450, 340, 0.7),
            RaidAudioCue.noise(470, 500, 0.62, 50),
        ],
    },
    break: {
        category: 'stone',
        priority: 6,
        gapMs: 0,
        layers: [
            RaidAudioCue.noise(5400, 165, 0.53),
            RaidAudioCue.tone(268, 80, 410, 0.48, 0, 'triangle'),
            RaidAudioCue.noise(2600, 310, 0.46, 60),
            RaidAudioCue.noise(1700, 300, 0.35, 150),
        ],
    },
    clear: {
        category: 'result',
        layers: [
            ...RaidAudioCue.chime(587),
            ...RaidAudioCue.chime(740, 110),
            ...RaidAudioCue.chime(880, 220),
            ...RaidAudioCue.chime(1175, 380, 0.32),
            RaidAudioCue.tone(294, 294, 1200, 0.28, 380),
        ],
    },
};

// Independent budgets keep a volley from masking a warning or a successful dodge.
const mix = {
    maxVoices: 9,
    categories: {
        bow: { volume: 0.85, max: 2, gapMs: 80, priority: 1 },
        impact: { volume: 0.75, max: 2, gapMs: 65, priority: 1 },
        specialImpact: { volume: 0.85, max: 2, gapMs: 30, priority: 3 },
        motion: { volume: 1, max: 1, gapMs: 100, priority: 3 },
        dodge: { volume: 1, max: 1, gapMs: 200, priority: 7 },
        hurt: { volume: 1, max: 1, gapMs: 120, priority: 6 },
        tumble: { volume: 1, max: 1, gapMs: 180, priority: 7 },
        spirit: { volume: 1, max: 1, gapMs: 120, priority: 8 },
        soul: { volume: 0.85, max: 2, gapMs: 100, priority: 2 },
        rescue: { volume: 0.9, max: 3, gapMs: 65, priority: 4 },
        danger: { volume: 1, max: 1, gapMs: 200, priority: 7 },
        stone: { volume: 1, max: 2, gapMs: 120, priority: 3 },
        result: { volume: 1, max: 1, gapMs: 500, priority: 8 },
    },
    sounds: cues,
};

export class RaidAudio {
    #player;
    #shot = 0;
    #rescue = 0;
    #lastRescueMs = -Infinity;
    static #bowCents = [0, -35, 25, 70];
    static #rescueCents = [0, 200, 500, 700];

    constructor() {
        this.#player = new AudioPlayer(mix);
        try {
            this.#player.setMuted(globalThis.localStorage?.getItem(muteKey) === '1');
        } catch {
            // Storage can be disabled independently of Web Audio.
        }
    }

    // Pitch changes only after an audible event, never from the simulation RNG.
    play(event, strength = 1) {
        if (!Object.hasOwn(cues, event)) return false;
        if (event === 'soulRecover') {
            const nowMs = performance.now();
            const index =
                nowMs - this.#lastRescueMs < 850
                    ? Math.min(this.#rescue + 1, RaidAudio.#rescueCents.length - 1)
                    : 0;
            if (!this.#player.start(event, strength, { detune: RaidAudio.#rescueCents[index] }))
                return false;
            this.#rescue = index;
            this.#lastRescueMs = nowMs;
            return true;
        }
        if (event === 'shot') {
            if (!this.#player.start(event, strength, { detune: RaidAudio.#bowCents[this.#shot] }))
                return false;
            this.#shot = (this.#shot + 1) % RaidAudio.#bowCents.length;
            return true;
        }
        if (event === 'scatter') this.#shot = 0;
        return this.#player.play(event, strength);
    }
    unlock() {
        return this.#player.unlock();
    }
    get muted() {
        return this.#player.muted;
    }
    setMuted(value) {
        this.#player.setMuted(value);
        try {
            globalThis.localStorage?.setItem(muteKey, this.#player.muted ? '1' : '0');
        } catch {
            // The setting still applies for this session.
        }
    }
    reset() {
        this.#player.stopAll();
        this.#shot = 0;
        this.#lastRescueMs = -Infinity;
    }
    dispose() {
        return this.#player.dispose();
    }
}
export function createRaidAudio() {
    return new RaidAudio();
}
