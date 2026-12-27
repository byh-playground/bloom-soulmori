import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { time } from './rules.js';
import { nextRoll, resolvePattern } from './pattern-variants.js';
import { createVolley } from './volley.js';
import { chargeEnd, raidTarget, WAVE_HALF_WIDTH } from './expedition.js';

function chargeDestination(
    { combat, planarDistance, toward },
    origin,
    direction,
    distance,
    radius,
    point,
) {
    point.copy(chargeEnd(origin, direction, combat.bossEdge, combat.leapReach, distance, radius));
    if (planarDistance(origin, point) > 0) direction.copy(toward(origin, point)).normalize();
}

function aimBossCast(options, kind, target, p) {
    const { THREE, boss, toward, planarDistance, clamp, combat, charge } = options;
    const origin = boss.root.position.clone();
    origin.y = 0;
    const targetPos = target
        ? target.root.position
        : origin.clone().add(new THREE.Vector3(0, 0, 1));
    const direction = toward(origin, targetPos);
    if (direction.lengthSq() < 0.001) direction.set(0, 0, 1);
    direction.normalize();
    const distance = planarDistance(origin, targetPos);
    let point = origin.clone();
    if (kind === 'SLAM')
        point.addScaledVector(direction, clamp(distance, combat.bossRadius + 0.5, 5.8));
    if (kind === 'LEAP') {
        if (charge) {
            chargeDestination(options, origin, direction, distance, p.radius, point);
        } else point.addScaledVector(direction, Math.min(distance, combat.leapReach));
    }
    if (kind === 'BOLT') point.copy(targetPos);
    const edge = kind === 'LEAP' ? combat.bossEdge : combat.arenaEdge;
    point.x = clamp(point.x, -edge, edge);
    point.z = clamp(point.z, -edge, edge);
    point.y = 0;
    return { origin, point, direction };
}

function attachBossVolley({ boss, twins, players, form, combat }, target) {
    if (twins) {
        const other = raidTarget(
            Array.from(players.values()).filter((body) => body !== target && !body.offline),
            boss.basicCount,
        );
        if (other) {
            boss.action.secondaryPoint = other.root.position.clone();
            boss.action.secondaryPoint.y = 0;
        }
    }
    boss.action.volley = createVolley(form, boss.action, combat.arenaEdge);
}

export function createBossCasts(options, ledger) {
    const { boss, telegraph, wave, combat, cue, sweepWind } = options;
    function showWarning(action) {
        const pattern = action.pattern;
        if (action.kind === 'BOLT') {
            telegraph.visible = false;
            return;
        }
        const center = ['SLAM', 'LEAP'].includes(action.kind) ? action.point : boss.root.position;
        telegraph.visible = true;
        telegraph.position.set(center.x, 0.075, center.z);
        const radius = pattern.radius + (wave && action.kind === 'SPIN' ? WAVE_HALF_WIDTH : 0);
        telegraph.scale.set(radius, 1, radius);
    }

    // Previewing reach must not consume a draw when a move is out of range.
    function nextPattern(kind) {
        const roll = nextRoll(boss.patternSeed, ledger.id() + 1, boss.lastRoll[kind]);
        return { roll, pattern: resolvePattern(combat.bossPatterns[kind], roll) };
    }
    function beginBossPattern(kind, target, rising = false) {
        if (boss.hp <= 0) return false;
        const { roll, pattern: p } = nextPattern(kind);
        boss.lastRoll[kind] = roll;
        const { origin, point, direction } = aimBossCast(options, kind, target, p);
        if (kind === 'BOLT') {
            boss.rangedCooldown = time.start(combat.rangedCooldownMs);
            boss.sinceVolley = 0;
        } else boss.sinceVolley++;

        const yaw = fixedMath.atan2(direction.x, direction.z);
        boss.root.rotation.y = yaw;
        boss.action = {
            kind,
            roll,
            pattern: p,
            phase: 'WINDUP',
            clock: time.start(p.windupMs),
            origin,
            point,
            yaw,
            hitIds: new Set(),
            id: ledger.nextCast(),
            rising,
            landed: false,
        };
        if (kind === 'BOLT') attachBossVolley(options, target);
        boss.state = 'PATTERN';
        cue('warning');
        sweepWind.visible = false;
        showWarning(boss.action);
        return true;
    }
    return { showWarning, nextPattern, beginBossPattern };
}
