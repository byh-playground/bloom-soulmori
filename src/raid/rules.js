import { BASE } from '../progression/model.js';
import { tickTime } from '../vendor/gamekit/deterministic.js';
import { RAID_COMBAT_TPS } from './network-settings.js';
import { bossForTier } from './boss-roster.js';

const RUNTIME = Object.freeze({ tickRate: RAID_COMBAT_TPS, maxCatchupSteps: 5, inputSize: 3 });
const time = tickTime({ tickRate: RUNTIME.tickRate });
const DT = time.stepMs / 1000;

const PLAYER_BASE_SPEED = 9.0;

const createGiantRules = () =>
    Object.freeze({
        bossRadius: 2.65,
        arenaEdge: 19.8,
        // Boss body stays within the arena, but aim points are not clamped to its body boundary.
        bossEdge: 19.8 - 2.65,
        bowRange: BASE.range,
        scatterEvery: 5,
        scatterSpreadRad: 0.72,
        bossMoveSpeed: PLAYER_BASE_SPEED * 1.15,
        bossIdleDelayMs: 40,
        bossPhase2IdleDelayMs: 0,
        rangedMinDistance: 10,
        rangedCooldownMs: 2600,
        leapReach: 12,
        sweepHalfAngleRad: 0.22, // Shared angular hit and wind visualization.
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

// These values precede tier scaling in hitUnit. Each encounter owns its pattern objects.
function createCombatRules(tier = 1) {
    const { form } = bossForTier(tier);
    const rules = createGiantRules();
    const p = rules.bossPatterns;
    if (form === 'bear') {
        p.SLAM.name = '앞발 내려찍기';
        p.SWEEP.name = '양발 휩쓸기';
        p.SPIN.name = '회전 할퀴기';
        p.LEAP.name = '바위곰 도약';
        p.BOLT.name = '호박석 던지기';
        return rules;
    }
    if (form === 'boar' || form === 'twins') {
        const twins = form === 'twins';
        Object.assign(p.LEAP, {
            name: twins ? '교차 돌진' : '돌뿔 돌진',
            windupMs: 900,
            activeMs: twins ? 980 : 620,
            delayMs: twins ? 360 : 0,
            recoveryMs: 1200,
            radius: 3,
            damage: twins ? 68 : 78,
            knockback: 17,
            lift: 6,
        });
        Object.assign(p.SLAM, {
            name: '앞발 구르기',
            windupMs: 650,
            activeMs: 140,
            recoveryMs: 520,
            radius: 4.5,
            damage: 56,
        });
        Object.assign(p.SWEEP, {
            name: '엄니 휘두르기',
            windupMs: 720,
            activeMs: 600,
            recoveryMs: 620,
            radius: 7,
            damage: 62,
        });
        return Object.freeze({ ...rules, leapReach: 22 });
    }
    if (form === 'toad' || form === 'storm') {
        Object.assign(p.SPIN, {
            name: form === 'toad' ? '종소리 파동' : '폭풍 파동',
            windupMs: 900,
            activeMs: 1450,
            recoveryMs: 850,
            radius: 20,
            turns: 1,
            damage: 56,
            knockback: 12,
            lift: 5,
        });
    }
    if (form === 'toad') {
        Object.assign(p.LEAP, {
            name: '두꺼비 도약',
            windupMs: 680,
            activeMs: 560,
            recoveryMs: 760,
            radius: 7.5,
            damage: 70,
        });
        Object.assign(p.SLAM, {
            name: '청동 종 내려찍기',
            windupMs: 730,
            activeMs: 140,
            recoveryMs: 560,
            radius: 5,
            damage: 62,
        });
        Object.assign(p.BOLT, {
            name: '물방울 폭탄',
            windupMs: 720,
            activeMs: 560,
            recoveryMs: 540,
            radius: 6.5,
            damage: 54,
        });
    }
    if (form === 'wyvern' || form === 'storm') {
        if (form === 'storm') {
            Object.assign(p.SLAM, {
                name: '뇌전 내려찍기',
                windupMs: 740,
                activeMs: 160,
                recoveryMs: 580,
                radius: 5,
                damage: 65,
            });
        }
        Object.assign(p.LEAP, {
            name: form === 'wyvern' ? '비룡 급강하' : '뇌전 강하',
            windupMs: 760,
            activeMs: 420,
            recoveryMs: 820,
            radius: 7,
            damage: 72,
        });
        Object.assign(p.BOLT, {
            name: '벼락 강타',
            windupMs: 760,
            activeMs: 340,
            recoveryMs: 520,
            radius: 6,
            damage: 58,
        });
        Object.assign(p.SWEEP, {
            name: form === 'wyvern' ? '날개 휩쓸기' : '폭풍 휩쓸기',
            windupMs: 700,
            activeMs: 640,
            recoveryMs: 620,
            radius: 9,
            damage: 62,
        });
    }
    return rules;
}

const createDashRules = (profile) =>
    Object.freeze({
        durationMs: BASE.dashMs,
        cooldownMs: profile.dashCooldown,
        speed: profile.dashDistance / (BASE.dashMs / 1000),
        height: 1.4,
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

export { createCombatRules, createDashRules, DUNGEON, SOUL_AI, RUNTIME, time, DT };
