import { normalizeLook } from '../progression/looks.js';
import { bossForTier } from './boss-roster.js';
import { createRaidAudio } from './audio.js';
import { createCombatRules } from './rules.js';
import { SeededPRNG } from '../vendor/gamekit/deterministic.js';

// Owns the launch profile, connection flags, raid settings and audio gate.
function cue(mountState, event) {
    if (
        !mountState.foundation.restoring &&
        !mountState.foundation.replayingRaid &&
        !document.hidden
    )
        mountState.foundation.audio?.play(event);
}

export function bindFoundationPorts(mountState) {
    mountState.foundation.cue = cue.bind(null, mountState);
}

export function prepareRaidRules(mountState) {
    mountState.foundation.campaignRng = new SeededPRNG(mountState.options.launchSeed);
    mountState.foundation.COMBAT = createCombatRules(mountState.options.dungeonTier);
    mountState.foundation.encounter = bossForTier(mountState.options.dungeonTier);
    ({ form: mountState.foundation.form } = mountState.foundation.encounter);
    mountState.foundation.twins = mountState.foundation.form === 'twins';
    mountState.foundation.charge =
        mountState.foundation.twins || mountState.foundation.form === 'boar';
    mountState.foundation.wave =
        mountState.foundation.form === 'toad' || mountState.foundation.form === 'storm';
    mountState.foundation.loading = document.getElementById('loading');
    document.querySelector('#mori-card img').src =
        './src/assets/archer-' + normalizeLook(mountState.options.launchProfile.look) + '.png';
}

export function bindRaidSettings(mountState) {
    mountState.foundation.online = null;
    mountState.foundation.emotes = null;
    mountState.foundation.restoring = false;
    mountState.foundation.onlineReady = false;
    mountState.foundation.replayingRaid = false;
    mountState.foundation.audio =
        mountState.options.appMode === 'raid' || mountState.options.rehearsal
            ? createRaidAudio()
            : null;
    mountState.foundation.settingsToggle = document.getElementById('raid-settings-toggle');
    mountState.foundation.settings = document.getElementById('raid-settings');
    mountState.foundation.soundButton = document.getElementById('raid-sound');
    if (mountState.foundation.audio) {
        const syncSound = () => {
            mountState.foundation.soundButton.setAttribute(
                'aria-pressed',
                String(!mountState.foundation.audio.muted),
            );
            mountState.foundation.soundButton.title = mountState.foundation.audio.muted
                ? '효과음 켜기'
                : '효과음 끄기';
        };
        mountState.foundation.settingsToggle.hidden = false;
        syncSound();
        mountState.foundation.soundButton.onclick = () => {
            mountState.foundation.audio.setMuted(!mountState.foundation.audio.muted);
            syncSound();
            if (!mountState.foundation.audio.muted) mountState.foundation.cue('soulRecover');
        };
        window.addEventListener('pagehide', () => mountState.foundation.audio.reset());
    }
    mountState.foundation.authorityTick = null;
}
