import { createDungeonEncounter } from '../dungeon/encounter.js';
import { createFieldLoot, createLootMarkers } from '../dungeon/loot.js';
import { chargeProgress, createEncounterFx, twinPoint } from './expedition.js';
import { createLootIcons } from '../ui/loot-icons.js';
import { time } from './rules.js';
import { createStuckArrowPresentation } from './arrow-presentation.js';
import * as THREE from 'three';

// Owns the dungeon world, loot staging and world-to-boss visual bindings.
function stageLoot(mountState, tick) {
    if (
        !mountState.dungeon.fieldLoot ||
        mountState.dungeon.fieldLoot.revision === mountState.dungeon.lootRevision ||
        mountState.population.player.id < 0
    )
        return;
    mountState.dungeon.lootRevision = mountState.dungeon.fieldLoot.revision;
    mountState.dungeon.lootTimeline.set(
        tick,
        mountState.dungeon.fieldLoot.forPlayer(mountState.population.player.id),
    );
}

function publishLoot(mountState, boundary) {
    for (const [tick, snapshot] of mountState.dungeon.lootTimeline) {
        if (tick >= boundary) continue;
        mountState.dungeon.confirmedLoot = snapshot;
        mountState.dungeon.lootTimeline.delete(tick);
    }
    const stamp =
        mountState.dungeon.confirmedLoot.receipts.map((r) => r.key).join(',') +
        ':' +
        mountState.dungeon.confirmedLoot.firstRoom;
    if (
        stamp !== mountState.dungeon.savedLootStamp &&
        (mountState.dungeon.confirmedLoot.receipts.length ||
            mountState.dungeon.confirmedLoot.firstRoom)
    )
        mountState.options.saveFieldLoot?.(mountState.dungeon.confirmedLoot);
    mountState.dungeon.savedLootStamp = stamp;
}

function syncDungeonBoss(mountState) {
    if (!mountState.dungeon.dungeon) return;
    mountState.visual.bossCoreLight.visible = mountState.encounter.boss.root.visible =
        !mountState.dungeon.dungeon.active;
    if (mountState.encounter.twin)
        mountState.encounter.twin.root.visible = !mountState.dungeon.dungeon.active;
}

function secondBoar(mountState) {
    const a = mountState.encounter.boss.action;
    if (a?.kind !== 'LEAP' || a.phase !== 'ACTIVE')
        return twinPoint(mountState.encounter.boss.root.position);
    const p = a.pattern;
    const t = time.elapsedMs(a.clock, p.activeMs) / p.activeMs;
    return twinPoint(a.origin.clone().lerp(a.point, chargeProgress(p, t, true)));
}

function nearestBody(mountState, pos) {
    const primary = mountState.encounter.boss.root.position;
    if (!mountState.foundation.twins) return primary;
    const other = mountState.dungeon.secondBoar();
    return mountState.encounter.planarDistance(pos, other) <
        mountState.encounter.planarDistance(pos, primary)
        ? other
        : primary;
}

export function bindDungeonPorts(mountState) {
    mountState.dungeon.stageLoot = stageLoot.bind(null, mountState);
    mountState.dungeon.publishLoot = publishLoot.bind(null, mountState);
    mountState.dungeon.syncDungeonBoss = syncDungeonBoss.bind(null, mountState);
    mountState.dungeon.secondBoar = secondBoar.bind(null, mountState);
    mountState.dungeon.nearestBody = nearestBody.bind(null, mountState);
}

export function prepareDungeon(mountState) {
    mountState.dungeon.dungeon = mountState.options.activeRun
        ? createDungeonEncounter(
              THREE,
              mountState.visual.scene,
              mountState.visual.makeBox,
              mountState.options.launchSeed,
              mountState.visual.actors,
          )
        : null;
    mountState.dungeon.fieldLoot = mountState.dungeon.dungeon
        ? createFieldLoot(mountState.options.launchSeed, mountState.options.dungeonTier)
        : null;
    mountState.dungeon.drawLootMarkers = mountState.dungeon.fieldLoot
        ? createLootMarkers(THREE, mountState.visual.scene)
        : null;
    mountState.dungeon.drawLootIcons = mountState.dungeon.fieldLoot
        ? createLootIcons(document.getElementById('loot-labels'), new THREE.Vector3())
        : null;
    mountState.dungeon.lootTimeline = new Map();
    mountState.dungeon.lootRevision = -1;
    mountState.dungeon.savedLootStamp = '';
    mountState.dungeon.confirmedLoot = { receipts: [], firstRoom: false };
    mountState.dungeon.roomNotice =
        mountState.dungeon.dungeon && document.getElementById('expedition-room');
}

export function bindDungeonRender(mountState) {
    mountState.dungeon.syncDungeonBoss();
    mountState.dungeon.drawEncounter = createEncounterFx(THREE, mountState.visual.scene, {
        charge: mountState.foundation.charge,
        twins: mountState.foundation.twins,
        wave: mountState.foundation.wave,
    });
    mountState.dungeon.stuckArrows = createStuckArrowPresentation(
        THREE,
        mountState.encounter.boss.torso,
        mountState.visual.makeBox,
    );
    mountState.visual.scene.onBeforeRender = (_renderer, _scene, drawCamera) => {
        mountState.attacks.submitSweepWind();
        mountState.visual.bossPresentation.render();
        mountState.dungeon.stuckArrows.submit();
        mountState.visual.effects.prepare(drawCamera);
    };
}
