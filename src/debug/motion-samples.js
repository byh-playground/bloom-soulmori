import { BearRig } from '../raid/bear.js';
import { BoarRig } from '../raid/boar.js';
import { BossMotion, BossRigProbeReader } from '../raid/boss-motion.js';
import { bossForTier } from '../raid/boss-roster.js';
import { BOSS_POSES } from '../raid/checkpoint.js';
import { ExpeditionTactics } from '../raid/simulation/expedition.js';
import { GiantRig } from '../raid/giant-rig.js';
import { CastVariation } from '../raid/simulation/pattern-variants.js';
import { DT, time, RaidCombatRules } from '../raid/simulation/rules.js';
import { ToadRig } from '../raid/toad.js';
import { VolleyPattern } from '../raid/simulation/volley.js';
import { WyvernRig } from '../raid/wyvern.js';

// The lab draws the real giant rig without the raid's environment material atlas.
function createGiant(THREE) {
    const boss = Object.fromEntries(BOSS_POSES.map((key) => [key, new THREE.Group()]));
    boss.armorChunks = [];
    const geometry = new THREE.BoxGeometry();
    const presentation = {
        makePart(w, h, d, color, options = {}) {
            const mesh = new THREE.Mesh(
                geometry,
                new THREE.MeshStandardMaterial({ color, ...options }),
            );
            mesh.scale.set(w, h, d);
            mesh.castShadow = mesh.receiveShadow = true;
            return mesh;
        },
    };
    return { root: boss.root, ...buildGiantRig(THREE, boss, presentation, 'storm') };
}

const models = {
    bear: BearRig.createBear,
    boar: BoarRig.createBoar,
    toad: ToadRig.createToad,
    wyvern: WyvernRig.createWyvern,
    twins: BoarRig.createBoar,
    storm: createGiant,
};

function attackOptions(form, patterns) {
    // Close, enraged selection includes the conditional slams as well as the
    // replacement attacks. Six casts cover the longest current cycle (storm).
    const kinds =
        form === 'bear'
            ? Object.keys(patterns)
            : new Set(
                  Array.from({ length: 6 }, (_, i) =>
                      ExpeditionTactics.expeditionPattern(form, i, true, true),
                  ),
              );
    return Array.from(kinds, (kind) => ({ kind, name: patterns[kind].name }));
}

function timeline(pattern) {
    const frames = [{ phase: 'IDLE', t: 0 }];
    for (const [phase, ms] of [
        ['WINDUP', pattern.windupMs],
        ['ACTIVE', pattern.activeMs],
        ['RECOVER', pattern.recoveryMs],
    ]) {
        // A completed clock enters the next phase at t=0 on that very tick.
        for (let clock = time.start(ms); !time.done(clock); clock = time.advance(clock)) {
            frames.push({ phase, t: time.elapsedMs(clock, ms) / ms });
        }
    }
    frames.push({ phase: 'IDLE', t: 0 });
    return frames;
}

function travel(a, b) {
    return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function turntableYaw(phase, t, turns) {
    if (phase === 'WINDUP') return -0.42 * t + 0;
    if (phase === 'RECOVER') return -0.42 * (1 - t) + 0;
    if (phase === 'ACTIVE') return -0.42 + Math.PI * 2 * turns * t;
    return 0;
}

export function createMotionSamples(THREE, { tier = 1, kind, roll = 0.5 } = {}) {
    const probeReader = new BossRigProbeReader(THREE);
    const { form } = bossForTier(tier);
    const rules = RaidCombatRules.createCombatRules(tier);
    const attacks = attackOptions(form, rules.bossPatterns);
    if (!attacks.some((a) => a.kind === kind)) kind = attacks[0].kind;
    const pattern = CastVariation.resolvePattern(rules.bossPatterns[kind], roll);
    const frames = timeline(pattern);
    const root = new THREE.Group();
    const model = models[form](THREE);
    root.add(model.root);
    const twin = form === 'twins' ? BoarRig.createBoar(THREE, true) : null;
    if (twin) {
        root.add(twin.root);
        // Show both rigs side by side so the delayed charge stays in frame.
        model.root.position.x = -3.6;
        twin.root.position.x = 3.6;
    }
    const volley =
        twin && kind === 'BOLT'
            ? VolleyPattern.createVolley(
                  form,
                  {
                      origin: new THREE.Vector3(),
                      point: new THREE.Vector3(0, 0, 10),
                      yaw: 0,
                      pattern,
                  },
                  rules.arenaEdge,
              )
            : null;
    const turns = kind === 'SPIN' && (form === 'toad' || form === 'storm') ? 0 : pattern.turns;
    const jumps = kind === 'LEAP' && !twin && form !== 'boar';

    function pose(tick) {
        const { phase, t } = frames[tick];
        const idle = phase === 'IDLE';
        const active = phase === 'ACTIVE';
        const motion = {
            ...pattern,
            pattern,
            volley,
            kind: idle ? undefined : kind,
            phase,
            t,
            seconds: tick * DT,
        };
        // Horizontal progress is intentionally excluded from the turntable.
        // The local paw measurements also exclude the shared jump and yaw.
        model.root.position.y = jumps && active ? Math.sin(Math.PI * t) * 3.5 : 0;
        if (pattern.turns) model.root.rotation.y = turntableYaw(phase, t, turns);
        model.animate(twin ? BossMotion.twinPose(motion, false) : motion);
        if (twin) twin.animate(BossMotion.twinPose(motion, true));
        root.updateMatrixWorld(true);
    }

    for (const [i, frame] of frames.entries()) {
        pose(i);
        const probes = probeReader.snapshot(model.root, model.probes);
        if (twin) {
            const other = probeReader.snapshot(twin.root, twin.probes);
            for (const [key, xyz] of Object.entries(other))
                probes['twin' + key[0].toUpperCase() + key.slice(1)] = xyz;
        }
        let parts = 0;
        root.traverseVisible((node) => {
            if (node.isMesh) parts += node.isInstancedMesh ? node.count : 1;
        });
        const previous = frames[i - 1]?.probes ?? probes;
        const left = travel(probes.armL, previous.armL);
        const right = travel(probes.armR, previous.armR);
        const valid =
            parts > 0 &&
            Number.isFinite(left) &&
            Number.isFinite(right) &&
            Object.values(probes).every(
                (point) => point.length === 3 && point.every(Number.isFinite),
            );
        Object.assign(frame, { probes, parts, left, right, valid });
    }
    pose(0);
    return { root, frames, attacks, kind, pose };
}
