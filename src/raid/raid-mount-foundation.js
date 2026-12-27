import { PreloadRegistry } from '../vendor/gamekit/three-kit.js';
import { ArcherLooks } from '../progression/looks.js';
import { RaidAudio } from './audio.js';
import { RaidAuthorityState } from './simulation/raid-authority-state.js';

// Audio owns its playback gate and reads only the two restore/replay flags.
class RaidSoundControl {
    #audio;
    #button;
    #muted;
    constructor({ soundButton, settingsToggle, audio, isMutedBySimulation }) {
        this.#audio = audio;
        this.#button = soundButton;
        this.#muted = isMutedBySimulation;
        if (!audio) return;
        settingsToggle.hidden = false;
        this.#sync();
        soundButton.onclick = () => {
            audio.setMuted(!audio.muted);
            this.#sync();
            if (!audio.muted) this.cue('soulRecover');
        };
        window.addEventListener('pagehide', () => audio.reset());
    }
    cue(event) {
        if (!this.#muted() && !document.hidden) this.#audio?.play(event);
    }
    #sync() {
        const audio = this.#audio,
            soundButton = this.#button;
        soundButton.setAttribute('aria-pressed', String(!audio.muted));
        soundButton.title = audio.muted ? '효과음 켜기' : '효과음 끄기';
    }
}
export class RaidFoundation extends RaidAuthorityState {
    constructor({ launchSeed, dungeonTier, launchProfile, appMode, rehearsal }) {
        super({ launchSeed, dungeonTier });
        const loading = document.getElementById('loading');
        document.querySelector('#mori-card img').src =
            './src/assets/archer-' + ArcherLooks.normalize(launchProfile.look) + '.png';
        const preload = new PreloadRegistry();
        Object.assign(this, {
            preload,
            loading,
            audio:
                appMode === 'raid' || rehearsal
                    ? preload.register('raid-audio', new RaidAudio(), {
                          prepare: (audio) => {
                              // Activation (browser policy) is not a readiness prerequisite.
                              void audio.unlock();
                          },
                      })
                    : null,
            settingsToggle: document.getElementById('raid-settings-toggle'),
            settings: document.getElementById('raid-settings'),
        });
        const sound = new RaidSoundControl({
            soundButton: document.getElementById('raid-sound'),
            settingsToggle: this.settingsToggle,
            audio: this.audio,
            isMutedBySimulation: () => this.restoring || this.replayingRaid,
        });
        this.cue = sound.cue.bind(sound);
    }
}
