import assert from 'node:assert/strict';
import test from 'node:test';
import { startRaidView } from '../src/raid/raid-launch.js';

test('raid prepares graphics and audio before accepting online battle', async () => {
    const actions = [];
    const boss = { root: { visible: false } };
    const loading = { hidden: false };
    await startRaidView(null, {
        resizeView() {},
        updateRaidHud() {},
        boss,
        recordMotion() {},
        referenceArt: false,
        dungeon: { active: true },
        loading,
        onlineConfig: {},
        async prepareRaidGraphics() {
            assert.equal(loading.hidden, false);
            assert.equal(boss.root.visible, true);
            actions.push('graphics');
        },
        prepareRaidAudio() {
            assert.equal(loading.hidden, false);
            actions.push('audio');
            // An autoplay gate must not prevent entry.
            return new Promise(() => {});
        },
        async startOnline() {
            assert.equal(boss.root.visible, false);
            actions.push('online');
        },
    });
    assert.deepEqual(actions, ['graphics', 'audio', 'online']);
});
