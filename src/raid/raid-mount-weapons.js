import { createResonanceCast } from './resonance-cast.js';
import { createArrowImpact } from './arrow-impact.js';
import { createBowVolley } from './bow-volley.js';
import { integerText } from '../ui/numbers.js';
import { SHOT } from './archer-specialties.js';
import { time } from './rules.js';
import {
    RaidRenderPose,
    applyRaidRenderPose,
    captureRaidRenderPose,
} from './render-presentation.js';
import { createArrowPresentation } from './arrow-presentation.js';
import * as THREE from 'three';
import { ObjectPool } from '../vendor/gamekit/object-pool.js';
import { mitigatedDamage } from '../progression/model.js';
import { consumeSeed } from './raid-mount-shared.js';

// Owns projectile identity, casting and damage dispatch to the active world.
function findBowTarget(mountState, u) {
    if (mountState.dungeon.dungeon?.active)
        return mountState.dungeon.dungeon.nearest(u.root.position, u.attackRange);
    return mountState.encounter.boss.hp > 0 &&
        mountState.encounter.planarDistance(
            u.root.position,
            mountState.dungeon.nearestBody(u.root.position),
        ) <= u.attackRange
        ? mountState.encounter.boss
        : null;
}

function arrowProgress(mountState, arrow) {
    return mountState.encounter.clamp(arrow.age / arrow.flightTime, 0, 1);
}

function releaseArrow(mountState, arrow) {
    mountState.visual.actors.removeEffect(arrow);
    mountState.weapons.arrowGroups.release(arrow.group);
}

function spawnArrowProjectile(
    mountState,
    shooter,
    startPos,
    endPos,
    isScatter,
    damage,
    shot = SHOT.normal,
    delayMs = 0,
    chargeGroup = null,
) {
    const profile = shooter.participant.profile;
    const dist = mountState.encounter.planarDistance(startPos, endPos);
    const baseFlightTime = mountState.encounter.clamp(0.18 + dist * 0.026, 0.18, 0.62);
    const flightTime =
        profile.projectileSpeed > 0
            ? Math.max(0.12, dist / (dist / baseFlightTime + profile.projectileSpeed))
            : baseFlightTime;
    const arcHeight = mountState.encounter.clamp(
        0.65 + dist * 0.24 + (isScatter ? 0.25 : 0),
        0.7,
        5.2,
    );

    const group = mountState.weapons.arrowGroups.acquire();
    group.rotation.set(0, 0, 0);
    group.scale.setScalar(1);
    group.position.copy(startPos);
    group.visible = delayMs === 0;
    if (shot === SHOT.heavy || shot === SHOT.resonance) group.scale.set(1.55, 1.55, 1.35);

    const arrow = {
        shooter,
        group,
        order: mountState.weapons.arrowOrder++,
        start: startPos.clone(),
        end: endPos.clone(),
        age: -delayMs / 1000,
        flightTime: shot === SHOT.heavy ? flightTime * 0.74 : flightTime,
        arcHeight,
        isScatter,
        shot,
        damage,
        chargeGroup,
        resonanceBoosted: null,
    };
    // The instanced arrow batch reads local transforms. Its empty Group needs no scene traversal.
    mountState.visual.actors.addEffect(null, arrow, mountState.weapons.ArrowPose);
    mountState.visual.arrows.push(arrow);
    return arrow;
}

function fireBowVolley(mountState, unit, target) {
    const mob = mountState.dungeon.dungeon?.active && target;
    const aim = mob
        ? mob.root.position.clone().addScaledVector(mob.velocity, 0.34)
        : mountState.dungeon.nearestBody(unit.root.position);
    mountState.weapons.bowVolley.fire(unit, aim, Boolean(mob), mountState.population.clock.simTick);
}

function burstSeed(mountState, owner, pos) {
    const raw = consumeSeed(owner);
    if (!raw || mountState.encounter.boss.hp <= 0 || mountState.encounter.raid.status !== 'playing')
        return;
    const { pen, penRatio } = owner.participant.profile;
    const damage = mitigatedDamage(raw, mountState.encounter.tierCombat.armor, 0, pen, penRatio);
    if (mountState.options.preview) mountState.visual.spawnDebris(pos, 0xa3e635, 6, 4);
    if (mountState.options.preview) {
        const label = pos.clone().add(new THREE.Vector3(0, 2, 0));
        mountState.visual.spawnComicText(label, '씨앗 폭발!', '#d9f99d', '16px');
    }
    mountState.outcome.damageBoss(damage, pos, owner, false, 'seedBurst');
}

function advanceSeeds(mountState) {
    for (const owner of mountState.population.players.values()) {
        if (mountState.encounter.raid.status !== 'playing') return;
        if (owner.seedDamage <= 0) continue;
        owner.seedClock = time.advance(owner.seedClock);
        if (time.done(owner.seedClock))
            mountState.weapons.burstSeed(
                owner,
                mountState.encounter.boss.root.position.clone().add(new THREE.Vector3(0, 2, 0)),
            );
    }
}

