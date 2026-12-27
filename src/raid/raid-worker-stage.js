import { RaidClock } from './simulation/raid-clock.js';
import * as THREE from '../vendor/three/three.module.js';
import { RaidWorkerActorView, ProjectedPose } from './raid-worker-actor-view.js';
import { RaidVisualMount } from './raid-mount-visual.js';
import { RaidEncounterMount } from './raid-mount-encounter.js';
import { BossVolleyWarnings } from './raid-volley-ports.js';
import { VolleyVisuals } from './volley-visuals.js';
import { EncounterTelegraph } from './expedition-presentation.js';
import { RaidMarkers } from './raid-mount-markers.js';
import { LootMarkers } from '../dungeon/loot-markers.js';
import { LootBadges } from '../ui/loot-icons.js';
import { RaidPresentationStep } from './raid-combat-presentation.js';
import { EmbeddedArrowBatch, ArrowPresentation } from './arrow-presentation.js';
import { RaidArrowPainter } from './raid-frame-painter.js';
import { RaidGraphicsWarmup } from './raid-graphics-warmup.js';
import { RaidArcherFactory } from './raid-archer-authority.js';
import { RaidSceneResources } from './raid-scene-resources.js';
import { RaidWorkerHudView } from './raid-worker-hud-view.js';
import { BossMotion } from './boss-motion.js';
import { BossSweepPresentation } from './raid-sweep-presentation.js';
import { DT, time } from './simulation/rules.js';
import { RAID_POSE } from './raid-worker-frame.js';
import { ProjectedOverlays, ProjectedFramePainter } from './raid-projected-overlays.js';

class ProjectedBossView {
    static #vec(value) {
        return value && new THREE.Vector3(...value);
    }
    static #shots(volley) {
        return volley?.map((shot) => ({
            ...shot,
            start: ProjectedBossView.#vec(shot.start),
            point: ProjectedBossView.#vec(shot.point),
        }));
    }
    #animateProjectedBoss(encounter, pose, endMs, triumph) {
        const sample = { ...pose, flash: 0, seconds: pose.seconds + endMs / 1000 };
        if (pose.dead) sample.deadAmount = Math.min(1, pose.deadAmount + endMs / 160);
        if (triumph)
            Object.assign(sample, {
                kind: 'SLAM',
                phase: 'WINDUP',
                t: triumph,
                down: false,
                downAmount: 0,
                triumph: true,
            });
        const { twin, creature, giant } = encounter;
        if (creature) creature.animate(twin ? BossMotion.twinPose(sample, false) : sample);
        else if (!triumph) giant.animate(sample);
        if (twin && pose.twin) {
            twin.root.position.copy(pose.twin);
            twin.root.rotation.y = pose.twinYaw;
            twin.animate(BossMotion.twinPose(sample, true));
        }
    }

    #visual;
    #encounter;
    #drawVolley;
    #sweep;
    #drawEncounter;
    #current = null;
    constructor({ visual, foundation, encounter }) {
        const { scene, reducedMotion } = visual;
        const volleyPainter = new VolleyVisuals(THREE, scene, foundation.form);
        const drawVolleyOwner = new BossVolleyWarnings({
            raid: encounter.raid,
            reducedMotion,
            preview: false,
            referenceArt: false,
            scene,
            drawShots: volleyPainter.draw.bind(volleyPainter),
        });
        const drawVolley = drawVolleyOwner.drawVolley.bind(drawVolleyOwner);
        const sweep = new BossSweepPresentation({
            boss: encounter.boss,
            sweepWind: encounter.sweepWind,
            windVertices: encounter.windVertices,
            windGeometry: encounter.windGeometry,
            segments: encounter.WIND_SEGMENTS,
            sweepHalfAngleRad: foundation.COMBAT.sweepHalfAngleRad,
        });
        const drawEncounter = EncounterTelegraph.prepare(
            THREE,
            scene,
            foundation,
            foundation.preload,
        );
        this.#visual = visual;
        this.#encounter = encounter;
        this.#drawVolley = drawVolley;
        this.#sweep = sweep;
        this.#drawEncounter = drawEncounter;
    }
    get drawVolley() {
        return this.#drawVolley;
    }
    draw(ending, endMs, triumph) {
        const encounter = this.#encounter,
            reducedMotion = this.#visual.reducedMotion,
            drawVolley = this.#drawVolley,
            sweep = this.#sweep,
            drawEncounter = this.#drawEncounter;
        const { action, pose, telegraph } = this.#current ?? {};
        sweep.submitSweepWind();
        if (pose && encounter.boss.root.visible)
            this.#animateProjectedBoss(encounter, pose, endMs, triumph);
        if (ending) {
            drawVolley(null, 0);
            encounter.telegraph.visible = false;
            return;
        }
        drawEncounter(action, action?.pattern, pose?.t ?? 0, encounter.boss.root.position);
        drawVolley(action, pose?.t ?? 0);
        encounter.telegraph.visible = Boolean(action && telegraph?.visible);
        if (!encounter.telegraph.visible) return;
        encounter.telegraph.position.fromArray(telegraph.location);
        encounter.telegraph.scale.fromArray(telegraph.scale);
        encounter.warning.update(
            action,
            action.pattern,
            time.remainingMs(action.clock),
            reducedMotion.matches,
        );
    }
    reset() {
        this.#current = null;
        this.#sweep.applyProjectedSweep(null);
    }
    receive(data) {
        const { pose, action } = data;
        this.#sweep.applyProjectedSweep(data.sweep);
        this.#current = {
            ...data,
            pose: pose && {
                ...pose,
                volley: ProjectedBossView.#shots(pose.volley),
                twin: ProjectedBossView.#vec(pose.twin),
            },
            action: action && {
                ...action,
                point: ProjectedBossView.#vec(action.point),
                origin: ProjectedBossView.#vec(action.origin),
                volley: ProjectedBossView.#shots(action.volley),
            },
        };
    }
    applyPose(kind, visible, pose) {
        const encounter = this.#encounter,
            visual = this.#visual;
        if (kind !== RAID_POSE.boss && kind !== RAID_POSE.twin) return;
        const root = kind === RAID_POSE.boss ? encounter.boss.root : encounter.twin?.root;
        if (root) ProjectedPose.apply(root, pose, visible);
        visual.bossCoreLight.visible = encounter.boss.root.visible;
        visual.bossCoreLight.position
            .copy(encounter.boss.root.position)
            .add(new THREE.Vector3(0, 3.5, 0));
    }
}

