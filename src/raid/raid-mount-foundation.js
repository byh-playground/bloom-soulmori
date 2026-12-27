import { PreloadRegistry } from '../vendor/gamekit/three-kit.js';
import { ArcherLooks } from '../progression/looks.js';
import { createRaidAudio } from './audio.js';
import { createRaidAuthorityState } from './simulation/raid-authority-state.js';

// Audio owns its playback gate and reads only the two restore/replay flags.
function bindAudioSettings({ soundButton, settingsToggle, audio, isMutedBySimulation }) {
    function cue(event) {
        if (!isMutedBySimulation() && !document.hidden) audio?.play(event);
    }
    if (!audio) return cue;
    const syncSound = () => {
        soundButton.setAttribute('aria-pressed', String(!audio.muted));
        soundButton.title = audio.muted ? '효과음 켜기' : '효과음 끄기';
    };
    settingsToggle.hidden = false;
    syncSound();
    soundButton.onclick = () => {
        audio.setMuted(!audio.muted);
        syncSound();
        if (!audio.muted) cue('soulRecover');
    };
    window.addEventListener('pagehide', () => audio.reset());
    return cue;
}

export function prepareRaidFoundation({
    launchSeed,
    dungeonTier,
    launchProfile,
    appMode,
    rehearsal,
}) {
    const loading = document.getElementById('loading');
    document.querySelector('#mori-card img').src =
        './src/assets/archer-' + ArcherLooks.normalize(launchProfile.look) + '.png';
    const preload = new PreloadRegistry();
    const runtime = {
        preload,
        ...createRaidAuthorityState({ launchSeed, dungeonTier }),
        loading,
        online: null,
        emotes: null,
        onlineReady: false,
        audio:
            appMode === 'raid' || rehearsal
                ? preload.register('raid-audio', createRaidAudio(), {
                      prepare: (audio) => {
                          // Activation (browser policy) is not a readiness prerequisite.
                          void audio.unlock();
                      },
                  })
                : null,
        settingsToggle: document.getElementById('raid-settings-toggle'),
        settings: document.getElementById('raid-settings'),
    };
    runtime.cue = bindAudioSettings({
        soundButton: document.getElementById('raid-sound'),
        settingsToggle: runtime.settingsToggle,
        audio: runtime.audio,
        isMutedBySimulation: () => runtime.restoring || runtime.replayingRaid,
    });
    return runtime;
}
