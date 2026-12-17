import * as THREE from '../vendor/three/three.module.js';
import { createRaidWorkerActorView, applyPose } from './raid-worker-actor-view.js';
import { prepareRaidVisuals, prepareRaidFeedback } from './raid-mount-visual.js';
import { prepareBossState, prepareBossWarnings, loadBossCreature } from './raid-mount-encounter.js';
import { createBossVolleyWarnings } from './raid-volley-ports.js';
import { createVolleyVisuals } from './volley-visuals.js';
import { createEncounterFx } from './expedition-presentation.js';
import { createRaidMarkers } from './raid-mount-markers.js';
import { createLootMarkers } from '../dungeon/loot-markers.js';
import { createLootIcons } from '../ui/loot-icons.js';
import { createRaidPresentationStep } from './raid-combat-presentation.js';
import { createArrowPresentation } from './arrow-presentation.js';
import { createRaidArrowPainter } from './raid-frame-painter.js';
import { warmRaidGraphics } from './raid-graphics-warmup.js';
import { createArcherRig } from './raid-archer-authority.js';
import { disposeGroup } from './raid-scene-resources.js';
import { createRaidWorkerHudView } from './raid-worker-hud-view.js';
import { twinPose } from './boss-motion.js';
import { DT, time } from './simulation/rules.js';
import { RAID_POSE } from './raid-worker-frame.js';

const vec = (value) => value && new THREE.Vector3(...value);
const shots = (volley) =>
    volley?.map((shot) => ({ ...shot, start: vec(shot.start), point: vec(shot.point) }));

function createBossView({ visual, foundation, encounter }) {
    const { scene, reducedMotion } = visual;
    const drawVolley = createBossVolleyWarnings({
        raid: encounter.raid,
        reducedMotion,
        preview: false,
        referenceArt: false,
        scene,
        drawShots: createVolleyVisuals(THREE, scene, foundation.form),
    });
    const drawEncounter = createEncounterFx(THREE, scene, foundation);
    let current = null;
    function draw() {
        const { action, pose, telegraph } = current ?? {};
        if (pose && encounter.boss.root.visible) {
            const sample = { ...pose, flash: 0 };
            const { twin, creature, giant } = encounter;
            if (creature) creature.animate(twin ? twinPose(sample, false) : sample);
            else giant.animate(sample);
            if (twin && pose.twin) {
                twin.root.position.copy(pose.twin);
                twin.root.rotation.y = pose.twinYaw;
                twin.animate(twinPose(sample, true));
            }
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
        },
        receive(data) {
            const { pose, action } = data;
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
                ...createArcherRig(visual.actors.makePart, 'feather', isUserSoul),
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
            disposeGroup(unit.root);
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
        arrowPresentation: createArrowPresentation(THREE, visual.scene, visual.makeBox),
        finaleClock: encounter.finaleClock,
        arrows: actorView.arrows,
        arrowProgress: (arrow) => Math.max(0, Math.min(1, arrow.age / arrow.flightTime)),
        readPlayer,
    });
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
    const playerForPaint = readPlayer;
    const loot = { revision: -1, drops: [] };
    const markers = createRaidMarkers({
        scene,
        showPointer: true,
        readPlayer: playerForPaint,
        readRaidStatus: () => (hud.isPlaying() ? 'playing' : 'finished'),
        readSimTimeMs: () => clock.simTimeMs,
    });
    const actorFrame = {
        units: visual.actors.units,
        archer: visual.archerPresentation,
        tickMs: DT * 1000,
    };
    const drawLoot = createLootMarkers(THREE, scene, foundation.preload);
    const drawLootIcons = createLootIcons(
        document.getElementById('loot-labels'),
        new THREE.Vector3(),
        foundation.preload,
        foundation.loading,
    );
    const updateCamera = createRaidPresentationStep({
        ...visual,
        clock,
        isReplaying: () => false,
        readPlayer: playerForPaint,
        isDungeonActive: () => !encounter.boss.root.visible,
        playerRing: markers.playerRing,
        spectatorTarget: () => ({ target: hud.target() }),
    });
    const drawArrows = createWorkerArrowPainter({ visual, encounter, actorView, readPlayer });
    scene.onBeforeRender = (_renderer, _scene, drawCamera) => {
        visual.bossPresentation.render();
        visual.effects.prepare(drawCamera);
    };
    return {
        setDrops(message) {
            loot.revision = message.revision;
            loot.drops = message.drops;
        },
        warm: () => warmWorkerStage({ visual, foundation, encounter, bossView, actorFrame }),
        draw(now, dt) {
            const player = playerForPaint();
            if (!player) return;
            updateCamera(dt);
            visual.advanceEffects(dt);
            bossView.draw();
            drawArrows(camera);
            drawLoot(loot);
            visual.artLandscape.update(now / 1000);
            actorFrame.localRoot = player.root;
            actorFrame.time = now;
            const focus = (hud.target() ?? player).root.position
                .clone()
                .add(new THREE.Vector3(0, 1.2, 0));
            visual.artPost.render(
                scene,
                camera,
                focus,
                false,
                visual.artControls.enabled,
                actorFrame,
            );
            markers.pointToPlayer(camera, false, 0);
            drawLootIcons(loot, camera, hud.isPlaying());
        },
    };
}

export async function createRaidWorkerStage(options, foundation, readControls) {
    const visual = {};
    const encounter = {};
    const clock = { simTick: 0, simTimeMs: 0 };
    const presentation = { volleyNumberClock: () => performance.now() };
    prepareRaidVisuals({ foundation, options, visual });
    prepareRaidFeedback({ encounter, foundation, presentation, visual });
    prepareBossState({ encounter, foundation, options, visual });
    prepareBossWarnings({ encounter, options, population: { clock }, visual });
    await loadBossCreature({ encounter, foundation, visual });
    encounter.boss.root.visible = visual.bossCoreLight.visible = false;
    const actorView = createRaidWorkerActorView({ ...visual, preload: foundation.preload });
    const bossView = createBossView({ encounter, foundation, visual });
    const hud = createRaidWorkerHudView({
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