class ProjectedStageResources {
    static warmWorkerStage({ visual, foundation, encounter, bossView, actorFrame }) {
        return RaidGraphicsWarmup.warmRaidGraphics(THREE, {
            ...visual,
            loading: foundation.loading,
            preload: foundation.preload,
            bossCoreLight: visual.bossCoreLight,
            units: [],
            player: { root: new THREE.Group() },
            actorFrame,
            createArcher({ id, isPlayer, isUserSoul, x, z }) {
                const body = {
                    ...RaidArcherFactory.rig(visual.actors.makePart, 'feather', isUserSoul),
                    id,
                    isPlayer,
                    isUserSoul,
                    hp: 100,
                };
                body.root.position.set(x, 0, z);
                visual.actors.create(body);
                return body;
            },
            clearEntity(unit) {
                visual.actors.destroy(unit);
                RaidSceneResources.disposeGroup(unit.root);
            },
            online: true,
            dungeonRun: true,
            combat: foundation.COMBAT,
            form: foundation.form,
            drawVolley: bossView.drawVolley,
            get artPostEnabled() {
                return visual.artControls.enabled;
            },
        });
    }

    static createWorkerArrowPainter({ visual, encounter, actorView, readPlayer }) {
        const owner = new RaidArrowPainter({
            ...visual,
            resonanceDraws: new Map(),
            arrowPresentation: new ArrowPresentation(THREE, visual.scene, visual.makeBox),
            finaleClock: encounter.finaleClock,
            arrows: actorView.arrows,
            arrowProgress: (arrow) => Math.max(0, Math.min(1, arrow.age / arrow.flightTime)),
            readPlayer,
        });
        return owner.renderFlyingArrows.bind(owner);
    }

    static createDropDisplay(scene, foundation) {
        const drawLoot = LootMarkers.prepare(THREE, scene, foundation.preload);
        const drawLootIcons = LootBadges.createLootIcons(
            document.getElementById('loot-labels'),
            new THREE.Vector3(),
            foundation.preload,
            foundation.loading,
        );
        return { drawLoot, drawLootIcons };
    }

    static bindProjectedScene(visual, stuckArrows) {
        const { scene } = visual;
        scene.onBeforeRender = (_renderer, _scene, drawCamera) => {
            visual.bossPresentation.render();
            stuckArrows.submit();
            visual.effects.prepare(drawCamera);
        };
    }

    static makeProjectedMarkers({ scene, readPlayer, hud, clock, deathFx }) {
        return new RaidMarkers({
            scene,
            showPointer: true,
            deathFx,
            readPlayer,
            readRaidStatus: () => (hud.isPlaying() ? 'playing' : 'finished'),
            readSimTimeMs: () => clock.simTimeMs,
        });
    }
}
class ProjectedRoomEffects {
    #visual;
    #stuckArrows;
    constructor(visual, stuckArrows) {
        this.#visual = visual;
        this.#stuckArrows = stuckArrows;
    }
    clearRoomEffects() {
        const visual = this.#visual;
        this.#stuckArrows.clear();
        visual.hitEffects.clearGround();
        visual.hitEffects.clearDebris();
        visual.hitEffects.clearFlashes();
    }
    impactArrow(point, rotation, scatter, floor) {
        this.#stuckArrows.attach(
            new THREE.Vector3(...point),
            new THREE.Euler(...rotation),
            scatter,
            floor,
        );
    }
}

