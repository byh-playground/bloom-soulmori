import { BOSS_DEPTH } from '../dungeon/simulation/route.js';
import { SHOT } from './simulation/archer-specialties.js';
import * as THREE from '../vendor/three/three.module.js';

// Damage owns the boss mutation; visuals and rewards are explicit downstream effects.
export class RaidBossDamage {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    static amount(damage, boosted, volley) {
        if (volley) return boosted ? volley.resonanceBoosted : damage;
        return Math.round(damage * (boosted ? 1.35 : 1));
    }
    hit(dmg, hitPos, attacker, isScatter = false, shot = SHOT.normal, volley = null) {
        const { boss, raid, charge, readPlayer, hitEffects, staggerFraction, finishBoss } =
            this.#ports;
        if (raid.status !== 'playing' || boss.hp <= 0) return;
        const exposed = charge && boss.action?.kind === 'LEAP' && boss.action.phase === 'RECOVER';
        const boosted = boss.state === 'DOWN' || exposed;
        const damage = RaidBossDamage.amount(dmg, boosted, volley);
        if (damage <= 0) return;
        const dealt = Math.min(boss.hp, damage);
        boss.loseHealth(damage);
        attacker.participant.contribute(dealt);
        const player = readPlayer();
        const localHit = attacker === player;
        const impact = hitEffects.playSound(attacker, localHit, player.id, shot, volley);
        boss.registerImpact(damage, staggerFraction, isScatter, attacker.isPlayer);
        hitEffects.breakArmor();
        if (boss.enterPhaseTwo()) {
            hitEffects.showPhaseChange();
        }
        hitEffects.showImpact(
            hitPos,
            attacker,
            localHit,
            player.id,
            isScatter,
            shot,
            volley,
            impact,
            dealt,
        );
        if (boss.hp === 0) finishBoss();
    }
}
export class RaidBossDefeat {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    finish() {
        const {
            boss,
            raid,
            telegraph,
            triggerShake,
            spawnShockwaveRing,
            spawnDebris,
            online,
            spawnComicText,
            bossName,
            fieldLoot,
            constrainLoot,
            readSimTick,
            lootTicks,
            finishRaid,
        } = this.#ports;
        boss.die();
        telegraph.visible = false;
        triggerShake(1.1);
        spawnShockwaveRing(boss.root.position, 10, 0xfbbf24);
        spawnDebris(boss.root.position.clone().add(new THREE.Vector3(0, 3, 0)), 0xfbbf24, 42, 15);
        if (!online) {
            spawnComicText(
                boss.root.position.clone().add(new THREE.Vector3(0, 4, 0)),
                bossName + ' 토벌!',
                '#fde047',
                '28px',
            );
        }
        if (fieldLoot) {
            const killTick = readSimTick();
            fieldLoot.boss(BOSS_DEPTH, constrainLoot(boss.root.position.clone()), killTick);
            raid.grantLootUntil(killTick + lootTicks);
        } else finishRaid('cleared');
    }
}
