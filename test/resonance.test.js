import assert from 'node:assert/strict';
import test from 'node:test';
import { ActionState } from '../src/vendor/gamekit/input.js';
import * as THREE from '../src/vendor/three/three.module.js';
import { RaidArcher } from '../src/raid/archer-state.js';
import { RaidProjectile, RaidProjectileAuthority } from '../src/raid/raid-projectile-authority.js';
import { SHOT } from '../src/raid/simulation/archer-specialties.js';
import { RaidParticipant, RaidCommandBatch } from '../src/raid/simulation/participant.js';
import { RaidInputCodec } from '../src/raid/raid-input.js';
import { RAID_EDGE } from '../src/raid/network-settings.js';
import { ResonanceRules, RESONANCE } from '../src/raid/simulation/resonance.js';

test('the same press sends an immediate edge and held direction has priority', () => {
    const actions = new ActionState();
    const joystick = { x: 0, y: 0 };
    const seen = [];
    const bridge = RaidInputCodec.bridge({
        actions,
        joystick,
        isActive: () => true,
        resonanceReady: () => true,
        submit(packet) {
            seen.push([...packet]);
            return true;
        },
        onRejected: assert.fail,
    });
    actions.set('dash', 'Space', true);
    assert.deepEqual(seen.at(-1), [128, 128, RAID_EDGE.resonance]);
    const length = seen.length;
    actions.set('dash', 'Space', false);
    assert.equal(seen.length, length);
    actions.set('right', 'KeyD', true);
    actions.set('dash', 'Space', true);
    assert.deepEqual(seen.slice(-2), [
        [255, 128, 0],
        [128, 128, RAID_EDGE.roll],
    ]);
    actions.releaseAll();
    joystick.x = -1;
    actions.pulse('dash');
    assert.deepEqual(seen.slice(-2), [
        [1, 128, 0],
        [128, 128, RAID_EDGE.roll],
    ]);
    bridge.dispose();
});

test('a direction that arrives after the skill press in the same tick still rolls', () => {
    const body = { participant: new RaidParticipant({}) };
    const players = new Map([['a', body]]);
    const seen = [];
    const packet = (playerId, ...values) => ({ playerId, payload: Uint8Array.of(...values) });
    new RaidCommandBatch(
        players,
        (player, axes) => seen.push([player, ...axes]),
        () => assert.fail('movement must beat resonance'),
    ).apply([packet('a', 128, 128, RAID_EDGE.resonance), packet('a', 255, 128, 0)]);
    assert.deepEqual(seen, [[body, 255, 128, 0]]);
    assert.equal(body.participant.moveX, 1);
});

test('two arrows in one volley give one charge, with a hard cap and a millisecond stand threshold', () => {
    const shooter = new RaidArcher(THREE, {
        isPlayer: true,
        isUserSoul: false,
        id: 1,
        hp: 100,
        parts: { root: new THREE.Group(), rig: new THREE.Group() },
        participant: new RaidParticipant({ rate: 1, shield: 0 }),
        dash: { charges: 2 },
        styleIdx: 0,
    });
    shooter.resonanceCharge = RESONANCE.volleys - 2;
    const projectiles = new RaidProjectileAuthority({ arrows: [] });
    const arrows = Array.from(
        { length: 2 },
        () => new RaidProjectile({ shooter, shot: SHOT.burst, chargeGroup: 80 }),
    );
    for (const arrow of arrows) projectiles.adopt(arrow);
    projectiles.creditResonance(arrows[1]);
    projectiles.creditResonance(arrows[0]);
    assert.equal(shooter.resonanceCharge, RESONANCE.volleys - 1);
    projectiles.creditResonance(
        new RaidProjectile({ shooter, shot: SHOT.normal, chargeGroup: 90 }),
    );
    projectiles.creditResonance(
        new RaidProjectile({ shooter, shot: SHOT.normal, chargeGroup: 91 }),
    );
    Object.assign(shooter, {
        hp: 100,
        landing: 0,
        dashRemaining: 0,
        resonanceStillMs: RESONANCE.stillMs - 1,
    });
    assert.equal(ResonanceRules.canUseResonance(shooter), false);
    shooter.resonanceStillMs = RESONANCE.stillMs;
    assert.equal(ResonanceRules.canUseResonance(shooter), true);
    shooter.airborne = true;
    assert.equal(ResonanceRules.canUseResonance(shooter), false);
});
