import { SHOT, ArcherSpecialties } from './simulation/archer-specialties.js';
import { ResonanceRules } from './simulation/resonance.js';
import { RaidLoadout } from '../progression/model.js';

export class ArrowImpactResolver {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    #resolveDungeonArrow(
        { dungeon, campaignRng, archerImpact, hitDungeonMob, projectiles, burstDungeonSeed },
        ar,
    ) {
        const target = dungeon.nearest(ar.end, ar.isScatter ? 2.75 : 2.25);
        if (!target) return;
        const { crit, critMult, steal, power } = ar.shooter.participant.profile;
        const strong = ResonanceRules.isResonance(ar.shot) || ar.shot !== SHOT.normal;
        const critical =
            !ResonanceRules.isResonance(ar.shot) &&
            crit > 0 &&
            campaignRng.nextInt(1000) < Math.round(crit * 1000);
        const tint = archerImpact[ResonanceRules.arrowFamily(ar)]?.color ?? 0x7dd3fc;
        const dealt = hitDungeonMob(
            target,
            ar.damage * (critical ? critMult : 1),
            ar.shooter,
            tint,
            strong || critical,
        );
        if (!dealt) return;
        projectiles.creditResonance(ar);
        if (ar.shooter.isPlayer && ar.shooter.hp > 0 && steal > 0) ar.shooter.heal(dealt * steal);
        if (target.hp && target.seed && target.seed.attackerId !== ar.shooter.id) {
            const mark = dungeon.takeSeed(target);
            burstDungeonSeed(target, mark);
        }
        if (target.hp && ar.shot === SHOT.seed)
            dungeon.markSeed(
                target,
                ar.shooter.id,
                power * ar.shooter.specialty.seedPower,
                ar.shooter.specialty.seedMs / 1000,
            );
    }

    static #withinBossReach({ boss, combat, nearestBody, planarDistance }, pos) {
        return boss.hp > 0 && planarDistance(pos, nearestBody(pos)) <= combat.bossRadius + 1.05;
    }

    #applyResonanceMark(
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

    #resolveResonanceArrow(context, ar) {
        const { boss, damageBoss, units, planarDistance, nearestBody, combat } = context;
        const pos = ar.end;
        if (boss.hp <= 0 || planarDistance(pos, nearestBody(pos)) > combat.bossRadius + 1.05)
            return;
        const before = boss.hp;
        const family = ResonanceRules.arrowFamily(ar);
        damageBoss(ar.damage, pos, ar.shooter, ar.isScatter, ar.shot, ar);
        const { steal } = ar.shooter.participant.profile;
        if (steal > 0) {
            const caster = ar.shooter.isPlayer
                ? ar.shooter
                : units.find((unit) => unit.id === ar.shooter.ownerId);
            if (caster?.hp > 0) caster.heal((before - boss.hp) * steal);
        }
        this.#applyResonanceMark(context, ar, pos, family);
    }

    #applyBasicMark(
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
                ar.shooter.markSeed(seedMs, profile.power * seedPower);
                if (preview || ar.shooter === player)
                    spawnComicText(pos, '씨앗 부착', '#d9f99d', '15px');
            }
        }
    }

    #resolveBasicArrow(context, ar) {
        const {
            boss,
            campaignRng,
            tierCombat,
            damageBoss,
            projectiles,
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
        if (damage > 0) projectiles.creditResonance(ar);
        damageBoss(damage, pos, ar.shooter, ar.isScatter, ar.shot);
        if (ar.shooter.isPlayer && ar.shooter.hp > 0 && profile.steal > 0) {
            ar.shooter.heal((before - boss.hp) * profile.steal);
        }
        this.#applyBasicMark(context, ar, pos, profile);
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

    resolve(ar) {
        const context = this.#ports;
        if (context.dungeon?.active) return this.#resolveDungeonArrow(context, ar);
        if (ResonanceRules.isResonance(ar.shot)) return this.#resolveResonanceArrow(context, ar);
        if (ArrowImpactResolver.#withinBossReach(context, ar.end))
            return this.#resolveBasicArrow(context, ar);
        if (ar.shooter.isPlayer) context.spawnDebris(ar.end, 0x86efac, 2, 3);
    }
}
