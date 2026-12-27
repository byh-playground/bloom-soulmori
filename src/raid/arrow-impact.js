import { SHOT, ArcherSpecialties } from './simulation/archer-specialties.js';
import { arrowFamily, isResonance, creditResonance } from './simulation/resonance.js';
import { time } from './simulation/rules.js';
import { RaidLoadout } from '../progression/model.js';

function resolveDungeonArrow(
    { dungeon, campaignRng, archerImpact, hitDungeonMob, arrows, burstDungeonSeed },
    ar,
) {
    const target = dungeon.nearest(ar.end, ar.isScatter ? 2.75 : 2.25);
    if (!target) return;
    const { crit, critMult, steal, power } = ar.shooter.participant.profile;
    const strong = isResonance(ar.shot) || ar.shot !== SHOT.normal;
    const critical =
        !isResonance(ar.shot) && crit > 0 && campaignRng.nextInt(1000) < Math.round(crit * 1000);
    const tint = archerImpact[arrowFamily(ar)]?.color ?? 0x7dd3fc;
    const dealt = hitDungeonMob(
        target,
        ar.damage * (critical ? critMult : 1),
        ar.shooter,
        tint,
        strong || critical,
    );
    if (!dealt) return;
    creditResonance(ar, arrows);
    if (ar.shooter.isPlayer && ar.shooter.hp > 0 && steal > 0)
        ar.shooter.hp = Math.min(ar.shooter.maxHp, ar.shooter.hp + dealt * steal);
    if (target.hp && target.seed && target.seed.attackerId !== ar.shooter.id) {
        const mark = target.seed;
        target.seed = null;
        burstDungeonSeed(target, mark);
    }
    if (target.hp && ar.shot === SHOT.seed)
        target.seed = {
            attackerId: ar.shooter.id,
            amount: power * ar.shooter.specialty.seedPower,
            time: ar.shooter.specialty.seedMs / 1000,
        };
}

function withinBossReach({ boss, combat, nearestBody, planarDistance }, pos) {
    return boss.hp > 0 && planarDistance(pos, nearestBody(pos)) <= combat.bossRadius + 1.05;
}

function applyResonanceMark(
    {
        boss,
        players,
        readPlayer,
        spawnDebris,
        spawnShockwaveRing,
        isReplaying,
        stuckArrows,
        burstSeed,
    },
    ar,
    pos,
    family,
) {
    const player = readPlayer();
    // The cast's main arrow owns the ally-seed proc; the split cannot multiply it.
    if (ar.shot === SHOT.resonance) {
        if (boss.hp > 0) {
            const marked = ArcherSpecialties.seedForHit(players, ar.shooter);
            if (marked) burstSeed(marked, pos);
            if (family === SHOT.seed && ar.shooter === player) {
                spawnDebris(pos, 0xc9f879, 9, 7);
                spawnShockwaveRing(pos, 2.7, 0xb2ec68);
            }
        }
    } else if (!isReplaying() && family === SHOT.seed && ar.shooter.ownerId === player.id) {
        stuckArrows.attach(pos, ar.group.rotation, false, true);
    }
}

function resolveResonanceArrow(context, ar) {
    const { boss, damageBoss, units, planarDistance, nearestBody, combat } = context;
    const pos = ar.end;
    if (boss.hp <= 0 || planarDistance(pos, nearestBody(pos)) > combat.bossRadius + 1.05) return;
    const before = boss.hp;
    const family = arrowFamily(ar);
    damageBoss(ar.damage, pos, ar.shooter, ar.isScatter, ar.shot, ar);
    const { steal } = ar.shooter.participant.profile;
    if (steal > 0) {
        const caster = ar.shooter.isPlayer
            ? ar.shooter
            : units.find((unit) => unit.id === ar.shooter.ownerId);
        if (caster?.hp > 0)
            caster.hp = Math.min(caster.maxHp, caster.hp + (before - boss.hp) * steal);
    }
    applyResonanceMark(context, ar, pos, family);
}

function applyBasicMark(
    { boss, players, burstSeed, preview, readPlayer, spawnComicText },
    ar,
    pos,
    profile,
) {
    const player = readPlayer();
    if (boss.hp > 0) {
        const marked = ArcherSpecialties.seedForHit(players, ar.shooter);
        if (marked) burstSeed(marked, pos);
        if (ar.shot === SHOT.seed && boss.hp > 0) {
            const { seedMs, seedPower } = ar.shooter.specialty;
            ar.shooter.seedClock = time.start(seedMs);
            ar.shooter.seedDamage = profile.power * seedPower;
            if (preview || ar.shooter === player)
                spawnComicText(pos, '씨앗 부착', '#d9f99d', '15px');
        }
    }
}

function resolveBasicArrow(context, ar) {
    const {
        boss,
        campaignRng,
        tierCombat,
        damageBoss,
        arrows,
        preview,
        readPlayer,
        spawnComicText,
        creature,
        isReplaying,
        stuckArrows,
    } = context;
    const player = readPlayer();
    const profile = ar.shooter.participant.profile;
    const pos = ar.end;
    const critical =
        profile.crit > 0 && campaignRng.nextInt(1000) < Math.round(profile.crit * 1000);
    const before = boss.hp;
    const raw = ar.damage * (critical ? profile.critMult : 1);
    const damage = RaidLoadout.mitigatedDamage(
        raw,
        tierCombat.armor,
        0,
        profile.pen,
        profile.penRatio,
    );
    if (damage > 0) creditResonance(ar, arrows);
    damageBoss(damage, pos, ar.shooter, ar.isScatter, ar.shot);
    if (ar.shooter.isPlayer && ar.shooter.hp > 0 && profile.steal > 0) {
        ar.shooter.hp = Math.min(
            ar.shooter.maxHp,
            ar.shooter.hp + (before - boss.hp) * profile.steal,
        );
    }
    applyBasicMark(context, ar, pos, profile);
    if (critical && ar.shooter.isPlayer)
        spawnComicText(
            pos,
            '치명타!',
            '#fde047',
            '16px',
            preview || ar.shooter === player ? '' : 'ally-hit-pop',
        );
    if (!creature && !isReplaying()) stuckArrows.attach(pos, ar.group.rotation, ar.isScatter);
}

export function createArrowImpact(context) {
    return function resolveArrowImpact(ar) {
        if (context.dungeon?.active) return resolveDungeonArrow(context, ar);
        if (isResonance(ar.shot)) return resolveResonanceArrow(context, ar);
        if (withinBossReach(context, ar.end)) return resolveBasicArrow(context, ar);
        if (ar.shooter.isPlayer) context.spawnDebris(ar.end, 0x86efac, 2, 3);
    };
}
