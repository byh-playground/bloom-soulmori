import { integerText } from '../ui/numbers.js';
import { createDungeonEncounter } from '../dungeon/encounter.js';
import { createFieldLoot, createLootMarkers } from '../dungeon/loot.js';
import { BOSS_DEPTH, MAX_DUNGEON_MOBS, SIDES } from '../dungeon/route.js';
import { buildGiantRig } from './giant-rig.js';
import { createBossMotion, readProbes, twinPose } from './boss-motion.js';
import { SHOT, ArcherSpecialties } from './archer-specialties.js';
import { normalizeLook } from '../progression/looks.js';
import { createArcherLook } from './archer-looks.js';
import { addArcherProps } from './archer-props.js';
import { resolvePattern, nextRoll } from './pattern-variants.js';
import { bossForTier } from './boss-roster.js';
import {
    chargeEnd,
    chargeProgress,
    chargeTouches,
    raidTarget,
    closestLane,
    createEncounterFx,
    expeditionPattern,
    twinPoint,
    waveTouches,
    WAVE_HALF_WIDTH,
} from './expedition.js';
import { createRaidAudio } from './audio.js';
import { createMainSouls } from '../ui/main-souls.js';
import { createDeathPresentation, resultDelay } from './death-presentation.js';
import { createSoulOwners } from '../ui/soul-owners.js';
import { createSoulTimers } from '../ui/soul-timers.js';
import { createLootIcons } from '../ui/loot-icons.js';
import { createRaidEmotes } from '../ui/raid-emotes.js';
import { createRaidHud, prepareRaidOverlay } from '../ui/raid-hud.js';
import { createVolley, volleyHazard } from './volley.js';
import { createVolleyVisuals } from './volley-visuals.js';
import { createGroundWarning } from './ground-warning.js';
import { dashDistanceAt } from './dash-motion.js';
import {
    createDashRollPresentation,
    createDashRollTrail,
    DASH_ROLL_RECOVERY_MS,
} from './dash-roll.js';
import { createPixelMotion } from './actor-pixel-layer.js';
import {
    createCombatRules,
    createDashRules,
    DUNGEON,
    SOUL_AI,
    RUNTIME,
    time,
    DT,
} from './rules.js';
import { RaidParticipant, applyRaidCommands, raidExhausted } from './participant.js';
import {
    BOSS_POSES,
    UNIT_POSES,
    capturePose,
    restorePose,
    restoreUnit,
    restoreBoss,
    LOCAL_RAID_READER,
    RAID_CHECKPOINT_CAPTURE,
    RAID_CHECKPOINT_VERSION,
} from './checkpoint.js';
import { RaidJoinError, loadRaidSession, removeRaidSession, storeRaidSession } from './entry.js';
import { createRaidConnection } from './online-client.js';
import { createConfirmedRaidSettlement } from './settlement.js';
import { RAID_EDGE, RAID_LOOT_GRACE_MS, RAID_NETWORK_SETTINGS } from './network-settings.js';
import { createRaidActors } from './actors.js';
import { createArcherPresentation } from './archer-presentation.js';
import { createBossPresentation } from './boss-presentation.js';
import { createEffectPresentation } from './effect-presentation.js';
import {
    RaidRenderPose,
    RaidLimbPose,
    applyRaidRenderPose,
    captureRaidRenderPose,
    RAID_RENDER_MIN_HZ,
    sampleArrowArc,
} from './render-presentation.js';
import { createArrowPresentation, createStuckArrowPresentation } from './arrow-presentation.js';
import { parseGuestProfile, formatGuestDisplayTag } from '../vendor/gamekit/transport.js';
import { CorrectionOffset, PresentationRuntime } from '../vendor/gamekit/multiplayer.js';
import * as THREE from 'three';
import { createLoop, FramePacer } from '../vendor/gamekit/simloop.js';
import { ActionState, createDOMInput } from '../vendor/gamekit/input.js';
import {
    RESONANCE,
    arrowFamily,
    canUseResonance,
    creditResonance,
    isResonance,
    resonanceBowPose,
    resonanceDamageShare,
} from './resonance.js';
import { createVolleyNumbers } from './volley-numbers.js';
import { createResonanceVfx } from './resonance-vfx.js';
import { createRaidInput, neutralRaidInput } from './raid-input.js';
import { SeededPRNG, statelessRandom } from '../vendor/gamekit/deterministic.js';
import { createPoseCorrection, RenderStats, waitForGpu } from '../vendor/gamekit/three-kit.js';
import { ObjectPool } from '../vendor/gamekit/object-pool.js';
import {
    BASE,
    DEFINITIONS,
    tierInfo,
    mitigatedDamage,
    validateRaidLoadout,
} from '../progression/model.js';
import { GAMEKIT_VERSION } from '../version.js';
import {
    ART,
    ART_STYLE,
    ART_RAID_FOG,
    artWorld,
    buildDiorama,
    makeDioramaPost,
} from './diorama.js';

const ROLLBACK_BLEND_MS = 100;
const POSITION_AXES = ['x', 'y', 'z'];
const BOSS_FLASH_INTENSITY = 0.95;
const COMIC_POP_LIMIT = 32;
const ALLY_HIT_POP_LIMIT = COMIC_POP_LIMIT / 4;
const SHOWCASE_SOUL_TARGET = 5;
const SHOWCASE_EARLY_DASH_CHANCE = 0.25;

// A spent slot starts a serial refill. Another use does not reset an in-flight refill.
function spendRoll(unit, time) {
    unit.dashCharges--;
    if (unit.dashCooldown <= 0) unit.dashCooldown = time.start(unit.dash.cooldownMs);
}

function advanceRollRefill(unit, time) {
    if (unit.dashCharges >= unit.dash.charges) return;
    unit.dashCooldown = time.advance(unit.dashCooldown);
    if (!time.done(unit.dashCooldown)) return;
    unit.dashCharges++;
    unit.dashCooldown = unit.dashCharges < unit.dash.charges ? time.start(unit.dash.cooldownMs) : 0;
}

function consumeSeed(unit) {
    const damage = unit.seedDamage;
    unit.seedClock = unit.seedDamage = 0;
    return damage;
}