function hitDungeonMob(mountState, target, amount, attacker, tint, strong = false) {
    const dealt = mountState.dungeon.dungeon.damage(target, amount);
    if (!dealt) return 0;
    if (!target.hp && mountState.dungeon.fieldLoot) {
        mountState.dungeon.fieldLoot.mob(
            mountState.dungeon.dungeon.depth,
            target.id,
            target.root.position,
            mountState.population.clock.simTick,
        );
        if (mountState.dungeon.dungeon.depth === 1 && !mountState.dungeon.dungeon.remaining)
            mountState.dungeon.fieldLoot.finishFirstRoom(
                [...mountState.population.players.values()],
                target.root.position,
                mountState.population.clock.simTick,
            );
    }
    const pos = target.root.position.clone().add(new THREE.Vector3(0, 0.4, 0));
    mountState.visual.spawnDebris(pos, tint, target.hp ? 3 : 8, target.hp ? 3 : 5);
    const pop = mountState.visual.spawnComicText(
        pos,
        integerText(dealt),
        '#fff3d4',
        strong ? '16px' : '14px',
        'volley-hit-pop',
        { start: attacker.root.position, end: pos },
    );
    pop?.classList.add('boss-hit-pop');
    if (
        attacker === mountState.population.player ||
        attacker.ownerId === mountState.population.player.id
    )
        mountState.foundation.cue(strong ? 'heavyHit' : 'hit');
    if (!mountState.dungeon.dungeon.remaining) mountState.foundation.cue('soulRecover');
    return dealt;
}

function burstDungeonSeed(mountState, target, mark) {
    const attacker = mountState.population.units.find((u) => u.id === mark.attackerId);
    if (attacker) mountState.weapons.hitDungeonMob(target, mark.amount, attacker, 0xa3e635, true);
}

export function bindWeaponsPorts(mountState) {
    mountState.weapons.findBowTarget = findBowTarget.bind(null, mountState);
    mountState.weapons.arrowProgress = arrowProgress.bind(null, mountState);
    mountState.weapons.releaseArrow = releaseArrow.bind(null, mountState);
    mountState.weapons.spawnArrowProjectile = spawnArrowProjectile.bind(null, mountState);
    mountState.weapons.fireBowVolley = fireBowVolley.bind(null, mountState);
    mountState.weapons.burstSeed = burstSeed.bind(null, mountState);
    mountState.weapons.advanceSeeds = advanceSeeds.bind(null, mountState);
    mountState.weapons.hitDungeonMob = hitDungeonMob.bind(null, mountState);
    mountState.weapons.burstDungeonSeed = burstDungeonSeed.bind(null, mountState);
}

export function prepareArrowPool(mountState) {
    mountState.weapons.arrowPresentation = createArrowPresentation(
        THREE,
        mountState.visual.scene,
        mountState.visual.makeBox,
    );
    mountState.weapons.ArrowPose = class ArrowPose extends RaidRenderPose {
        static capture(out, arrow) {
            return captureRaidRenderPose(out, arrow.group, mountState.weapons.arrowProgress(arrow));
        }
        static apply(arrow, pose) {
            applyRaidRenderPose(arrow.group, pose);
        }
    };
    // Only recycle the detached transform. Each shot owns a new registry identity and trail.
    mountState.weapons.arrowGroups = new ObjectPool(() => new THREE.Group());
    mountState.weapons.arrowOrder = 0;
}

export function prepareBowAttacks(mountState) {
    mountState.weapons.bowVolley = createBowVolley(THREE, {
        combat: mountState.foundation.COMBAT,
        player: () => mountState.population.player,
        preview: mountState.options.preview,
        archerImpact: mountState.outcome.archerImpact,
        spawnArrowProjectile: mountState.weapons.spawnArrowProjectile,
        cue: mountState.foundation.cue,
        triggerShake: mountState.visual.triggerShake,
        spawnShockwaveRing: mountState.visual.spawnShockwaveRing,
        spawnDebris: mountState.visual.spawnDebris,
    });
    mountState.weapons.fireResonance = createResonanceCast(THREE, {
        boss: mountState.encounter.boss,
        dungeon: mountState.dungeon.dungeon,
        units: mountState.population.units,
        nearestBody: mountState.dungeon.nearestBody,
        isSoulEmerging: mountState.population.isSoulEmerging,
        tierCombat: mountState.encounter.tierCombat,
        spawnArrowProjectile: mountState.weapons.spawnArrowProjectile,
    });
    mountState.weapons.resolveArrowImpact = createArrowImpact({
        dungeon: mountState.dungeon.dungeon,
        campaignRng: mountState.foundation.campaignRng,
        archerImpact: mountState.outcome.archerImpact,
        hitDungeonMob: mountState.weapons.hitDungeonMob,
        arrows: mountState.visual.arrows,
        burstDungeonSeed: mountState.weapons.burstDungeonSeed,
        boss: mountState.encounter.boss,
        players: mountState.population.players,
        readPlayer: () => mountState.population.player,
        spawnDebris: mountState.visual.spawnDebris,
        spawnShockwaveRing: mountState.visual.spawnShockwaveRing,
        isReplaying: () => mountState.foundation.replayingRaid,
        stuckArrows: mountState.dungeon.stuckArrows,
        burstSeed: mountState.weapons.burstSeed,
        damageBoss: mountState.outcome.damageBoss,
        units: mountState.population.units,
        planarDistance: mountState.encounter.planarDistance,
        nearestBody: mountState.dungeon.nearestBody,
        combat: mountState.foundation.COMBAT,
        tierCombat: mountState.encounter.tierCombat,
        preview: mountState.options.preview,
        spawnComicText: mountState.visual.spawnComicText,
        creature: mountState.encounter.creature,
    });
}
