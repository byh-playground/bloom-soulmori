import { RaidClock } from './simulation/raid-clock.js';
import * as THREE from '../vendor/three/three.module.js';
import { createRaidWorkerActorView, applyPose } from './raid-worker-actor-view.js';
import { RaidVisualMount } from './raid-mount-visual.js';
import { RaidEncounterMount } from './raid-mount-encounter.js';
import { createBossVolleyWarnings } from './raid-volley-ports.js';
import { VolleyVisuals } from './volley-visuals.js';
import { EncounterTelegraph } from './expedition-presentation.js';
import { createRaidMarkers } from './raid-mount-markers.js';
import { createLootMarkers } from '../dungeon/loot-markers.js';
import { LootBadges } from '../ui/loot-icons.js';
import { createRaidPresentationStep } from './raid-combat-presentation.js';
import { EmbeddedArrowBatch, ArrowPresentation } from './arrow-presentation.js';
import { createRaidArrowPainter } from './raid-frame-painter.js';
import { warmRaidGraphics } from './raid-graphics-warmup.js';
import { RaidArcherFactory } from './raid-archer-authority.js';
import { RaidSceneResources } from './raid-scene-resources.js';
import { RaidWorkerHudView } from './raid-worker-hud-view.js';
import { BossMotion } from './boss-motion.js';
import { paintFinaleFade } from './raid-world-presentation.js';
import { createBossSweepPresentation } from './raid-sweep-presentation.js';
import { DT, time, DUNGEON } from './simulation/rules.js';
import { OnlineNameLabels } from '../ui/online-raid-ui.js';
import { RAID_POSE } from './raid-worker-frame.js';
import { DashRollPose, DashRollTrail, DASH_ROLL_RECOVERY_MS } from './dash-roll.js';

const vec = (value) => value && new THREE.Vector3(...value);
const shots = (volley) =>
    volley?.map((shot) => ({ ...shot, start: vec(shot.start), point: vec(shot.point) }));

