import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
import { DUNGEON, SOUL_AI, time } from './rules.js';

function arcSoul(u, t, pulse, planarDistance, clamp) {
    // Materializing souls neither attack nor enter the boss target/hit set.
    // The visible root follows a continuous arc from the exact source position.
    const ease = 1 - (1 - t) * (1 - t);
    u.root.position.lerpVectors(u.birthOrigin, u.emergenceTarget, ease);
    u.root.position.y = 0;
    const travel = planarDistance(u.birthOrigin, u.emergenceTarget);
    u.root.position.y = pulse * clamp(1.15 + travel * 0.15, 1.15, 2.4);
    u.rig.position.set(0, 0, 0);
    u.rig.rotation.x = -0.55 * pulse;
}

function correctLanding(
    { raid, currentSoulHazard, soulLandingClearance, chooseSoulLanding, planarDistance, clamp },
    u,
) {
    // If the boss changed pattern/position during flight, allow ONE bounded
    // continuation only. Never grant permanent immunity by chasing new warnings.
    const hazard = currentSoulHazard(u.root.position);
    if (
        raid.status === 'playing' &&
        !u.emergenceCorrected &&
        soulLandingClearance(u.root.position, hazard) < 0
    ) {
        u.emergenceCorrected = true;
        const target = chooseSoulLanding(
            u,
            u.root.position,
            u.emergenceDirection,
            SOUL_AI.correctionMaxDistance,
        );
        const distance = planarDistance(u.root.position, target);
        if (
            distance > 0.1 &&
            soulLandingClearance(target, hazard) >
                soulLandingClearance(u.root.position, hazard) + 0.5
        ) {
            u.birthOrigin.copy(u.root.position);
            u.emergenceTarget.copy(target);
            u.emergenceDurationMs = Math.round(
                clamp((1000 * distance) / SOUL_AI.emergeSpeed, 150, SOUL_AI.correctionMaxMs),
            );
            u.emergence = time.start(u.emergenceDurationMs);
            return true;
        }
    }
    return false;
}

export function createArcherEmergence(context) {
    const { clampArena, chooseSoulLanding, planarDistance, toward, clamp, setFlip } = context;
    function beginEmergence(u, kind, direction = null) {
        u.emergenceKind = kind;
        u.emergenceDirection.copy(direction || u.lastMove).normalize();
        u.birthOrigin.copy(u.root.position);
        u.emergenceCorrected = false;
        if (u.isUserSoul) {
            clampArena(u.birthOrigin);
            u.birthOrigin.y = 0;
            u.root.position.copy(u.birthOrigin);
            u.emergenceTarget.copy(chooseSoulLanding(u, u.birthOrigin, direction));
            const travel = planarDistance(u.birthOrigin, u.emergenceTarget);
            u.emergenceDurationMs = Math.round(
                clamp(
                    (1000 * travel) / SOUL_AI.emergeSpeed,
                    SOUL_AI.emergeMinMs,
                    SOUL_AI.emergeMaxMs,
                ),
            );
            const flight = toward(u.birthOrigin, u.emergenceTarget);
            if (flight.lengthSq() > 0.0001) {
                u.emergenceDirection.copy(flight.normalize());
                u.root.rotation.y = fixedMath.atan2(flight.x, flight.z);
            }
        } else {
            u.emergenceDurationMs = DUNGEON.reviveVisualMs;
        }
        u.emergence = time.start(u.emergenceDurationMs);
        u.rig.scale.setScalar(0.32);
        u.rig.position.set(0, 0.1, 0);
        u.rig.rotation.set(0, 0, 0);
    }

    function advanceEmergence(u) {
        if (!u.emergence) return;
        u.emergence = time.advance(u.emergence);
        const t = clamp(
            time.elapsedMs(u.emergence, u.emergenceDurationMs) / u.emergenceDurationMs,
            0,
            1,
        );
        const pulse = fixedMath.sin(Math.PI * t);
        u.rig.scale.setScalar(
            u.isUserSoul && u.emergenceCorrected ? 1 + 0.1 * pulse : 0.32 + 0.68 * t + 0.2 * pulse,
        );
        if (u.isUserSoul) {
            arcSoul(u, t, pulse, planarDistance, clamp);
            if (!time.done(u.emergence)) return;
            u.root.position.copy(u.emergenceTarget);
            u.root.position.y = 0;
            if (correctLanding(context, u)) return;
        } else {
            // Player visual only: existing revive control/hit rules remain unchanged.
            u.rig.position.y = 0.55 * pulse;
            if (!time.done(u.emergence)) return;
        }
        u.rig.scale.setScalar(1);
        u.emergenceKind = null;
        setFlip(u, 0);
        if (u.isUserSoul) {
            u.root.position.y = 0;
            u.impactProtection = 0;
            // Count only active combat time, including after a corrected landing or rescue.
            u.soulRemaining = time.start(u.participant.profile.soulDurationMs);
        }
    }

    return { beginEmergence, advanceEmergence };
}
