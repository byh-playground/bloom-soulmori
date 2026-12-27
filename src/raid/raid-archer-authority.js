import { RaidArcher } from './archer-state.js';
import { ArcherSpecialties } from './simulation/archer-specialties.js';
import { ArcherLooks } from '../progression/looks.js';
import { createArcherLook } from './archer-looks.js';
import { addArcherProps } from './archer-props.js';
import { DUNGEON, RaidCombatRules } from './simulation/rules.js';
import { UNIT_POSES, RaidCheckpointImage } from './checkpoint.js';
import * as THREE from '../vendor/three/three.module.js';

export class RaidArcherFactory {
    #dispose;
    #clock;
    #preview;
    #referenceArt;
    #makePart;
    #online;
    #onCreate;
    #retiredSouls = new Map();
    #soulBindPoses = new Map();
    constructor({
        makePart = (w, h, d) => {
            const node = new THREE.Group();
            node.scale.set(w, h, d);
            return node;
        },
        onCreate,
        dispose = () => {},
        online,
        preview,
        referenceArt,
        clock,
    }) {
        this.#dispose = dispose;
        this.#clock = clock;
        this.#preview = preview;
        this.#referenceArt = referenceArt;
        this.#makePart = makePart;
        this.#online = online;
        this.#onCreate = onCreate;
    }
    static rig(makePart, look, isUserSoul) {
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
        return parts;
    }

    releaseRetiredSouls() {
        for (const soul of this.#retiredSouls.values()) this.#dispose(soul.root);
        this.#retiredSouls.clear();
    }

    createArcher(opts) {
        const { isPlayer = false, isUserSoul = false, x, z, styleIdx = 0, participant } = opts;
        const profile = participant.profile;
        const hp = isUserSoul ? DUNGEON.soulHp : profile.hp;
        const look = ArcherLooks.normalize(profile.look);
        const specialty =
            isPlayer && !this.#preview && !this.#referenceArt
                ? ArcherSpecialties.forLook(look)
                : null;
        const dash = RaidCombatRules.createDashRules(profile, specialty);
        const id = opts.id ?? this.#clock.issueUnitId();
        const prior = isUserSoul && this.#retiredSouls.get(id);
        const reuse =
            prior &&
            prior.ownerId === opts.ownerId &&
            prior.participant.profile.look === profile.look;
        const parts = reuse ? prior : RaidArcherFactory.rig(this.#makePart, look, isUserSoul);
        if (!reuse && isUserSoul && this.#online && !this.#soulBindPoses.has(look)) {
            this.#soulBindPoses.set(
                look,
                UNIT_POSES.map((key) => RaidCheckpointImage.capturePose(parts[key])),
            );
        }
        if (reuse) {
            this.#retiredSouls.delete(id);
            const poses = this.#soulBindPoses.get(look);
            for (let i = 0; i < UNIT_POSES.length; i++)
                RaidCheckpointImage.restorePose(parts[UNIT_POSES[i]], poses[i]);
        }
        parts.root.position.set(x, 0, z);
        const unit = new RaidArcher(THREE, {
            isPlayer,
            isUserSoul,
            parts,
            id,
            participant,
            specialty,
            dash,
            hp,
            ownerId: opts.ownerId,
            styleIdx,
        });
        this.#onCreate?.(unit, opts.mode);
        return unit;
    }

    saveRetiredSoul(soul) {
        return this.#retiredSouls.set(soul.id, soul);
    }
}
