import { BASE } from '../progression/model.js';
import { tickTime } from '../vendor/gamekit/deterministic.js';

const RUNTIME = Object.freeze({ tickRate: 60, maxCatchupSteps: 5, inputSize: 3 });
const time = tickTime({ tickRate: RUNTIME.tickRate });
const DT = time.stepMs / 1000;

const PLAYER_BASE_SPEED = 9.0;

const createCombatRules = (launchProfile) =>
    Object.freeze({
        bossRadius: 2.65,
        arenaEdge: 19.8,
        // Boss body stays within the arena, but aim points are not clamped to its body boundary.
        bossEdge: 19.8 - 2.65,
        bowRange: BASE.range,
        attackIntervalMs: Math.round(1000 / launchProfile.rate),
        scatterEvery: 5,
        scatterCount: launchProfile.scatter,
        scatterSpreadRad: 0.72,
        bossMoveSpeed: PLAYER_BASE_SPEED * 1.15,
        bossIdleDelayMs: 40,
        bossPhase2IdleDelayMs: 0,
        rangedMinDistance: 10,
        rangedCooldownMs: 2600,
        leapReach: 12,
        sweepHalfAngleRad: 0.22, // Shared angular hit and wind visualization.
        dash: {
            durationMs: BASE.dashMs,
            cooldownMs: launchProfile.dashCooldown,
            speed: launchProfile.dashDistance / (BASE.dashMs / 1000),
            height: 1.4,
        },
        impact: { gravity: 25, recoveryMs: 145, protectionMs: 850 },
        stagger: { fraction: 0.14, downMs: 1600, cooldownMs: 3600 },
        bossPatterns: {
            SLAM: {
                name: '천공 내려찍기',
                windupMs: 310,
                activeMs: 90,
                recoveryMs: 220,
                radius: 6.5,
                damage: 80,
                knockback: 18,
                lift: 9.2,
            },
            SWEEP: {
                name: '강풍 휩쓸기',
                windupMs: 360,
                activeMs: 420,
                recoveryMs: 240,
                radius: 12,
                damage: 80,
                knockback: 20,
                lift: 9.6,
                turns: 1,
            },
            SPIN: {
                name: '회오리 돌풍',
                windupMs: 380,
                activeMs: 1100,
                recoveryMs: 280,
                radius: 13,
                damage: 80,
                knockback: 21,
                lift: 10.4,
                turns: 2,
            },
            LEAP: {
                name: '거수 도약 강타',
                windupMs: 350,
                activeMs: 460,
                recoveryMs: 260,
                radius: 9.5,
                damage: 80,
                knockback: 21,
                lift: 11.0,
            },
            BOLT: {
                name: '천공 낙뢰탄',
                windupMs: 650,
                activeMs: 550,
                recoveryMs: 260,
                radius: 12,
                damage: 80,
                knockback: 16,
                lift: 8.5,
            },
        },
    });

// One dungeon attempt. Lives count additional body revivals, not the initial life.
const DUNGEON = Object.freeze({
    maxRevives: 5,
    reviveMs: 800,
    soulHp: 1,
    soulEmergeMs: 420,
    reviveVisualMs: 300,
    resultDelayMs: 800,
});
// Soul tactics are a gameplay profile, not a change to the weapon or rendering.
const SOUL_AI = Object.freeze({
    rangeMinRatio: 0.7,
    rangeMaxRatio: 0.9,
    rangeTargetMinRatio: 0.74,
    rangeTargetMaxRatio: 0.86,
    landingMargin: 0.85,
    landingMinTravel: 1.6,
    landingSpacing: 2.2,
    landingRings: [2, 4, 6, 8, 10, 12, 15, 18],
    landingAngles: 24,
    emergeMinMs: DUNGEON.soulEmergeMs,
    emergeMaxMs: 780,
    emergeSpeed: 18,
    correctionMaxMs: 320,
    correctionMaxDistance: 5.5,
    spacing: 2.5,
    reactionMs: 120,
    reactionSpreadMs: 100,
    dangerMargin: 0.65,
    steerLookAheadSec: 0.45,
    orbitStrength: 0.32,
});

export { createCombatRules, DUNGEON, SOUL_AI, RUNTIME, time, DT };
