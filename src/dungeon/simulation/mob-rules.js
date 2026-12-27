import { ROOM_EDGE } from './route.js';
import { time, RaidCombatRules } from '../../raid/simulation/rules.js';

// Derive cadence and reach from the existing bosses, not a separate difficulty clock.
const bear = RaidCombatRules.createCombatRules(1);
const charge = RaidCombatRules.createCombatRules(2);
const { SLAM, SWEEP, LEAP, BOLT, SPIN } = bear.bossPatterns;
class MobRosterRules {
    static midpoint({ min, max }) {
        return (min + max) / 2;
    }
    static tickSeconds(ms) {
        return (time.ceilTicks(ms) * time.stepMs) / 1000;
    }
    static pattern({ windupMs, recoveryMs, damage }, tellMs, radius, damageScale) {
        return {
            tell: MobRosterRules.tickSeconds(tellMs ?? MobRosterRules.midpoint(windupMs)),
            recover: MobRosterRules.tickSeconds(recoveryMs),
            radius,
            damage: Math.round(damage * damageScale),
        };
    }
}

const ROSTER = Object.freeze({
    boar: {
        ...MobRosterRules.pattern(
            SLAM,
            SLAM.windupMs.min,
            MobRosterRules.midpoint(SLAM.radius) * 0.7,
            0.35,
        ),
        bodyRadius: 0.95,
        hp: 59,
        speed: bear.bossMoveSpeed,
        range: MobRosterRules.midpoint(SLAM.radius) * 0.6,
    },
    mushroom: {
        ...MobRosterRules.pattern(BOLT, BOLT.windupMs.min * 0.75, 0.94, 0.3),
        bodyRadius: 0.85,
        hp: 52,
        speed: 0,
        range: bear.bowRange * 1.1,
        boltSpeed: (14 / (MobRosterRules.midpoint(BOLT.activeMs) / 1000)) * 1.15,
    },
    beetle: {
        ...MobRosterRules.pattern(charge.bossPatterns.LEAP, LEAP.windupMs.min, 1.55, 0.4),
        bodyRadius: 0.95,
        hp: 72,
        speed: bear.bossMoveSpeed * 0.65,
        range: charge.leapReach * 0.5,
        rushTime: MobRosterRules.tickSeconds(MobRosterRules.midpoint(LEAP.activeMs)),
        rushSpeed: (charge.leapReach / (MobRosterRules.midpoint(LEAP.activeMs) / 1000)) * 0.65,
    },
    root: {
        ...MobRosterRules.pattern(SWEEP, null, MobRosterRules.midpoint(SWEEP.radius) * 0.5, 0.4),
        bodyRadius: 0.85,
        hp: 64,
        speed: bear.bossMoveSpeed * 0.8,
        range: MobRosterRules.midpoint(SWEEP.radius) * 0.4,
    },
    lantern: {
        ...MobRosterRules.pattern(SPIN, null, MobRosterRules.midpoint(SPIN.radius) * 0.6, 0.35),
        bodyRadius: 0.65,
        hp: 55,
        speed: bear.bossMoveSpeed * 0.65,
        range: MobRosterRules.midpoint(SPIN.radius) * 0.45,
    },
});
const BETWEEN_CASTS = MobRosterRules.tickSeconds(SLAM.recoveryMs);
const WALL_MARGIN = 1;
const MOB_EDGE = ROOM_EDGE - WALL_MARGIN;
const ENTRY_SECONDS = MobRosterRules.tickSeconds(500);
const MOB_GROUND = 0.27;

export { ROSTER, BETWEEN_CASTS, WALL_MARGIN, MOB_EDGE, ENTRY_SECONDS, MOB_GROUND };
