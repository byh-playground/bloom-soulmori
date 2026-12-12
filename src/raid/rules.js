import { BASE } from '../progression/model.js';
import { tickTime } from '../vendor/gamekit/deterministic.js';
import { RAID_COMBAT_TPS, RAID_LIMIT_MS } from './network-settings.js';
import { bossForTier } from './boss-roster.js';

const RUNTIME = Object.freeze({ tickRate: RAID_COMBAT_TPS, maxCatchupSteps: 5, inputSize: 3 });
const time = tickTime({ tickRate: RUNTIME.tickRate });
const DT = time.stepMs / 1000;

const PLAYER_BASE_SPEED = 9.0;

const createBaseRules = () =>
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
    const rules = createBaseRules();
    const p = rules.bossPatterns;
    if (form === 'bear') {
        p.SLAM.name = '앞발 내려찍기';
        p.SWEEP.name = '양발 휩쓸기';
        p.SPIN.name = '회전 할퀴기';
        p.LEAP.name = '바위곰 도약';
        p.BOLT.name = '호박석 던지기';
        return rules;
    }
    // Share the bear's timing and reach. Keep the original damage and knockback
    // for each attack; hitUnit applies the equipment and dungeon multipliers.
    if (form === 'boar' || form === 'twins') {
        const twins = form === 'twins';
        p.LEAP.name = twins ? '교차 돌진' : '돌뿔 돌진';
        // Stagger the starts inside the same total active window.
        Object.assign(p.LEAP, {
            delayMs: twins ? 120 : 0,
            damage: twins ? 68 : 78,
            knockback: 17,
            lift: 6,
            depth: 4,
        });
        p.SLAM.damage = 56;
        p.SWEEP.damage = 62;
        p.SLAM.name = '앞발 구르기';
        p.SWEEP.name = '엄니 휘두르기';
        return Object.freeze({ ...rules, leapReach: 22 });
    }
    if (form === 'toad' || form === 'storm') {
        // One continuous travelling front replaces the spinning arms.
        p.SPIN.name = form === 'toad' ? '종소리 파동' : '폭풍 파동';
        Object.assign(p.SPIN, { radius: 24, damage: 56, knockback: 12, lift: 5 });
        p.SPIN.turns = 1;
        p.SPIN.wave = true;
    }
    if (form === 'toad') {
        p.LEAP.damage = 70;
        p.SLAM.damage = 62;
        p.BOLT.damage = 54;
        p.LEAP.name = '두꺼비 도약';
        p.SLAM.name = '청동 종 내려찍기';
        p.BOLT.name = '물방울 폭탄';
    } else {
        if (form === 'storm') {
            p.SLAM.name = '뇌전 내려찍기';
            p.SLAM.damage = 65;
        }
        p.LEAP.damage = 72;
        p.BOLT.damage = 58;
        // The previous lightning already travelled faster than the bear's throw.
        p.BOLT.activeMs = 340;
        p.SWEEP.damage = 62;
        p.LEAP.name = form === 'wyvern' ? '비룡 급강하' : '뇌전 강하';
        p.BOLT.name = '벼락 강타';
        p.SWEEP.name = form === 'wyvern' ? '날개 휩쓸기' : '폭풍 휩쓸기';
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
    raidLimitMs: RAID_LIMIT_MS,
    rescueRadius: 3.5,
    rescueMs: 2000,
    rescueDecayMs: 20000, // No helpers: lose five percentage points per second.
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
