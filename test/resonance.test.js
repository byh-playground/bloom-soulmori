import assert from 'node:assert/strict';
import test from 'node:test';
import { ActionState } from '../src/vendor/gamekit/input.js';
import { SHOT } from '../src/raid/simulation/archer-specialties.js';
import { applyRaidCommands, RaidParticipant } from '../src/raid/simulation/participant.js';
import { createRaidInput } from '../src/raid/raid-input.js';
import { RAID_EDGE } from '../src/raid/network-settings.js';
import { canUseResonance, creditResonance, RESONANCE } from '../src/raid/simulation/resonance.js';

test('the same press sends an immediate edge and held direction has priority', () => {
    const actions = new ActionState();
    const joystick = { x: 0, y: 0 };
    const seen = [];
    const bridge = createRaidInput({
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
    applyRaidCommands(
        players,
        [packet('a', 128, 128, RAID_EDGE.resonance), packet('a', 255, 128, 0)],
        (player, axes) => seen.push([player, ...axes]),
        () => assert.fail('movement must beat resonance'),
    );
    assert.deepEqual(seen, [[body, 255, 128, 0]]);
    assert.equal(body.participant.moveX, 1);
});

test('two arrows in one volley give one charge, with a hard cap and a millisecond stand threshold', () => {
    const shooter = { isPlayer: true, resonanceCharge: RESONANCE.volleys - 2 };
    const arrows = Array.from({ length: 2 }, () => ({
        shooter,
        shot: SHOT.burst,
        chargeGroup: 80,
    }));
    creditResonance(arrows[1], arrows);
    creditResonance(arrows[0], arrows);
    assert.equal(shooter.resonanceCharge, RESONANCE.volleys - 1);
    creditResonance({ shooter, shot: SHOT.normal, chargeGroup: 90 }, []);
    creditResonance({ shooter, shot: SHOT.normal, chargeGroup: 91 }, []);
    Object.assign(shooter, {
        hp: 100,
        landing: 0,
        dashRemaining: 0,
        resonanceStillMs: RESONANCE.stillMs - 1,
    });
    assert.equal(canUseResonance(shooter), false);
    shooter.resonanceStillMs = RESONANCE.stillMs;
    assert.equal(canUseResonance(shooter), true);
    shooter.airborne = true;
    assert.equal(canUseResonance(shooter), false);
});
