import { BearRig } from '../raid/bear.js';
import { BoarRig } from '../raid/boar.js';
import { BossMotion, BossRigProbeReader } from '../raid/boss-motion.js';
import { BossRoster } from '../raid/boss-roster.js';
import { BOSS_POSES } from '../raid/checkpoint.js';
import { ExpeditionTactics } from '../raid/simulation/expedition.js';
import { GiantRig } from '../raid/giant-rig.js';
import { CastVariation } from '../raid/simulation/pattern-variants.js';
import { DT, time, RaidCombatRules } from '../raid/simulation/rules.js';
import { ToadRig } from '../raid/toad.js';
import { VolleyPattern } from '../raid/simulation/volley.js';
import { WyvernRig } from '../raid/wyvern.js';

// The lab draws the real giant rig without the raid's environment material atlas.
export class MotionSamples {
    #probeReader;
    #poseData;
    static #createGiant(THREE) {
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
        const model = new GiantRig(THREE, boss, presentation, 'storm');
        model.root = boss.root;
        return model;
    }

    static #createModel(THREE, form) {
        switch (form) {
            case 'bear':
                return BearRig.createBear(THREE);
            case 'boar':
            case 'twins':
                return BoarRig.createBoar(THREE);
            case 'toad':
                return ToadRig.createToad(THREE);
            case 'wyvern':
                return WyvernRig.createWyvern(THREE);
            default:
                return MotionSamples.#createGiant(THREE);
        }
    }
    static #attackOptions(form, patterns) {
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

    static #timeline(pattern) {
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

    static #travel(a, b) {
        return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    }

    static #turntableYaw(phase, t, turns) {
        if (phase === 'WINDUP') return -0.42 * t + 0;
        if (phase === 'RECOVER') return -0.42 * (1 - t) + 0;
        if (phase === 'ACTIVE') return -0.42 + Math.PI * 2 * turns * t;
        return 0;
    }

    constructor(THREE, { tier = 1, kind, roll = 0.5 } = {}) {
        this.#probeReader = new BossRigProbeReader(THREE);
        const { form } = BossRoster.forTier(tier);
        const rules = RaidCombatRules.createCombatRules(tier);
        const attacks = MotionSamples.#attackOptions(form, rules.bossPatterns);
        if (!attacks.some((a) => a.kind === kind)) kind = attacks[0].kind;
        const pattern = CastVariation.resolvePattern(rules.bossPatterns[kind], roll);
        const frames = MotionSamples.#timeline(pattern);
        const root = new THREE.Group();
        const model = MotionSamples.#createModel(THREE, form);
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

        this.root = root;
        this.frames = frames;
        this.attacks = attacks;
        this.kind = kind;
        this.#poseData = { pattern, volley, kind, model, twin, root, jumps, turns, frames };
        this.#measure();
        this.pose(0);
    }
    pose(tick) {
        const { pattern, volley, kind, model, twin, root, jumps, turns, frames } = this.#poseData;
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
        if (pattern.turns) model.root.rotation.y = MotionSamples.#turntableYaw(phase, t, turns);
        model.animate(twin ? BossMotion.twinPose(motion, false) : motion);
        if (twin) twin.animate(BossMotion.twinPose(motion, true));
        root.updateMatrixWorld(true);
    }

    #measure() {
        const { frames, model, twin, root } = this.#poseData;
        for (const [i, frame] of frames.entries()) {
            this.pose(i);
            const probes = this.#probeReader.snapshot(model.root, model.probes);
            if (twin) {
                const other = this.#probeReader.snapshot(twin.root, twin.probes);
                for (const [key, xyz] of Object.entries(other))
                    probes['twin' + key[0].toUpperCase() + key.slice(1)] = xyz;
            }
            let parts = 0;
            root.traverseVisible((node) => {
                if (node.isMesh) parts += node.isInstancedMesh ? node.count : 1;
            });
            const previous = frames[i - 1]?.probes ?? probes;
            const left = MotionSamples.#travel(probes.armL, previous.armL);
            const right = MotionSamples.#travel(probes.armR, previous.armR);
            const valid =
                parts > 0 &&
                Number.isFinite(left) &&
                Number.isFinite(right) &&
                Object.values(probes).every(
                    (point) => point.length === 3 && point.every(Number.isFinite),
                );
            Object.assign(frame, { probes, parts, left, right, valid });
        }
    }
}
