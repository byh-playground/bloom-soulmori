import * as THREE from '../src/vendor/three/three.module.js';
import { RaidBoss } from '../src/raid/simulation/boss-runtime.js';
import { PreloadRegistry } from '../src/vendor/gamekit/three-kit.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { RaidLaunch } from '../src/raid/raid-launch.js';

test('raid prepares graphics and audio before accepting online battle', async () => {
    const actions = [];
    const boss = new RaidBoss(THREE, { hp: 42 }, 1);
    boss.root.visible = false;
    const loading = { hidden: false };
    const preload = new PreloadRegistry();
    const audio = { unlock: () => new Promise(() => {}) };
    assert.equal(
        preload.register('audio', audio, {
            prepare(registered) {
                assert.equal(registered, audio);
                assert.equal(loading.hidden, false);
                actions.push('audio');
                void registered.unlock();
            },
        }),
        audio,
    );
    await RaidLaunch.startRaidView(null, {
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
            await preload.prepare(() => actions.push('graphics'));
        },
        async startOnline() {
            assert.equal(boss.root.visible, false);
            actions.push('online');
        },
    });
    assert.deepEqual(actions, ['graphics', 'audio', 'online']);
});