export async function mountRaid({
    firstRaid,
    rehearsal,
    dungeonExpedition = false,
    launchSeed,
    launchProfile,
    dungeonTier,
    activeRun,
    onlineConfig,
    preview,
    appMode,
    routeTo,
    completeProductRaid,
    saveFieldLoot,
    retryProductRaid,
    resultRaidAction,
    showStatus,
    readonlyTile,
    getItem,
    reloadAfterConflict,
}) {
    const campaignRng = new SeededPRNG(launchSeed);
    const COMBAT = createCombatRules(dungeonTier);
    const encounter = bossForTier(dungeonTier);
    const { form } = encounter;
    const twins = form === 'twins';
    const charge = twins || form === 'boar';
    const wave = form === 'toad' || form === 'storm';
    const loading = document.getElementById('loading');
    document.querySelector('#mori-card img').src =
        './src/assets/archer-' + normalizeLook(launchProfile.look) + '.png';
    let online = null;
    let emotes = null;
    let restoring = false;
    let onlineReady = false;
    let replayingRaid = false;
    const audio = appMode === 'raid' || rehearsal ? createRaidAudio() : null;
    function cue(event) {
        if (!restoring && !replayingRaid && !document.hidden) audio?.play(event);
    }
    const settingsToggle = document.getElementById('raid-settings-toggle');
    const settings = document.getElementById('raid-settings');
    const soundButton = document.getElementById('raid-sound');
    if (audio) {
        const syncSound = () => {
            soundButton.setAttribute('aria-pressed', String(!audio.muted));
            soundButton.title = audio.muted ? '효과음 켜기' : '효과음 끄기';
        };
        settingsToggle.hidden = false;
        syncSound();
        soundButton.onclick = () => {
            audio.setMuted(!audio.muted);
            syncSound();
            if (!audio.muted) cue('soulRecover');
        };
        window.addEventListener('pagehide', () => audio.reset());
    }
    let authorityTick = null;
    // ==========================================
    // 1. RENDERER & SKY-ISLE DIORAMA CAMERA
    // ==========================================
    const container = document.getElementById('canvas-container');
    const scene = new THREE.Scene();
    const paramsArt = new URLSearchParams(location.search),
        artMode = ['R1', 'R2', 'R3'].includes(paramsArt.get('scene'))
            ? paramsArt.get('scene')
            : 'R4';
    const referenceArt = artMode !== 'R4',
        artMobile = matchMedia('(pointer: coarse)').matches || innerWidth < 700;
    const qualityArt = artMobile ? ART.quality.mobile : ART.quality.desktop;
    const pixelPreview = paramsArt.get('debug') === '1' ? paramsArt.get('pixel') : null;
    const pixelHeight =
        referenceArt || pixelPreview === '0'
            ? 0
            : pixelPreview === '144'
              ? 144
              : ART.post.pixelHeight;
    scene.background = new THREE.Color(ART.sky);
    // Linear start distance avoids washing out the actual combat range.
    scene.fog = new THREE.Fog(
        ART.fog,
        referenceArt ? ART.views[artMode].fogNear : ART_RAID_FOG[0],
        referenceArt ? ART.views[artMode].fogFar : ART_RAID_FOG[1],
    );
    let zoomLevel = 22;
    const aspect = innerWidth / Math.max(1, innerHeight),
        artView = ART.views[artMode];
    const camera = referenceArt
        ? new THREE.PerspectiveCamera(artView.fov, aspect, 0.1, 240)
        : new THREE.OrthographicCamera(
              -zoomLevel * aspect,
              zoomLevel * aspect,
              zoomLevel,
              -zoomLevel,
              0.1,
              240,
          );
    const camOffset = new THREE.Vector3(29, 30, 29); // v6 combat framing retained pending approval
    camera.position.copy(camOffset);
    camera.lookAt(0, 1.5, 0);
    const renderer = new THREE.WebGLRenderer({
        antialias: true,
        powerPreference: 'high-performance',
    });
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, qualityArt.dpr));
    renderer.setSize(innerWidth, innerHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = ART.post.exposure;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(renderer.domElement);
    scene.add(
        new THREE.HemisphereLight(
            ART.hemisphere.sky,
            ART.hemisphere.ground,
            ART.hemisphere.intensity,
        ),
    );
    scene.add(new THREE.AmbientLight(ART.ambient.color, ART.ambient.intensity));
    const sunLight = new THREE.DirectionalLight(ART.sun, ART.sunIntensity),
        sunEl = (ART.sunElevation * Math.PI) / 180,
        sunAz = (ART.sunAzimuth * Math.PI) / 180;
    sunLight.position
        .set(Math.sin(sunAz) * Math.cos(sunEl), Math.sin(sunEl), Math.cos(sunAz) * Math.cos(sunEl))
        .multiplyScalar(55);
    sunLight.castShadow = true;
    const shadowSize = artMobile ? ART.shadow.mobile : ART.shadow.desktop;
    sunLight.shadow.mapSize.set(shadowSize, shadowSize);
    const d = ART.shadow.coverage / 2;
    Object.assign(sunLight.shadow.camera, {
        left: -d,
        right: d,
        top: d,
        bottom: -d,
        near: 1,
        far: 130,
    });
    sunLight.shadow.camera.updateProjectionMatrix();
    sunLight.shadow.bias = ART.shadow.bias;
    sunLight.shadow.normalBias = ART.shadow.normalBias;
    scene.add(sunLight);
    scene.add(sunLight.target);
    const fillLight = new THREE.DirectionalLight(ART.fill.color, ART.fill.intensity);
    fillLight.position.copy(camOffset);
    scene.add(fillLight);
    scene.add(fillLight.target);
    const bossCoreLight = new THREE.PointLight(0x38bdf8, 2.2, 14);
    bossCoreLight.position.set(0, 3.8, 0);
    scene.add(bossCoreLight);
    const artData = artWorld(artMode, artMobile),
        artLandscape = buildDiorama(THREE, renderer, scene, artData, artMobile),
        artPost = makeDioramaPost(THREE, renderer, artMobile, pixelHeight);
    let artPostEnabled = appMode === 'raid' || preview || paramsArt.get('post') !== '0';
    const artPostBtn = document.getElementById('art-post');
    function paintArtPost() {
        artPostBtn.textContent = '후처리 ' + (artPostEnabled ? 'ON' : 'OFF');
    }
    paintArtPost();
    artPostBtn.onclick = () => {
        artPostEnabled = !artPostEnabled;
        paintArtPost();
        for (const a of document.querySelectorAll('[data-art], [data-style]')) {
            const u = new URL(a.href);
            if (artPostEnabled) u.searchParams.delete('post');
            else u.searchParams.set('post', '0');
            a.href = u.href;
        }
    };
    for (const a of document.querySelectorAll('[data-art], [data-style]')) {
        const q = new URLSearchParams(location.search);
        q.set('scene', a.dataset.art || artMode);
        q.set('style', a.dataset.style || ART_STYLE);
        if (!artPostEnabled) q.set('post', '0');
        else q.delete('post');
        a.href = '?' + q.toString();
        const active = a.dataset.art === artMode || a.dataset.style === ART_STYLE;
        a.classList.toggle('active', active);
        a.setAttribute('aria-current', active ? 'page' : 'false');
    }
    window.addEventListener('keydown', (e) => {
        if (e.code === 'KeyH' && !e.repeat) document.body.classList.toggle('art-hide-ui');
    });
    if (paramsArt.get('clean') === '1') document.body.classList.add('art-hide-ui');
    // ==========================================
    // 3. FLOATING SKY-ISLE RUINS & CLOUDS
    // ==========================================
    const boxGeo = new THREE.BoxGeometry(1, 1, 1);
    const effects = createEffectPresentation(THREE, renderer, scene, makeBox);
    const bossPresentation = createBossPresentation(THREE, {
        scene,
        geometry: boxGeo,
        createMaterial: artLandscape.createMaterial,
        inferPack,
    });
    const maxArchers =
        RAID_NETWORK_SETTINGS.capacity * (DUNGEON.maxRevives + 2) +
        (activeRun ? MAX_DUNGEON_MOBS : 0);
    const actorPixels =
        paramsArt.get('debug') === '1' && paramsArt.get('actorpixel') === '0'
            ? null
            : artPost.configureActors(
                  maxArchers,
                  paramsArt.get('debug') === '1' && paramsArt.get('actordensity') === '1' ? 1 : 2,
              );
    if (actorPixels)
        scene.traverse((object) => {
            if (object.isLight) object.layers.enable(actorPixels.layer);
        });
    const archerPresentation = createArcherPresentation(THREE, {
        scene,
        geometry: boxGeo,
        maxArchers,
        pixelLayer: actorPixels,
        inferPack,
        createMaterial: artLandscape.createMaterial,
    });
    const actors = createRaidActors(archerPresentation);
    function disposeMesh(mesh) {
        mesh.material?.dispose();
    }
    function disposeGroup(group) {
        for (const child of group.children) disposeGroup(child);
        if (group.material) disposeMesh(group);
    }

    function inferPack(color, opts = {}) {
        if (opts.pack) return opts.pack;
        if (opts.emissive) return 'emissive';
        const c = new THREE.Color(color),
            hsl = { h: 0, s: 0, l: 0 };
        c.getHSL(hsl);
        if (hsl.s < 0.12 && hsl.l > 0.45) return 'stone';
        if (hsl.s < 0.18 && hsl.l < 0.4) return 'stone';
        if (hsl.h > 0.07 && hsl.h < 0.16 && hsl.s > 0.35) return 'trim';
        if (hsl.h > 0.05 && hsl.h < 0.11 && hsl.l < 0.55) return 'wood';
        if (hsl.h > 0.52 && hsl.h < 0.64) return 'cloth';
        if (hsl.h > 0.05 && hsl.h < 0.13 && hsl.s < 0.45 && hsl.l > 0.65) return 'skin';
        return 'generic';
    }
    function makeBox(w, h, d, color, opts = {}) {
        const mat = artLandscape.createMaterial(inferPack(color, opts), {
            color,
            roughness: opts.roughness ?? 0.77,
            metalness: opts.metalness ?? 0.08,
            emissive: opts.emissive ?? 0x000000,
            emissiveIntensity: opts.emissiveIntensity ?? 0,
            transparent: opts.transparent ?? false,
            opacity: opts.opacity ?? 1,
            aoMapIntensity: opts.aoMapIntensity ?? 0.84,
        });
        const m = new THREE.Mesh(boxGeo, mat);
        m.scale.set(w, h, d);
        m.castShadow = opts.castShadow ?? !opts.transparent;
        m.receiveShadow = opts.receiveShadow ?? true;
        return m;
    }

    // Landscape is built above. The original physics arena remains [-19.8,19.8]^2 at y=0.
    // Keep the original island's closed underside, now styled as a rocky shelf below the new surroundings.
    if (!referenceArt) {
        const cliff = new THREE.Group();
        for (const [w, h, y, col] of [
            [66, 2, -2.8, 0x555d58],
            [57, 3, -5.2, 0x49534c],
            [46, 3, -8, 0x3b443e],
            [33, 3.5, -11, 0x323c36],
        ]) {
            const layer = makeBox(w, h, w, col, { castShadow: false, receiveShadow: true });
            layer.position.y = y;
            cliff.add(layer);
        }
        scene.add(cliff);
    }
    const clouds = [];

    // ==========================================
    // 4. JUICE, ARROWS & ARC TRAJECTORY SYSTEM
    // ==========================================
    const debrisPool = [];
    const DEBRIS_CAPACITY = 170;
    const debrisObjects = new ObjectPool(
        () => ({
            pos: new THREE.Vector3(),
            vel: new THREE.Vector3(),
            rotation: new THREE.Vector3(),
            spin: new THREE.Vector3(),
            color: new THREE.Color(),
            size: 0,
            life: 0,
        }),
        null,
        DEBRIS_CAPACITY,
    );
    const debrisBatch = new THREE.InstancedMesh(
        boxGeo,
        new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.58, metalness: 0.08 }),
        DEBRIS_CAPACITY,
    );
    const debrisTransform = new THREE.Object3D();
    debrisBatch.castShadow = true;
    debrisBatch.receiveShadow = false;
    debrisBatch.frustumCulled = false;
    // Allocate and warm the instance-color variant before play.
    for (let i = 0; i < DEBRIS_CAPACITY; i++) debrisBatch.setColorAt(i, new THREE.Color(0xffffff));
    debrisTransform.scale.setScalar(0);
    debrisTransform.updateMatrix();
    debrisBatch.setMatrixAt(0, debrisTransform.matrix);
    debrisBatch.count = 1;
    scene.add(debrisBatch);
    const shockwaves = [];
    const resonanceVfx = createResonanceVfx(THREE, scene);
    const volleyNumbers = createVolleyNumbers(THREE);
    const arrows = [];
    const flashing = new Set();
    let hurtFlash = 0;
    let screenShake = 0;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

    function triggerShake(val) {
        if (replayingRaid || reducedMotion.matches) return;
        screenShake = Math.min(1.4, Math.max(screenShake, val));
    }

    function flashMesh(mesh, duration = 0.08) {
        if (replayingRaid) return;
        if (!mesh || !mesh.material) return;
        if (mesh.userData.origEmissive === undefined) {
            mesh.userData.origEmissive = mesh.material.emissive.getHex();
            mesh.userData.origEmissiveInt = mesh.material.emissiveIntensity;
        }
        mesh.material.emissive.setHex(0xffffff);
        mesh.material.emissiveIntensity = BOSS_FLASH_INTENSITY;
        mesh.userData.flashTimer = duration;
        flashing.add(mesh);
    }

    function spawnDebris(pos, color, count = 6, force = 8) {
        if (replayingRaid) return;
        const available = Math.min(count, Math.max(0, DEBRIS_CAPACITY - debrisPool.length));
        for (let i = 0; i < available; i++) {
            const p = debrisObjects.acquire();
            p.size = 0.18 + Math.random() * 0.22;
            p.color.setHex(color);
            p.pos.copy(pos);
            p.pos.y += 0.6;
            p.rotation.set(0, 0, 0);
            const angle = Math.random() * Math.PI * 2,
                speed = (0.3 + Math.random() * 0.7) * force;
            p.vel.set(Math.cos(angle) * speed, 4 + Math.random() * force, Math.sin(angle) * speed);
            p.spin.set(
                (Math.random() - 0.5) * 15,
                (Math.random() - 0.5) * 15,
                (Math.random() - 0.5) * 15,
            );
            p.life = 0.7 + Math.random() * 0.4;
            debrisPool.push(p);
        }
    }
    function syncDebrisBatch() {
        for (let i = 0; i < debrisPool.length; i++) {
            const p = debrisPool[i];
            debrisTransform.position.copy(p.pos);
            debrisTransform.rotation.set(p.rotation.x, p.rotation.y, p.rotation.z);
            debrisTransform.scale.setScalar(p.size);
            debrisTransform.updateMatrix();
            debrisBatch.setMatrixAt(i, debrisTransform.matrix);
            debrisBatch.setColorAt(i, p.color);
        }
        debrisBatch.count = debrisPool.length;
        if (!debrisBatch.count) return;
        debrisBatch.instanceMatrix.needsUpdate = true;
        debrisBatch.instanceColor.needsUpdate = true;
    }

    function spawnShockwaveRing(pos, maxRadius = 6.5, color = 0x38bdf8) {
        if (replayingRaid) return;
        const ring = effects.makeGround('shockwave', color, 0.9);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(pos.x, 0.08, pos.z);
        scene.add(ring);
        shockwaves.push({ mesh: ring, age: 0, maxAge: 0.42, maxRadius });
    }

    // The impact flash covers the exact damaging disk at the hit tick; the
    // expanding ring is secondary feedback, not a second damage event.
    function spawnBossImpact(point, radius, color) {
        cue('slam');
        if (replayingRaid) return;
        const disk = effects.makeGround('bossDisk', color, 0.26);
        disk.rotation.x = -Math.PI / 2;
        disk.position.set(point.x, 0.09, point.z);
        disk.scale.set(radius, radius, 1);
        scene.add(disk);
        shockwaves.push({ mesh: disk, age: 0, maxAge: 0.2, maxRadius: radius, kind: 'bossDisk' });
        const ring = effects.makeGround('bossRing', color, 0.9);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(point.x, 0.11, point.z);
        ring.scale.set(radius * 0.12, radius * 0.12, 1);
        scene.add(ring);
        shockwaves.push({ mesh: ring, age: 0, maxAge: 0.42, maxRadius: radius, kind: 'bossRing' });
    }

    function spawnComicText(
        worldPos,
        text,
        color = '#ffffff',
        size = '18px',
        style = '',
        volley = null,
    ) {
        if (replayingRaid) return;
        // A teammate volley must not consume the space for dodge, damage or rescue feedback.
        if (
            document.querySelectorAll('.comic-pop').length >= COMIC_POP_LIMIT ||
            (style.includes('ally-hit-pop') &&
                document.querySelectorAll('.comic-pop.ally-hit-pop').length >= ALLY_HIT_POP_LIMIT)
        )
            return;
        if (volley) {
            const el = document.createElement('div');
            el.className = `comic-pop ${style}`;
            el.style.color = color;
            el.style.fontSize = size;
            el.textContent = text;
            document.body.appendChild(el);
            volleyNumbers.add(el, volley, Number.parseFloat(size), volleyNumberClock());
            return el;
        }
        const p = worldPos.clone();
        p.y += 2.0;
        p.project(camera);
        const x = (p.x * 0.5 + 0.5) * window.innerWidth;
        const y = (-(p.y * 0.5) + 0.5) * window.innerHeight;

        const el = document.createElement('div');
        el.className = style ? `comic-pop ${style}` : 'comic-pop';
        el.style.left = `${style === 'seed-burst-pop' ? clamp(x, 65, window.innerWidth - 65) : x}px`;
        if (style === 'dodge-pop' && x < 86) el.style.setProperty('--dodge-x', '14px');
        el.style.top = `${y}px`;
        el.style.color = color;
        el.style.fontSize = size;
        el.textContent = text;
        document.body.appendChild(el);
        setTimeout(() => el.remove(), style === 'dodge-pop' ? 380 : 720);
        return el;
    }

    // ==========================================
    // 5. SKY-ISLE COLOSSUS BOSS (1.1x USER SPEED + FASTER CADENCE)
    // ==========================================
    const boss = {
        root: new THREE.Group(),
        torso: new THREE.Group(),
        head: new THREE.Group(),
        leftLeg: new THREE.Group(),
        rightLeg: new THREE.Group(),
        rightArmPivot: new THREE.Group(),
        drillBit: new THREE.Group(),
        leftArmPivot: new THREE.Group(),
        coreMesh: null,
        armorChunks: [],
        hp: tierInfo(dungeonTier).hp,
        maxHp: tierInfo(dungeonTier).hp,
        phase2: false,
        hitReaction: 0,
        state: 'IDLE',
        stateTimer: 0,
        rangedCooldown: 0,
        sinceVolley: 0,
        action: null,
        basicCount: 0,
        specialCount: 0,
        patternSeed: launchSeed,
        lastRoll: {},
        staggerDamage: 0,
        staggerCooldown: 0,
        downTimer: 0,
    };

    const tierCombat = tierInfo(dungeonTier);
    const equippedWeapon = activeRun?.loadout.weapon
        ? DEFINITIONS[activeRun.loadout.weapon.defId].name
        : '기본 활';
    const raid = {
        status: 'playing',
        reason: null,
        resultClock: 0,
        finishedAt: null,
        lootUntil: null,
    };
    const limitTicks = time.ceilTicks(DUNGEON.raidLimitMs);
    const lootTicks = time.ceilTicks(RAID_LOOT_GRACE_MS);
    const finale = document.getElementById('raid-finale');
    let finaleStarted = null;
    let lastFinaleFrame = 0;
    const deathFx = createDeathPresentation(THREE, scene, camera, camOffset, boss);
    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const planarDistance = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
    const wrapAngle = (a) => Math.atan2(Math.sin(a), Math.cos(a));
    const toward = (a, b) => new THREE.Vector3(b.x - a.x, 0, b.z - a.z);

    const giant = buildGiantRig(THREE, boss, bossPresentation, form);
    const { chestMain } = giant;
    const motion = createBossMotion();
    const renderBackups = (form === 'storm' ? BOSS_POSES : ['root']).map((key) => ({
        node: boss[key],
        pose: {},
    }));

    const telegraph = new THREE.Group();
    const warning = createGroundWarning(THREE, !preview && !referenceArt);
    telegraph.add(warning.disk);
    telegraph.position.y = 0.075;
    telegraph.visible = false;
    scene.add(telegraph);
    // Two ground-level wind fronts are swept by the arms, rather than stretching the arm meshes.
    // Preallocate once. The same sweep interval drives the visual and hit test.
    const WIND_SEGMENTS = 16;
    const windVertices = new Float32Array(2 * WIND_SEGMENTS * 9);
    const windGeometry = new THREE.BufferGeometry();
    windGeometry.setAttribute(
        'position',
        new THREE.BufferAttribute(windVertices, 3).setUsage(THREE.DynamicDrawUsage),
    );
    const sweepWind = new THREE.Mesh(
        windGeometry,
        new THREE.MeshBasicMaterial({
            color: 0xb3edff,
            side: THREE.DoubleSide,
            transparent: true,
            opacity: 0.34,
            depthWrite: false,
        }),
    );
    sweepWind.frustumCulled = false;
    sweepWind.visible = false;
    scene.add(sweepWind);
    const pendingSweepWind = { dirty: false, radius: 0, middle: 0, halfAngle: 0 };
    class BossPose extends RaidRenderPose {
        static capture(out, node, phase) {
            captureRaidRenderPose(out, node, simTick);
            if (phase === 'snapshot') out.ry = motion.get(simTick)?.yaw ?? out.ry;
            return out;
        }
    }
    const bossActor = actors.create(boss, { adapter: BossPose, poses: BOSS_POSES });
    for (const part of ['torso', 'leftLeg', 'rightLeg', 'leftArmPivot', 'rightArmPivot'])
        bossActor.add(boss[part]);
    scene.add(boss.root);
    const creatureFactory =
        form === 'bear'
            ? (await import('./bear.js')).createBear
            : charge
              ? (await import('./boar.js')).createBoar
              : form === 'toad'
                ? (await import('./toad.js')).createToad
                : form === 'wyvern'
                  ? (await import('./wyvern.js')).createWyvern
                  : null;
    const creature = creatureFactory?.(THREE);
    const twin = twins ? creatureFactory(THREE, true) : null;
    if (creature) {
        boss.torso.visible = boss.leftLeg.visible = boss.rightLeg.visible = false;
        boss.root.add(creature.root);
        if (twin) {
            boss.root.position.z = -10;
            scene.add(twin.root);
        }
    } else bossPresentation.register(boss.root);
    const dungeon = activeRun
        ? createDungeonEncounter(THREE, scene, makeBox, launchSeed, actors)
        : null;
    const fieldLoot = dungeon ? createFieldLoot(launchSeed, dungeonTier) : null;
    const drawLootMarkers = fieldLoot ? createLootMarkers(THREE, scene) : null;
    const drawLootIcons = fieldLoot
        ? createLootIcons(document.getElementById('loot-labels'), new THREE.Vector3())
        : null;
    const lootTimeline = new Map();
    let lootRevision = -1;
    let savedLootStamp = '';
    let confirmedLoot = { receipts: [], firstRoom: false };
    function stageLoot(tick) {
        if (!fieldLoot || fieldLoot.revision === lootRevision || player.id < 0) return;
        lootRevision = fieldLoot.revision;
        lootTimeline.set(tick, fieldLoot.forPlayer(player.id));
    }
    function publishLoot(boundary) {
        for (const [tick, snapshot] of lootTimeline) {
            if (tick >= boundary) continue;
            confirmedLoot = snapshot;
            lootTimeline.delete(tick);
        }
        const stamp =
            confirmedLoot.receipts.map((r) => r.key).join(',') + ':' + confirmedLoot.firstRoom;
        if (stamp !== savedLootStamp && (confirmedLoot.receipts.length || confirmedLoot.firstRoom))
            saveFieldLoot?.(confirmedLoot);
        savedLootStamp = stamp;
    }
    const roomNotice = dungeon && document.getElementById('expedition-room');
    function syncDungeonBoss() {
        if (!dungeon) return;
        bossCoreLight.visible = boss.root.visible = !dungeon.active;
        if (twin) twin.root.visible = !dungeon.active;
    }
    syncDungeonBoss();
    const drawEncounter = createEncounterFx(THREE, scene, { charge, twins, wave });
    function secondBoar() {
        const a = boss.action;
        if (a?.kind !== 'LEAP' || a.phase !== 'ACTIVE') return twinPoint(boss.root.position);
        const p = a.pattern;
        const t = time.elapsedMs(a.clock, p.activeMs) / p.activeMs;
        return twinPoint(a.origin.clone().lerp(a.point, chargeProgress(p, t, true)));
    }
    function nearestBody(pos) {
        const primary = boss.root.position;
        if (!twins) return primary;
        const other = secondBoar();
        return planarDistance(pos, other) < planarDistance(pos, primary) ? other : primary;
    }
    const stuckArrows = createStuckArrowPresentation(THREE, boss.torso, makeBox);
    scene.onBeforeRender = (_renderer, _scene, drawCamera) => {
        submitSweepWind();
        bossPresentation.render();
        stuckArrows.submit();
        effects.prepare(drawCamera);
    };

    const archerImpact = {
        [SHOT.heavy]: { sound: 'heavyHit', color: 0xffd477, text: '#ffe29a', count: 5, force: 8 },
        [SHOT.seed]: { sound: 'seedHit', color: 0xbbf78a, text: '#e2ffc1', count: 2, force: 4 },
        [SHOT.burst]: { sound: 'quickHit', color: 0xa3edff, text: '#bcefff', count: 2, force: 5 },
        seedBurst: { sound: 'seedBurst', color: 0xa3e635, text: '#d9f99d', count: 6, force: 5 },
    };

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
        const damage = volley
            ? boosted
                ? volley.resonanceBoosted
                : dmg
            : Math.round(dmg * (boosted ? 1.35 : 1));
        if (damage <= 0) return;
        const dealt = Math.min(boss.hp, damage);
        boss.hp = Math.max(0, boss.hp - damage);
        attacker.participant.contribute(dealt);
        const localHit = attacker === player;
        const ownVolley = volley && (localHit || attacker.ownerId === player.id);
        const impact = volley
            ? archerImpact[arrowFamily(volley)]
            : !preview && localHit && archerImpact[shot];
        if (volley ? ownVolley : localHit) cue(impact?.sound || 'hit');
        if (boss.state !== 'DOWN') {
            boss.staggerDamage = Math.min(
                boss.maxHp * COMBAT.stagger.fraction,
                boss.staggerDamage + damage * (isScatter ? 1.25 : 0.85),
            );
        }
        if (attacker.isPlayer && isScatter && boss.hitReaction <= 0)
            boss.hitReaction = time.start(40);

        const brokenCount = Math.floor((1 - boss.hp / boss.maxHp) * boss.armorChunks.length + 1e-8);
        boss.armorChunks.forEach((chunk, idx) => {
            if (idx >= brokenCount || !chunk.visible) return;
            chunk.visible = false;
            cue('break');
            const wp = chunk.getWorldPosition(new THREE.Vector3());
            spawnDebris(wp, 0xfbbf24, 15, 11);
            spawnComicText(
                wp,
                form === 'bear' ? '이끼 갑옷 파괴!' : '갑주 파쇄!',
                '#fde047',
                '21px',
            );
            triggerShake(0.5);
        });

        if (!boss.phase2 && boss.hp <= boss.maxHp * 0.55 && boss.hp > 0) {
            boss.phase2 = true;
            spawnShockwaveRing(boss.root.position, 8.5, form === 'bear' ? 0xffbd35 : 0x38bdf8);
            spawnComicText(
                boss.root.position.clone().add(new THREE.Vector3(0, 4.5, 0)),
                encounter.phases[1] + '!',
                form === 'bear' ? '#ffda73' : '#7dd3fc',
                '25px',
            );
            triggerShake(0.75);
        }

        flashMesh(boss.phase2 ? boss.coreMesh : chestMain, 0.065);
        spawnDebris(
            hitPos,
            impact?.color ?? (isScatter ? 0xfde047 : 0x7dd3fc),
            impact?.count ??
                (localHit || attacker.isUserSoul || (preview && attacker.isPlayer)
                    ? isScatter
                        ? 3
                        : 2
                    : 1),
            impact?.force ?? (isScatter ? 7 : 4),
        );

        if (volley || attacker.isPlayer || (attacker.isUserSoul && isScatter)) {
            if (localHit) {
                const shake = preview
                    ? isScatter
                        ? 0.16
                        : 0.06
                    : shot === SHOT.heavy
                      ? 0.26
                      : shot === SHOT.burst
                        ? 0
                        : 0.06;
                triggerShake(shake);
            }
            // Leave the space over the boss clear during a projectile launch.
            const ownSeedBurst = !preview && localHit && shot === 'seedBurst';
            const popAt =
                !volley && boss.action?.kind === 'BOLT'
                    ? hitPos.clone().add(new THREE.Vector3(2.6, 0, -2.6))
                    : hitPos;
            const damagePop = spawnComicText(
                popAt,
                ownSeedBurst ? `씨앗 폭발 ${integerText(dealt)}` : integerText(dealt),
                impact?.text ??
                    (attacker.isUserSoul ? '#c4b5fd' : isScatter ? '#fde047' : '#e0f2fe'),
                volley
                    ? ownVolley
                        ? '15px'
                        : '12px'
                    : preview
                      ? isScatter
                          ? '18px'
                          : '14px'
                      : shot === SHOT.heavy && localHit
                        ? '21px'
                        : isScatter && localHit
                          ? '17px'
                          : '14px',
                volley
                    ? ownVolley || preview
                        ? 'volley-hit-pop'
                        : 'volley-hit-pop ally-hit-pop'
                    : ownSeedBurst
                      ? 'seed-burst-pop'
                      : preview || localHit || attacker.ownerId === player.id
                        ? ''
                        : 'ally-hit-pop',
                volley,
            );
            damagePop?.classList.add('boss-hit-pop');
        }

        if (boss.hp === 0) {
            boss.state = 'DEAD';
            boss.action = null;
            boss.stateTimer = 0;
            telegraph.visible = false;
            triggerShake(1.1);
            spawnShockwaveRing(boss.root.position, 10, 0xfbbf24);
            spawnDebris(
                boss.root.position.clone().add(new THREE.Vector3(0, 3, 0)),
                0xfbbf24,
                42,
                15,
            );
            if (!onlineConfig) {
                spawnComicText(
                    boss.root.position.clone().add(new THREE.Vector3(0, 4, 0)),
                    encounter.name + ' 토벌!',
                    '#fde047',
                    '28px',
                );
            }
            if (fieldLoot) {
                fieldLoot.boss(BOSS_DEPTH, dungeon.constrain(boss.root.position.clone()), simTick);
                raid.lootUntil = simTick + lootTicks;
            } else finishRaid('cleared');
        }
    }

    // End the dungeon rather than respawning the boss in the same attempt.
    function settlementFacts() {
        const souls = units.filter((u) => u.isUserSoul && u.ownerId === player.id);
        return {
            outcome: raid.status,
            reason: raid.reason,
            personalDamage: player.participant.damage,
            damage: (1 - boss.hp / boss.maxHp) * 100,
            souls: souls.length,
            activeSouls: souls.filter((u) => u.hp > 0).length,
            revives: player.participant.revivesRemaining,
            loot: fieldLoot?.forPlayer(player.id),
        };
    }
    const settlement = createConfirmedRaidSettlement((facts) => {
        presentRaidResult(facts);
        online.finish();
        if (activeRun) persistRaidReward();
        setTimeout(showRaidResult, resultDelay(facts.reason));
    });
    function presentRaidResult(facts) {
        destroyEmotes();
        if (facts.outcome === 'cleared') cue('clear');
        else {
            // Online endings start only after the authoritative boundary is sealed.
            finaleStarted = performance.now();
            lastFinaleFrame = finaleStarted;
            finale.dataset.ending = facts.reason;
            document.body.classList.add('raid-ending');
            document.querySelectorAll('.comic-pop').forEach((node) => node.remove());
            cue(facts.reason === 'timeout' ? 'timeout' : 'wipe');
        }
        settings.hidePopover();
        settingsToggle.hidden = true;
        resetInputs();
        exitRaid.hidden = true;
        document.getElementById('hud').inert = true;
        document.getElementById('raid-result').dataset.outcome = facts.outcome;
        document.getElementById('raid-result-stage').textContent = dungeon
            ? `${dungeonTier}단계 · ${dungeon.depth}/${BOSS_DEPTH}방`
            : `천공섬 · ${dungeonTier}단계`;
        document.getElementById('raid-result-title').textContent =
            facts.outcome === 'cleared'
                ? '던전 정복!'
                : facts.reason === 'timeout'
                  ? '시간 초과'
                  : '전원 탈락';
        document.getElementById('raid-result-detail').textContent =
            `나와 영혼의 피해 ${facts.personalDamage.toLocaleString('ko-KR', { maximumFractionDigits: 0 })} · 보스 체력 감소 ${Math.round(facts.damage)}%\n영혼 전력 ${facts.activeSouls} / ${facts.souls} · 남은 부활 ${facts.revives}회`;
        updateRaidHud();
    }
    function finishRaid(status, reason = null) {
        if (raid.status !== 'playing') return;
        raid.status = status;
        raid.reason = reason;
        telegraph.visible = false;
        sweepWind.visible = false;
        if (onlineConfig) {
            // Gameplay can reach a speculative terminal state. All outside effects wait for its seal.
            raid.finishedAt = authorityTick;
            return;
        }
        raid.resultClock = time.start(resultDelay(reason));
        presentRaidResult(settlementFacts());
        if (activeRun && !restoring) persistRaidReward();
    }
    let rewardInFlight = false,
        rewardSaved = false;
    async function persistRaidReward() {
        if (rewardInFlight || rewardSaved || (onlineConfig && !settlement.result)) return;
        const facts = settlement.result ?? settlementFacts();
        rewardInFlight = true;
        const state = document.getElementById('raid-reward-state'),
            retrySave = document.getElementById('reward-retry');
        for (const id of ['retry-raid', 'result-gear', 'result-home'])
            document.getElementById(id).disabled = true;
        retrySave.hidden = true;
        state.classList.remove('error');
        state.textContent = '전투 결과 저장 중…';
        try {
            await reloadAfterConflict();
            const r = await completeProductRaid(facts.outcome, {
                damage: facts.damage,
                souls: facts.souls,
                ...facts.loot,
            });
            if (r) {
                document.getElementById('raid-reward-items').innerHTML = r.items
                    .map(getItem)
                    .filter(Boolean)
                    .map(readonlyTile)
                    .join('');
                state.textContent = r.items.length
                    ? `루팅한 장비 ${r.items.length}개 · 저장 완료`
                    : '전투 결과 저장 완료 · 루팅한 장비 없음';
            }
            document.getElementById('retry-raid').textContent = resultRaidAction(
                facts.outcome,
            ).label;
            rewardSaved = true;
            for (const id of ['retry-raid', 'result-gear', 'result-home'])
                document.getElementById(id).disabled = false;
            const resultOverlay = document.getElementById('raid-result');
            if (!resultOverlay.hidden && document.activeElement === resultOverlay)
                document.getElementById('retry-raid').focus();
        } catch (error) {
            state.classList.add('error');
            state.textContent =
                '결과를 저장하지 못했습니다. 화면을 닫지 말고 다시 시도해 주세요.\n' +
                error.message;
            retrySave.hidden = false;
            if (!document.getElementById('raid-result').hidden) retrySave.focus();
        } finally {
            rewardInFlight = false;
        }
    }
    function showRaidResult() {
        if (preview) {
            location.reload();
            return;
        }
        if (onlineConfig && !settlement.result) return;
        document.getElementById('raid-result').hidden = false;
        online?.close();
        if (activeRun) {
            if (!rewardSaved) persistRaidReward();
            const target = document.getElementById(rewardSaved ? 'retry-raid' : 'raid-result');
            target.focus();
        } else {
            document.getElementById('raid-reward-state').textContent = rehearsal
                ? '연습 전투 · 저장 및 보상 없음'
                : '그래픽 실험실 · 저장 및 보상 없음';
            document.getElementById('retry-raid').focus();
        }
    }
    document.getElementById('reward-retry').onclick = persistRaidReward;
    document.getElementById('retry-raid').onclick = async () => {
        try {
            if (activeRun) {
                if (!rewardSaved) return;
                online?.close();
                await retryProductRaid((settlement.result ?? settlementFacts()).outcome);
            } else location.reload();
        } catch (e) {
            showStatus(e.message, true);
        }
    };
    document.getElementById('result-gear').onclick = () => {
        if (!activeRun || rewardSaved) {
            online?.close();
            routeTo('/equipment', true, activeRun ? { raidResultId: activeRun.id } : null);
        }
    };
    document.getElementById('result-home').onclick = () => {
        if (!activeRun || rewardSaved) {
            online?.close();
            routeTo('/', true);
        }
    };
    const exitRaid = document.getElementById('raid-exit');
    exitRaid.hidden = appMode !== 'raid' && !rehearsal;
    if (rehearsal) document.body.classList.add('product-raid');
    exitRaid.onclick = async () => {
        if (rehearsal) return routeTo('/', true);
        if (raid.status !== 'playing' || rewardInFlight) return;
        resetInputs();
        const question =
            player.participant.phase === 'eliminated'
                ? '관전을 끝내고 나갈까요? 이미 주운 장비는 남아요.'
                : '던전을 나갈까요? 이미 주운 장비는 남아요.';
        if (!confirm(question)) {
            view.focus({ preventScroll: true });
            return;
        }
        exitRaid.disabled = true;
        if (!online) raid.status = 'abandoned';
        try {
            await completeProductRaid('abandoned', {
                damage: (1 - boss.hp / boss.maxHp) * 100,
                souls: settlementFacts().souls,
                ...(onlineConfig ? confirmedLoot : fieldLoot?.forPlayer(player.id)),
            });
            online?.close();
            routeTo('/', true);
        } catch (e) {
            if (!online) raid.status = 'playing';
            showStatus(e.message, true);
            exitRaid.disabled = false;
        }
    };

    // ==========================================
    // 6. SOUL REMNANTS · PERSISTENT IDENTITY
    // ==========================================
    const soulWisps = [];

    function removeWisp(wisp) {
        actors.removeEffect(wisp.group);
        effects.removeWisp(wisp);
    }

    function spawnSoulWisp(soul) {
        if (soulWisps.some((w) => w.soul === soul)) return;
        const g = new THREE.Group();
        const { core, halo } = effects.makeWisp();
        halo.position.y = -0.15;
        g.add(core, halo);
        g.position.copy(soul.root.position);
        g.position.y = 0.9;
        actors.addEffect(scene, g);
        const a = soul.id * 2.399963 + soul.participant.deaths;
        soulWisps.push({
            group: g,
            core,
            halo,
            soul,
            vel: new THREE.Vector3(Math.cos(a) * 3.0, 5.8, Math.sin(a) * 3.0),
        });
    }

    function restoreSoul(wisp, owner) {
        const index = soulWisps.indexOf(wisp);
        const soul = wisp.soul;
        if (
            index < 0 ||
            soul.hp > 0 ||
            !soul.isUserSoul ||
            !owner.isPlayer ||
            owner.id !== soul.ownerId ||
            owner.hp <= 0 ||
            owner.offline
        )
            return false;
        // Restore the SAME entity; no extra army member or new ID on collection.
        soulWisps.splice(index, 1);
        soul.hp = soul.maxHp = DUNGEON.soulHp;
        soul.root.position.set(wisp.group.position.x, 0, wisp.group.position.z);
        soul.root.visible = true;

        resetArcherAction(soul);
        soul.impactProtection = 0;
        beginEmergence(soul, 'restore');
        removeWisp(wisp);
        spawnSoulBurst(soul.root.position, owner === player ? '내 영혼 복귀!' : null);
        return true;
    }

    function restoreOwnedSouls(owner) {
        for (const wisp of [...soulWisps]) {
            if (wisp.soul.ownerId === owner.id) restoreSoul(wisp, owner);
        }
    }

    // ==========================================
    // 7. SKY-ISLE ARCHERS & USER SOUL SWARM
    // ==========================================
    let simTick = 0,
        simTimeMs = 0,
        castSequence = 0;
    const units = [];
    const players = new Map();
    let localPlayerId = 'local';
    let nextUnitId = 100;

    // A rig can only return during the correction that removed its predicted soul.
    // The simulation state and registry handles always belong to the new birth.
    const retiredSouls = new Map();
    const soulBindPoses = new Map();
    function releaseRetiredSouls() {
        for (const soul of retiredSouls.values()) disposeGroup(soul.root);
        retiredSouls.clear();
    }

    function createArcherRig(look, isUserSoul) {
        const { makePart } = archerPresentation;
        const root = new THREE.Group();
        const spiritOpts = isUserSoul
            ? {
                  transparent: true,
                  opacity: 0.52,
                  emissive: 0x7c3aed,
                  emissiveIntensity: 0.45,
                  castShadow: false,
              }
            : {};

        const rig = new THREE.Group();
        const appearance = { THREE, makePart, rig, look, isUserSoul, spiritOpts };
        const { legL, legR, body, head } = createArcherLook(appearance);
        const { armL, armR, bowPivot, bowString, nockedArrow } = addArcherProps(appearance);
        root.add(rig);
        const parts = {
            root,
            rig,
            legL,
            legR,
            armL,
            armR,
            bowPivot,
            bowString,
            nockedArrow,
            body,
            head,
        };
        if (isUserSoul && onlineConfig && !soulBindPoses.has(look))
            soulBindPoses.set(
                look,
                UNIT_POSES.map((key) => capturePose(parts[key])),
            );
        return parts;
    }

    function createArcher(opts) {
        const { isPlayer = false, isUserSoul = false, x, z, styleIdx = 0, participant } = opts;
        const profile = participant.profile;
        const hp = isUserSoul ? DUNGEON.soulHp : profile.hp;
        const look = normalizeLook(profile.look);
        const specialty =
            isPlayer && !preview && !referenceArt ? ArcherSpecialties.forLook(look) : null;
        const dash = createDashRules(profile, specialty);
        const id = opts.id ?? nextUnitId++;
        const prior = isUserSoul && retiredSouls.get(id);
        const reuse =
            prior &&
            prior.ownerId === opts.ownerId &&
            prior.participant.profile.look === profile.look;
        const parts = reuse ? prior : createArcherRig(look, isUserSoul);
        if (reuse) {
            retiredSouls.delete(id);
            const poses = soulBindPoses.get(look);
            for (let i = 0; i < UNIT_POSES.length; i++) restorePose(parts[UNIT_POSES[i]], poses[i]);
        }
        parts.root.position.set(x, 0, z);
        const unit = {
            isPlayer,
            isUserSoul,
            root: parts.root,
            rig: parts.rig,
            legL: parts.legL,
            legR: parts.legR,
            armL: parts.armL,
            armR: parts.armR,
            bowPivot: parts.bowPivot,
            bowString: parts.bowString,
            nockedArrow: parts.nockedArrow,
            body: parts.body,
            head: parts.head,
            id,
            participant,
            offline: false,
            specialty,
            dash,
            vel: new THREE.Vector3(),
            hp,
            maxHp: hp,
            shieldHp: isUserSoul ? 0 : profile.shield,
            attackRange: isUserSoul ? profile.soulRange : profile.range,
            moveSpeed: isUserSoul ? profile.soulMove : profile.move,
            attackIntervalMs: Math.max(
                1,
                Math.round(1000 / (isUserSoul ? profile.soulRate : profile.rate)),
            ),
            ownerId: opts.ownerId ?? null,
            shotCharge: 0,
            shotCount: 0,
            resonanceCharge: 0,
            resonanceStillMs: 0,
            recoilAnim: 0,
            lastShotScatter: false,
            dashCharges: dash.charges,
            dashCooldown: 0,
            dashVisualClock: 0,
            seedClock: 0,
            seedDamage: 0,
            dashRemaining: 0,
            dashDirection: new THREE.Vector3(0, 0, -1),
            lastMove: new THREE.Vector3(0, 0, -1),
            airVel: 0,
            airborne: false,
            airTime: 0,
            landing: 0,
            impactProtection: 0,
            reviveRemaining: 0,
            soulRemaining: 0,
            deathClock: 0,
            deathOrigin: null,
            deathTick: -1,
            emergence: 0,
            emergenceDurationMs: 0,
            emergenceKind: null,
            emergenceDirection: new THREE.Vector3(),
            birthOrigin: new THREE.Vector3(),
            emergenceTarget: new THREE.Vector3(),
            emergenceCorrected: false,
            aiEvadeCast: 0,
            aiWarningCast: 0,
            aiWarningTick: 0,
            preferredRange:
                profile.soulRange *
                (SOUL_AI.rangeTargetMinRatio +
                    ((styleIdx % 3) / 2) *
                        (SOUL_AI.rangeTargetMaxRatio - SOUL_AI.rangeTargetMinRatio)),
            strafeSign: styleIdx % 2 === 0 ? 1 : -1,
            walkTime: styleIdx * 2.399963,
        };
        const actor = actors.create(unit, { mode: opts.mode, poses: UNIT_POSES });
        actor.add(unit, RaidLimbPose);
        return unit;
    }

    function spawnSoulBurst(pos, label) {
        spawnShockwaveRing(pos, 2.8, 0xc4b5fd);
        spawnDebris(pos, 0xc4b5fd, 12, 6);
        if (label) spawnComicText(pos, label, '#e9d5ff', '19px');
    }

    function isSoulEmerging(u) {
        return u.isUserSoul && u.emergence > 0;
    }

    function clampArena(p) {
        p.x = clamp(p.x, -COMBAT.arenaEdge, COMBAT.arenaEdge);
        p.z = clamp(p.z, -COMBAT.arenaEdge, COMBAT.arenaEdge);
        return p;
    }

    // The same center/radius contract as showWarning, hitBossArea and hitSweptArms.
    // One-shot impact is no longer dangerous once landed; rotating arms remain dangerous
    // until the active phase ends. No guessing from visual mesh or warning opacity.
    function currentSoulHazard(pos) {
        const a = boss.action;
        if (!a || a.phase === 'RECOVER' || boss.hp <= 0) return null;
        const p = a.pattern;
        if (a.kind === 'BOLT') return volleyHazard(a, pos, time.remainingMs(a.clock));
        if (charge && a.kind === 'LEAP' && pos) {
            let center = closestLane(pos, boss.root.position, a.point);
            if (twins) {
                const other = closestLane(pos, secondBoar(), twinPoint(a.point));
                if (planarDistance(pos, other) < planarDistance(pos, center)) center = other;
            }
            return {
                id: a.id,
                center,
                radius: p.radius,
                until: a.phase === 'WINDUP' ? time.remainingMs(a.clock) : 0,
                sweep: true,
                active: a.phase === 'ACTIVE',
            };
        }
        if (wave && a.kind === 'SPIN' && pos) {
            const progress =
                a.phase === 'ACTIVE' ? time.elapsedMs(a.clock, p.activeMs) / p.activeMs : 0;
            const radius = p.radius * progress;
            const distance = planarDistance(pos, a.origin);
            if (distance < radius - WAVE_HALF_WIDTH || distance > radius + 3.2) return null;
            return {
                id: a.id,
                center: a.origin,
                radius: radius + 3.2,
                until: 0,
                sweep: true,
                active: true,
            };
        }
        const sweep = a.kind === 'SPIN' || a.kind === 'SWEEP';
        if (!sweep && a.landed) return null;
        let until = time.remainingMs(a.clock);
        if (a.phase === 'WINDUP' && !sweep)
            until += a.kind === 'SLAM' ? p.activeMs * 0.38 : p.activeMs;
        if (a.phase === 'ACTIVE' && a.kind === 'SLAM')
            until = Math.max(0, until - p.activeMs * 0.62);
        return {
            id: a.id,
            center: sweep ? boss.root.position : a.point,
            radius: p.radius,
            until,
            sweep,
            active: a.phase === 'ACTIVE',
        };
    }

    const landingClearanceRadius = Math.max(
        COMBAT.bossPatterns.SWEEP.radius.max,
        wave || charge ? 0 : COMBAT.bossPatterns.SPIN.radius.max,
    );
    function soulLandingClearance(pos, hazard) {
        if (boss.hp <= 0) return Infinity;
        const radius = landingClearanceRadius;
        // The next close-range cast must not catch a soul at its materialization site.
        let clearance = planarDistance(pos, nearestBody(pos)) - radius - SOUL_AI.landingMargin;
        if (charge || wave || boss.action?.kind === 'BOLT') hazard = currentSoulHazard(pos);
        if (boss.action?.kind === 'LEAP' && boss.action.phase !== 'RECOVER') {
            clearance = Math.min(
                clearance,
                planarDistance(pos, boss.action.point) - radius - SOUL_AI.landingMargin,
            );
        }
        if (hazard)
            clearance = Math.min(
                clearance,
                planarDistance(pos, hazard.center) - hazard.radius - SOUL_AI.landingMargin,
            );
        return clearance;
    }

    // One synchronous search at a time. Callers copy the selected point into the soul.
    const landingCandidate = new THREE.Vector3();
    const landingBest = new THREE.Vector3();
    const landingOutward = new THREE.Vector3();
    const cosines = new Float64Array(SOUL_AI.landingAngles);
    const sines = new Float64Array(SOUL_AI.landingAngles);
    const reservedPositions = [];
    function chooseSoulLanding(u, origin, direction, maxDistance = Infinity) {
        const hazard = currentSoulHazard(origin);
        const anchor =
            boss.action?.kind === 'LEAP' && boss.action.phase !== 'RECOVER'
                ? boss.action.point
                : boss.root.position;
        const outward = landingOutward.set(origin.x - anchor.x, 0, origin.z - anchor.z);
        if (outward.lengthSq() < 0.0001) outward.copy(direction || u.lastMove);
        if (outward.lengthSq() < 0.0001) outward.set(1, 0, 0);
        outward.normalize();
        const baseAngle = Math.atan2(outward.z, outward.x) + ((u.id % 3) - 1) * 0.15;
        for (const other of units) {
            if (other === u || other.hp <= 0) continue;
            reservedPositions.push(
                isSoulEmerging(other) ? other.emergenceTarget : other.root.position,
            );
        }
        const p = landingCandidate;
        const best = landingBest;
        const spacing = SOUL_AI.landingSpacing;
        const minRange = u.attackRange * SOUL_AI.rangeMinRatio;
        const maxRange = u.attackRange * SOUL_AI.rangeMaxRatio;
        let hasCandidate = false;
        let bestScore = -Infinity;

        function scoreCandidate(travel) {
            if (!hasCandidate) {
                best.copy(p);
                hasCandidate = true;
            }
            // All penalties are nonnegative. A tie keeps the earlier candidate.
            if (travel > maxDistance + 1e-6 || 1000 - travel <= bestScore) return;
            const clearance = soulLandingClearance(p, hazard);
            const range = planarDistance(p, anchor);
            const rangePenalty = Math.max(0, minRange - range, range - maxRange);
            const baseScore =
                (clearance >= 0 ? 1000 : clearance * 50) - travel - rangePenalty * 0.55;
            if (baseScore <= bestScore) return;
            let crowdPenalty = 0;
            for (const reserved of reservedPositions) {
                const dx = p.x - reserved.x;
                const dz = p.z - reserved.z;
                if (Math.abs(dx) > spacing || Math.abs(dz) > spacing) continue;
                crowdPenalty += Math.max(0, spacing - Math.hypot(dx, dz));
            }
            // Safe positions dominate. If none exists, choose maximum clearance, not a wall-clamped dead end.
            const score =
                baseScore - crowdPenalty * 5 - (travel < SOUL_AI.landingMinTravel ? 4 : 0);
            if (score > bestScore) {
                bestScore = score;
                best.copy(p);
            }
        }

        for (let i = 0; i < SOUL_AI.landingAngles; i++) {
            const a = baseAngle + (i * Math.PI * 2) / SOUL_AI.landingAngles;
            cosines[i] = Math.cos(a);
            sines[i] = Math.sin(a);
        }
        for (const r of SOUL_AI.landingRings) {
            if (r > maxDistance) continue;
            for (let i = 0; i < SOUL_AI.landingAngles; i++) {
                clampArena(p.set(origin.x + cosines[i] * r, 0, origin.z + sines[i] * r));
                const travel = planarDistance(p, origin);
                if (travel >= SOUL_AI.landingMinTravel) scoreCandidate(travel);
            }
        }
        // Score the clamped origin last, as the fallback for corners and bounded corrections.
        clampArena(p.copy(origin).setY(0));
        scoreCandidate(planarDistance(p, origin));
        reservedPositions.length = 0;
        return best;
    }

    function beginEmergence(u, kind, direction = null) {
        u.emergenceKind = kind;
        u.emergenceDirection.copy(direction || u.lastMove).normalize();
        u.birthOrigin.copy(u.root.position);
        u.emergenceCorrected = false;
        if (u.isUserSoul) {
            clampArena(u.birthOrigin);
            u.birthOrigin.y = 0;
            u.root.position.copy(u.birthOrigin);
            u.emergenceTarget.copy(chooseSoulLanding(u, u.birthOrigin, direction));
            const travel = planarDistance(u.birthOrigin, u.emergenceTarget);
            u.emergenceDurationMs = Math.round(
                clamp(
                    (1000 * travel) / SOUL_AI.emergeSpeed,
                    SOUL_AI.emergeMinMs,
                    SOUL_AI.emergeMaxMs,
                ),
            );
            const flight = toward(u.birthOrigin, u.emergenceTarget);
            if (flight.lengthSq() > 0.0001) {
                u.emergenceDirection.copy(flight.normalize());
                u.root.rotation.y = Math.atan2(flight.x, flight.z);
            }
        } else {
            u.emergenceDurationMs = DUNGEON.reviveVisualMs;
        }
        u.emergence = time.start(u.emergenceDurationMs);
        u.rig.scale.setScalar(0.32);
        u.rig.position.set(0, 0.1, 0);
        u.rig.rotation.set(0, 0, 0);
    }

    function spawnUserSoulAtPlayer(owner, deathPos, direction) {
        const soul = createArcher({
            isUserSoul: true,
            x: deathPos.x,
            z: deathPos.z,
            styleIdx: units.length + 1,
            participant: owner.participant,
            ownerId: owner.id,
        });
        soul.lastMove.copy(direction);
        soul.root.rotation.y = Math.atan2(direction.x, direction.z);
        beginEmergence(soul, 'born', direction);
        units.push(soul);
        spawnSoulBurst(deathPos, null);
        return soul;
    }

    function joinPlayer(id, profile, x, z, nickname = '') {
        if (typeof id !== 'string' || !id || players.has(id)) {
            throw Error('잘못된 레이드 참가자');
        }
        const participant = new RaidParticipant(profile);
        const body = createArcher({
            isPlayer: true,
            mode: id === localPlayerId ? 'predicted' : 'interpolated',
            id: simTick === 0 && players.size === 0 ? 0 : nextUnitId++,
            x,
            z,
            participant,
        });
        body.nickname = nickname;
        players.set(id, body);
        units.push(body);
        return body;
    }

    function placeholder() {
        const body = createArcher({
            isPlayer: true,
            mode: 'predicted',
            id: -1,
            x: 0,
            z: 12,
            participant: new RaidParticipant(launchProfile),
        });
        body.root.visible = false;
        return body;
    }
    let player = onlineConfig
        ? placeholder()
        : joinPlayer(
              localPlayerId,
              { ...launchProfile, freshLoot: activeRun?.freshLoot === true },
              0,
              12,
          );

    function enableEmotes() {
        if (preview || referenceArt || raid.status !== 'playing') return;
        if (emotes) {
            emotes.setConnected(true);
            return;
        }
        emotes = createRaidEmotes({
            controls: document.getElementById('raid-emotes'),
            players,
            localId: localPlayerId,
            send: (bytes) =>
                raid.status === 'playing' && (!onlineConfig || online?.sendEmote(bytes) === true),
            point: new THREE.Vector3(),
        });
    }
    function destroyEmotes() {
        emotes?.destroy();
        emotes = null;
    }
    function setLocalBody(body) {
        if (player.id === -1 && player !== body) {
            clearEntity(player);
        }
        player = body;
    }

    const playerRing = new THREE.Mesh(
        new THREE.RingGeometry(0.76, 1.2, 32),
        new THREE.MeshBasicMaterial({
            color: 0x43f9ff,
            transparent: true,
            opacity: 0.95,
            depthTest: false,
            depthWrite: false,
        }),
    );
    playerRing.renderOrder = 5;
    playerRing.rotation.x = -Math.PI / 2;
    playerRing.position.set(0, 0.082, 12.0);
    scene.add(playerRing);
    // The terrain and character atlas can cover the feet in a crowded raid.
    // Keep the pointer in the existing full-resolution name layer.
    const labels = document.getElementById('multiplayer-labels');
    const soulOwners = createSoulOwners(labels, new THREE.Vector3());
    const drawSoulTimers =
        preview || referenceArt ? null : createSoulTimers(labels, new THREE.Vector3());
    const drawMainSouls =
        preview || referenceArt ? null : createMainSouls(document.body, new THREE.Vector3());
    const pointer = document.createElement('span');
    const pointerPoint = new THREE.Vector3();
    let revealedAt = null;
    let revealedDeath = -1;
    pointer.className = 'local-archer-pointer';
    pointer.style.cssText =
        'z-index:1;font-size:13px;line-height:1;text-align:center;white-space:pre;text-shadow:0 1px 2px #071d2c,0 0 3px #071d2c';
    pointer.hidden = true;
    if (!preview && !referenceArt) labels.append(pointer);
    // Keep projected labels anchored at the origin and only move the composited layer.
    const pointerEntry = { label: pointer };
    function projectLabel(entry, point) {
        const x = Math.round((point.x + 1) * innerWidth * 0.5);
        const y = Math.round((1 - point.y) * innerHeight * 0.5);
        if (entry.x === x && entry.y === y) return;
        entry.x = x;
        entry.y = y;
        entry.label.style.transform = `translate3d(${x}px,${y}px,0) translate(-50%, -100%)`;
    }
    function pointToPlayer(view, charging, release) {
        if (preview || referenceArt) return;
        pointer.toggleAttribute(
            'hidden',
            !playerRing.visible || player.hp <= 0 || raid.status !== 'playing',
        );
        if (pointer.hidden) return;
        pointerPoint.copy(player.root.position);
        pointerPoint.y += 2.95;
        pointerPoint.project(view);
        projectLabel(pointerEntry, pointerPoint);
        pointer.style.color = charging ? '#ffdf4c' : release ? '#fffbe5' : '#72fcff';
        // The first visible living frame after a death may be a long way from
        // the old body. Reuse the entry marker, not another floating popup.
        if (player.deathTick > revealedDeath) {
            revealedDeath = player.deathTick;
            revealedAt = simTimeMs;
        }
        revealedAt ??= simTimeMs;
        const age = simTimeMs - revealedAt;
        const identify = player.deathTick === revealedDeath && age >= 0 && age < 2500;
        const caption = identify ? '나\n▼' : '▼';
        pointer.toggleAttribute('data-returning', identify && revealedDeath >= 0);
        if (pointer.textContent !== caption) pointer.textContent = caption;
    }

    // ==========================================
    // 8. PARABOLIC BOW FIRE & 5-SHOT SCATTER ENGINE
    // ==========================================
    function findBowTarget(u) {
        if (dungeon?.active) return dungeon.nearest(u.root.position, u.attackRange);
        return boss.hp > 0 &&
            planarDistance(u.root.position, nearestBody(u.root.position)) <= u.attackRange
            ? boss
            : null;
    }

    const arrowPresentation = createArrowPresentation(THREE, scene, makeBox);
    function arrowProgress(arrow) {
        return clamp(arrow.age / arrow.flightTime, 0, 1);
    }
    class ArrowPose extends RaidRenderPose {
        static capture(out, arrow) {
            return captureRaidRenderPose(out, arrow.group, arrowProgress(arrow));
        }
        static apply(arrow, pose) {
            applyRaidRenderPose(arrow.group, pose);
        }
    }
    // Only recycle the detached transform. Each shot owns a new registry identity and trail.
    const arrowGroups = new ObjectPool(() => new THREE.Group());
    let arrowOrder = 0;
    function releaseArrow(arrow) {
        actors.removeEffect(arrow);
        arrowGroups.release(arrow.group);
    }

    function spawnArrowProjectile(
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
        const dist = planarDistance(startPos, endPos);
        const baseFlightTime = clamp(0.18 + dist * 0.026, 0.18, 0.62);
        const flightTime =
            profile.projectileSpeed > 0
                ? Math.max(0.12, dist / (dist / baseFlightTime + profile.projectileSpeed))
                : baseFlightTime;
        const arcHeight = clamp(0.65 + dist * 0.24 + (isScatter ? 0.25 : 0), 0.7, 5.2);

        const group = arrowGroups.acquire();
        group.rotation.set(0, 0, 0);
        group.scale.setScalar(1);
        group.position.copy(startPos);
        group.visible = delayMs === 0;
        if (shot === SHOT.heavy || shot === SHOT.resonance) group.scale.set(1.55, 1.55, 1.35);

        const arrow = {
            shooter,
            group,
            order: arrowOrder++,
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
        actors.addEffect(null, arrow, ArrowPose);
        arrows.push(arrow);
        return arrow;
    }

    function fireBowVolley(u, target) {
        const profile = u.participant.profile;
        const mob = dungeon?.active && target;
        const tp = mob
            ? mob.root.position.clone().addScaledVector(mob.velocity, 0.34)
            : nearestBody(u.root.position);
        const targetRadius = mob ? 0.6 : COMBAT.bossRadius;
        const targetHeight = mob ? 1 : 1.35;
        const dx = tp.x - u.root.position.x;
        const dz = tp.z - u.root.position.z;
        const dist = Math.max(0.5, Math.hypot(dx, dz));
        const baseYaw = Math.atan2(dx, dz);
        u.root.rotation.y = baseYaw;

        u.shotCount = (u.shotCount + 1) % (u.specialty?.every ?? COMBAT.scatterEvery);
        const isScatter = u.shotCount === 0;
        const group = !preview && u.isPlayer ? simTick : null;
        if (u === player) cue(isScatter && (preview || !u.specialty) ? 'scatter' : 'shot');
        u.lastShotScatter = isScatter;
        const muzzle = u.root.position
            .clone()
            .add(new THREE.Vector3(Math.sin(baseYaw) * 0.7, 1.15, Math.cos(baseYaw) * 0.7));

        if (isScatter && u.specialty) {
            const { shot, power, gapMs } = u.specialty;
            const aimDist = Math.max(0.8, dist - targetRadius * 0.55);
            const land = new THREE.Vector3(
                u.root.position.x + Math.sin(baseYaw) * aimDist,
                targetHeight,
                u.root.position.z + Math.cos(baseYaw) * aimDist,
            );
            spawnArrowProjectile(u, muzzle, land, true, profile.power * power, shot, 0, group);
            if (shot === SHOT.burst)
                spawnArrowProjectile(
                    u,
                    muzzle,
                    land,
                    true,
                    profile.power * power,
                    shot,
                    gapMs,
                    group,
                );
            u.recoilAnim = 1;
            if (u === player) {
                const color = archerImpact[shot].color;
                spawnDebris(muzzle, color, shot === SHOT.heavy ? 6 : 3, 5);
            }
        } else if (!isScatter) {
            const aimDist = Math.max(0.8, dist - targetRadius * 0.55);
            const land = new THREE.Vector3(
                u.root.position.x + Math.sin(baseYaw) * aimDist,
                targetHeight,
                u.root.position.z + Math.cos(baseYaw) * aimDist,
            );
            spawnArrowProjectile(
                u,
                muzzle,
                land,
                false,
                profile.power * (u.isUserSoul ? profile.soulDamage : 1),
                SHOT.normal,
                0,
                group,
            );
            u.recoilAnim = 0.65;
            if (u === player) triggerShake(0.045);
        } else {
            const count = profile.scatter;
            const aimDist = Math.max(1.2, dist - targetRadius * 0.45);
            const perArrowDmg = Math.max(
                1,
                Math.round(profile.power * 0.62 * (u.isUserSoul ? profile.soulDamage : 1)),
            );

            for (let i = 0; i < count; i++) {
                const t = i / (count - 1) - 0.5;
                const angle = baseYaw + t * COMBAT.scatterSpreadRad;
                const spreadDist = aimDist * (0.94 + Math.abs(t) * 0.18);
                const land = new THREE.Vector3(
                    u.root.position.x + Math.sin(angle) * spreadDist,
                    1.1 + (i % 3) * 0.45,
                    u.root.position.z + Math.cos(angle) * spreadDist,
                );
                spawnArrowProjectile(
                    u,
                    muzzle,
                    land,
                    true,
                    perArrowDmg,
                    SHOT.normal,
                    0,
                    group && i === 0 ? group : null,
                );
            }

            u.recoilAnim = 1.0;
            if (u.isPlayer || u.isUserSoul) {
                if (u === player) triggerShake(0.22);
                spawnShockwaveRing(u.root.position, 2.2, u.isUserSoul ? 0xc4b5fd : 0xfde047);
                spawnDebris(muzzle, u.isUserSoul ? 0xc4b5fd : 0xfde047, 5, 5);
            }
        }
    }

    function aimResonanceMuzzle(out, shooter, target) {
        const origin = shooter.root.position;
        const yaw = Math.atan2(target.x - origin.x, target.z - origin.z);
        return out.set(
            origin.x + Math.sin(yaw) * 0.7,
            origin.y + 1.15,
            origin.z + Math.cos(yaw) * 0.7,
        );
    }

    function fireResonance(u) {
        if (!canUseResonance(u) || boss.hp <= 0) return;
        const mob = dungeon?.active && dungeon.nearest(u.root.position, u.attackRange);
        if (dungeon?.active && !mob) return;
        u.resonanceCharge = 0;
        const target = mob
            ? mob.root.position.clone().addScaledVector(mob.velocity, 0.35)
            : nearestBody(u.root.position);
        const family = u.specialty.shot;
        const land = target.clone().add(new THREE.Vector3(0, 1.35, 0));
        const shooters = [u];
        for (const soul of units) {
            if (soul.isUserSoul && soul.ownerId === u.id && soul.hp > 0 && !isSoulEmerging(soul))
                shooters.push(soul);
        }
        const { power, pen, penRatio } = u.participant.profile;
        const total = mitigatedDamage(power * RESONANCE.power, tierCombat.armor, 0, pen, penRatio);
        const exposedTotal = Math.round(total * 1.35);
        const count = shooters.length * (family === SHOT.burst ? 2 : 1);
        let part = 0;
        const muzzle = new THREE.Vector3();
        const fire = (shooter, shot, delay) => {
            const arrow = spawnArrowProjectile(
                shooter,
                aimResonanceMuzzle(muzzle, shooter, land),
                land,
                true,
                resonanceDamageShare(total, count, part),
                shot,
                delay,
            );
            arrow.resonanceBoosted = resonanceDamageShare(exposedTotal, count, part++);
            if (family === SHOT.heavy) {
                arrow.arcHeight *= 0.18;
                arrow.flightTime = 0.32;
            } else if (family === SHOT.seed) {
                arrow.arcHeight = Math.max(2.1, arrow.arcHeight + 1.6);
                arrow.flightTime = shooter === u ? 0.59 : 0.34 + (shooter.id % 5) * 0.043;
            } else {
                arrow.arcHeight *= 0.48;
                arrow.flightTime = 0.39;
            }
        };
        for (const shooter of shooters)
            fire(shooter, shooter === u ? SHOT.resonance : SHOT.resonanceEcho, RESONANCE.windupMs);
        if (family === SHOT.burst)
            for (const shooter of shooters)
                fire(shooter, SHOT.resonanceEncore, RESONANCE.windupMs + u.specialty.gapMs);
    }

    function burstSeed(owner, pos) {
        const raw = consumeSeed(owner);
        if (!raw || boss.hp <= 0 || raid.status !== 'playing') return;
        const { pen, penRatio } = owner.participant.profile;
        const damage = mitigatedDamage(raw, tierCombat.armor, 0, pen, penRatio);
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

    function hitDungeonMob(target, amount, attacker, tint, strong = false) {
        const dealt = dungeon.damage(target, amount);
        if (!dealt) return 0;
        if (!target.hp && fieldLoot) {
            fieldLoot.mob(dungeon.depth, target.id, target.root.position, simTick);
            if (dungeon.depth === 1 && !dungeon.remaining)
                fieldLoot.finishFirstRoom([...players.values()], target.root.position, simTick);
        }
        const pos = target.root.position.clone().add(new THREE.Vector3(0, 0.4, 0));
        spawnDebris(pos, tint, target.hp ? 3 : 8, target.hp ? 3 : 5);
        const pop = spawnComicText(
            pos,
            integerText(dealt),
            '#fff3d4',
            strong ? '16px' : '14px',
            'volley-hit-pop',
            { start: attacker.root.position, end: pos },
        );
        pop?.classList.add('boss-hit-pop');
        if (attacker === player || attacker.ownerId === player.id) cue(strong ? 'heavyHit' : 'hit');
        if (!dungeon.remaining) cue('soulRecover');
        return dealt;
    }

    function burstDungeonSeed(target, mark) {
        const attacker = units.find((u) => u.id === mark.attackerId);
        if (attacker) hitDungeonMob(target, mark.amount, attacker, 0xa3e635, true);
    }

    function resolveDungeonArrow(ar) {
        const target = dungeon.nearest(ar.end, ar.isScatter ? 2.75 : 2.25);
        if (!target) return;
        const { crit, critMult, steal, power } = ar.shooter.participant.profile;
        const strong = isResonance(ar.shot) || ar.shot !== SHOT.normal;
        const critical =
            !isResonance(ar.shot) &&
            crit > 0 &&
            campaignRng.nextInt(1000) < Math.round(crit * 1000);
        const tint = archerImpact[arrowFamily(ar)]?.color ?? 0x7dd3fc;
        const dealt = hitDungeonMob(
            target,
            ar.damage * (critical ? critMult : 1),
            ar.shooter,
            tint,
            strong || critical,
        );
        if (!dealt) return;
        creditResonance(ar, arrows);
        if (ar.shooter.isPlayer && ar.shooter.hp > 0 && steal > 0)
            ar.shooter.hp = Math.min(ar.shooter.maxHp, ar.shooter.hp + dealt * steal);
        if (target.hp && target.seed && target.seed.attackerId !== ar.shooter.id) {
            const mark = target.seed;
            target.seed = null;
            burstDungeonSeed(target, mark);
        }
        if (target.hp && ar.shot === SHOT.seed)
            target.seed = {
                attackerId: ar.shooter.id,
                amount: power * ar.shooter.specialty.seedPower,
                time: ar.shooter.specialty.seedMs / 1000,
            };
    }

    function resolveArrowImpact(ar) {
        if (dungeon?.active) return resolveDungeonArrow(ar);
        if (isResonance(ar.shot)) {
            const pos = ar.end;
            if (boss.hp <= 0 || planarDistance(pos, nearestBody(pos)) > COMBAT.bossRadius + 1.05)
                return;
            const before = boss.hp;
            const family = arrowFamily(ar);
            damageBoss(ar.damage, pos, ar.shooter, ar.isScatter, ar.shot, ar);
            const { steal } = ar.shooter.participant.profile;
            if (steal > 0) {
                const caster = ar.shooter.isPlayer
                    ? ar.shooter
                    : units.find((unit) => unit.id === ar.shooter.ownerId);
                if (caster?.hp > 0)
                    caster.hp = Math.min(caster.maxHp, caster.hp + (before - boss.hp) * steal);
            }
            // The cast's main arrow owns the ally-seed proc; the split cannot multiply it.
            if (ar.shot === SHOT.resonance) {
                if (boss.hp > 0) {
                    const marked = ArcherSpecialties.seedForHit(players, ar.shooter);
                    if (marked) burstSeed(marked, pos);
                    if (family === SHOT.seed && ar.shooter === player) {
                        spawnDebris(pos, 0xc9f879, 9, 7);
                        spawnShockwaveRing(pos, 2.7, 0xb2ec68);
                    }
                }
            } else if (!replayingRaid && family === SHOT.seed && ar.shooter.ownerId === player.id) {
                stuckArrows.attach(pos, ar.group.rotation, false, true);
            }
            return;
        }
        const profile = ar.shooter.participant.profile;
        const pos = ar.end;
        if (boss.hp > 0 && planarDistance(pos, nearestBody(pos)) <= COMBAT.bossRadius + 1.05) {
            const critical =
                profile.crit > 0 && campaignRng.nextInt(1000) < Math.round(profile.crit * 1000);
            const before = boss.hp;
            const raw = ar.damage * (critical ? profile.critMult : 1);
            const damage = mitigatedDamage(raw, tierCombat.armor, 0, profile.pen, profile.penRatio);
            if (damage > 0) creditResonance(ar, arrows);
            damageBoss(damage, pos, ar.shooter, ar.isScatter, ar.shot);
            if (ar.shooter.isPlayer && ar.shooter.hp > 0 && profile.steal > 0) {
                ar.shooter.hp = Math.min(
                    ar.shooter.maxHp,
                    ar.shooter.hp + (before - boss.hp) * profile.steal,
                );
            }
            if (boss.hp > 0) {
                const marked = ArcherSpecialties.seedForHit(players, ar.shooter);
                if (marked) burstSeed(marked, pos);
                if (ar.shot === SHOT.seed && boss.hp > 0) {
                    const { seedMs, seedPower } = ar.shooter.specialty;
                    ar.shooter.seedClock = time.start(seedMs);
                    ar.shooter.seedDamage = profile.power * seedPower;
                    if (preview || ar.shooter === player)
                        spawnComicText(pos, '씨앗 부착', '#d9f99d', '15px');
                }
            }
            if (critical && ar.shooter.isPlayer)
                spawnComicText(
                    pos,
                    '치명타!',
                    '#fde047',
                    '16px',
                    preview || ar.shooter === player ? '' : 'ally-hit-pop',
                );
            if (!creature && !replayingRaid)
                stuckArrows.attach(pos, ar.group.rotation, ar.isScatter);
            return;
        }
        if (ar.shooter.isPlayer) spawnDebris(pos, 0x86efac, 2, 3);
    }

    // ==========================================
    // 9. INPUT HANDLING (MOVE + WIND DASH)
    // ==========================================
    const actions = new ActionState();
    const joy = { x: 0, y: 0, id: null };
    const stick = document.getElementById('touch-stick');
    const thumb = document.getElementById('stick-thumb');
    const dashButton = document.getElementById('dash-button');
    const view = renderer.domElement;
    view.tabIndex = -1;
    settings.addEventListener('toggle', (event) => {
        if (
            event.newState === 'closed' &&
            !settingsToggle.hidden &&
            document.activeElement === settingsToggle
        )
            view.focus({ preventScroll: true });
    });
    const inputDevice = createDOMInput({
        target: view,
        state: actions,
        touchAction: 'none',
        keys: {
            KeyW: 'up',
            ArrowUp: 'up',
            KeyS: 'down',
            ArrowDown: 'down',
            KeyA: 'left',
            ArrowLeft: 'left',
            KeyD: 'right',
            ArrowRight: 'right',
            Space: 'dash',
        },
    });
    let pendingEdge = 0;
    let movingInput = false;
    let onActionModeChange = () => {};
    const neutralInput = neutralRaidInput();
    let heldInput = neutralInput;
    // Local fallback receives the same commands that the online link will submit.
    // The fixed-tick local session consumes a pending action only once per step.
    const raidInput = createRaidInput({
        actions,
        joystick: joy,
        isActive: () =>
            !preview &&
            player.participant.phase !== 'eliminated' &&
            (onlineConfig ? onlineReady && !settlement.result : raid.status === 'playing'),
        resonanceReady: () =>
            !movingInput &&
            canUseResonance(player) &&
            (!dungeon?.active || Boolean(findBowTarget(player))),
        onMovement(moving) {
            if (moving === movingInput) return;
            movingInput = moving;
            onActionModeChange();
        },
        submit(payload) {
            if (onlineConfig) return online?.submit(payload) === true;
            if (payload[2]) pendingEdge = pendingEdge === RAID_EDGE.roll ? pendingEdge : payload[2];
            else heldInput = payload;
            return true;
        },
        onRejected() {
            if (!onlineConfig) throw Error('로컬 입력 제출 실패');
        },
    });
    if (!onlineConfig) raidInput.flush();
    function resetInputs() {
        joy.x = joy.y = 0;
        inputDevice.releaseAll();
        actions.consume();
        joy.id = null;
        thumb.style.transform = 'translate(0px,0px)';
        pendingEdge = 0;
        if (!onlineConfig || onlineReady) raidInput.flush();
        pinchPointers.clear();
        pinchBase = null;
    }
    window.addEventListener('blur', resetInputs);
    window.addEventListener('pagehide', (event) => {
        resetInputs();
        if (!event.persisted) {
            destroyEmotes();
            raidInput.dispose();
        }
    });
    document.addEventListener('visibilitychange', () => {
        if (document.hidden) resetInputs();
    });

    function setJoy(e) {
        const r = stick.getBoundingClientRect(),
            radius = r.width * 0.36;
        const dx = e.clientX - r.left - r.width * 0.5,
            dy = e.clientY - r.top - r.height * 0.5;
        const l = Math.hypot(dx, dy),
            f = l > radius ? radius / l : 1;
        joy.x = l < radius * 0.12 ? 0 : (dx * f) / radius;
        joy.y = l < radius * 0.12 ? 0 : (dy * f) / radius;
        thumb.style.transform = `translate(${joy.x * radius}px, ${joy.y * radius}px)`;
        raidInput.flush();
    }
    stick.addEventListener('pointerdown', (e) => {
        if (joy.id !== null) return;
        e.preventDefault();
        joy.id = e.pointerId;
        stick.setPointerCapture(e.pointerId);
        setJoy(e);
    });
    stick.addEventListener('pointermove', (e) => {
        if (e.pointerId === joy.id) setJoy(e);
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
        stick.addEventListener(ev, (e) => {
            if (e.pointerId === joy.id) {
                joy.id = null;
                joy.x = joy.y = 0;
                thumb.style.transform = 'translate(0px,0px)';
                raidInput.flush();
            }
        });
    dashButton.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.button === 0) actions.pulse('dash');
    });
    // Native keyboard / assistive activation has no preceding pointer press.
    dashButton.addEventListener('click', (event) => {
        if (event.detail !== 0) return;
        actions.pulse('dash');
        view.focus({ preventScroll: true });
    });
    view.addEventListener('contextmenu', (e) => e.preventDefault());

    function resizeView() {
        const asp = window.innerWidth / Math.max(1, window.innerHeight);
        const vertical = zoomLevel * Math.max(1, 0.86 / asp);
        if (referenceArt) {
            camera.aspect = asp;
            camera.fov = artView.fov;
            camera.zoom = 22 / zoomLevel;
        } else {
            camera.left = -vertical * asp;
            camera.right = vertical * asp;
            camera.top = vertical;
            camera.bottom = -vertical;
        }
        camera.updateProjectionMatrix();
        renderer.setSize(window.innerWidth, window.innerHeight);
    }
    function setZoom(z) {
        zoomLevel = clamp(z, 12, 34);
        resizeView();
    }
    view.addEventListener(
        'wheel',
        (e) => {
            e.preventDefault();
            setZoom(zoomLevel + e.deltaY * 0.015);
        },
        { passive: false },
    );
    window.addEventListener('resize', resizeView);

    const pinchPointers = new Map();
    let pinchBase = null;
    function readPinch() {
        const a = [...pinchPointers.values()];
        return a.length === 2 ? Math.hypot(a[0].x - a[1].x, a[0].y - a[1].y) : 0;
    }
    view.addEventListener('pointerdown', (e) => {
        if (e.pointerType !== 'touch') return;
        view.setPointerCapture(e.pointerId);
        pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinchPointers.size === 2)
            pinchBase = { distance: Math.max(1, readPinch()), zoom: zoomLevel };
    });
    view.addEventListener('pointermove', (e) => {
        if (!pinchPointers.has(e.pointerId)) return;
        pinchPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pinchBase && pinchPointers.size === 2)
            setZoom((pinchBase.zoom * pinchBase.distance) / Math.max(1, readPinch()));
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
        view.addEventListener(ev, (e) => {
            pinchPointers.delete(e.pointerId);
            pinchBase = null;
        });

    // Input submission is event-driven. Sampling only reads the local command sink.
    function sampleInput() {
        if (raid.status !== 'playing' || preview) return neutralInput;
        actions.consume();
        return Uint8Array.of(heldInput[0], heldInput[1], pendingEdge);
    }
    const inputDirection = new THREE.Vector3();
    function getInputDirection(u, axes = null) {
        const x = axes ? (axes[0] - 128) / 127 : u.participant.moveX;
        const y = axes ? (axes[1] - 128) / 127 : u.participant.moveY;
        const strength = Math.min(1, Math.hypot(x, y));
        const d = inputDirection.set(x + y, 0, y - x);
        if (d.lengthSq() > 0) d.normalize().multiplyScalar(strength);
        return d;
    }

    function canStartDash(u) {
        return (
            raid.status === 'playing' &&
            u.dashCharges > 0 &&
            u.dashRemaining <= 0 &&
            !u.airborne &&
            u.landing <= 0 &&
            u.hp > 0 &&
            !isSoulEmerging(u)
        );
    }

    function startDash(u, requestedDir = null) {
        if (!canStartDash(u)) return false;
        const d = requestedDir && requestedDir.lengthSq() > 0.01 ? requestedDir : u.lastMove;
        u.dashDirection.copy(d).normalize();
        u.dashRemaining = time.start(u.dash.durationMs);
        spendRoll(u, time);
        u.dashVisualClock = time.start(u.dash.durationMs + DASH_ROLL_RECOVERY_MS);
        u.root.rotation.y = Math.atan2(u.dashDirection.x, u.dashDirection.z);
        if (u.isPlayer) {
            if (u === player) {
                cue('dash');
                triggerShake(0.12);
            }
            spawnDebris(u.root.position, 0xbae6fd, 5, 4);
        }
        return true;
    }

    function setFlip(u, angle) {
        if (u.rig.rotation.x !== angle) u.rig.rotation.x = angle;
        u.rig.position.y = 0.9 - 0.9 * Math.cos(angle);
        u.rig.position.z = -0.9 * Math.sin(angle);
    }

    // Only the viewer owns this choice; it must never enter the simulation.
    let followId = null;
    let wasSpectating = false;
    function spectatorTarget(next = false) {
        if (player.participant.phase !== 'eliminated') return null;
        const candidates = Array.from(players.values()).filter(
            (body) => body !== player && !body.offline && body.hp > 0,
        );
        const index = candidates.findIndex((body) => body.id === followId);
        const target = candidates[index < 0 ? 0 : next ? (index + 1) % candidates.length : index];
        followId = target?.id ?? null;
        return {
            target,
            count: candidates.length,
            name: target?.nickname || (target ? '동료 궁수' : '동료 복귀 대기'),
            progress: player.participant.rescueProgress,
        };
    }
    const renderHud = createRaidHud({
        onNextSpectator() {
            spectatorTarget(true);
            updateRaidHud();
        },
        firstRaid,
        boss,
        combat: COMBAT,
        dungeonTier,
        weapon: equippedWeapon,
        online: Boolean(onlineConfig),
    });

    if (rehearsal) document.getElementById('raid-mode').textContent = '연습';
    let lastRoomHint = '';
    function updateDungeonHint() {
        if (!roomNotice) return;
        document.body.classList.toggle('dungeon-rooms', dungeon.active);
        const message = dungeon.active
            ? `방 ${dungeon.depth}/${BOSS_DEPTH} · ${dungeon.remaining ? `남은 몹 ${dungeon.remaining}${dungeon.reserves ? ` · 대기 증원 ${dungeon.reserves}` : ''}` : '문이 열렸어요 · 세 문 중 하나로 이동'}`
            : raid.lootUntil !== null
              ? `보스 처치 · 장비에 다가가 루팅 ${Math.max(0, Math.ceil(time.tickToMs(raid.lootUntil - simTick) / 1000))}초`
              : `마지막 방 ${BOSS_DEPTH}/${BOSS_DEPTH}`;
        const hint =
            dungeon.active && fieldLoot.drops.length
                ? `${message} · 주울 장비 ${fieldLoot.drops.length}`
                : message;
        if (hint !== lastRoomHint) roomNotice.textContent = lastRoomHint = hint;
        roomNotice.toggleAttribute(
            'hidden',
            (!dungeon.active && raid.lootUntil === null) || raid.status !== 'playing',
        );
    }
    onActionModeChange = updateRaidHud;
    function updateRaidHud(animateDashCharge = false) {
        if (preview || referenceArt || replayingRaid || authorityTick !== null) return;
        updateDungeonHint();
        const outcome = onlineConfig
            ? settlement.result?.outcome
            : raid.status === 'playing'
              ? null
              : raid.status;
        let fighters = 0,
            souls = 0,
            activeSouls = 0;
        for (const u of units) {
            const active = u.hp > 0 && !isSoulEmerging(u);
            if (onlineConfig ? u.isPlayer && !u.offline : active) fighters++;
            if (!u.isUserSoul || u.ownerId !== player.id) continue;
            souls++;
            if (active) activeSouls++;
        }
        const spectating = outcome ? null : spectatorTarget();
        if (Boolean(spectating) !== wasSpectating) {
            wasSpectating = Boolean(spectating);
            followId = spectating?.target?.id ?? null;
            heldInput = neutralInput;
            resetInputs();
            if (!spectating && !outcome) view.focus({ preventScroll: true });
        }
        const action = boss.action;
        const canLocateVolley =
            action?.kind === 'BOLT' && action.volley?.length && player.id >= 0 && player.hp > 0;
        const hazard = canLocateVolley ? currentSoulHazard(player.root.position) : null;
        const personalWarning =
            !canLocateVolley ||
            Boolean(hazard && planarDistance(player.root.position, hazard.center) <= hazard.radius);
        renderHud({
            personalWarning,
            animateDashCharge,
            remainingMs: Math.max(0, DUNGEON.raidLimitMs - time.tickToMs(simTick)),
            spectating,
            player,
            outcome,
            fighters,
            souls,
            activeSouls,
            markedSeeds: [...players.values()].filter((body) => body.seedDamage > 0).length,
            ready: (!onlineConfig || onlineReady) && canStartDash(player),
            resonanceReady:
                !outcome &&
                raid.status === 'playing' &&
                (!onlineConfig || onlineReady) &&
                !movingInput &&
                canUseResonance(player) &&
                (!dungeon?.active || Boolean(findBowTarget(player))),
            inRange: Boolean(findBowTarget(player)),
            hasRemnants: soulWisps.some((w) => w.soul.ownerId === player.id),
        });
        if (dungeon?.active && !dungeon.remaining)
            document.getElementById('raid-guide').hidden = true;
    }

    // ==========================================
    // 10. BOSS PATTERNS, SOUL MECHANICS & LOOP
    // ==========================================
    const livingUnits = () => units.filter((u) => u.hp > 0 && !isSoulEmerging(u));

    function nearestUnit() {
        let best = null,
            dist = Infinity;
        for (const u of livingUnits()) {
            const d = planarDistance(boss.root.position, u.root.position);
            if (d < dist) {
                best = u;
                dist = d;
            }
        }
        return { unit: best, dist };
    }

    function showWarning(action) {
        const pattern = action.pattern;
        if (action.kind === 'BOLT') {
            telegraph.visible = false;
            return;
        }
        const center = ['SLAM', 'LEAP'].includes(action.kind) ? action.point : boss.root.position;
        telegraph.visible = true;
        telegraph.position.set(center.x, 0.075, center.z);
        const radius = pattern.radius + (wave && action.kind === 'SPIN' ? WAVE_HALF_WIDTH : 0);
        telegraph.scale.set(radius, 1, radius);
    }

    // Previewing reach must not consume a draw when a move is out of range.
    function nextPattern(kind) {
        const roll = nextRoll(boss.patternSeed, castSequence + 1, boss.lastRoll[kind]);
        return { roll, pattern: resolvePattern(COMBAT.bossPatterns[kind], roll) };
    }
    function beginBossPattern(kind, target, rising = false) {
        if (boss.hp <= 0) return false;
        const { roll, pattern: p } = nextPattern(kind);
        boss.lastRoll[kind] = roll;
        const origin = boss.root.position.clone();
        origin.y = 0;
        const targetPos = target
            ? target.root.position
            : origin.clone().add(new THREE.Vector3(0, 0, 1));
        const direction = toward(origin, targetPos);
        if (direction.lengthSq() < 0.001) direction.set(0, 0, 1);
        direction.normalize();
        const distance = planarDistance(origin, targetPos);
        let point = origin.clone();
        if (kind === 'SLAM')
            point.addScaledVector(direction, clamp(distance, COMBAT.bossRadius + 0.5, 5.8));
        if (kind === 'LEAP') {
            if (charge) {
                point.copy(
                    chargeEnd(
                        origin,
                        direction,
                        COMBAT.bossEdge,
                        COMBAT.leapReach,
                        distance,
                        p.radius,
                    ),
                );
                if (planarDistance(origin, point) > 0)
                    direction.copy(toward(origin, point)).normalize();
            } else point.addScaledVector(direction, Math.min(distance, COMBAT.leapReach));
        }
        if (kind === 'BOLT') point.copy(targetPos);
        const edge = kind === 'LEAP' ? COMBAT.bossEdge : COMBAT.arenaEdge;
        point.x = clamp(point.x, -edge, edge);
        point.z = clamp(point.z, -edge, edge);
        point.y = 0;
        if (kind === 'BOLT') {
            boss.rangedCooldown = time.start(COMBAT.rangedCooldownMs);
            boss.sinceVolley = 0;
        } else boss.sinceVolley++;

        const yaw = Math.atan2(direction.x, direction.z);
        boss.root.rotation.y = yaw;
        boss.action = {
            kind,
            roll,
            pattern: p,
            phase: 'WINDUP',
            clock: time.start(p.windupMs),
            origin,
            point,
            yaw,
            hitIds: new Set(),
            id: ++castSequence,
            rising,
            landed: false,
        };
        if (kind === 'BOLT') {
            if (twins) {
                const other = raidTarget(
                    Array.from(players.values()).filter((body) => body !== target && !body.offline),
                    boss.basicCount,
                );
                if (other) {
                    boss.action.secondaryPoint = other.root.position.clone();
                    boss.action.secondaryPoint.y = 0;
                }
            }
            boss.action.volley = createVolley(form, boss.action, COMBAT.arenaEdge);
        }
        boss.state = 'PATTERN';
        cue('warning');
        sweepWind.visible = false;
        showWarning(boss.action);
        return true;
    }

    function resetArcherAction(u) {
        u.reviveRemaining = u.deathClock = u.dashCooldown = u.dashRemaining = u.landing = 0;
        u.dashCharges = u.dash.charges;
        u.dashVisualClock = 0;
        u.shotCharge = u.shotCount = 0;
        u.resonanceStillMs = 0;
        u.recoilAnim = 0;
        u.lastShotScatter = false;
        u.airborne = false;
        u.airVel = u.airTime = 0;
        u.vel.set(0, 0, 0);
        u.rig.scale.setScalar(1);
        u.rig.rotation.z = 0;
        setFlip(u, 0);
        u.nockedArrow.visible = true;
        u.emergence = 0;
        u.emergenceKind = null;
        u.aiEvadeCast = u.aiWarningCast = 0;
        u.aiWarningTick = 0;
    }

    function killArcher(u, direction) {
        const deathPos = u.root.position.clone();
        deathPos.y = 0;
        u.emergence = 0;
        u.emergenceKind = null;
        if (u.isPlayer) {
            const hasRevive = u.participant.loseLife();
            u.reviveRemaining = hasRevive ? time.start(DUNGEON.reviveMs) : 0;
            u.deathClock = time.start(DUNGEON.reviveMs);
            u.deathOrigin = deathPos;
            u.deathTick = simTick;
            deathFx.fall(u, direction, units, soulWisps);
            u.root.position.copy(deathPos);
            u.rig.position.set(0, 0, 0);
            u.rig.scale.setScalar(1);
            u.rig.rotation.set(0, 0, 0);
            u.dashRemaining = 0;
            u.airborne = false;
            u.vel.set(0, 0, 0);
            if (u === player && !replayingRaid) {
                hurtFlash = 0.85;
                triggerShake(0.55);
            }
            spawnDebris(deathPos, 0xfde047, 12, 7);
            if (u === player) {
                cue('tumble');
                cue(hasRevive ? 'soulBorn' : 'soulReturn');
            }
            if (hasRevive) {
                spawnUserSoulAtPlayer(u, deathPos, direction);
            } else {
                // The main soul belongs to the fallen body. No ordinary soul
                // from this life cycle survives into spectating or rescue.
                removeOwnedUnits(u);
                if (raid.lootUntil === null && raidExhausted(players))
                    finishRaid('failed', 'eliminated');
            }
        } else {
            u.soulRemaining = 0;
            spawnSoulBurst(deathPos, u.ownerId === player.id ? '영혼 흩어짐' : null);
            if (u.ownerId === player.id) cue('soulLost');
            spawnSoulWisp(u);
            u.root.visible = false;
            u.airborne = false;
            u.airVel = 0;
            u.vel.set(0, 0, 0);
        }
    }

    // Presentation only. A sustained sweep can intersect a single roll on several ticks.
    let lastDodgeCast = -1;
    function hitUnit(u, damage, origin, force, lift, tangent = 0) {
        if (
            raid.status !== 'playing' ||
            damage <= 0 ||
            u.hp <= 0 ||
            isSoulEmerging(u) ||
            u.impactProtection > 0
        )
            return false;
        if (u.dashRemaining > 0) {
            if (
                u === player &&
                !preview &&
                !restoring &&
                !replayingRaid &&
                boss.action &&
                lastDodgeCast !== boss.action.id
            ) {
                lastDodgeCast = boss.action.id;
                cue('dodge');
                spawnComicText(u.root.position, '회피!', '#e6fcff', '16px', 'dodge-pop');
            }
            return false;
        }
        if (u === player) cue('hurt');
        const raw = u.isUserSoul
            ? u.hp
            : mitigatedDamage(
                  Math.round(damage * tierCombat.scale),
                  u.participant.profile.armor,
                  u.participant.profile.reduction,
              );
        const absorbed = u.isUserSoul ? 0 : Math.min(u.shieldHp, raw);
        if (!u.isUserSoul) u.shieldHp -= absorbed;
        const dealt = raw - absorbed;
        u.hp = Math.max(0, u.hp - dealt);
        const dir = toward(origin, u.root.position);
        if (dir.lengthSq() < 0.001) dir.set(Math.cos(u.id * 2.4), 0, Math.sin(u.id * 2.4));
        dir.normalize();
        const tx = -dir.z,
            tz = dir.x;
        dir.x += tx * tangent;
        dir.z += tz * tangent;
        dir.normalize();
        u.root.rotation.y = Math.atan2(dir.x, dir.z);
        if (u.hp <= 0) {
            killArcher(u, dir);
            return true;
        }
        u.impactProtection = time.start(COMBAT.impact.protectionMs);
        u.landing = 0;
        u.emergence = 0;
        u.rig.scale.setScalar(1);
        u.root.position.y = Math.max(0.15, u.root.position.y);
        u.vel.copy(dir).multiplyScalar(force);
        u.airborne = true;
        u.airVel = lift;
        u.airTime = 0;
        flashMesh(u.body, 0.11);
        flashMesh(u.head, 0.1);
        if (u.isPlayer) {
            if (u === player && !replayingRaid) {
                hurtFlash = 0.78;
                triggerShake(0.6);
            }
            spawnComicText(
                u.root.position,
                integerText(-dealt, { small: true }),
                '#fca5a5',
                '21px',
                preview || u === player ? '' : 'ally-hit-pop',
            );
        }
        return true;
    }

    function hitCharge(action, p, old, t, second = false) {
        const from = chargeProgress(p, old, second),
            to = chargeProgress(p, t, second);
        if (to <= from) return;
        const start = second ? twinPoint(action.origin) : action.origin;
        const end = second ? twinPoint(action.point) : action.point;
        const source = second ? secondBoar() : boss.root.position;
        for (const u of livingUnits()) {
            if (
                action.hitIds.has(u.id) ||
                u.root.position.y > 2.5 ||
                !chargeTouches(u.root.position, start, end, p, from, to)
            )
                continue;
            // Crossing the moving front during a dash consumes this cast for that
            // unit. Its trailing edge must not undo a successful dodge.
            if (hitUnit(u, p.damage, source, p.knockback, p.lift) || u.dashRemaining > 0)
                action.hitIds.add(u.id);
        }
    }

    function hitBossArea(action, point, radius, tangent = 0) {
        const p = action.pattern;
        for (const u of livingUnits()) {
            if (
                action.hitIds.has(u.id) ||
                planarDistance(u.root.position, point) > radius ||
                u.root.position.y > 2.5
            )
                continue;
            if (
                hitUnit(
                    u,
                    p.damage,
                    ['SLAM', 'LEAP', 'BOLT'].includes(action.kind) ? point : boss.root.position,
                    p.knockback,
                    p.lift,
                    tangent,
                )
            )
                action.hitIds.add(u.id);
        }
    }

    function sweptWindInterval(prevYaw, nextYaw) {
        return {
            middle: (prevYaw + nextYaw) * 0.5,
            halfAngle: Math.abs(nextYaw - prevYaw) * 0.5 + COMBAT.sweepHalfAngleRad,
        };
    }

    function writeSweepWindVertices(out, radius, middle, halfAngle, segments) {
        let at = 0;
        for (const side of [-1, 1]) {
            const center = middle + (side * Math.PI) / 2;
            for (let i = 0; i < segments; i++) {
                const a = center - halfAngle + (2 * halfAngle * i) / segments;
                const b = center - halfAngle + (2 * halfAngle * (i + 1)) / segments;
                out[at++] = 0;
                out[at++] = 0;
                out[at++] = 0;
                out[at++] = Math.sin(a) * radius;
                out[at++] = 0;
                out[at++] = Math.cos(a) * radius;
                out[at++] = Math.sin(b) * radius;
                out[at++] = 0;
                out[at++] = Math.cos(b) * radius;
            }
        }
    }

    function showSweepWind(action, prevYaw, nextYaw) {
        const { middle, halfAngle } = sweptWindInterval(prevYaw, nextYaw);
        pendingSweepWind.radius = action.pattern.radius;
        pendingSweepWind.middle = middle;
        pendingSweepWind.halfAngle = halfAngle;
        pendingSweepWind.dirty = true;
        sweepWind.position.set(boss.root.position.x, 0.12, boss.root.position.z);
        sweepWind.visible = true;
    }

    function submitSweepWind() {
        if (!sweepWind.visible || !pendingSweepWind.dirty) return;
        writeSweepWindVertices(
            windVertices,
            pendingSweepWind.radius,
            pendingSweepWind.middle,
            pendingSweepWind.halfAngle,
            WIND_SEGMENTS,
        );
        windGeometry.attributes.position.needsUpdate = true;
        pendingSweepWind.dirty = false;
    }

    function hitSweptArms(action, prevYaw, nextYaw) {
        const p = action.pattern,
            { middle, halfAngle } = sweptWindInterval(prevYaw, nextYaw);
        for (const u of livingUnits()) {
            if (
                action.hitIds.has(u.id) ||
                u.root.position.y > 2.25 ||
                planarDistance(u.root.position, boss.root.position) > p.radius
            )
                continue;
            const angle = Math.atan2(
                u.root.position.x - boss.root.position.x,
                u.root.position.z - boss.root.position.z,
            );
            const tolerance = halfAngle;
            if (
                Math.abs(wrapAngle(angle - (middle + Math.PI / 2))) > tolerance &&
                Math.abs(wrapAngle(angle - (middle - Math.PI / 2))) > tolerance
            )
                continue;
            if (
                hitUnit(
                    u,
                    p.damage,
                    boss.root.position,
                    p.knockback,
                    p.lift,
                    action.kind === 'SPIN' ? 0.5 : 0.18,
                )
            ) {
                action.hitIds.add(u.id);
            }
        }
    }

    const drawShots = createVolleyVisuals(THREE, scene, form);
    const landingWarnings = [];
    const emptyVolley = [];
    const impactColor = {
        bear: 0xffbd35,
        boar: 0xff9c4e,
        toad: 0x43edd5,
        wyvern: 0x72dfff,
        twins: 0xffbd63,
        storm: 0xb9a2ff,
    }[form];

    // A checkpoint only needs locked targets, roll and phase clock. All
    // projectiles and countdowns can be reconstructed directly from them.
    function drawVolley(action, t) {
        const shots =
            raid.status === 'playing' && action?.kind === 'BOLT' && action.phase !== 'RECOVER'
                ? action.volley
                : emptyVolley;
        const active = action?.phase === 'ACTIVE';
        drawShots(active ? shots : emptyVolley, t, reducedMotion.matches);
        for (let i = 0; i < Math.max(shots.length, landingWarnings.length); i++) {
            const shot = shots[i];
            let marker = landingWarnings[i];
            if (!marker) {
                marker = createGroundWarning(THREE, !preview && !referenceArt);
                landingWarnings.push(marker);
                scene.add(marker.disk);
            }
            marker.disk.visible = Boolean(shot) && (!active || t < shot.impact);
            if (!marker.disk.visible) continue;
            marker.disk.position.set(shot.point.x, 0.075, shot.point.z);
            marker.disk.scale.setScalar(shot.radius);
            marker.update(
                action,
                action.pattern,
                time.remainingMs(action.clock),
                reducedMotion.matches,
                shot.impact,
            );
        }
    }

    function landVolley(action, previous, t) {
        for (const shot of action.volley) {
            if (previous >= shot.impact || t < shot.impact) continue;
            hitBossArea(action, shot.point, shot.radius);
            spawnBossImpact(shot.point, shot.radius, impactColor);
            spawnDebris(shot.point, impactColor, action.volley.length === 1 ? 22 : 9, 10);
            triggerShake(0.48 / action.volley.length);
            if (raid.status !== 'playing') break;
        }
        if (t >= 1) action.landed = true;
    }

    function advanceBossPattern(dt) {
        const a = boss.action,
            p = a.pattern;
        const phaseMs =
            a.phase === 'WINDUP' ? p.windupMs : a.phase === 'ACTIVE' ? p.activeMs : p.recoveryMs;
        const previous = time.elapsedMs(a.clock, phaseMs);
        a.clock = time.advance(a.clock);
        const elapsed = time.elapsedMs(a.clock, phaseMs);
        if (a.phase === 'WINDUP') {
            const t = clamp(elapsed / p.windupMs, 0, 1);
            showWarning(a);
            if (a.kind === 'SLAM') {
                boss.rightArmPivot.rotation.x = -0.35 - 1.75 * t;
                boss.torso.rotation.x = -0.12 * t;
            } else if (a.kind === 'LEAP') {
                boss.torso.position.y = 3.6 - 0.5 * t;
                boss.torso.rotation.x = 0.16 * t;
            } else if (a.kind === 'BOLT') {
                boss.leftArmPivot.rotation.x = -1.8 * t;
                boss.torso.rotation.x = -0.12 * t;
            } else {
                boss.rightArmPivot.rotation.z = -0.15 - 1.3 * t;
                boss.leftArmPivot.rotation.z = 0.22 + 1.28 * t;
                boss.root.rotation.y = a.yaw - 0.42 * t;
            }
            if (time.done(a.clock)) {
                a.phase = 'ACTIVE';
                if (p.turns > 0) cue('slam');
                a.clock = time.start(p.activeMs);
                // Keep the range boundary until the strike / rotation is over.
                telegraph.visible = a.kind !== 'BOLT';
                if (a.kind === 'BOLT') spawnShockwaveRing(a.origin, 2.5, impactColor);
            }
            return;
        }
        if (a.phase === 'ACTIVE') {
            const t = clamp(elapsed / p.activeMs, 0, 1),
                old = clamp(previous / p.activeMs, 0, 1);
            if (charge && a.kind === 'LEAP') {
                boss.root.position.lerpVectors(a.origin, a.point, chargeProgress(p, t));
                hitCharge(a, p, old, t);
                if (twins) hitCharge(a, p, old, t, true);
                if (time.done(a.clock)) {
                    a.landed = true;
                    cue('slam');
                    for (const pos of twins ? [a.point, twinPoint(a.point)] : [a.point]) {
                        spawnDebris(pos, 0xfbbf24, 18, 10);
                    }
                    triggerShake(0.38);
                }
            } else if (wave && a.kind === 'SPIN') {
                for (const u of livingUnits()) {
                    if (
                        a.hitIds.has(u.id) ||
                        !waveTouches(planarDistance(u.root.position, a.origin), old, t, p.radius)
                    )
                        continue;
                    if (hitUnit(u, p.damage, a.origin, p.knockback, p.lift) || u.dashRemaining > 0)
                        a.hitIds.add(u.id);
                }
            } else if (a.kind === 'SLAM') {
                boss.rightArmPivot.rotation.x = -2.1 + 2.75 * Math.min(1, t * 2.3);
                boss.torso.rotation.x = 0.15;
                if (t >= 0.38 && !a.landed) {
                    a.landed = true;
                    telegraph.visible = false;
                    hitBossArea(a, a.point, p.radius);
                    spawnBossImpact(a.point, p.radius, 0xf97316);
                    spawnDebris(a.point, preview ? 0xcbd5e1 : 0xd5ba8c, preview ? 22 : 14, 12);
                    triggerShake(0.55);
                }
            } else if (a.kind === 'LEAP') {
                boss.root.position.lerpVectors(a.origin, a.point, t);
                boss.root.position.y = Math.sin(Math.PI * t) * 3.5;
                boss.torso.position.y = 3.6;
                if (t >= 1 && !a.landed) {
                    a.landed = true;
                    boss.root.position.y = 0;
                    telegraph.visible = false;
                    hitBossArea(a, a.point, p.radius);
                    spawnBossImpact(a.point, p.radius, 0xf97316);
                    spawnDebris(a.point, 0xcbd5e1, 28, 12);
                    triggerShake(0.82);
                }
            } else if (a.kind === 'BOLT') {
                boss.leftArmPivot.rotation.x = -1.8 + 2.15 * Math.min(1, t * 3);
                landVolley(a, old, t);
            } else {
                const base = a.yaw - 0.42,
                    arc = Math.PI * 2 * p.turns;
                const before = base + arc * old,
                    after = base + arc * t;
                boss.root.rotation.y = after;
                boss.rightArmPivot.rotation.z = -1.45;
                boss.leftArmPivot.rotation.z = 1.5;
                // Visualize exactly the swept bands, not a simultaneous circular hit.
                showSweepWind(a, before, after);
                hitSweptArms(a, before, after);
                if (!a.landed) {
                    a.landed = true;
                    triggerShake(0.22);
                }
            }
            if (time.done(a.clock)) {
                a.phase = 'RECOVER';
                a.clock = time.start(p.recoveryMs);
                telegraph.visible = false;
                sweepWind.visible = false;
            }
            return;
        }
        const f = Math.min(1, dt * 11);
        boss.rightArmPivot.rotation.x = THREE.MathUtils.lerp(
            boss.rightArmPivot.rotation.x,
            -0.35,
            f,
        );
        boss.rightArmPivot.rotation.z = THREE.MathUtils.lerp(
            boss.rightArmPivot.rotation.z,
            -0.15,
            f,
        );
        boss.leftArmPivot.rotation.z = THREE.MathUtils.lerp(boss.leftArmPivot.rotation.z, 0.22, f);
        boss.leftArmPivot.rotation.x = THREE.MathUtils.lerp(boss.leftArmPivot.rotation.x, 0, f);
        boss.torso.rotation.x = THREE.MathUtils.lerp(boss.torso.rotation.x, 0, f);
        boss.torso.position.y = THREE.MathUtils.lerp(boss.torso.position.y, 3.6, f);
        if (time.done(a.clock)) {
            boss.state = 'IDLE';
            boss.stateTimer = time.start(
                boss.phase2 ? COMBAT.bossPhase2IdleDelayMs : COMBAT.bossIdleDelayMs,
            );
            boss.action = null;
        }
    }

    function updateBoss(dt) {
        boss.staggerCooldown = time.advance(boss.staggerCooldown);
        boss.rangedCooldown = time.advance(boss.rangedCooldown);
        boss.hitReaction = time.advance(boss.hitReaction);
        boss.torso.rotation.z =
            boss.hitReaction > 0 ? Math.sin(time.remainingMs(boss.hitReaction) * 0.095) * 0.025 : 0;
        boss.drillBit.rotation.y += dt * (boss.action?.phase === 'WINDUP' ? 16 : 7);
        boss.coreMesh.rotation.y += dt * 2.2;
        boss.coreMesh.rotation.x += dt * 1.4;
        bossCoreLight.position.copy(boss.root.position).add(new THREE.Vector3(0, 3.5, 0));

        if (boss.state === 'DEAD') {
            boss.root.position.y = Math.max(0, boss.root.position.y - 10 * dt);
            boss.torso.rotation.x = THREE.MathUtils.lerp(
                boss.torso.rotation.x,
                1.05,
                Math.min(1, dt * 4),
            );
            boss.torso.position.y = THREE.MathUtils.lerp(
                boss.torso.position.y,
                2.0,
                Math.min(1, dt * 4),
            );
            return;
        }
        if (boss.state === 'DOWN') {
            boss.torso.rotation.x = THREE.MathUtils.lerp(
                boss.torso.rotation.x,
                0.94,
                Math.min(1, dt * 8),
            );
            boss.torso.position.y = THREE.MathUtils.lerp(
                boss.torso.position.y,
                2.35,
                Math.min(1, dt * 7),
            );
            boss.downTimer = time.advance(boss.downTimer);
            if (boss.downTimer <= 0) {
                boss.torso.position.y = 3.6;
                boss.torso.rotation.x = 0;
                boss.staggerCooldown = time.start(COMBAT.stagger.cooldownMs);
                beginBossPattern(
                    wave ? 'SPIN' : twins ? 'LEAP' : 'SWEEP',
                    nearestUnit().unit,
                    true,
                );
            }
            return;
        }
        if (
            boss.staggerCooldown <= 0 &&
            boss.staggerDamage >= boss.maxHp * COMBAT.stagger.fraction &&
            (!boss.action || boss.action.phase === 'RECOVER')
        ) {
            boss.state = 'DOWN';
            boss.action = null;
            boss.downTimer = time.start(COMBAT.stagger.downMs);
            boss.staggerDamage = 0;
            telegraph.visible = false;
            spawnComicText(
                boss.root.position.clone().add(new THREE.Vector3(0, 3, 0)),
                '자세 붕괴!',
                '#fde047',
                '24px',
            );
            triggerShake(0.55);
            return;
        }
        if (boss.action) {
            advanceBossPattern(dt);
            return;
        }

        boss.torso.position.y = 3.6 + Math.sin(simTimeMs * 0.004) * 0.09;
        boss.stateTimer = time.advance(boss.stateTimer);
        const { unit, dist } = nearestUnit();
        if (!unit) return;
        const close = livingUnits().filter(
            (u) => planarDistance(u.root.position, boss.root.position) < 6.8,
        ).length;

        if (time.done(boss.stateTimer)) {
            if (form !== 'bear') {
                const target = raidTarget(players.values(), boss.basicCount) ?? unit;
                const distance = planarDistance(target.root.position, boss.root.position);
                let move = expeditionPattern(
                    form,
                    boss.specialCount++,
                    distance <= 6.8,
                    boss.phase2,
                );
                // Don't spend a close attack in empty space after a moving target has escaped.
                if (
                    (move === 'SLAM' && distance > 6.8) ||
                    (move === 'SWEEP' && dist > nextPattern(move).pattern.radius)
                ) {
                    move = 'BOLT';
                }
                if (
                    move === 'LEAP' &&
                    !charge &&
                    distance > COMBAT.leapReach + nextPattern(move).pattern.radius
                )
                    move = 'BOLT';
                // A failed close-range choice can fall next to a scheduled
                // volley. Close the gap instead of chaining ranged casts.
                if (move === 'BOLT' && castSequence > 0 && boss.sinceVolley === 0) move = 'LEAP';
                if ((move === 'LEAP' || move === 'BOLT') && target.isPlayer)
                    boss.basicCount = target.id + 1;
                beginBossPattern(move, target);
                return;
            }
            if (time.done(boss.rangedCooldown)) {
                // Prefer the living player outside close range; otherwise choose the farthest living fighter.
                let far = null,
                    farDistance = COMBAT.rangedMinDistance;
                for (const candidate of livingUnits()) {
                    const d = planarDistance(candidate.root.position, boss.root.position);
                    if (d >= farDistance) {
                        far = candidate;
                        farDistance = d;
                    }
                }
                // Prefer a living body independently of the local player's camera/identity.
                let bodyDistance = COMBAT.rangedMinDistance;
                for (const candidate of players.values()) {
                    const d = planarDistance(candidate.root.position, boss.root.position);
                    if (candidate.hp > 0 && d >= bodyDistance) {
                        far = candidate;
                        bodyDistance = d;
                    }
                }
                if (!far && boss.sinceVolley >= 3) far = raidTarget(players.values(), 0) ?? unit;
                if (far) {
                    beginBossPattern('BOLT', far);
                    return;
                }
            }
            if (dist <= 6.8) {
                if (boss.basicCount >= 1 && close >= 2) {
                    boss.specialCount++;
                    boss.basicCount = 0;
                    beginBossPattern(boss.specialCount % 2 === 1 ? 'SPIN' : 'SWEEP', unit);
                    return;
                }
                boss.basicCount++;
                beginBossPattern('SLAM', unit);
                return;
            }
            if (dist > 8.2) {
                beginBossPattern('LEAP', unit);
                return;
            }
        }

        if (dist > 4.5) {
            const dir = toward(boss.root.position, unit.root.position).normalize();
            boss.root.rotation.y = Math.atan2(dir.x, dir.z);
            const spd = COMBAT.bossMoveSpeed * (boss.phase2 ? 1.12 : 1.0);
            boss.root.position.addScaledVector(dir, dt * spd);
            boss.root.position.x = clamp(boss.root.position.x, -COMBAT.bossEdge, COMBAT.bossEdge);
            boss.root.position.z = clamp(boss.root.position.z, -COMBAT.bossEdge, COMBAT.bossEdge);
            boss.leftLeg.rotation.x = Math.sin(simTimeMs * 0.009) * 0.32;
            boss.rightLeg.rotation.x = -boss.leftLeg.rotation.x;
        } else {
            boss.leftLeg.rotation.x *= Math.max(0, 1 - dt * 10);
            boss.rightLeg.rotation.x *= Math.max(0, 1 - dt * 10);
        }
    }

    const soulHeading = new THREE.Vector3();
    const soulEndpoint = new THREE.Vector3();
    const soulNeighbor = new THREE.Vector3();
    // updateUnit consumes directions immediately. Keep both escape scores until dash selection.
    const soulDesired = new THREE.Vector3();
    const soulStrafe = new THREE.Vector3();
    const soulBest = new THREE.Vector3();
    const walkEscape = { dir: new THREE.Vector3(), clearance: 0 };
    const dashEscape = { dir: new THREE.Vector3(), clearance: 0 };

    // Choose an escape direction using actual bounded endpoints; a radial vector into a
    // wall is not a valid dodge. Compare both walking and existing dash movement.
    function soulEscapeDirection(u, hazard, distance, result) {
        const pos = u.root.position;
        const away = soulDesired.set(pos.x - hazard.center.x, 0, pos.z - hazard.center.z);
        if (away.lengthSq() < 0.0001) away.set(Math.cos(u.id * 2.4), 0, Math.sin(u.id * 2.4));
        away.normalize();
        const yaw = Math.atan2(away.z, away.x);
        const best = result.dir.set(0, 0, 0);
        let bestScore = -Infinity,
            bestClearance = planarDistance(pos, hazard.center) - hazard.radius;
        for (let i = 0; i < 16; i++) {
            const a = yaw + (i * Math.PI * 2) / 16;
            const dir = soulHeading.set(Math.cos(a), 0, Math.sin(a));
            const end = clampArena(soulEndpoint.copy(pos).addScaledVector(dir, distance));
            const moved = planarDistance(pos, end);
            const clearance = planarDistance(end, hazard.center) - hazard.radius;
            const bodyGap = planarDistance(end, nearestBody(end)) - COMBAT.bossRadius - 0.35;
            const score = clearance - Math.max(0, -bodyGap) * 5 - (distance - moved) * 0.6;
            if (score > bestScore) {
                bestScore = score;
                best.copy(dir);
                bestClearance = clearance;
            }
        }
        result.clearance = bestClearance;
        return result;
    }

    function getBotDirection(u) {
        if (dungeon?.active) {
            const enemy = dungeon.nearest(u.root.position);
            if (!enemy) {
                const owner = units.find((body) => body.isPlayer && body.id === u.ownerId);
                return owner
                    ? soulDesired
                          .subVectors(owner.root.position, u.root.position)
                          .setY(0)
                          .normalize()
                          .multiplyScalar(0.45)
                    : soulBest.set(0, 0, 0);
            }
            const direction = soulDesired.subVectors(enemy.root.position, u.root.position).setY(0);
            return direction.length() > u.attackRange * 0.77
                ? direction.normalize()
                : direction.set(0, 0, 0);
        }
        if (boss.hp <= 0 || isSoulEmerging(u) || u.dashRemaining > 0) return soulBest.set(0, 0, 0);
        const pos = u.root.position;
        const hazard = currentSoulHazard(pos);
        if (hazard) {
            if (u.aiWarningCast !== hazard.id) {
                u.aiWarningCast = hazard.id;
                u.aiWarningTick = simTick;
            }
            const reaction = SOUL_AI.reactionMs + ((u.id % 5) * SOUL_AI.reactionSpreadMs) / 4;
            const reacted = time.tickToMs(simTick - u.aiWarningTick) >= reaction;
            const danger =
                planarDistance(pos, hazard.center) < hazard.radius + SOUL_AI.dangerMargin;
            if (reacted && danger) {
                const walkDistance =
                    u.moveSpeed *
                    Math.max(
                        DT,
                        Math.min(0.45, hazard.sweep && hazard.active ? 0.25 : hazard.until / 1000),
                    );
                const walk = soulEscapeDirection(u, hazard, walkDistance, walkEscape);
                // A sufficiently safe walk or a used escape cannot take the dash branch.
                if (!(walk.clearance < SOUL_AI.dangerMargin) || u.aiEvadeCast === hazard.id) {
                    return walk.dir;
                }
                const dash = soulEscapeDirection(
                    u,
                    hazard,
                    (u.dash.speed * u.dash.durationMs) / 1000,
                    dashEscape,
                );
                // Normal movement first. A dash is not an always-on immunity or a perfect predictor.
                if (
                    dash.clearance > walk.clearance + 0.25 &&
                    (!preview ||
                        !u.isPlayer ||
                        u.participant.deaths >= SHOWCASE_SOUL_TARGET ||
                        statelessRandom(launchSeed, hazard.id) / 0x100000000 <
                            SHOWCASE_EARLY_DASH_CHANCE) &&
                    startDash(u, dash.dir)
                ) {
                    u.aiEvadeCast = hazard.id;
                    return dash.dir;
                }
                return walk.dir;
            }
        }
        const target = nearestBody(pos);
        const toBoss = soulDesired.set(target.x - pos.x, 0, target.z - pos.z);
        const distance = toBoss.length();
        if (distance < 0.001) toBoss.set(Math.cos(u.id * 2.4), 0, Math.sin(u.id * 2.4));
        else toBoss.normalize();
        const inner = u.attackRange * SOUL_AI.rangeMinRatio,
            outer = u.attackRange * SOUL_AI.rangeMaxRatio;
        const strafe = soulStrafe.set(-toBoss.z * u.strafeSign, 0, toBoss.x * u.strafeSign);
        const radial =
            distance > outer
                ? 1
                : distance < inner
                  ? -1
                  : clamp((distance - u.preferredRange) / 2, -0.45, 0.45);
        const desired = toBoss
            .multiplyScalar(radial)
            .addScaledVector(strafe, SOUL_AI.orbitStrength);
        // Local separation is steering, not teleportation. Existing physical collision remains.
        for (const other of units) {
            if (other === u || other.hp <= 0 || isSoulEmerging(other)) continue;
            const otherPos = other.root.position;
            const dx = pos.x - otherPos.x;
            const dz = pos.z - otherPos.z;
            if (Math.abs(dx) > SOUL_AI.spacing || Math.abs(dz) > SOUL_AI.spacing) continue;
            const delta = soulNeighbor.set(dx, 0, dz);
            const d = delta.length();
            if (d >= SOUL_AI.spacing) continue;
            if (d < 0.001) delta.set(Math.cos(u.id * 2.4), 0, Math.sin(u.id * 2.4));
            else delta.multiplyScalar(1 / d);
            desired.addScaledVector(delta, (1 - d / SOUL_AI.spacing) * 1.1);
        }
        // Pick a legal nearby heading, refusing to step into a telegraphed hit area from outside.
        // The band is a preference: it cannot override an escape or force a soul outside the arena.
        if (desired.lengthSq() < 0.0001) return soulBest.set(0, 0, 0);
        const strength = Math.min(1, desired.length());
        desired.normalize();
        const look = u.moveSpeed * SOUL_AI.steerLookAheadSec * strength;
        const yaw = Math.atan2(desired.z, desired.x),
            currentDanger = hazard ? planarDistance(pos, hazard.center) - hazard.radius : Infinity;
        const best = soulBest.set(0, 0, 0);
        let bestScore = -Infinity;
        for (let i = 0; i < 12; i++) {
            const a = yaw + (i * Math.PI * 2) / 12;
            const dir = soulHeading.set(Math.cos(a), 0, Math.sin(a));
            const end = clampArena(soulEndpoint.copy(pos).addScaledVector(dir, look));
            const alignment = desired.dot(dir) * 2;
            const shortfall = (look - planarDistance(pos, end)) * 1.5;
            // Both remaining penalties are nonnegative. Ties keep the first heading.
            if (alignment - shortfall <= bestScore) continue;
            if (hazard && currentDanger >= 0 && planarDistance(end, hazard.center) < hazard.radius)
                continue;
            const dist = planarDistance(end, nearestBody(end));
            const rangeError = Math.max(0, inner - dist, dist - outer);
            const score =
                alignment -
                rangeError * 0.8 -
                shortfall -
                Math.max(0, COMBAT.bossRadius + 0.35 - dist) * 5;
            if (score > bestScore) {
                bestScore = score;
                best.copy(dir).multiplyScalar(strength);
            }
        }
        return best;
    }

    function updateDeathPose(u) {
        if (!u.deathOrigin || !u.root.visible) return;
        u.deathClock = time.advance(u.deathClock);
        if (time.done(u.deathClock)) u.root.visible = false;
    }

    function advanceEmergence(u) {
        if (!u.emergence) return;
        u.emergence = time.advance(u.emergence);
        const t = clamp(
            time.elapsedMs(u.emergence, u.emergenceDurationMs) / u.emergenceDurationMs,
            0,
            1,
        );
        const pulse = Math.sin(Math.PI * t);
        u.rig.scale.setScalar(
            u.isUserSoul && u.emergenceCorrected ? 1 + 0.1 * pulse : 0.32 + 0.68 * t + 0.2 * pulse,
        );
        if (u.isUserSoul) {
            // Materializing souls neither attack nor enter the boss target/hit set.
            // The visible root follows a continuous arc from the exact source position.
            const ease = 1 - (1 - t) * (1 - t);
            u.root.position.lerpVectors(u.birthOrigin, u.emergenceTarget, ease);
            u.root.position.y = 0;
            const travel = planarDistance(u.birthOrigin, u.emergenceTarget);
            u.root.position.y = pulse * clamp(1.15 + travel * 0.15, 1.15, 2.4);
            u.rig.position.set(0, 0, 0);
            u.rig.rotation.x = -0.55 * pulse;
            if (!time.done(u.emergence)) return;
            u.root.position.copy(u.emergenceTarget);
            u.root.position.y = 0;
            // If the boss changed pattern/position during flight, allow ONE bounded
            // continuation only. Never grant permanent immunity by chasing new warnings.
            const hazard = currentSoulHazard(u.root.position);
            if (
                raid.status === 'playing' &&
                !u.emergenceCorrected &&
                soulLandingClearance(u.root.position, hazard) < 0
            ) {
                u.emergenceCorrected = true;
                const target = chooseSoulLanding(
                    u,
                    u.root.position,
                    u.emergenceDirection,
                    SOUL_AI.correctionMaxDistance,
                );
                const distance = planarDistance(u.root.position, target);
                if (
                    distance > 0.1 &&
                    soulLandingClearance(target, hazard) >
                        soulLandingClearance(u.root.position, hazard) + 0.5
                ) {
                    u.birthOrigin.copy(u.root.position);
                    u.emergenceTarget.copy(target);
                    u.emergenceDurationMs = Math.round(
                        clamp(
                            (1000 * distance) / SOUL_AI.emergeSpeed,
                            150,
                            SOUL_AI.correctionMaxMs,
                        ),
                    );
                    u.emergence = time.start(u.emergenceDurationMs);
                    return;
                }
            }
        } else {
            // Player visual only: existing revive control/hit rules remain unchanged.
            u.rig.position.y = 0.55 * pulse;
            if (!time.done(u.emergence)) return;
        }
        u.rig.scale.setScalar(1);
        u.emergenceKind = null;
        setFlip(u, 0);
        if (u.isUserSoul) {
            u.root.position.y = 0;
            u.impactProtection = 0;
            // Count only active combat time, including after a corrected landing or rescue.
            u.soulRemaining = time.start(u.participant.profile.soulDurationMs);
        }
    }

    function revivePlayer(u) {
        const rescued = u.participant.phase === 'eliminated';
        if (raid.status !== 'playing' || u.hp > 0 || !u.participant.revive()) return;
        if (rescued) u.root.position.copy(u.deathOrigin);
        else u.root.position.set(0, 0, 14.5);
        u.hp = u.maxHp;
        u.shieldHp = u.participant.profile.shield;
        u.root.visible = true;
        u.deathOrigin = null;
        resetArcherAction(u);
        u.impactProtection = time.start(950);
        beginEmergence(u, 'revive');
        if (!rescued) restoreOwnedSouls(u);
        else {
            deathFx.rescue(u, simTick);
            cue('soulRevive');
            if (u !== player) spawnComicText(u.root.position, '동료 복귀!', '#ffdb88', '17px');
        }
        spawnShockwaveRing(u.root.position, 3.1, 0xfde047);
        spawnDebris(u.root.position, 0xfde047, 14, 6);
        if (u === player)
            spawnComicText(
                u.root.position.clone().add(new THREE.Vector3(0, 3.8, 0)),
                rescued ? '구조 완료 · 부활 ' + DUNGEON.maxRevives + '회' : '본체 복귀!',
                '#fde047',
                '16px',
            );
    }

    function updateBow(u) {
        if (u.airborne || u.dashRemaining > 0 || isSoulEmerging(u)) return;
        const target = findBowTarget(u);
        if (!target) {
            u.shotCharge = Math.min(u.shotCharge, time.start(Math.round(u.attackIntervalMs * 0.4)));
            u.bowString.position.z = -0.28;
            u.nockedArrow.position.z = 0.15;
            u.nockedArrow.visible = true;
            return;
        }
        u.shotCharge = time.charge(u.shotCharge, u.attackIntervalMs);
        const drawProgress = clamp(u.shotCharge / time.start(u.attackIntervalMs), 0, 1);
        const pull = u.recoilAnim > 0 ? -0.15 * u.recoilAnim : drawProgress * 0.28;
        u.bowString.position.z = -0.28 - pull;
        u.nockedArrow.position.z = 0.15 - pull;
        u.nockedArrow.visible = u.recoilAnim < 0.25;
        u.armR.position.z = 0.1 - pull * 0.9;
        u.bowPivot.position.z = 0.52 - u.recoilAnim * 0.16;
        if (time.charged(u.shotCharge, u.attackIntervalMs)) {
            u.shotCharge = time.spend(u.shotCharge, u.attackIntervalMs);
            fireBowVolley(u, target);
        }
    }

    function updateUnit(u, dt) {
        if (u.hp <= 0) {
            if (!u.isPlayer || u.deathTick === simTick) return;
            updateDeathPose(u);
            if (u.participant.phase !== 'reviving') return;
            u.reviveRemaining = time.advance(u.reviveRemaining);
            if (time.done(u.reviveRemaining)) revivePlayer(u);
            return;
        }
        u.impactProtection = time.advance(u.impactProtection);
        advanceRollRefill(u, time);
        u.dashVisualClock = time.advance(u.dashVisualClock);
        u.landing = time.advance(u.landing);
        u.recoilAnim = Math.max(0, u.recoilAnim - dt * 5.2);
        // All soul birth/recovery paths share the same non-combat materialization flight.
        if (isSoulEmerging(u)) {
            advanceEmergence(u);
            return;
        }
        const dir = u.isPlayer && !preview ? getInputDirection(u) : getBotDirection(u);
        if (dir.lengthSq() > 0.01 && !u.airborne && u.dashRemaining <= 0)
            u.lastMove.copy(dir).normalize();
        if (u.airborne) {
            u.airTime += dt;
            u.airVel -= COMBAT.impact.gravity * dt;
            u.root.position.y += u.airVel * dt;
            u.root.position.addScaledVector(u.vel, dt);
            u.root.position.addScaledVector(dir, dt * 1.7);
            u.vel.multiplyScalar(Math.exp(-1.3 * dt));
            const flip = u.airTime * 7.6;
            setFlip(u, flip);
            u.rig.rotation.z = Math.sin(flip) * 0.23;
            if (u.root.position.y <= 0 && u.airVel < 0) {
                u.root.position.y = 0;
                u.airborne = false;
                u.airVel = 0;
                u.vel.multiplyScalar(0.22);
                u.landing = time.start(COMBAT.impact.recoveryMs);
                setFlip(u, 0);
                u.rig.rotation.z = 0;
                spawnDebris(u.root.position, u.isUserSoul ? 0xc4b5fd : 0x86efac, 4, 3);
            }
        } else if (u.dashRemaining > 0) {
            const duration = u.dash.durationMs;
            const previous = time.elapsedMs(u.dashRemaining, duration) / duration;
            u.dashRemaining = time.advance(u.dashRemaining);
            const progress = clamp(time.elapsedMs(u.dashRemaining, duration) / duration, 0, 1);
            // Integrate the whole tick, including its last partial slice.
            const distance =
                (dashDistanceAt(progress) - dashDistanceAt(previous)) *
                u.dash.speed *
                (duration / 1000);
            u.root.position.addScaledVector(u.dashDirection, distance);
            u.root.position.y = Math.sin(progress * Math.PI) * u.dash.height;
            setFlip(u, progress * Math.PI * 2);
            if (time.done(u.dashRemaining)) {
                u.root.position.y = 0;
                setFlip(u, 0);
            }
        } else {
            setFlip(u, 0);
            if (u.rig.rotation.z !== 0) u.rig.rotation.z = 0;
            const moveSpeed = u.moveSpeed * (u.landing > 0 ? 0.3 : 1);
            if (dir.lengthSq() > 0.001) {
                u.root.position.addScaledVector(dir, moveSpeed * dt);
                if (u.recoilAnim <= 0.1) u.root.rotation.y = Math.atan2(dir.x, dir.z);
                u.walkTime += dt * 18 * dir.length();
                u.legL.rotation.x = Math.sin(u.walkTime) * 0.75;
                u.legR.rotation.x = -u.legL.rotation.x;
                u.root.position.y = Math.abs(Math.sin(u.walkTime)) * 0.14;
            } else {
                const f = Math.max(0, 1 - dt * 12);
                if (u.legL.rotation.x) u.legL.rotation.x *= f;
                if (u.legR.rotation.x) u.legR.rotation.x *= f;
                u.root.position.y *= f;
            }
            u.root.position.addScaledVector(u.vel, dt);
            u.vel.multiplyScalar(Math.exp(-10 * dt));
        }
        // Birth animation cannot override a physical hit or the player's dash.
        if (u.emergence && !u.airborne && !u.dashRemaining) advanceEmergence(u);
        else if (u.emergence) {
            u.emergence = 0;
            u.emergenceKind = null;
            u.rig.scale.setScalar(1);
        }
        if (dungeon?.active) dungeon.constrain(u.root.position);
        // Clamp before target checks. No passive HP farming/heal; lives and soul recovery are the progression loop.
        u.root.position.x = clamp(u.root.position.x, -COMBAT.arenaEdge, COMBAT.arenaEdge);
        u.root.position.z = clamp(u.root.position.z, -COMBAT.arenaEdge, COMBAT.arenaEdge);
        const profile = u.participant.profile;
        if (u.isPlayer && (profile.regen > 0 || profile.regenRatio > 0))
            u.hp = Math.min(u.maxHp, u.hp + (profile.regen + u.maxHp * profile.regenRatio) * dt);
        updateBow(u);
        if (u.isUserSoul) {
            u.soulRemaining = time.advance(u.soulRemaining);
            if (time.done(u.soulRemaining)) {
                u.hp = 0;
                killArcher(u);
            }
        }
    }

    function separateCrowd() {
        const unitGap = 0.88;
        for (let i = 0; i < units.length; i++) {
            const a = units[i];
            if (a.hp <= 0 || a.airborne || isSoulEmerging(a)) continue;
            const p = a.root.position;
            if (!dungeon?.active && boss.hp > 0 && boss.root.position.y < 1.0) {
                const b = nearestBody(p),
                    dx = p.x - b.x,
                    dz = p.z - b.z,
                    d = Math.hypot(dx, dz),
                    min = COMBAT.bossRadius + 0.35;
                if (d < min) {
                    const angle = d > 1e-5 ? Math.atan2(dz, dx) : a.id * 2.4;
                    p.x = b.x + Math.cos(angle) * min;
                    p.z = b.z + Math.sin(angle) * min;
                }
            }
            if (a.dashRemaining > 0) continue;
            for (let j = i + 1; j < units.length; j++) {
                const b = units[j];
                if (b.hp <= 0 || b.airborne || b.dashRemaining > 0 || isSoulEmerging(b)) continue;
                const q = b.root.position,
                    dx = q.x - p.x,
                    dz = q.z - p.z;
                if (Math.abs(dx) > unitGap || Math.abs(dz) > unitGap) continue;
                const d = Math.hypot(dx, dz);
                if (d >= unitGap) continue;
                const angle = d > 1e-5 ? Math.atan2(dz, dx) : (i + j) * 2.4,
                    push = (unitGap - d) * 0.5;
                const pushX = Math.cos(angle) * push;
                const pushZ = Math.sin(angle) * push;
                p.x -= pushX;
                p.z -= pushZ;
                q.x += pushX;
                q.z += pushZ;
            }
        }
        for (const u of livingUnits()) {
            const p = u.root.position;
            p.x = clamp(p.x, -COMBAT.arenaEdge, COMBAT.arenaEdge);
            p.z = clamp(p.z, -COMBAT.arenaEdge, COMBAT.arenaEdge);
        }
    }

    // Accumulate once per soul and tick, regardless of helper count. Apply
    // rescues together so a newly returned body cannot help on the same tick.
    function advanceMainSouls() {
        let ready;
        for (const fallen of players.values()) {
            if (
                fallen.participant.phase !== 'eliminated' ||
                !fallen.deathOrigin ||
                fallen.deathTick === simTick
            )
                continue;
            let assisted = false;
            for (const helper of players.values()) {
                if (
                    helper === fallen ||
                    !helper.isPlayer ||
                    helper.hp <= 0 ||
                    helper.offline ||
                    helper.participant.phase !== 'alive'
                )
                    continue;
                if (
                    planarDistance(helper.root.position, fallen.deathOrigin) <= DUNGEON.rescueRadius
                ) {
                    assisted = true;
                    break;
                }
            }
            if (fallen.participant.advanceRescue(assisted)) (ready ??= []).push(fallen);
        }
        if (ready) for (const body of ready) revivePlayer(body);
    }

    function actionProgress(action) {
        if (!action) return 0;
        const pattern = action.pattern;
        const duration =
            action.phase === 'WINDUP'
                ? pattern.windupMs
                : action.phase === 'ACTIVE'
                  ? pattern.activeMs
                  : pattern.recoveryMs;
        return clamp(time.elapsedMs(action.clock, duration) / duration, 0, 1);
    }
    function recordMotion() {
        const a = boss.action;
        const shot = twin && a?.volley?.[1];
        motion.record({
            tick: simTick,
            seconds: simTimeMs / 1000,
            id: a?.id ?? 0,
            kind: a?.kind,
            phase: a?.phase ?? 'IDLE',
            t: actionProgress(a),
            pattern: a?.pattern,
            windupMs: a?.pattern.windupMs,
            activeMs: a?.pattern.activeMs,
            recoveryMs: a?.pattern.recoveryMs,
            volley: a?.volley,
            stride: boss.leftLeg.rotation.x / 0.32,
            down: boss.state === 'DOWN',
            dead: boss.hp <= 0,
            phase2: boss.phase2,
            armor: boss.armorChunks.filter((c) => c.visible).length / boss.armorChunks.length,
            position: boss.root.position.clone(),
            yaw: boss.root.rotation.y,
            twin: twin && secondBoar(),
            twinYaw: shot
                ? Math.atan2(shot.point.x - shot.start.x, shot.point.z - shot.start.z)
                : boss.root.rotation.y + Math.PI / 2,
        });
    }
    function advanceRaidTick(commands) {
        simulateRaidTick(commands);
        recordMotion();
    }
    function dungeonArrival(entry, index) {
        const [x, z] = entry;
        const lateral = (((index + 4) % 9) - 4) * 1.2;
        const inward = 13.8 - (Math.floor(index / 9) % 6) * 1.35;
        return new THREE.Vector3(x * inward - z * lateral, 0, z * inward + x * lateral);
    }
    function advanceDungeonDoor() {
        if (!dungeon?.active) return;
        const next = dungeon.tryCross(players.values());
        if (!next) return;
        fieldLoot?.nextRoom();
        for (const arrow of arrows.splice(0)) releaseArrow(arrow);
        if (!replayingRaid) resetRaidEffects(false);

        // Carry the shared bodies, souls and rescue anchors, not old room projectiles.
        for (const [i, u] of units.entries()) {
            const destination = dungeonArrival(next.entry, i);
            const shift = destination.clone().sub(u.root.position);
            for (const anchor of [u.birthOrigin, u.emergenceTarget, u.deathOrigin])
                if (anchor) dungeon.constrain(anchor.add(shift));
            u.root.position.copy(destination);
            u.vel.set(0, 0, 0);
            u.airVel = 0;
            u.dashRemaining = 0;
            u.dashVisualClock = 0;
            u.airborne = false;
            u.rig.rotation.set(0, 0, 0);
            setFlip(u, 0);
        }
        for (const [i, wisp] of soulWisps.entries()) {
            wisp.group.position.copy(dungeonArrival(next.entry, i + units.length)).setY(0.75);
            wisp.vel.set(0, 0, 0);
        }
        syncDungeonBoss();
        if (next.boss && !replayingRaid)
            spawnComicText(
                boss.root.position.clone().add(new THREE.Vector3(0, 4, 0)),
                '마지막 방 · 보스',
                '#f7de9c',
                '23px',
            );
    }

    function simulateRaidTick(commands) {
        if (raid.status !== 'playing') {
            if (!onlineConfig) advanceTerminalPresentation();
            return;
        }
        simTimeMs = time.tickToMs(++simTick);
        applyRaidCommands(
            players,
            commands,
            (body, direction) => startDash(body, getInputDirection(body, direction)),
            fireResonance,
        );
        for (const body of players.values()) {
            const { moveX, moveY } = body.participant;
            body.resonanceStillMs =
                !body.offline &&
                body.hp > 0 &&
                !body.airborne &&
                body.dashRemaining <= 0 &&
                !body.emergenceKind &&
                !moveX &&
                !moveY
                    ? Math.min(RESONANCE.stillMs, body.resonanceStillMs + time.stepMs)
                    : 0;
        }
        if (dungeon?.active) dungeon.advance(DT, units, hitUnit, burstDungeonSeed);
        else updateBoss(DT);
        if (raid.status !== 'playing') return;
        for (const u of units) updateUnit(u, DT);
        separateCrowd();
        if (dungeon?.active) for (const u of units) dungeon.constrain(u.root.position);
        advanceArrows(DT);
        if (!dungeon?.active) advanceSeeds();
        if (fieldLoot?.drops.length) fieldLoot.collect([...players.values()], simTick);
        if (raid.lootUntil !== null && (!fieldLoot.drops.length || simTick >= raid.lootUntil)) {
            finishRaid('cleared');
            return;
        }
        advanceDungeonDoor();
        if (raid.status !== 'playing') return;
        // A killing hit on the last playable tick wins. A late join restores
        // simTick from the shared checkpoint, never a new personal deadline.
        if (simTick >= limitTicks && raid.lootUntil === null) {
            finishRaid('failed', 'timeout');
            return;
        }
        advanceMainSouls();
        advanceSoulRemnants(DT);
        if (replayingRaid) return;
        advanceEffects(DT);
        updatePresentation(DT);
        updateRaidHud(true);
    }

    function clearEntity(unit) {
        actors.destroy(unit);
        disposeGroup(unit.root);
    }

    function removeOwnedUnits(body, includeBody = false) {
        const owned = new Set(
            units.filter(
                (u) => (includeBody && u === body) || (u.isUserSoul && u.ownerId === body.id),
            ),
        );
        for (let i = arrows.length - 1; i >= 0; i--) {
            const arrow = arrows[i];
            if (!owned.has(arrow.shooter)) continue;
            releaseArrow(arrow);
            arrows.splice(i, 1);
        }
        for (let i = soulWisps.length - 1; i >= 0; i--) {
            const wisp = soulWisps[i];
            if (!owned.has(wisp.soul)) continue;
            removeWisp(wisp);
            soulWisps.splice(i, 1);
        }
        for (let i = units.length - 1; i >= 0; i--) {
            if (!owned.has(units[i])) continue;
            // Area attacks iterate a precomputed list. Invalidate a removed
            // soul before a later hit in this same cast can leave a new wisp.
            units[i].hp = 0;
            clearEntity(units[i]);
            units.splice(i, 1);
        }
    }

    function removePlayer(id) {
        const body = players.get(id);
        if (!body) return;
        removeOwnedUnits(body, true);
        players.delete(id);
        if (id === localPlayerId) player = placeholder();
        if (!restoring && raid.lootUntil === null && raidExhausted(players))
            finishRaid('failed', 'eliminated');
    }
    function applyMembership(event) {
        const { playerId: id, type } = event;
        if (type === 'join') {
            if (players.has(id)) return;
            let profile;
            try {
                profile = {
                    ...validateRaidLoadout(event.meta.loadout, event.meta.look),
                    freshLoot: event.meta.freshLoot === true,
                };
            } catch {
                throw Error('참가자 장비 형식이 잘못됐어요.');
            }
            const guest = parseGuestProfile(event.meta.guest);
            const label = guest
                ? guest.nickname + (formatGuestDisplayTag(guest.displayId) ?? '')
                : '게스트';
            const angle = players.size === 0 ? Math.PI / 2 : nextUnitId * 2.399963;
            const point = dungeon?.active
                ? dungeonArrival(SIDES[dungeon.entry], players.size)
                : new THREE.Vector3(
                      players.size ? 12 * Math.cos(angle) : 0,
                      0,
                      12 * Math.sin(angle),
                  );
            const body = joinPlayer(id, profile, point.x, point.z, label);
            if (id === localPlayerId) setLocalBody(body);
        } else if (type === 'leave') {
            removePlayer(id);
        } else {
            const body = players.get(id);
            if (!body) return;
            body.offline = type === 'offline';
            body.participant.neutralize();
        }
    }
    function makeCheckpoint(format = RAID_CHECKPOINT_CAPTURE) {
        return {
            version: RAID_CHECKPOINT_VERSION,
            simTick,
            castSequence,
            nextUnitId,
            rng: campaignRng.state,
            dungeon: dungeon?.snapshot() ?? null,
            loot: fieldLoot?.snapshot() ?? null,
            raid: { ...raid },
            boss: format.boss(boss),
            players: [...players].map(([id, body]) => ({
                id,
                unitId: body.id,
                nickname: body.nickname,
                participant: body.participant.snapshot(),
            })),
            units: units.map(format.unit),
            arrows: arrows.map(format.arrow),
            wisps: soulWisps.map(format.wisp),
        };
    }
    function loadCheckpoint(data, retireSoul) {
        if (
            data?.version !== RAID_CHECKPOINT_VERSION ||
            Boolean(data.dungeon) !== Boolean(dungeon) ||
            !(retireSoul
                ? ['playing', 'cleared', 'failed'].includes(data?.raid?.status)
                : data?.raid?.status === 'playing') ||
            !Number.isSafeInteger(data.simTick) ||
            data.simTick < 0 ||
            data.simTick > limitTicks + lootTicks ||
            (data.raid.lootUntil !== null &&
                (!Number.isInteger(data.raid.lootUntil) ||
                    data.raid.lootUntil > limitTicks + lootTicks)) ||
            !Array.isArray(data.players) ||
            data.players.length > RAID_NETWORK_SETTINGS.capacity ||
            !Array.isArray(data.units) ||
            data.units.length > RAID_NETWORK_SETTINGS.capacity * (DUNGEON.maxRevives + 2) ||
            !Array.isArray(data.arrows) ||
            data.arrows.length > 2048 ||
            !Array.isArray(data.wisps) ||
            data.wisps.length > data.units.length
        )
            throw Error('유효하지 않은 전장 상태');
        restoring = true;
        try {
            const oldUnits = new Map(units.splice(0).map((unit) => [unit.id, unit]));
            const oldArrows = arrows.splice(0);
            const oldArrowIndices = new Map();
            for (let i = 0; i < oldArrows.length; i++) {
                const { shooter } = oldArrows[i];
                let indices = oldArrowIndices.get(shooter);
                if (!indices) {
                    indices = [];
                    oldArrowIndices.set(shooter, indices);
                }
                indices.push(i);
            }
            const oldWisps = new Map(soulWisps.splice(0).map((wisp) => [wisp.soul.id, wisp]));
            players.clear();
            const vector = (values) => new THREE.Vector3().fromArray(values);
            const participants = new Map(
                data.players.map((entry) => [
                    entry.unitId,
                    RaidParticipant.restore(entry.participant),
                ]),
            );
            const localId = data.players.find((entry) => entry.id === localPlayerId)?.unitId;
            const byId = new Map();
            const packed = data[LOCAL_RAID_READER];
            const header = {};
            for (let index = 0; index < data.units.length; index++) {
                const entry = packed
                    ? packed.unitHeader(data.units[index], header)
                    : data.units[index];
                const participant = participants.get(entry.isPlayer ? entry.id : entry.ownerId);
                if (!participant || byId.has(entry.id)) throw Error('유효하지 않은 영혼 소유권');
                let unit = oldUnits.get(entry.id);
                if (
                    unit &&
                    (unit === player) === (entry.id === localId) &&
                    unit.participant.profile.look === participant.profile.look &&
                    unit.isPlayer === entry.isPlayer &&
                    unit.isUserSoul === entry.isUserSoul &&
                    unit.ownerId === entry.ownerId
                ) {
                    oldUnits.delete(entry.id);
                    unit.participant = participant;
                    unit.dash = createDashRules(participant.profile, unit.specialty);
                } else {
                    unit = createArcher({
                        id: entry.id,
                        mode: entry.id === localId ? 'predicted' : 'interpolated',
                        ownerId: entry.ownerId,
                        isPlayer: entry.isPlayer,
                        isUserSoul: entry.isUserSoul,
                        x: 0,
                        z: 0,
                        participant,
                    });
                }
                if (packed) packed.unitBody(index, unit, unit, unit, vector);
                else restoreUnit(unit, entry, vector);
                units.push(unit);
                byId.set(unit.id, unit);
            }
            for (const entry of data.players) {
                const body = byId.get(entry.unitId);
                if (!body?.isPlayer) throw Error('참가자 본체 없음');
                body.nickname = entry.nickname;
                players.set(entry.id, body);
            }
            const local = players.get(localPlayerId);
            if (local) setLocalBody(local);
            else if (player.id !== -1) player = placeholder();
            for (const old of oldUnits.values()) {
                if (retireSoul && old.isUserSoul) retireSoul(old);
                else clearEntity(old);
            }
            dungeon?.restore(data.dungeon);
            fieldLoot?.restore(data.loot);
            restoreBoss(boss, data.boss, vector, packed?.values);
            syncDungeonBoss();
            if (boss.action) {
                boss.action.pattern = resolvePattern(
                    COMBAT.bossPatterns[boss.action.kind],
                    boss.action.roll ?? 0.5,
                );
                if (boss.action.kind === 'BOLT')
                    boss.action.volley = createVolley(form, boss.action, COMBAT.arenaEdge);
            }
            const arrowRecord = {};
            for (const item of data.arrows) {
                const saved = packed ? packed.arrow(item, arrowRecord) : item;
                const shooter = byId.get(saved.shooterId);
                if (!shooter) throw Error('화살 소유자 없음');
                const matches = (arrow) =>
                    arrow?.shooter === shooter &&
                    arrow.isScatter === saved.isScatter &&
                    arrow.shot === saved.shot &&
                    arrow.damage === saved.damage &&
                    arrow.start.x === saved.start[0] &&
                    arrow.start.y === saved.start[1] &&
                    arrow.start.z === saved.start[2] &&
                    arrow.end.x === saved.end[0] &&
                    arrow.end.y === saved.end[1] &&
                    arrow.end.z === saved.end[2];
                // Buckets preserve the old first-match order and only reuse arrows of the same body.
                const at = oldArrowIndices.get(shooter)?.find((index) => matches(oldArrows[index]));
                let arrow;
                if (at !== undefined) {
                    arrow = oldArrows[at];
                    oldArrows[at] = null;
                    arrows.push(arrow);
                } else {
                    spawnArrowProjectile(
                        shooter,
                        vector(saved.start),
                        vector(saved.end),
                        saved.isScatter,
                        saved.damage,
                        saved.shot,
                    );
                    arrow = arrows.at(-1);
                }
                arrow.age = saved.age;
                arrow.flightTime = saved.flightTime;
                arrow.arcHeight = saved.arcHeight;
                arrow.chargeGroup = saved.chargeGroup;
                arrow.resonanceBoosted = saved.resonanceBoosted;
                restorePose(arrow.group, saved.pose, packed?.values);
            }
            for (const arrow of oldArrows) {
                if (!arrow) continue;
                releaseArrow(arrow);
            }
            const wispRecord = {};
            for (const item of data.wisps) {
                const saved = packed ? packed.wisp(item, wispRecord) : item;
                const soul = byId.get(saved.soulId);
                if (!soul?.isUserSoul || soul.hp > 0) throw Error('잘못된 영혼 잔해');
                let wisp = oldWisps.get(saved.soulId);
                if (wisp?.soul === soul) {
                    oldWisps.delete(saved.soulId);
                    soulWisps.push(wisp);
                } else {
                    spawnSoulWisp(soul);
                    wisp = soulWisps.at(-1);
                }
                wisp.group.position.fromArray(saved.position);
                wisp.vel.fromArray(saved.vel);
            }
            for (const wisp of oldWisps.values()) {
                removeWisp(wisp);
            }
            simTick = data.simTick;
            simTimeMs = time.tickToMs(simTick);
            nextUnitId = data.nextUnitId;
            castSequence = data.castSequence;
            campaignRng.state = data.rng;
            Object.assign(raid, data.raid);
            recordMotion();
            telegraph.visible = false;
            sweepWind.visible = false;
            if (raid.status === 'playing' && currentSoulHazard()) showWarning(boss.action);
            updateRaidHud();
        } finally {
            restoring = false;
        }
    }

    function advanceSimulation(input = neutralInput) {
        const movement = Uint8Array.of(input[0], input[1], 0);
        const commands = [{ playerId: localPlayerId, payload: movement }];
        if (input[2]) {
            const dash = Uint8Array.of(128, 128, input[2]);
            commands.push({ playerId: localPlayerId, payload: dash });
        }
        advanceRaidTick(commands);
        if (!onlineConfig) {
            stageLoot(simTick);
            publishLoot(simTick + 1);
        }
    }

    const arrowPreviousPosition = new THREE.Vector3();
    const arrowArcPosition = new THREE.Vector3();
    const arrowDirection = new THREE.Vector3();
    const arrowFacing = new THREE.Matrix4();
    function advanceArrows(dt) {
        for (let i = arrows.length - 1; i >= 0; i--) {
            const ar = arrows[i];
            const waiting = ar.age < -1e-8;
            ar.age += dt;
            if (ar.age < -1e-8) continue;
            if (waiting && isResonance(ar.shot)) {
                aimResonanceMuzzle(ar.start, ar.shooter, ar.end);
                ar.group.position.copy(ar.start);
            }
            if (waiting && ar.shot === SHOT.resonance && ar.shooter === player) {
                const family = arrowFamily(ar);
                cue(
                    family === SHOT.heavy
                        ? 'scatter'
                        : family === SHOT.seed
                          ? 'seedHit'
                          : 'quickHit',
                );
            }
            ar.group.visible = true;
            const t = arrowProgress(ar);

            const prevPos = arrowPreviousPosition.copy(ar.group.position);
            const curPos = sampleArrowArc(arrowArcPosition, ar, t);
            ar.group.position.copy(curPos);

            const tangent = arrowDirection.copy(curPos).sub(prevPos);
            // Arrow transforms use world coordinates. Keep checkpoint
            // rotations without updating the world hierarchy for every replay step.
            if (tangent.lengthSq() > 1e-6 && !(replayingRaid && t >= 1)) {
                arrowFacing.lookAt(curPos.add(tangent), ar.group.position, ar.group.up);
                ar.group.quaternion.setFromRotationMatrix(arrowFacing);
            }

            if (t >= 1) {
                resolveArrowImpact(ar);
                releaseArrow(ar);
                arrows.splice(i, 1);
                if (raid.status !== 'playing') return;
            }
        }

        // 이미 표시한 예측 구간을 다시 계산해도 장식용 화살의 수명은 한 번만 흐른다.
        if (!replayingRaid) stuckArrows.advance(dt);
    }

    const collectors = new Map();
    function advanceSoulRemnants(dt) {
        collectors.clear();
        if (!soulWisps.length) return;
        for (const body of players.values()) {
            if (body.hp > 0 && !body.offline) collectors.set(body.id, body);
        }
        for (let i = soulWisps.length - 1; i >= 0; i--) {
            const w = soulWisps[i];
            // No lifetime: remnants stay recoverable for the whole dungeon.
            w.vel.y -= 18 * dt;
            w.group.position.addScaledVector(w.vel, dt);
            if (w.group.position.y < 0.75) {
                w.group.position.y = 0.75;
                w.vel.x *= Math.exp(-9 * dt);
                w.vel.z *= Math.exp(-9 * dt);
                w.vel.y = 0;
            }
            w.core.rotation.y += dt * 4.2;
            w.core.rotation.x += dt * 2.5;
            w.halo.rotation.y -= dt * 3.0;
            const bob = Math.sin(simTimeMs * 0.008 + w.soul.id) * 0.14;
            w.core.position.y = bob;
            w.halo.position.y = -0.15 + bob;
            // Only the living owner attracts and collects ordinary remnants.
            // The controlled body is viewer-specific, so resolve by simulation ID.
            const owner = collectors.get(w.soul.ownerId);
            if (owner) {
                const profile = owner.participant.profile;
                const distance = planarDistance(owner.root.position, w.group.position);
                const dashing = owner.dashRemaining > 0;
                const pickupRadius = profile.pickup + (dashing ? 1.1 : 0);
                const magnetRadius = 5.5 + (profile.pickup - BASE.pickup);
                if (distance > 0.0001 && distance < magnetRadius) {
                    const pull = toward(w.group.position, owner.root.position);
                    const speed = dashing ? 15 : 8.5;
                    w.group.position.addScaledVector(pull, Math.min(1, (dt * speed) / distance));
                }
                if (
                    planarDistance(owner.root.position, w.group.position) <= pickupRadius &&
                    restoreSoul(w, owner)
                ) {
                    if (owner === player) cue('soulRecover');
                    continue;
                }
            }
            w.group.position.x = clamp(w.group.position.x, -COMBAT.arenaEdge, COMBAT.arenaEdge);
            w.group.position.z = clamp(w.group.position.z, -COMBAT.arenaEdge, COMBAT.arenaEdge);
        }
    }

    function advanceEffects(dt) {
        if (replayingRaid) return;
        for (let i = debrisPool.length - 1; i >= 0; i--) {
            const p = debrisPool[i];
            p.life -= dt;
            p.vel.y -= 25 * dt;
            p.pos.addScaledVector(p.vel, dt);
            p.rotation.addScaledVector(p.spin, dt);
            if (p.pos.y < 0.14) {
                p.pos.y = 0.14;
                p.vel.y *= -0.45;
                p.vel.x *= 0.68;
                p.vel.z *= 0.68;
            }
            if (p.life <= 0) {
                debrisPool.splice(i, 1);
                debrisObjects.release(p);
            }
        }
        syncDebrisBatch();

        for (let i = shockwaves.length - 1; i >= 0; i--) {
            const sw = shockwaves[i];
            sw.age += dt;
            const t = sw.age / sw.maxAge;
            if (sw.kind === 'bossDisk') {
                sw.mesh.material.opacity = (1 - t) * 0.26;
            } else if (sw.kind === 'bossRing') {
                const s = sw.maxRadius * (0.12 + 0.88 * Math.min(1, t));
                sw.mesh.scale.set(s, s, 1);
                sw.mesh.material.opacity = (1 - t) * 0.9;
            } else {
                const s = 1 + t * sw.maxRadius;
                sw.mesh.scale.set(s, s, 1);
                sw.mesh.material.opacity = (1 - t) * 0.85;
            }
            if (sw.age >= sw.maxAge) {
                effects.removeGround(sw.mesh);
                shockwaves.splice(i, 1);
            }
        }

        for (const mesh of flashing) {
            mesh.userData.flashTimer -= dt;
            if (mesh.userData.flashTimer <= 0) {
                mesh.material.emissive.setHex(mesh.userData.origEmissive);
                mesh.material.emissiveIntensity = mesh.userData.origEmissiveInt;
                flashing.delete(mesh);
            }
        }
    }

    function updatePresentation(dt) {
        if (replayingRaid) return;
        for (const cl of clouds) {
            cl.angle += cl.speed * dt;
            cl.mesh.position.x = Math.cos(cl.angle) * cl.radius;
            cl.mesh.position.z = Math.sin(cl.angle) * cl.radius;
            cl.mesh.position.y = cl.baseY + Math.sin(simTimeMs * 0.001 + cl.angle) * 0.45;
        }
        playerRing.position.set(
            player.root.position.x,
            dungeon?.active ? 0.29 : 0.085,
            player.root.position.z,
        );
        playerRing.visible = player.id >= 0 && player.hp > 0;
        hurtFlash = Math.max(0, hurtFlash - dt * 3.5);
        document.getElementById('hurt-overlay').style.opacity = hurtFlash;

        const followDeath =
            player.deathOrigin &&
            !reducedMotion.matches &&
            time.tickToMs(simTick - player.deathTick) < 1100;
        const followed = followDeath ? null : spectatorTarget()?.target;
        const focus = (followed ?? player).root.position;
        const weight = followed ? 0.78 : 0.45;
        const focal = new THREE.Vector3(focus.x * weight, 1.5, focus.z * weight);
        const targetCam = focal.clone().add(camOffset);
        camera.position.lerp(targetCam, Math.min(1, 7 * dt));
        camera.lookAt(camera.position.clone().sub(camOffset));
        if (screenShake > 0) {
            camera.position.x += (Math.random() - 0.5) * screenShake * 0.32;
            camera.position.y += (Math.random() - 0.5) * screenShake * 0.32;
            screenShake = Math.max(0, screenShake - dt * 4);
        }
    }

    function resetRaidEffects(continueBossHits) {
        for (const effect of shockwaves.splice(0)) {
            effects.removeGround(effect.mesh);
        }
        stuckArrows.clear();
        for (const debris of debrisPool.splice(0)) debrisObjects.release(debris);
        syncDebrisBatch();
        for (const mesh of flashing) {
            mesh.userData.flashTimer = 0;
            mesh.material.emissive.setHex(mesh.userData.origEmissive);
            mesh.material.emissiveIntensity = mesh.userData.origEmissiveInt;
        }
        flashing.clear();
        hurtFlash = screenShake = 0;
        const selector = continueBossHits ? '.comic-pop:not([data-rollback-fading])' : '.comic-pop';
        for (const pop of document.querySelectorAll(selector)) {
            if (!continueBossHits || !pop.classList.contains('boss-hit-pop')) {
                pop.remove();
            } else {
                pop.dataset.rollbackFading = '1';
                const fade = pop.animate([{ opacity: 0 }], {
                    duration: ROLLBACK_BLEND_MS,
                    fill: 'forwards',
                });
                fade.onfinish = () => pop.remove();
            }
        }
    }
    function advanceTerminalPresentation() {
        if (!raid.resultClock) return;
        raid.resultClock = time.advance(raid.resultClock);
        if (raid.status === 'cleared') updateBoss(DT);
        advanceEffects(DT);
        updatePresentation(DT);
        if (time.done(raid.resultClock)) showRaidResult();
    }

    // Single fixed-tick entry point, same input packet for PC and mobile.
    // This is a local session, NOT a deterministic multiplayer replica yet.
    const localSession = {
        inputSize: RUNTIME.inputSize,
        profile: { tickRate: RUNTIME.tickRate, maxCatchupSteps: RUNTIME.maxCatchupSteps },
        closed: false,
        resimulating: false,
        pace: 1,
        tick: 0,
        poll() {},
        releaseInput: resetInputs,
        advance(input) {
            const packet = input?.length === RUNTIME.inputSize ? input : neutralInput;
            const edge = packet[2] && pendingEdge;
            pendingEdge = 0;
            advanceSimulation(Uint8Array.of(packet[0], packet[1], edge));
            return { status: 'advanced', tick: ++this.tick };
        },
    };
    const stats = new RenderStats(renderer);
    const debugStats = document.getElementById('debug-stats');
    const debug = paramsArt.get('debug') === '1';
    const manualTest =
        debug &&
        paramsArt.get('manual') === '1' &&
        ['localhost', '127.0.0.1'].includes(location.hostname);
    debugStats.hidden = !debug;
    let lastStatsAt = -1000;
    let demoAnnounced = false;
    const paintLocal = new FramePacer({ minHz: RAID_RENDER_MIN_HZ });
    const resonanceDraws = new Map();
    const volleyPoseBackups = [];
    function recordResonancePose(shot) {
        const pose = resonanceBowPose(shot.age, shot.shot === SHOT.resonanceEncore);
        if (!pose) return;
        const previous = resonanceDraws.get(shot.shooter);
        // During rabbit's second shot use the newest release, not the earlier recoil.
        if (!previous || (shot.age >= 0 && shot.age < previous.age))
            resonanceDraws.set(shot.shooter, { shot, pose, age: shot.age });
    }
    function renderFlyingArrows(camera, presentedFlight) {
        resonanceDraws.clear();
        const reduced = reducedMotion.matches;
        resonanceVfx.begin();
        arrowPresentation.render(
            finaleStarted == null ? arrows : [],
            camera,
            arrowProgress,
            presentedFlight,
            (shot) => {
                if (isResonance(shot.shot)) recordResonancePose(shot);
                resonanceVfx.add(
                    shot,
                    reduced,
                    shot.shooter === player || shot.shooter.ownerId === player.id,
                );
            },
        );
        resonanceVfx.submit();
    }
    // Dungeon enemies share the archers’ depth-aware atlas, not a second overlay.
    const actorFrame = {
        units: actors.units,
        archer: archerPresentation,
        localRoot: null,
        time: 0,
        tickMs: DT * 1000,
    };
    const presentedCamera = actorPixels ? camera.clone() : null;
    const easeCamera = actorPixels ? createPixelMotion(THREE, actorFrame.tickMs, 3) : null;
    const dashRoll = createDashRollPresentation();
    const dashTrail = reducedMotion.matches ? null : createDashRollTrail(THREE, scene, boxGeo);
    let correctedFlash = 0;
    let lastMotion = null,
        motionFrame = 0;
    if (debug) window.__soulmoriMotion = () => lastMotion;
    const volleyNumberClock = () => (manualTest ? simTimeMs : performance.now());
    function drawRaidWorld(view, timeMs, motionTick = simTick) {
        drawLootMarkers?.(fieldLoot);
        if (debug) {
            for (const { root } of actorFrame.units)
                if (!actors.registry.has(root)) throw Error('미등록 전투 액터를 그릴 수 없습니다.');
        }
        const ending = finaleStarted !== null ? raid.reason : null;
        const endMs = !ending
            ? 0
            : onlineConfig
              ? Math.max(0, performance.now() - finaleStarted)
              : time.elapsedMs(raid.resultClock, resultDelay(ending));
        const reduced = reducedMotion.matches;
        if (ending) {
            const fade = clamp(endMs / resultDelay(ending), 0, 1);
            finale.style.setProperty('--fade', String(0.13 + 0.85 * fade ** 3));
            if (ending === 'timeout')
                finale.firstElementChild.style.opacity = String(
                    Math.min(1, endMs / 180, Math.max(0, (1640 - endMs) / 390)),
                );
            if (onlineConfig)
                document.getElementById('hurt-overlay').style.opacity = String(
                    hurtFlash * Math.max(0, 1 - endMs / 240),
                );
        }
        const normalView = view;
        view = deathFx.frame(view, player, simTick, ending, endMs, reduced);
        volleyNumbers.draw(view, volleyNumberClock(), innerWidth, innerHeight, reduced);
        const triumph = deathFx.victoryPose(ending, endMs, reduced);
        const action = ending ? null : boss.action;
        const pattern = action?.pattern;
        const t = actionProgress(action);
        drawEncounter(action, pattern, t, boss.root.position);
        drawVolley(action, t);
        warning.disk.visible = !(charge && action?.kind === 'LEAP');
        if (telegraph.visible && action) {
            warning.update(action, pattern, time.remainingMs(action.clock), reducedMotion.matches);
        }
        const charging = player.shotCount === (player.specialty?.every ?? COMBAT.scatterEvery) - 1;
        const release = player.lastShotScatter ? player.recoilAnim : 0;
        const draw = charging
            ? clamp(player.shotCharge / time.start(player.attackIntervalMs), 0, 1)
            : 0;
        const strength = reducedMotion.matches ? Number(charging) : Math.max(draw, release);
        playerRing.material.color.setHex(charging ? 0xffdf4c : release ? 0xfffbe5 : 0x43f9ff);
        playerRing.scale.setScalar(reducedMotion.matches ? 1 : 1 - draw * 0.16 + release * 0.4);
        // Only the local bow changes. Keep its original atlas batch and
        // restore the visual exaggeration before the next simulation tick.
        const arrow = player.nockedArrow;
        const arrowWidth = arrow.scale.x;
        const arrowHeight = arrow.scale.y;
        const glow = arrow.material.emissiveIntensity;
        let localRoll = null;
        try {
            for (const item of renderBackups) captureRaidRenderPose(item.pose, item.node);
            const pose = motion.sample(ending ? simTick : motionTick, simTick);
            if (!ending && !onlineConfig) {
                boss.root.position.copy(pose.position);
                boss.root.rotation.y = pose.yaw;
            }
            const hitMesh = boss.phase2 ? boss.coreMesh : chestMain;
            pose.flash = flashing.has(hitMesh)
                ? clamp(hitMesh.userData.flashTimer / 0.065, 0, 1)
                : correctedFlash;
            pose.seconds += endMs / 1000;
            // Combat ticks stop at the result, but the collapse still has to finish.
            if (pose.dead) pose.deadAmount = Math.min(1, pose.deadAmount + endMs / 160);
            if (triumph)
                Object.assign(pose, {
                    kind: 'SLAM',
                    phase: 'WINDUP',
                    t: triumph,
                    down: false,
                    downAmount: 0,
                    flash: 0,
                    triumph: true,
                });
            const primary = twin ? twinPose(pose, false) : pose;
            if (creature) creature.animate(primary);
            else if (!triumph) giant.animate(pose);
            if (twin) {
                twin.root.position.copy(pose.twin);
                twin.root.rotation.y = pose.twinYaw;
                twin.animate(twinPose(pose, true));
            }
            if (debug) {
                const { id, kind, phase, t, seconds, flash, armor } = primary;
                lastMotion = {
                    id,
                    kind,
                    phase,
                    t,
                    seconds,
                    flash,
                    armor,
                    simTick,
                    renderFrame: ++motionFrame,
                    yaw: boss.root.rotation.y,
                    probes: readProbes(
                        THREE,
                        creature?.root ?? boss.root,
                        (creature ?? giant).probes,
                    ),
                };
            }
            arrow.scale.x *= 1 + strength * 2;
            arrow.scale.y *= 1 + strength * 2;
            arrow.material.emissiveIntensity += strength * 2;
            for (const u of units) {
                if (
                    !u.root.visible ||
                    !u.rig.visible ||
                    u.hp <= 0 ||
                    u.airborne ||
                    isSoulEmerging(u)
                )
                    continue;
                const active = u.dashRemaining > 0;
                const recovery =
                    u.dashVisualClock > 0
                        ? DASH_ROLL_RECOVERY_MS - time.remainingMs(u.dashVisualClock)
                        : Infinity;
                if (active || (recovery >= 0 && recovery < DASH_ROLL_RECOVERY_MS)) {
                    const phase = dashRoll.apply(u, !active, recovery / DASH_ROLL_RECOVERY_MS);
                    if (u === player) localRoll = phase;
                }
            }
            deathFx.begin(players, simTick, ending, endMs, reduced);
            dashTrail?.draw(player, localRoll, timeMs);
            soulOwners.prepare(players, player, units, soulWisps);
            for (const [unit, { shot, pose }] of resonanceDraws) {
                // Visual only. Dash, movement, automatic fire and checkpoints keep their own pose.
                if (unit.hp <= 0 || unit.airborne || unit.dashRemaining > 0 || isSoulEmerging(unit))
                    continue;
                volleyPoseBackups.push([
                    unit,
                    unit.root.rotation.y,
                    unit.bowString.position.z,
                    unit.nockedArrow.position.z,
                    unit.nockedArrow.visible,
                    unit.armR.position.z,
                ]);
                const { x, z } = unit.root.position;
                unit.root.rotation.y = Math.atan2(shot.end.x - x, shot.end.z - z);
                unit.bowString.position.z = -0.28 - pose.draw;
                unit.nockedArrow.position.z = 0.15 - pose.draw;
                unit.nockedArrow.visible = pose.visible;
                unit.armR.position.z = 0.1 - pose.draw * 0.9;
            }
            if (view !== normalView) archerPresentation.render(actorFrame.units, view);
            artLandscape.update(timeMs / 1000);
            artPost.render(
                scene,
                view,
                (spectatorTarget()?.target ?? player).root.position
                    .clone()
                    .add(new THREE.Vector3(0, 1.2, 0)),
                false,
                artPostEnabled,
                // Avoid resizing the per-actor atlas on every cinematic zoom frame.
                view === normalView ? actorFrame : undefined,
            );
            pointToPlayer(view, charging, release);
            drawLootIcons?.(fieldLoot, view, raid.status === 'playing');
            emotes?.draw(view);
            if (!preview && !referenceArt)
                soulOwners.drawDrops(soulWisps, view, raid.status === 'playing');
            drawSoulTimers?.(units, player, view, raid.status === 'playing', soulOwners.owners);
            drawMainSouls?.(
                players,
                player,
                view,
                raid.status === 'playing',
                soulOwners.owners,
                deathFx.returning,
            );
        } finally {
            for (const [unit, yaw, stringZ, arrowZ, nocked, armZ] of volleyPoseBackups) {
                unit.root.rotation.y = yaw;
                unit.bowString.position.z = stringZ;
                unit.nockedArrow.position.z = arrowZ;
                unit.nockedArrow.visible = nocked;
                unit.armR.position.z = armZ;
            }
            volleyPoseBackups.length = 0;
            for (const item of renderBackups) applyRaidRenderPose(item.node, item.pose);
            deathFx.restore();
            arrow.scale.x = arrowWidth;
            arrow.scale.y = arrowHeight;
            arrow.material.emissiveIntensity = glow;
            dashRoll.restore();
        }
    }
    function renderRaid({
        frameTimeMs,
        presentedFlight,
        alpha = 1,
        motionTick = Math.max(0, simTick - 1 + alpha),
    }) {
        actorFrame.localRoot = player.root;
        actorFrame.time = frameTimeMs;
        let view = camera;
        if (presentedCamera && artPostEnabled) {
            view = presentedCamera.copy(camera, false);
            view.position.copy(easeCamera(camera.position, frameTimeMs));
        }
        renderFlyingArrows(view, presentedFlight);
        stats.begin();
        drawRaidWorld(view, frameTimeMs, motionTick);
        stats.end();
        if (preview && !demoAnnounced) {
            demoAnnounced = true;
            if (parent !== window) parent.postMessage({ type: 'soulmori-demo-ready' }, '*');
        }
        if (debug && frameTimeMs - lastStatsAt >= 500) {
            lastStatsAt = frameTimeMs;
            const boss = bossPresentation.getStats();
            debugStats.textContent = `${GAMEKIT_VERSION} · ${RUNTIME.tickRate} TPS (설정)\n${stats.line()}\n보스 ${boss.instances} 인스턴스 · ${boss.batches} 묶음 · ${boss.uploads} 버퍼 갱신\n영혼 ${units.length - 1} · 화살 ${arrows.length}\n식생·환경 인스턴스 ${artLandscape.counts.instances.toLocaleString()} · HDR ${artPost.hdr ? 'ON' : 'OFF'} · ${artPostEnabled ? artPost.aaLabel : 'Canvas AA'}`;
        }
    }
    function renderActorFrame(frameTimeMs, viewFrame) {
        const registry = actors.registry;
        renderRaid({
            frameTimeMs,
            motionTick: registry.modelFor(viewFrame, boss.root)?.flight ?? simTick,
            presentedFlight: (arrow) => registry.modelFor(viewFrame, arrow)?.flight,
        });
    }

    const stepMs = actorFrame.tickMs;
    const localView =
        !onlineConfig && dungeon
            ? new PresentationRuntime({ stepMs, delayMs: stepMs, clock: 'bounded' })
            : null;
    let localRoom = null;
    let localRevision = 0;
    const loop = createLoop({
        session: localSession,
        rates: { baseHz: RUNTIME.tickRate, inputHz: RUNTIME.tickRate },
        getInput: sampleInput,
        onInputRelease: resetInputs,
        onError(error) {
            loading.hidden = false;
            loading.textContent = '게임 실행 오류: ' + error.message;
        },
        onAdvance({ tick }, submission, tickTimeMs) {
            if (!localView || !dungeon.active || finaleStarted !== null) return;
            const reset = localRoom !== dungeon.roomKey;
            if (reset) {
                localRoom = dungeon.roomKey;
                localRevision++;
                actors.registry.reset();
            }
            localView.capture(
                {
                    revision: localRevision,
                    sequence: tick,
                    timeMs: tick * stepMs,
                    mode: reset ? 'reset' : 'continuous',
                    entities: actors.capture(),
                },
                tickTimeMs,
            );
        },
        render: (frame) => {
            if (!paintLocal.accept(frame.frameTimeMs)) return;
            if (!localView || localRoom === null || !dungeon.active || finaleStarted !== null)
                return renderRaid(frame);
            const viewFrame = localView.frame(frame.frameTimeMs);
            actors.registry.present(viewFrame, () =>
                renderActorFrame(frame.frameTimeMs, viewFrame),
            );
        },
    });

    // Rollback predicts one combat step per command tick. The relay seals input only.
    async function startOnline() {
        const { healthUrl } = onlineConfig;
        const previousSession = loadRaidSession(activeRun, healthUrl);
        const badge = document.getElementById('multiplayer-status');
        const names = new Map();
        const qa =
            debug &&
            ['localhost', '127.0.0.1'].includes(location.hostname) &&
            paramsArt.get('qaGraphics') === '1';
        const paintOnline = new FramePacer({ minHz: qa ? 5 : RAID_RENDER_MIN_HZ });
        let presentation;
        let revision = 0;
        let sequence = 0;
        let correction = null;
        let requestedTick = -1;
        let capturedCheckpoint = null;
        let displayedFrame = 0;
        let actorPoseTracks = new WeakMap();
        let poseCorrectionPending = false;
        const appliedPoseCorrections = [];
        let positionTracks = new WeakMap();
        const beforeRollback = [];
        const appliedPositions = [];
        const flashTracks = [chestMain, boss.coreMesh].map((mesh) => ({
            mesh,
            correction: new CorrectionOffset({ durationMs: ROLLBACK_BLEND_MS }),
            color: new THREE.Color(),
            intensity: 0,
            shown: 0,
            fading: false,
            pending: false,
        }));
        const appliedFlashes = [];

        function visitPositions(visit) {
            visit(camera, player.hp > 0);
            visit(playerRing, player.hp > 0);
            actors.forEachFighter((unit) => visit(unit.root, unit.hp > 0));
        }

        function positionTrack(node) {
            let track = positionTracks.get(node);
            if (!track) {
                track = {
                    node,
                    frame: -1,
                    shown: new THREE.Vector3(),
                    before: new THREE.Vector3(),
                    restore: new THREE.Vector3(),
                    pending: false,
                    continuity: false,
                    offsets: POSITION_AXES.map(
                        () => new CorrectionOffset({ durationMs: ROLLBACK_BLEND_MS }),
                    ),
                };
                positionTracks.set(node, track);
            }
            return track;
        }

        function rememberRollbackPositions() {
            beforeRollback.length = 0;
            visitPositions((node) => {
                const track = positionTracks.get(node);
                if (track?.frame !== displayedFrame) return;
                track.before.copy(node.position);
                beforeRollback.push(track);
            });
        }

        function markVisualCorrection(event) {
            if (event.type !== 'reconciled') {
                resetVisualCorrections();
                return;
            }
            poseCorrectionPending = true;
            let localMoved = false;
            for (const track of beforeRollback) {
                if (track.node.position.equals(track.before)) continue;
                track.pending = true;
                if (track.node === player.root) localMoved = true;
            }
            if (localMoved) {
                positionTrack(camera).pending = true;
                positionTrack(playerRing).pending = true;
            }
            for (const track of flashTracks) {
                if (track.shown > 0 && !track.fading) track.pending = true;
            }
        }

        function resetVisualCorrections() {
            actorPoseTracks = new WeakMap();
            poseCorrectionPending = false;
            positionTracks = new WeakMap();
            beforeRollback.length = 0;
            for (const track of flashTracks) {
                track.correction.reset();
                track.shown = 0;
                track.pending = track.fading = false;
            }
        }

        function applyPositionCorrection(node, alive, now) {
            const track = positionTrack(node);
            const continuity = node.visible ? (alive ? 'alive' : 'down') : 'hidden';
            const followsPrevious =
                track.frame === displayedFrame - 1 && track.continuity === continuity;
            const target = node.position;
            track.restore.copy(target);
            for (let i = 0; i < POSITION_AXES.length; i++) {
                const axis = POSITION_AXES[i];
                const offset = track.offsets[i];
                if (!followsPrevious) offset.reset();
                else if (track.pending) offset.correct(track.shown[axis], target[axis], now);
                track.shown[axis] = offset.sample(target[axis], now);
            }
            track.pending = false;
            track.frame = displayedFrame;
            track.continuity = continuity;
            if (target.equals(track.shown)) return;
            target.copy(track.shown);
            appliedPositions.push(track);
        }

        function applyActorPoseCorrection(node, position, alive, now) {
            if (!node.visible) return;
            let track = actorPoseTracks.get(node);
            if (!track) {
                track = {
                    node,
                    frame: -1,
                    alive,
                    shown: {
                        position: new THREE.Vector3(),
                        quaternion: new THREE.Quaternion(),
                        scale: new THREE.Vector3(),
                    },
                    restore: {},
                    correction: null,
                    endTime: -Infinity,
                };
                actorPoseTracks.set(node, track);
            }
            const continuous = track.frame === displayedFrame - 1 && track.alive === alive;
            if (!continuous) {
                track.correction?.reset();
                track.endTime = -Infinity;
            } else if (poseCorrectionPending) {
                track.correction ??= createPoseCorrection(THREE, {
                    durationMs: ROLLBACK_BLEND_MS,
                    position,
                });
                track.endTime = track.correction.correct(track.shown, node, now)
                    ? now + ROLLBACK_BLEND_MS
                    : -Infinity;
            }
            if (now < track.endTime) {
                captureRaidRenderPose(track.restore, node);
                if (track.correction.apply(node, now)) appliedPoseCorrections.push(track);
            }
            track.shown.position.copy(node.position);
            track.shown.quaternion.copy(node.quaternion);
            track.shown.scale.copy(node.scale);
            track.frame = displayedFrame;
            track.alive = alive;
        }

        function applyActorPoseCorrections(now) {
            actors.forEachFighter((unit, poses) => {
                if (!unit.root.visible || unit.rig?.visible === false) return;
                for (const part of poses)
                    applyActorPoseCorrection(unit[part], part !== 'root', unit.hp > 0, now);
            });
            poseCorrectionPending = false;
        }

        function applyBossFlashCorrection(now) {
            correctedFlash = 0;
            for (const track of flashTracks) {
                if (flashing.has(track.mesh)) {
                    track.correction.reset();
                    track.shown = clamp(track.mesh.userData.flashTimer / 0.065, 0, 1);
                    track.pending = track.fading = false;
                    continue;
                }
                if (track.pending) track.correction.correct(track.shown, 0, now);
                track.pending = false;
                const strength = track.correction.sample(0, now);
                track.shown = strength;
                track.fading = strength > 0;
                if (!track.fading) continue;
                if (track.mesh === (boss.phase2 ? boss.coreMesh : chestMain))
                    correctedFlash = strength;
                const material = track.mesh.material;
                track.color.copy(material.emissive);
                track.intensity = material.emissiveIntensity;
                const base = track.intensity * (1 - strength);
                const flash = BOSS_FLASH_INTENSITY * strength;
                material.emissive.setRGB(
                    track.color.r * base + flash,
                    track.color.g * base + flash,
                    track.color.b * base + flash,
                );
                material.emissiveIntensity = 1;
                appliedFlashes.push(track);
            }
        }
        let lastRoomKey = null;
        function capture(now, reason) {
            const roomKey = dungeon?.roomKey ?? null;
            const changedRoom = roomKey !== lastRoomKey;
            if (changedRoom) {
                lastRoomKey = roomKey;
                revision++;
                sequence = 0;
                resetVisualCorrections();
            }
            // A new presentation revision snaps every pose. Within the same room a
            // reconciliation keeps live actor identities and their reusable sample buffers.
            const reset = changedRoom || Boolean(reason);
            if (reset && (changedRoom || reason !== 'reconciled')) actors.registry.reset();
            online.controller.capturePresentation(
                presentation,
                {
                    revision,
                    sequence: sequence++,
                    timeMs: online.tick * online.controller.settings.tickMs,
                    mode: reset ? 'reset' : 'continuous',
                    entities: actors.capture(),
                },
                now,
                online.connection,
            );
        }
        const labelPoint = new THREE.Vector3();
        const beacons = [];
        function syncNames() {
            beacons.length = 0;
            for (const body of players.values())
                if (body.participant.phase === 'eliminated' && body.deathOrigin)
                    beacons.push(body.deathOrigin);
            for (const [id, { label }] of names) {
                if (!players.has(id)) {
                    label.remove();
                    names.delete(id);
                }
            }
            for (const [id, body] of players) {
                if (id === localPlayerId) continue;
                let entry = names.get(id);
                if (!entry) {
                    entry = { label: document.createElement('span') };
                    labels.append(entry.label);
                    names.set(id, entry);
                }
                const { label } = entry;
                const style = soulOwners.owners.get(body.id);
                if (entry.style !== style || entry.nickname !== body.nickname) {
                    label.textContent = style
                        ? style.marker + ' · ' + body.nickname
                        : body.nickname;
                    label.style.color = style?.color ?? '';
                    entry.style = style;
                    entry.nickname = body.nickname;
                }
                const hidden =
                    !body.root.visible ||
                    body.hp <= 0 ||
                    beacons.some(
                        (origin) =>
                            planarDistance(origin, body.root.position) <= DUNGEON.rescueRadius,
                    );
                label.toggleAttribute('hidden', hidden);
                if (hidden) continue;
                labelPoint.copy(body.root.position);
                labelPoint.y += 2.8;
                projectLabel(entry, labelPoint.project(camera));
            }
        }
        function state(status, failed) {
            onlineReady = status === '온라인';
            document.getElementById('raid-mode').textContent = status;
            updateRaidHud();
            if (onlineReady) {
                enableEmotes();
                loading.hidden = true;
                resetInputs();
            } else {
                resetInputs();
                settings.hidePopover();
                emotes?.setConnected(false);
                loading.hidden = false;
                const card = document.createElement('div');
                card.className = 'raid-load-recovery';
                const label = document.createElement('strong');
                label.textContent = status;
                card.append(label);
                loading.replaceChildren(card);
                if (failed) {
                    const back = document.createElement('button');
                    back.type = 'button';
                    back.className = 'load-back';
                    back.textContent = '메인으로 돌아가기';
                    back.onclick = () => routeTo('/', true);
                    card.append(back);
                    back.focus();
                }
            }
        }
        online = createRaidConnection({
            healthUrl,
            tier: dungeonTier,
            meta: {
                loadout: activeRun.loadout,
                look: normalizeLook(activeRun.look),
                guest: onlineConfig.guest,
                freshLoot: activeRun.freshLoot === true,
            },
            resumeCredentials: previousSession?.ticket ? previousSession : null,
            previousChannel: previousSession?.channel ?? activeRun.previousChannel,
            onEmote(id, bytes) {
                emotes?.receive(id, bytes);
            },
            onWelcome(id) {
                if (id !== localPlayerId) {
                    if (localPlayerId === 'local') emotes?.assignLocalId(id);
                    else destroyEmotes();
                }
                localPlayerId = id;
            },
            onMissedRound() {
                // The previous room ended before our scheduled activation. Keep
                // the progression ticket and request a fresh seat, without loot.
                removeRaidSession(activeRun.id);
                location.reload();
            },
            onCredentials(credentials) {
                storeRaidSession(activeRun, healthUrl, credentials);
            },
            onStart(message) {
                releaseRetiredSouls();
                resetVisualCorrections();
                if (message.snapshot) loadCheckpoint(JSON.parse(message.snapshot));
                else {
                    campaignRng.state = message.seed;
                    boss.patternSeed = message.seed;
                    dungeon?.restart(message.seed);
                    fieldLoot?.reset(message.seed);
                    syncDungeonBoss();
                }
                lootTimeline.clear();
                lootRevision = -1;
                stageLoot(message.tick - 1);
                revision++;
                sequence = 0;
                presentation = online.controller.createPresentation();
                capture(performance.now(), 'start');
                correction = null;
            },
            onCheckpoint: makeCheckpoint,
            onRestore(snapshot) {
                for (const tick of lootTimeline.keys())
                    if (tick >= snapshot.simTick) lootTimeline.delete(tick);
                lootRevision = -1;
                rememberRollbackPositions();
                replayingRaid = true;
                try {
                    releaseRetiredSouls();
                    loadCheckpoint(snapshot, (soul) => {
                        actors.destroy(soul);
                        positionTracks.delete(soul.root);
                        for (const key of UNIT_POSES) actorPoseTracks.delete(soul[key]);
                        retiredSouls.set(soul.id, soul);
                    });
                    stageLoot(snapshot.simTick - 1);
                } finally {
                    replayingRaid = false;
                }
            },
            onTick(commands, { tick, membership, resimulating }) {
                replayingRaid = resimulating || online.connection.confirmedBacklog > 6;
                authorityTick = tick;
                try {
                    for (const event of membership) applyMembership(event);
                    advanceRaidTick(commands);
                    stageLoot(tick);
                } finally {
                    replayingRaid = false;
                    authorityTick = null;
                }
            },
            onConfirmedBoundary(boundary) {
                publishLoot(boundary);
                settlement.observe(raid, boundary, settlementFacts);
            },
            onCorrection(event) {
                releaseRetiredSouls();
                markVisualCorrection(event);
                resetRaidEffects(event.type === 'reconciled');
                updatePresentation(DT);
                // Reconciliation publishes the HUD once in onApplied after any fresh steps.
                // A disconnect resets prediction outside advanceFrame and has no such callback.
                if (event.type === 'prediction-reset') updateRaidHud();
                revision++;
                sequence = 0;
                correction = event.type;
            },
            onState: state,
        });
        online.controller.mountBadge(badge);
        badge.querySelector('details').addEventListener('toggle', (event) => {
            if (!event.target.open && badge.contains(document.activeElement)) {
                view.focus({ preventScroll: true });
            }
        });
        // Paint the actual lobby controls and composited world before joining.
        // A WebGL fence alone can't cover the browser's separate UI raster work.
        enableEmotes();
        online.controller.updateBadge({
            now: performance.now(),
            connection: online.connection,
            visible: true,
            locale: 'ko',
        });
        await prepareRaidOverlay(loading);
        await waitForGpu(renderer);
        const connected = online.connect();
        function frame(now) {
            if (online.connection.ended) return;
            online.advance(now, () => {
                // 로딩 화면 뒤에서 과거 입력을 따라잡는 동안 표시용 포즈는 폐기된다.
                if (!online.ready && online.connection.confirmedBacklog > 6) return;
                updateRaidHud(!correction);
                capture(now, correction);
                correction = null;
            });
            if (requestedTick === online.confirmedTick) {
                capturedCheckpoint = online.saveConfirmed();
                requestedTick = -1;
            }
            if (!online.ready || !paintOnline.accept(now)) {
                requestAnimationFrame(frame);
                return;
            }
            if (finaleStarted !== null) {
                // The battle is over. Keep sampling the local camera and effects
                // instead of holding the final interpolation snapshot on screen.
                const delta = Math.max(0, now - lastFinaleFrame);
                if (delta > 0) advanceEffects(Math.min(0.5, delta / 1000));
                lastFinaleFrame = now;
                renderRaid({ frameTimeMs: now });
                requestAnimationFrame(frame);
                return;
            }
            const viewFrame =
                presentation &&
                online.controller.readPresentation(presentation, now, online.connection);
            actors.registry.present(viewFrame, () => {
                try {
                    displayedFrame++;
                    visitPositions((node, alive) => applyPositionCorrection(node, alive, now));
                    applyActorPoseCorrections(now);
                    applyBossFlashCorrection(now);
                    renderActorFrame(now, viewFrame);
                    syncNames();
                } finally {
                    for (const track of appliedPoseCorrections)
                        applyRaidRenderPose(track.node, track.restore);
                    appliedPoseCorrections.length = 0;
                    for (const track of appliedPositions) track.node.position.copy(track.restore);
                    appliedPositions.length = 0;
                    for (const track of appliedFlashes) {
                        track.mesh.material.emissive.copy(track.color);
                        track.mesh.material.emissiveIntensity = track.intensity;
                    }
                    appliedFlashes.length = 0;
                }
            });
            online.controller.updateBadge({
                now,
                connection: online.connection,
                visible: true,
                locale: 'ko',
            });
            if (viewFrame)
                online.controller.noteRendered({
                    now,
                    frame: viewFrame,
                    appliedTick: online.tick,
                    elapsedMs: online.tick * online.controller.settings.tickMs,
                    connection: online.connection,
                });
            requestAnimationFrame(frame);
        }
        if (debug && ['localhost', '127.0.0.1'].includes(location.hostname)) {
            window.__soulmoriOnline = {
                get tick() {
                    return online.tick;
                },
                get ready() {
                    return online.ready;
                },
                get playerId() {
                    return localPlayerId;
                },
                checkpoint: () => online.saveConfirmed(),
                predictedCheckpoint: makeCheckpoint,
                get confirmedTick() {
                    return online.confirmedTick;
                },
                get lastClose() {
                    return online.lastClose;
                },
                suspend: () => online.suspend(),
                captureAt(tick) {
                    if (!Number.isSafeInteger(tick) || tick <= online.tick)
                        throw Error('Invalid capture tick');
                    requestedTick = tick;
                    capturedCheckpoint = null;
                },
                get capturedCheckpoint() {
                    return capturedCheckpoint;
                },
                disconnect: () => online.close(),
            };
        }
        requestAnimationFrame(frame);
        await connected;
    }

    async function prepareRaidGraphics() {
        loading.textContent = '전장과 전투 효과를 준비하는 중…';
        // Yield a paint for the loader and HUD before synchronous driver work.
        if (!document.hidden)
            await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
        const canvas = renderer.domElement;
        canvas.style.visibility = 'hidden';
        try {
            const samples = referenceArt
                ? units
                : [
                      createArcher({
                          isPlayer: true,
                          id: -2,
                          x: 0,
                          z: 0,
                          participant: player.participant,
                      }),
                      createArcher({
                          isUserSoul: true,
                          id: -3,
                          x: 1,
                          z: 0,
                          participant: player.participant,
                      }),
                  ];
            archerPresentation.render(samples, camera);
            const world = () => artPost.warmUpWorld(scene, camera, artPostEnabled);
            if (referenceArt) resonanceVfx.prime(world);
            else {
                // Create the stage's actual projectile buffers and landing disks
                // without allocating a cast ID, taking a roll or advancing time.
                const pattern = resolvePattern(COMBAT.bossPatterns.BOLT, 0.5);
                const volley = createVolley(
                    form,
                    {
                        pattern,
                        origin: new THREE.Vector3(),
                        point: new THREE.Vector3(0, 0, 8),
                        yaw: 0,
                    },
                    COMBAT.arenaEdge,
                );
                drawVolley(
                    {
                        kind: 'BOLT',
                        phase: 'ACTIVE',
                        pattern,
                        volley,
                        clock: time.start(pattern.activeMs),
                    },
                    0.1,
                );
                try {
                    effects.prime(() => resonanceVfx.prime(world));
                } finally {
                    drawVolley(null, 0);
                }
            }
            debrisBatch.count = 0;
            // Submit the actual post stack (including bloom and final composite)
            // plus both solid and transparent atlas layers behind the loader.
            const draw = (roster) => {
                renderer.info.reset();
                if (referenceArt) archerPresentation.render(roster, camera);
                artPost.render(
                    scene,
                    camera,
                    player.root.position,
                    referenceArt,
                    artPostEnabled,
                    referenceArt ? undefined : { ...actorFrame, units: roster },
                );
            };
            draw(samples);
            if (!referenceArt) {
                // Replacing the atlas occupants also exercises dirty-tile clearing.
                draw(onlineConfig ? [samples[1]] : units);
                if (onlineConfig) draw(units);
                archerPresentation.render(units, camera);
                for (const sample of samples) clearEntity(sample);
            }
            const ready = await waitForGpu(renderer, { timeoutMs: 5000 });
            if (debug && !ready) console.warn('GPU 완료 신호를 확인하지 못했습니다.');
            if (renderer.getContext().isContextLost())
                throw Error('그래픽 장치 연결이 끊어졌어요.');
        } finally {
            debrisBatch.count = 0;
            canvas.style.visibility = '';
        }
    }

    resizeView();
    updateRaidHud();
    boss.stateTimer = time.start(550);
    recordMotion();
    try {
        if (referenceArt) {
            document.body.classList.add('art-reference');
            boss.root.visible = false;
            bossCoreLight.visible = false;
            playerRing.visible = false;
            const names = { R1: '하천과 풀숲', R2: '초원과 폭포', R3: '유적 길과 언덕' };
            const label = document.getElementById('art-scene-name');
            label.hidden = false;
            label.innerHTML =
                '<b>' +
                names[artMode] +
                '</b>' +
                (ART_STYLE === 'sharp' ? 'A · 선명' : 'B · 부드러움') +
                ' · ' +
                artMode +
                ' · H: UI 숨기기';
            const pos = { R1: [4.3, 1.08, 1], R2: [3.1, 1.55, -5.4], R3: [-11.18, 2.25, -5] }[
                artMode
            ];
            // Sample the actual heightfield from its mesh, not gameplay physics.
            const ray = new THREE.Raycaster(
                new THREE.Vector3(pos[0], 30, pos[2]),
                new THREE.Vector3(0, -1, 0),
            );
            scene.updateMatrixWorld(true);
            const land = artLandscape.root.children[0];
            const hit = ray.intersectObject(land, false)[0];
            player.root.position.set(pos[0], hit ? hit.point.y : pos[1], pos[2]);
            player.root.rotation.y = 2.15;
            const target = new THREE.Vector3(...artView.target);
            if (artMode === 'R1' || artMode === 'R3') {
                target.x = pos[0];
                target.z = pos[2];
                target.y = player.root.position.y + 1.2;
            }
            const elev = (artView.elevation * Math.PI) / 180,
                az = (artView.azimuth * Math.PI) / 180;
            camera.position
                .copy(target)
                .add(
                    new THREE.Vector3(
                        Math.sin(az) * Math.cos(elev),
                        Math.sin(elev),
                        Math.cos(az) * Math.cos(elev),
                    ).multiplyScalar(artView.distance),
                );
            camera.lookAt(target);
            sunLight.target.position.copy(target);
            sunLight.position.add(target);
            fillLight.position.copy(camera.position);
            fillLight.target.position.copy(target);
            await prepareRaidGraphics();
            loading.hidden = true;
            function artFrame(now) {
                artLandscape.update(now / 1000);
                stats.begin();
                artPost.render(
                    scene,
                    camera,
                    player.root.position.clone().add(new THREE.Vector3(0, 1.2, 0)),
                    true,
                    artPostEnabled,
                );
                stats.end();
                if (debug && now - lastStatsAt >= 500) {
                    lastStatsAt = now;
                    debugStats.textContent =
                        ART.id +
                        '\n' +
                        stats.line() +
                        '\n환경 인스턴스 ' +
                        artLandscape.counts.instances.toLocaleString() +
                        ' · ' +
                        (artPostEnabled ? artPost.aaLabel : 'Canvas AA');
                }
                requestAnimationFrame(artFrame);
            }
            requestAnimationFrame(artFrame);
        } else {
            if (dungeon) boss.root.visible = true;
            try {
                await prepareRaidGraphics();
            } finally {
                if (dungeon?.active) boss.root.visible = false;
            }
            if (onlineConfig) loading.textContent = '레이드에 연결하는 중…';
            loading.hidden = Boolean(!onlineConfig);
            if (!onlineConfig) enableEmotes();
            if (onlineConfig) {
                try {
                    await startOnline();
                } catch (error) {
                    if (error instanceof RaidJoinError) throw error;
                    throw new RaidJoinError(error.message, { cause: error });
                }
            } else if (manualTest) {
                // Deterministic capture uses the same simulation and rendering as an ordinary raid.
                const snapshot = () => ({
                    tick: simTick,
                    status: raid.status,
                    bossHp: boss.hp,
                    dungeon: dungeon && {
                        depth: dungeon.depth,
                        active: dungeon.active,
                        entry: dungeon.entry,
                        remaining: dungeon.remaining,
                        activeMobs: dungeon.activeMobs,
                        reserves: dungeon.reserves,
                        fieldDrops: fieldLoot.drops.length,
                        roster: dungeon.roster,
                    },
                    playerHp: player.hp,
                    position: player.root.position.toArray(),
                    souls: units.filter((u) => u.isUserSoul).length,
                    participants: [...players].map(([id, body]) => ({
                        id,
                        unitId: body.id,
                        phase: body.participant.phase,
                        revives: body.participant.revivesRemaining,
                        hp: body.hp,
                        maxHp: body.maxHp,
                        power: body.participant.profile.power,
                        dashing: body.dashRemaining > 0,
                        position: body.root.position.toArray(),
                        ownedSouls: units
                            .filter((u) => u.isUserSoul && u.ownerId === body.id)
                            .map((u) => u.id),
                    })),
                    post: artPostEnabled,
                    aa: artPost.aaLabel,
                });
                const draw = () => {
                    stats.begin();
                    renderFlyingArrows(camera);
                    drawRaidWorld(camera, simTimeMs);
                    stats.end();
                };
                window.__soulmoriCapture = {
                    snapshot,
                    checkpoint: makeCheckpoint,
                    restore(data) {
                        loadCheckpoint(data);
                        draw();
                        return snapshot();
                    },
                    join(id, profile = launchProfile, x = 4, z = 12) {
                        joinPlayer(id, profile, x, z);
                        draw();
                        return snapshot();
                    },
                    hitPlayer(id, damage) {
                        const body = players.get(id);
                        if (!body || !Number.isFinite(damage) || damage <= 0)
                            throw Error('invalid hit fixture');
                        hitUnit(body, damage, boss.root.position, 0, 0);
                        draw();
                        return snapshot();
                    },
                    stepCommands(n, commands = []) {
                        if (!Number.isInteger(n) || n < 1 || n > 1800)
                            throw RangeError('invalid tick count');
                        const packet = commands.map(({ playerId, payload }) => ({
                            playerId,
                            payload: Uint8Array.from(payload),
                        }));
                        advanceRaidTick(packet);
                        for (let i = 1; i < n; i++) advanceRaidTick([]);
                        draw();
                        return snapshot();
                    },
                    step(n, input = [128, 128, 0]) {
                        if (!Number.isInteger(n) || n < 0 || n > 1800)
                            throw RangeError('invalid tick count');
                        const packet = Uint8Array.from(input);
                        for (let i = 0; i < n; i++) advanceSimulation(packet);
                        draw();
                        return snapshot();
                    },
                };
                draw();
            } else loop.start();
        }
    } catch (error) {
        if (error instanceof RaidJoinError) throw error;
        loading.hidden = false;
        loading.textContent = '3D 렌더러 초기화 오류: ' + error.message;
        if (preview) {
            loading.textContent = '';
            loading.style.background = 'transparent';
        } else {
            const back = document.createElement('button');
            back.type = 'button';
            back.className = 'load-back';
            back.textContent = '메인으로 돌아가기';
            back.onclick = () => routeTo('/');
            loading.append(back);
        }
        throw error;
    }
}
