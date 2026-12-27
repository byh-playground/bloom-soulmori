import { PresentedDungeonEncounter } from '../dungeon/encounter.js';
import { FieldLoot } from '../dungeon/loot.js';
import { createLootMarkers } from '../dungeon/loot-markers.js';
import { EncounterTelegraph } from './expedition-presentation.js';
import { createRaidBossTargets } from './simulation/raid-boss-targets.js';
import { RaidLootConfirmation } from './raid-loot-confirmation.js';
import { LootBadges } from '../ui/loot-icons.js';
import { EmbeddedArrowBatch } from './arrow-presentation.js';
import * as THREE from 'three';

function createBossVisibility({ dungeon, boss, twin, bossCoreLight }) {
    return function syncDungeonBoss() {
        if (!dungeon) return;
        bossCoreLight.visible = boss.root.visible = !dungeon.active;
        if (twin) twin.root.visible = !dungeon.active;
    };
}

export class RaidDungeonMount {
    prepareDungeon({ encounter, foundation, options, population, visual }) {
        const dungeon = this;

        dungeon.dungeon = options.activeRun
            ? new PresentedDungeonEncounter(
                  THREE,
                  visual.scene,
                  visual.makeBox,
                  options.launchSeed,
                  visual.actors,
                  foundation.preload,
              )
            : null;
        dungeon.fieldLoot = dungeon.dungeon
            ? new FieldLoot(options.launchSeed, options.dungeonTier)
            : null;
        dungeon.drawLootMarkers = dungeon.fieldLoot
            ? createLootMarkers(THREE, visual.scene, foundation.preload)
            : null;
        dungeon.drawLootIcons = dungeon.fieldLoot
            ? LootBadges.createLootIcons(
                  document.getElementById('loot-labels'),
                  new THREE.Vector3(),
                  foundation.preload,
                  foundation.loading,
              )
            : null;
        dungeon.lootHistory = new RaidLootConfirmation({
            fieldLoot: dungeon.fieldLoot,
            readPlayerId: () => population.player.id,
            save: options.saveFieldLoot,
        });
        Object.assign(
            dungeon,
            createRaidBossTargets({
                boss: encounter.boss,
                twins: foundation.twins,
                planarDistance: encounter.planarDistance,
            }),
        );
        dungeon.syncDungeonBoss = createBossVisibility({
            dungeon: dungeon.dungeon,
            boss: encounter.boss,
            twin: encounter.twin,
            bossCoreLight: visual.bossCoreLight,
        });
        dungeon.roomNotice = dungeon.dungeon && document.getElementById('expedition-room');
    }
    bindDungeonRender({ attacks, encounter, foundation, visual }) {
        const dungeon = this;

        dungeon.syncDungeonBoss();
        dungeon.drawEncounter = EncounterTelegraph.prepare(
            THREE,
            visual.scene,
            {
                charge: foundation.charge,
                twins: foundation.twins,
                wave: foundation.wave,
            },
            foundation.preload,
        );
        dungeon.stuckArrows = new EmbeddedArrowBatch(THREE, encounter.boss.torso, visual.makeBox);
        visual.scene.onBeforeRender = (_renderer, _scene, drawCamera) => {
            dungeon.dungeon?.paintFloor();
            attacks.submitSweepWind();
            visual.bossPresentation.render();
            dungeon.stuckArrows.submit();
            visual.effects.prepare(drawCamera);
        };
    }
}
