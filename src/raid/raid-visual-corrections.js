import { CorrectionOffset } from '../vendor/gamekit/multiplayer.js';
import { createPoseCorrection } from '../vendor/gamekit/three-kit.js';
import { RaidRenderPose } from './render-presentation.js';
import { UNIT_POSES } from './checkpoint.js';

const POSITION_AXES = ['x', 'y', 'z'];

// Owns the presentation-only history. Scene nodes are always restored
// before simulation or a subsequent interpolation pass can read them.
export class RaidVisualCorrections {
    static #clamp(v, lo, hi) {
        return Math.max(lo, Math.min(hi, v));
    }
    #THREE;
    #actors;
    #camera;
    #playerRing;
    #boss;
    #chestMain;
    #flashing;
    #getPlayer;
    #writeFlash;
    #durationMs;
    #flashIntensity;
    #displayedFrame = 0;
    #actorPoseTracks = new WeakMap();
    #poseCorrectionPending = false;
    #appliedPoseCorrections = [];
    #positionTracks = new WeakMap();
    #beforeRollback = [];
    #appliedPositions = [];
    #flashTracks;
    #appliedFlashes = [];

    constructor({
        THREE,
        actors,
        camera,
        playerRing,
        boss,
        chestMain,
        flashing,
        getPlayer,
        writeFlash,
        durationMs,
        flashIntensity,
    }) {
        this.#THREE = THREE;
        this.#actors = actors;
        this.#camera = camera;
        this.#playerRing = playerRing;
        this.#boss = boss;
        this.#chestMain = chestMain;
        this.#flashing = flashing;
        this.#getPlayer = getPlayer;
        this.#writeFlash = writeFlash;
        this.#durationMs = durationMs;
        this.#flashIntensity = flashIntensity;
        this.#flashTracks = [chestMain, boss.coreMesh].map((mesh) => ({
            mesh,
            correction: new CorrectionOffset({ durationMs }),
            color: new THREE.Color(),
            intensity: 0,
            shown: 0,
            fading: false,
            pending: false,
        }));
    }

    removeActorTracks(unit) {
        this.#positionTracks.delete(unit.root);
        for (const key of UNIT_POSES) this.#actorPoseTracks.delete(unit[key]);
    }

    present(now, draw) {
        try {
            this.#displayedFrame++;
            this.#visitPositions((node, alive) => this.#applyPositionCorrection(node, alive, now));
            this.#applyActorPoseCorrections(now);
            this.#applyBossFlashCorrection(now);
            draw();
        } finally {
            for (const track of this.#appliedPoseCorrections)
                RaidRenderPose.apply(track.node, track.restore);
            this.#appliedPoseCorrections.length = 0;
            for (const track of this.#appliedPositions) track.node.position.copy(track.restore);
            this.#appliedPositions.length = 0;
            for (const track of this.#appliedFlashes) {
                track.mesh.material.emissive.copy(track.color);
                track.mesh.material.emissiveIntensity = track.intensity;
            }
            this.#appliedFlashes.length = 0;
        }
    }

    #visitPositions(visit) {
        visit(this.#camera, this.#getPlayer().hp > 0);
        visit(this.#playerRing, this.#getPlayer().hp > 0);
        this.#actors.forEachFighter((unit) => visit(unit.root, unit.hp > 0));
    }

    #positionTrack(node) {
        let track = this.#positionTracks.get(node);
        if (!track) {
            track = {
                node,
                frame: -1,
                shown: new this.#THREE.Vector3(),
                before: new this.#THREE.Vector3(),
                restore: new this.#THREE.Vector3(),
                pending: false,
                continuity: false,
                offsets: POSITION_AXES.map(
                    () => new CorrectionOffset({ durationMs: this.#durationMs }),
                ),
            };
            this.#positionTracks.set(node, track);
        }
        return track;
    }

    rememberRollbackPositions() {
        this.#beforeRollback.length = 0;
        this.#visitPositions((node) => {
            const track = this.#positionTracks.get(node);
            if (track?.frame !== this.#displayedFrame) return;
            track.before.copy(node.position);
            this.#beforeRollback.push(track);
        });
    }

    markVisualCorrection(event) {
        if (event.type !== 'reconciled') {
            this.resetVisualCorrections();
            return;
        }
        this.#poseCorrectionPending = true;
        let localMoved = false;
        for (const track of this.#beforeRollback) {
            if (track.node.position.equals(track.before)) continue;
            track.pending = true;
            if (track.node === this.#getPlayer().root) localMoved = true;
        }
        if (localMoved) {
            this.#positionTrack(this.#camera).pending = true;
            this.#positionTrack(this.#playerRing).pending = true;
        }
        for (const track of this.#flashTracks) {
            if (track.shown > 0 && !track.fading) track.pending = true;
        }
    }

    resetVisualCorrections() {
        this.#actorPoseTracks = new WeakMap();
        this.#poseCorrectionPending = false;
        this.#positionTracks = new WeakMap();
        this.#beforeRollback.length = 0;
        for (const track of this.#flashTracks) {
            track.correction.reset();
            track.shown = 0;
            track.pending = track.fading = false;
        }
    }

    #applyPositionCorrection(node, alive, now) {
        const track = this.#positionTrack(node);
        const continuity = node.visible ? (alive ? 'alive' : 'down') : 'hidden';
        const followsPrevious =
            track.frame === this.#displayedFrame - 1 && track.continuity === continuity;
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
        track.frame = this.#displayedFrame;
        track.continuity = continuity;
        if (target.equals(track.shown)) return;
        target.copy(track.shown);
        this.#appliedPositions.push(track);
    }

    #applyActorPoseCorrection(node, position, alive, now) {
        if (!node.visible) return;
        let track = this.#actorPoseTracks.get(node);
        if (!track) {
            track = {
                node,
                frame: -1,
                alive,
                shown: {
                    position: new this.#THREE.Vector3(),
                    quaternion: new this.#THREE.Quaternion(),
                    scale: new this.#THREE.Vector3(),
                },
                restore: {},
                correction: null,
                endTime: -Infinity,
            };
            this.#actorPoseTracks.set(node, track);
        }
        const continuous = track.frame === this.#displayedFrame - 1 && track.alive === alive;
        if (!continuous) {
            track.correction?.reset();
            track.endTime = -Infinity;
        } else if (this.#poseCorrectionPending) {
            track.correction ??= createPoseCorrection(this.#THREE, {
                durationMs: this.#durationMs,
                position,
            });
            track.endTime = track.correction.correct(track.shown, node, now)
                ? now + this.#durationMs
                : -Infinity;
        }
        if (now < track.endTime) {
            RaidRenderPose.capture(track.restore, node);
            if (track.correction.apply(node, now)) this.#appliedPoseCorrections.push(track);
        }
        track.shown.position.copy(node.position);
        track.shown.quaternion.copy(node.quaternion);
        track.shown.scale.copy(node.scale);
        track.frame = this.#displayedFrame;
        track.alive = alive;
    }

    #applyActorPoseCorrections(now) {
        this.#actors.forEachFighter((unit, poses) => {
            if (!unit.root.visible || unit.rig?.visible === false) return;
            for (const part of poses)
                this.#applyActorPoseCorrection(unit[part], part !== 'root', unit.hp > 0, now);
        });
        this.#poseCorrectionPending = false;
    }

    #applyBossFlashCorrection(now) {
        this.#writeFlash(0);
        for (const track of this.#flashTracks) {
            if (this.#flashing.has(track.mesh)) {
                track.correction.reset();
                track.shown = RaidVisualCorrections.#clamp(
                    track.mesh.userData.flashTimer / 0.065,
                    0,
                    1,
                );
                track.pending = track.fading = false;
                continue;
            }
            if (track.pending) track.correction.correct(track.shown, 0, now);
            track.pending = false;
            const strength = track.correction.sample(0, now);
            track.shown = strength;
            track.fading = strength > 0;
            if (!track.fading) continue;
            if (track.mesh === (this.#boss.phase2 ? this.#boss.coreMesh : this.#chestMain))
                this.#writeFlash(strength);
            const material = track.mesh.material;
            track.color.copy(material.emissive);
            track.intensity = material.emissiveIntensity;
            const base = track.intensity * (1 - strength);
            const flash = this.#flashIntensity * strength;
            material.emissive.setRGB(
                track.color.r * base + flash,
                track.color.g * base + flash,
                track.color.b * base + flash,
            );
            material.emissiveIntensity = 1;
            this.#appliedFlashes.push(track);
        }
    }
}
