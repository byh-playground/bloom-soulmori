import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { DASH_ROLL_RECOVERY_MS } from './dash-roll.js';
import { time } from './simulation/rules.js';
import * as THREE from '../vendor/three/three.module.js';
import { spendRoll } from './raid-mount-shared.js';

export function setRaidArcherFlip(u, angle) {
    if (u.rig.rotation.x !== angle) u.rig.rotation.x = angle;
    u.rig.position.y = 0.9 - 0.9 * fixedMath.cos(angle);
    u.rig.position.z = -0.9 * fixedMath.sin(angle);
}

export function createRaidArcherControls({
    readRaidStatus,
    isSoulEmerging,
    readPlayer,
    cue,
    triggerShake,
    spawnDebris,
}) {
    const inputDirection = new THREE.Vector3();
    function getInputDirection(u, axes = null) {
        const x = axes ? (axes[0] - 128) / 127 : u.participant.moveX;
        const y = axes ? (axes[1] - 128) / 127 : u.participant.moveY;
        const strength = Math.min(1, fixedMath.hypot(x, y));
        const d = inputDirection.set(x + y, 0, y - x);
        if (d.lengthSq() > 0) d.normalize().multiplyScalar(strength);
        return d;
    }

    function canStartDash(u) {
        return (
            readRaidStatus() === 'playing' &&
            u.dashCharges > 0 &&
            u.dashRemaining <= 0 &&
            !u.airborne &&
            u.landing <= 0 &&
            u.hp > 0 &&
            !isSoulEmerging(u)
        );
    }

    function startDash(u, requestedDir = null) {
        if (!canStartDash(u)) return false;
        const d = requestedDir && requestedDir.lengthSq() > 0.01 ? requestedDir : u.lastMove;
        u.dashDirection.copy(d).normalize();
        u.dashRemaining = time.start(u.dash.durationMs);
        spendRoll(u, time);
        u.dashVisualClock = time.start(u.dash.durationMs + DASH_ROLL_RECOVERY_MS);
        u.root.rotation.y = fixedMath.atan2(u.dashDirection.x, u.dashDirection.z);
        if (u.isPlayer) {
            if (u === readPlayer()) {
                cue('dash');
                triggerShake(0.12);
            }
            spawnDebris(u.root.position, 0xbae6fd, 5, 4);
        }
        return true;
    }

    return { getInputDirection, canStartDash, startDash };
}