function animateProjectedBoss(encounter, pose, endMs, triumph) {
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

function createBossView({ visual, foundation, encounter }) {
    const { scene, reducedMotion } = visual;
    const volleyPainter = new VolleyVisuals(THREE, scene, foundation.form);
    const drawVolley = createBossVolleyWarnings({
        raid: encounter.raid,
        reducedMotion,
        preview: false,
        referenceArt: false,
        scene,
        drawShots: volleyPainter.draw.bind(volleyPainter),
    });
    const sweep = createBossSweepPresentation({
        boss: encounter.boss,
        sweepWind: encounter.sweepWind,
        windVertices: encounter.windVertices,
        windGeometry: encounter.windGeometry,
        segments: encounter.WIND_SEGMENTS,
        sweepHalfAngleRad: foundation.COMBAT.sweepHalfAngleRad,
    });
    const drawEncounter = EncounterTelegraph.prepare(THREE, scene, foundation, foundation.preload);
    let current = null;
    function draw(ending, endMs, triumph) {
        const { action, pose, telegraph } = current ?? {};
        sweep.submitSweepWind();
        if (pose && encounter.boss.root.visible)
            animateProjectedBoss(encounter, pose, endMs, triumph);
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
    return {
        draw,
        drawVolley,
        reset() {
            current = null;
            sweep.applyProjectedSweep(null);
        },
        receive(data) {
            const { pose, action } = data;
            sweep.applyProjectedSweep(data.sweep);
            current = {
                ...data,
                pose: pose && { ...pose, volley: shots(pose.volley), twin: vec(pose.twin) },
                action: action && {
                    ...action,
                    point: vec(action.point),
                    origin: vec(action.origin),
                    volley: shots(action.volley),
                },
            };
        },
        applyPose(kind, visible, pose) {
            if (kind !== RAID_POSE.boss && kind !== RAID_POSE.twin) return;
            const root = kind === RAID_POSE.boss ? encounter.boss.root : encounter.twin?.root;
            if (root) applyPose(root, pose, visible);
            visual.bossCoreLight.visible = encounter.boss.root.visible;
            visual.bossCoreLight.position
                .copy(encounter.boss.root.position)
                .add(new THREE.Vector3(0, 3.5, 0));
        },
    };
}

function warmWorkerStage({ visual, foundation, encounter, bossView, actorFrame }) {
    return warmRaidGraphics(THREE, {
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

function createWorkerArrowPainter({ visual, encounter, actorView, readPlayer }) {
    return createRaidArrowPainter({
        ...visual,
        resonanceDraws: new Map(),
        arrowPresentation: new ArrowPresentation(THREE, visual.scene, visual.makeBox),
        finaleClock: encounter.finaleClock,
        arrows: actorView.arrows,
        arrowProgress: (arrow) => Math.max(0, Math.min(1, arrow.age / arrow.flightTime)),
        readPlayer,
    });
}

function createDropDisplay(scene, foundation) {
    const drawLoot = createLootMarkers(THREE, scene, foundation.preload);
    const drawLootIcons = LootBadges.createLootIcons(
        document.getElementById('loot-labels'),
        new THREE.Vector3(),
        foundation.preload,
        foundation.loading,
    );
    return { drawLoot, drawLootIcons };
}

function bindProjectedScene(visual, stuckArrows) {
    const { scene } = visual;
    scene.onBeforeRender = (_renderer, _scene, drawCamera) => {
        visual.bossPresentation.render();
        stuckArrows.submit();
        visual.effects.prepare(drawCamera);
    };
}

function makeProjectedMarkers({ scene, readPlayer, hud, clock, deathFx }) {
    return createRaidMarkers({
        scene,
        showPointer: true,
        deathFx,
        readPlayer,
        readRaidStatus: () => (hud.isPlaying() ? 'playing' : 'finished'),
        readSimTimeMs: () => clock.simTimeMs,
    });
}

function createProjectedOverlays({ markers, visual, actorView, hud }) {
    const nameLabels = new OnlineNameLabels(
        markers.labels,
        new THREE.Vector3(),
        DUNGEON.rescueRadius,
    );
    const roll = new DashRollPose();
    const trail = visual.reducedMotion.matches
        ? null
        : new DashRollTrail(THREE, visual.scene, visual.boxGeo);
    function decorate(player, now) {
        const { units } = visual.actors;
        const { players, wisps } = actorView;
        markers.soulOwners.prepare(players, player, units, wisps);
        let localRoll = null;
        for (const unit of units) {
            if (!unit.isPlayer && !unit.isUserSoul) continue;
            if (
                !unit.root.visible ||
                !unit.rig.visible ||
                unit.hp <= 0 ||
                unit.airborne ||
                unit.emergenceKind
            )
                continue;
            const active = unit.dashRemaining > 0;
            const elapsed =
                unit.dashVisualClock > 0
                    ? DASH_ROLL_RECOVERY_MS - time.remainingMs(unit.dashVisualClock)
                    : Infinity;
            if (!active && !(elapsed >= 0 && elapsed < DASH_ROLL_RECOVERY_MS)) continue;
            const phase = roll.apply(unit, !active, elapsed / DASH_ROLL_RECOVERY_MS);
            if (unit === player) localRoll = phase;
        }
        trail?.draw(player, localRoll, now);
    }
    function overlay(player, camera, localSeat) {
        const { units } = visual.actors;
        const { players, wisps } = actorView;
        const { owners } = markers.soulOwners;
        nameLabels.syncNames(players, localSeat, owners, camera);
        markers.soulOwners.drawDrops(wisps, camera, hud.isPlaying());
        markers.drawSoulTimers?.(units, player, camera, hud.isPlaying(), owners);
        markers.drawMainSouls?.(players, player, camera, hud.isPlaying(), owners);
    }
    return { decorate, overlay, restore: () => roll.restore() };
}

function renderProjectedFrame({
    visual,
    scene,
    camera,
    clock,
    encounter,
    hud,
    overlays,
    painter,
    playerForPaint,
    markers,
    seat,
    actorView,
    foundation,
}) {
    const {
        drawArrows,
        drawLoot,
        drawLootIcons,
        loot,
        updateCamera,
        bossView,
        stuckArrows,
        actorFrame,
    } = painter;
    return function draw(now, dt) {
        const player = playerForPaint();
        if (!player) return;
        updateCamera(dt);
        visual.advanceEffects(dt);
        stuckArrows.advance(dt);
        const ending = encounter.finaleClock.started == null ? null : encounter.raid.reason;
        const endMs = ending ? Math.max(0, now - encounter.finaleClock.started) : 0;
        const reduced = visual.reducedMotion.matches;
        const view = encounter.deathFx.frame(camera, player, clock.simTick, ending, endMs, reduced);
        paintFinaleFade(ending, endMs, {
            finale: encounter.finale,
            onlineConfig: true,
            hurtFlash: visual.screenEffects.hurtFlash,
        });
        bossView.draw(ending, endMs, encounter.deathFx.victoryPose(ending, endMs, reduced));
        encounter.deathFx.begin(actorView.players, clock.simTick, ending, endMs, reduced);
        drawArrows(view);
        drawLoot(loot);
        visual.artLandscape.update(now / 1000);
        actorFrame.localRoot = player.root;
        actorFrame.time = now;
        const focus = (hud.target() ?? player).root.position
            .clone()
            .add(new THREE.Vector3(0, 1.2, 0));
        overlays.decorate(player, now);
        try {
            if (view !== camera) visual.archerPresentation.render(actorFrame.units, view);
            visual.artPost.render(
                scene,
                view,
                focus,
                false,
                visual.artControls.enabled,
                view === camera ? actorFrame : undefined,
            );
        } finally {
            overlays.restore();
            encounter.deathFx.restore();
        }
        markers.pointToPlayer(view, false, 0);
        overlays.overlay(player, view, seat());
        foundation.emoteLifecycle?.current?.draw(view);
        drawLootIcons(loot, view, hud.isPlaying());
    };
}

function createProjectedRoomEffects(visual, stuckArrows) {
    return {
        clearRoomEffects() {
            stuckArrows.clear();
            visual.hitEffects.clearGround();
            visual.hitEffects.clearDebris();
            visual.hitEffects.clearFlashes();
        },
        impactArrow(point, rotation, scatter, floor) {
            stuckArrows.attach(
                new THREE.Vector3(...point),
                new THREE.Euler(...rotation),
                scatter,
                floor,
            );
        },
    };
}

function createWorkerPainting({
    actorView,
    bossView,
    visual,
    foundation,
    encounter,
    readPlayer,
    hud,
    clock,
}) {
    const { scene, camera } = visual;
    const loot = { revision: -1, drops: [] };
    const markers = makeProjectedMarkers({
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
    const { drawLoot, drawLootIcons } = createDropDisplay(scene, foundation);
    const overlays = createProjectedOverlays({ markers, visual, actorView, hud });
    const updateCamera = createRaidPresentationStep({
        ...visual,
        clock,
        isReplaying: () => false,
        readPlayer,
        isDungeonActive: () => !encounter.boss.root.visible,
        playerRing: markers.playerRing,
        spectatorTarget: () => ({ target: hud.target() }),
    });
    const drawArrows = createWorkerArrowPainter({ visual, encounter, actorView, readPlayer });
    const stuckArrows = new EmbeddedArrowBatch(THREE, encounter.boss.torso, visual.makeBox);
    bindProjectedScene(visual, stuckArrows);
    let localSeat = null;
    return {
        ...createProjectedRoomEffects(visual, stuckArrows),
        setSeat(id) {
            localSeat = id;
        },
        setDrops(message) {
            loot.revision = message.revision;
            loot.drops = message.drops;
        },
        warm: () => warmWorkerStage({ visual, foundation, encounter, bossView, actorFrame }),
        draw: renderProjectedFrame({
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
                updateCamera,
                bossView,
                stuckArrows,
                actorFrame,
            },
            playerForPaint: readPlayer,
            markers,
            seat: () => localSeat,
            actorView,
            foundation,
        }),
    };
}

export async function createRaidWorkerStage(options, foundation, readControls) {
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
    const actorView = createRaidWorkerActorView({ ...visual, preload: foundation.preload });
    const bossView = createBossView({ encounter, foundation, visual });
    const hud = new RaidWorkerHudView({
        boss: encounter.boss,
        combat: foundation.COMBAT,
        dungeonTier: options.dungeonTier,
        weapon: encounter.equippedWeapon,
        firstRaid: options.firstRaid,
        roomNotice: document.getElementById('expedition-room'),
        readControls,
        readActor: actorView.archer,
    });
    const readPlayer = () => actorView.archer(hud.readPlayer()?.id);
    const painting = createWorkerPainting({
        actorView,
        bossView,
        visual,
        foundation,
        encounter,
        readPlayer,
        hud,
        clock,
    });
    return { visual, encounter, actorView, bossView, hud, painting, clock };
}
