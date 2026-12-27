import { RaidNumbers } from '../ui/numbers.js';
import * as THREE from '../vendor/three/three.module.js';
import { RaidLoadout } from '../progression/model.js';

export class BowTargeting {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    findBowTarget(u) {
        const { dungeon, boss, planarDistance, nearestBody } = this.#ports;
        if (dungeon?.active) return dungeon.nearest(u.root.position, u.attackRange);
        return boss.hp > 0 &&
            planarDistance(u.root.position, nearestBody(u.root.position)) <= u.attackRange
            ? boss
            : null;
    }

    fireBowVolley(unit, target) {
        const { dungeon, nearestBody, bowVolley, clock } = this.#ports;
        const mob = dungeon?.active && target;
        const aim = mob
            ? mob.root.position.clone().addScaledVector(mob.velocity, 0.34)
            : nearestBody(unit.root.position);
        bowVolley.fire(unit, aim, Boolean(mob), clock.simTick);
    }
}

export class BossSeeds {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    burstSeed(owner, pos) {
        const { boss, raid, armor, preview, spawnDebris, spawnComicText, damageBoss } = this.#ports;
        const raw = owner.consumeSeed();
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

    advanceSeeds() {
        const { players, raid, boss } = this.#ports;
        for (const owner of players.values()) {
            if (raid.status !== 'playing') return;
            if (owner.seedDamage <= 0) continue;
            if (owner.advanceSeedClock())
                this.burstSeed(owner, boss.root.position.clone().add(new THREE.Vector3(0, 2, 0)));
        }
    }
}

export class DungeonHits {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    hitDungeonMob(target, amount, attacker, tint, strong = false) {
        const { dungeon, fieldLoot, clock, players, spawnDebris, spawnComicText, readPlayer, cue } =
            this.#ports;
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
            RaidNumbers.integerText(dealt),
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

    burstDungeonSeed(target, mark) {
        const { units } = this.#ports;
        const attacker = units.find((u) => u.id === mark.attackerId);
        if (attacker) this.hitDungeonMob(target, mark.amount, attacker, 0xa3e635, true);
    }

    hitDungeonTrap(target, damage) {
        return this.hitDungeonMob(target, damage, null, 0xffac64, true);
    }
}
