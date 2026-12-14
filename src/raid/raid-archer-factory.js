import { disposeGroup } from './raid-scene-resources.js';
import { createArcherState } from './archer-state.js';
import { ArcherSpecialties } from './simulation/archer-specialties.js';
import { normalizeLook } from '../progression/looks.js';
import { createArcherLook } from './archer-looks.js';
import { addArcherProps } from './archer-props.js';
import { createDashRules, DUNGEON } from './simulation/rules.js';
import { UNIT_POSES, capturePose, restorePose } from './checkpoint.js';
import { RaidLimbPose } from './render-presentation.js';
import * as THREE from 'three';

function createArcherRig(makePart, look, isUserSoul) {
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

export function createRaidArcherFactory({
    archerPresentation,
    online,
    preview,
    referenceArt,
    clock,
    actors,
}) {
    // A rig survives only until the correction that removed its predicted soul.
    const retiredSouls = new Map();
    const soulBindPoses = new Map();
    const { makePart } = archerPresentation;
    function releaseRetiredSouls() {
        for (const soul of retiredSouls.values()) disposeGroup(soul.root);
        retiredSouls.clear();
    }

    function createArcher(opts) {
        const { isPlayer = false, isUserSoul = false, x, z, styleIdx = 0, participant } = opts;
        const profile = participant.profile;
        const hp = isUserSoul ? DUNGEON.soulHp : profile.hp;
        const look = normalizeLook(profile.look);
        const specialty =
            isPlayer && !preview && !referenceArt ? ArcherSpecialties.forLook(look) : null;
        const dash = createDashRules(profile, specialty);
        const id = opts.id ?? clock.nextUnitId++;
        const prior = isUserSoul && retiredSouls.get(id);
        const reuse =
            prior &&
            prior.ownerId === opts.ownerId &&
            prior.participant.profile.look === profile.look;
        const parts = reuse ? prior : createArcherRig(makePart, look, isUserSoul);
        if (!reuse && isUserSoul && online && !soulBindPoses.has(look)) {
            soulBindPoses.set(
                look,
                UNIT_POSES.map((key) => capturePose(parts[key])),
            );
        }
        if (reuse) {
            retiredSouls.delete(id);
            const poses = soulBindPoses.get(look);
            for (let i = 0; i < UNIT_POSES.length; i++) restorePose(parts[UNIT_POSES[i]], poses[i]);
        }
        parts.root.position.set(x, 0, z);
        const unit = createArcherState(THREE, {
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
        const actor = actors.create(unit, { mode: opts.mode, poses: UNIT_POSES });
        actor.add(unit, RaidLimbPose);
        return unit;
    }

    return {
        createArcher,
        releaseRetiredSouls,
        saveRetiredSoul: (soul) => retiredSouls.set(soul.id, soul),
    };
}
