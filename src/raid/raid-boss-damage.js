import { BOSS_DEPTH } from '../dungeon/simulation/route.js';
import { SHOT } from './simulation/archer-specialties.js';
import { time } from './simulation/rules.js';
import * as THREE from '../vendor/three/three.module.js';
import { resolveBossDamage } from './raid-mount-shared.js';

// Damage owns the boss mutation; visuals and rewards are explicit downstream effects.
export function createBossDamage({
    boss,
    raid,
    charge,
    readPlayer,
    hitEffects,
    staggerFraction,
    finishBoss,
}) {
    function damageBoss(
        dmg,
        hitPos,
        attacker,
        isScatter = false,
        shot = SHOT.normal,
        volley = null,
    ) {
        if (raid.status !== 'playing' || boss.hp <= 0) return;
        const exposed = charge && boss.action?.kind === 'LEAP' && boss.action.phase === 'RECOVER';
        const boosted = boss.state === 'DOWN' || exposed;
        const damage = resolveBossDamage(dmg, boosted, volley);
        if (damage <= 0) return;
        const dealt = Math.min(boss.hp, damage);
        boss.hp = Math.max(0, boss.hp - damage);
        attacker.participant.contribute(dealt);
        const player = readPlayer();
        const localHit = attacker === player;
        const impact = hitEffects.playSound(attacker, localHit, player.id, shot, volley);
        if (boss.state !== 'DOWN') {
            boss.staggerDamage = Math.min(
                boss.maxHp * staggerFraction,
                boss.staggerDamage + damage * (isScatter ? 1.25 : 0.85),
            );
        }
        if (attacker.isPlayer && isScatter && boss.hitReaction <= 0)
            boss.hitReaction = time.start(40);

        hitEffects.breakArmor();
        if (!boss.phase2 && boss.hp <= boss.maxHp * 0.55 && boss.hp > 0) {
            boss.phase2 = true;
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

    return damageBoss;
}

export function createBossFinish({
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
}) {
    function finishBoss() {
        boss.state = 'DEAD';
        boss.action = null;
        boss.stateTimer = 0;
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
            raid.lootUntil = killTick + lootTicks;
        } else finishRaid('cleared');
    }

    return finishBoss;
}