class WorkerPainting {
    #roomEffects;
    #localSeat = null;
    #loot;
    #frame;
    #warmPorts;
    constructor({ actorView, bossView, visual, foundation, encounter, readPlayer, hud, clock }) {
        const { scene, camera } = visual;
        const loot = { revision: -1, drops: [] };
        const markers = ProjectedStageResources.makeProjectedMarkers({
            scene,
            readPlayer,
            hud,
            clock,
            deathFx: encounter.deathFx,
        });
        const actorFrame = {
            units: visual.actors.units,
            archer: visual.archerPresentation,
            tickMs: DT * 1000,
        };
        const { drawLoot, drawLootIcons } = ProjectedStageResources.createDropDisplay(
            scene,
            foundation,
        );
        const overlays = new ProjectedOverlays({ markers, visual, actorView, hud });
        const cameraPresentation = new RaidPresentationStep({
            ...visual,
            clock,
            isReplaying: () => false,
            readPlayer,
            isDungeonActive: () => !encounter.boss.root.visible,
            playerRing: markers.playerRing,
            spectatorTarget: () => ({ target: hud.target() }),
        });
        const drawArrows = ProjectedStageResources.createWorkerArrowPainter({
            visual,
            encounter,
            actorView,
            readPlayer,
        });
        const stuckArrows = new EmbeddedArrowBatch(THREE, encounter.boss.torso, visual.makeBox);
        ProjectedStageResources.bindProjectedScene(visual, stuckArrows);
        this.#roomEffects = new ProjectedRoomEffects(visual, stuckArrows);
        this.#loot = loot;
        this.#warmPorts = { visual, foundation, encounter, bossView, actorFrame };
        this.#frame = new ProjectedFramePainter({
            visual,
            scene,
            camera,
            clock,
            encounter,
            hud,
            overlays,
            painter: {
                drawArrows,
                drawLoot,
                drawLootIcons,
                loot,
                updateCamera: cameraPresentation.updatePresentation.bind(cameraPresentation),
                bossView,
                stuckArrows,
                actorFrame,
            },
            playerForPaint: readPlayer,
            markers,
            seat: () => this.#localSeat,
            actorView,
            foundation,
        });
    }
    setSeat(id) {
        this.#localSeat = id;
    }
    setDrops(message) {
        this.#loot.revision = message.revision;
        this.#loot.drops = message.drops;
    }
    warm() {
        return ProjectedStageResources.warmWorkerStage(this.#warmPorts);
    }
    draw(now, dt) {
        return this.#frame.draw(now, dt);
    }
    clearRoomEffects() {
        this.#roomEffects.clearRoomEffects();
    }
    impactArrow(...args) {
        this.#roomEffects.impactArrow(...args);
    }
}
export class RaidWorkerStage {
    static async create(options, foundation, readControls) {
        const visual = new RaidVisualMount();
        const encounter = new RaidEncounterMount();
        const clock = new RaidClock();
        const presentation = { volleyNumberClock: () => performance.now() };
        visual.prepareRaidVisuals({ foundation, options, visual });
        visual.prepareRaidFeedback({ encounter, foundation, presentation, visual });
        encounter.prepareBossState({ encounter, foundation, options, visual });
        encounter.prepareBossWarnings({ encounter, options, population: { clock }, visual });
        await encounter.loadBossCreature({ encounter, foundation, visual });
        encounter.boss.root.visible = visual.bossCoreLight.visible = false;
        const actorView = new RaidWorkerActorView({ ...visual, preload: foundation.preload });
        const bossView = new ProjectedBossView({ encounter, foundation, visual });
        const hud = new RaidWorkerHudView({
            boss: encounter.boss,
            combat: foundation.COMBAT,
            dungeonTier: options.dungeonTier,
            weapon: encounter.equippedWeapon,
            firstRaid: options.firstRaid,
            roomNotice: document.getElementById('expedition-room'),
            readControls,
            readActor: actorView.archer.bind(actorView),
        });
        const readPlayer = () => actorView.archer(hud.readPlayer()?.id);
        const painting = new WorkerPainting({
            actorView,
            bossView,
            visual,
            foundation,
            encounter,
            readPlayer,
            hud,
            clock,
        });
        return new RaidWorkerStage({
            visual,
            encounter,
            actorView,
            bossView,
            hud,
            painting,
            clock,
        });
    }
    constructor(components) {
        Object.assign(this, components);
    }
}
