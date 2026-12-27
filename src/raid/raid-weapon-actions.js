import { integerText } from '../ui/numbers.js';
import { time } from './simulation/rules.js';
import * as THREE from '../vendor/three/three.module.js';
import { RaidLoadout } from '../progression/model.js';
import { consumeSeed } from './raid-mount-shared.js';

export function createBowTargeting({
    dungeon,
    boss,
    planarDistance,
    nearestBody,
    bowVolley,
    clock,
}) {
    function findBowTarget(u) {
        if (dungeon?.active) return dungeon.nearest(u.root.position, u.attackRange);
        return boss.hp > 0 &&
            planarDistance(u.root.position, nearestBody(u.root.position)) <= u.attackRange
            ? boss
            : null;
    }

    function fireBowVolley(unit, target) {
        const mob = dungeon?.active && target;
        const aim = mob
            ? mob.root.position.clone().addScaledVector(mob.velocity, 0.34)
            : nearestBody(unit.root.position);
        bowVolley.fire(unit, aim, Boolean(mob), clock.simTick);
    }

    return { findBowTarget, fireBowVolley };
}

export function createBossSeeds({
    boss,
    raid,
    armor,
    preview,
    spawnDebris,
    spawnComicText,
    damageBoss,
    players,
}) {
    function burstSeed(owner, pos) {
        const raw = consumeSeed(owner);
        if (!raw || boss.hp <= 0 || raid.status !== 'playing') return;
        const { pen, penRatio } = owner.participant.profile;
        const damage = RaidLoadout.mitigatedDamage(raw, armor, 0, pen, penRatio);
        if (preview) spawnDebris(pos, 0xa3e635, 6, 4);
        if (preview) {
            const label = pos.clone().add(new THREE.Vector3(0, 2, 0));
            spawnComicText(label, '씨앗 폭발!', '#d9f99d', '16px');
        }
        damageBoss(damage, pos, owner, false, 'seedBurst');
    }

    function advanceSeeds() {
        for (const owner of players.values()) {
            if (raid.status !== 'playing') return;
            if (owner.seedDamage <= 0) continue;
            owner.seedClock = time.advance(owner.seedClock);
            if (time.done(owner.seedClock))
                burstSeed(owner, boss.root.position.clone().add(new THREE.Vector3(0, 2, 0)));
        }
    }

    return { burstSeed, advanceSeeds };
}

export function createDungeonHits({
    dungeon,
    fieldLoot,
    clock,
    players,
    spawnDebris,
    spawnComicText,
    readPlayer,
    cue,
    units,
}) {
    function hitDungeonMob(target, amount, attacker, tint, strong = false) {
        const dealt = dungeon.damage(target, amount);
        if (!dealt) return 0;
        if (!target.hp && fieldLoot) {
            fieldLoot.mob(dungeon.depth, target.id, target.root.position, clock.simTick);
            if (dungeon.depth === 1 && !dungeon.remaining)
                fieldLoot.finishFirstRoom(
                    [...players.values()],
                    target.root.position,
                    clock.simTick,
                );
        }
        const pos = target.root.position.clone().add(new THREE.Vector3(0, 0.4, 0));
        spawnDebris(pos, tint, target.hp ? 3 : 8, target.hp ? 3 : 5);
        const pop = spawnComicText(
            pos,
            integerText(dealt),
            '#fff3d4',
            strong ? '16px' : '14px',
            'volley-hit-pop',
            attacker && { start: attacker.root.position, end: pos },
        );
        pop?.classList.add('boss-hit-pop');
        const player = readPlayer();
        if (attacker === player || attacker?.ownerId === player.id)
            cue(strong ? 'heavyHit' : 'hit');
        if (!dungeon.remaining) cue('soulRecover');
        return dealt;
    }

    function burstDungeonSeed(target, mark) {
        const attacker = units.find((u) => u.id === mark.attackerId);
        if (attacker) hitDungeonMob(target, mark.amount, attacker, 0xa3e635, true);
    }

    return {
        hitDungeonMob,
        burstDungeonSeed,
        hitDungeonTrap: (target, damage) => hitDungeonMob(target, damage, null, 0xffac64, true),
    };
}
