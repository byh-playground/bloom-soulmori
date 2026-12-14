import { ROOM_EDGE } from './route.js';
import { createCombatRules, time } from '../../raid/simulation/rules.js';

// Derive cadence and reach from the existing bosses, not a separate difficulty clock.
const bear = createCombatRules(1);
const charge = createCombatRules(2);
const { SLAM, SWEEP, LEAP, BOLT, SPIN } = bear.bossPatterns;
const midpoint = ({ min, max }) => (min + max) / 2;
const tickSeconds = (ms) => (time.ceilTicks(ms) * time.stepMs) / 1000;
const pattern = ({ windupMs, recoveryMs, damage }, tellMs, radius, damageScale) => ({
    tell: tickSeconds(tellMs ?? midpoint(windupMs)),
    recover: tickSeconds(recoveryMs),
    radius,
    damage: Math.round(damage * damageScale),
});
const ROSTER = Object.freeze({
    boar: {
        ...pattern(SLAM, SLAM.windupMs.min, midpoint(SLAM.radius) * 0.7, 0.35),
        bodyRadius: 0.95,
        hp: 59,
        speed: bear.bossMoveSpeed,
        range: midpoint(SLAM.radius) * 0.6,
    },
    mushroom: {
        ...pattern(BOLT, BOLT.windupMs.min * 0.75, 0.94, 0.3),
        bodyRadius: 0.85,
        hp: 52,
        speed: 0,
        range: bear.bowRange * 1.1,
        boltSpeed: (14 / (midpoint(BOLT.activeMs) / 1000)) * 1.15,
    },
    beetle: {
        ...pattern(charge.bossPatterns.LEAP, LEAP.windupMs.min, 1.55, 0.4),
        bodyRadius: 0.95,
        hp: 72,
        speed: bear.bossMoveSpeed * 0.65,
        range: charge.leapReach * 0.5,
        rushTime: tickSeconds(midpoint(LEAP.activeMs)),
        rushSpeed: (charge.leapReach / (midpoint(LEAP.activeMs) / 1000)) * 0.65,
    },
    root: {
        ...pattern(SWEEP, null, midpoint(SWEEP.radius) * 0.5, 0.4),
        bodyRadius: 0.85,
        hp: 64,
        speed: bear.bossMoveSpeed * 0.8,
        range: midpoint(SWEEP.radius) * 0.4,
    },
    lantern: {
        ...pattern(SPIN, null, midpoint(SPIN.radius) * 0.6, 0.35),
        bodyRadius: 0.65,
        hp: 55,
        speed: bear.bossMoveSpeed * 0.65,
        range: midpoint(SPIN.radius) * 0.45,
    },
});
const BETWEEN_CASTS = tickSeconds(SLAM.recoveryMs);
const WALL_MARGIN = 1;
const MOB_EDGE = ROOM_EDGE - WALL_MARGIN;
const ENTRY_SECONDS = tickSeconds(500);
const MOB_GROUND = 0.27;

export { ROSTER, BETWEEN_CASTS, WALL_MARGIN, MOB_EDGE, ENTRY_SECONDS, MOB_GROUND };
