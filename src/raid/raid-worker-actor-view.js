import * as THREE from '../vendor/three/three.module.js';
import { createWorkerPoseInterpolation } from './raid-worker-interpolator.js';
import { DT } from './simulation/rules.js';
import { DungeonMobRig } from '../dungeon/mob-art.js';
import { DungeonRoomArt } from '../dungeon/room-art.js';
import { TrapFloorArt } from '../dungeon/trap-floor-art.js';
import { DungeonEffectPool } from '../dungeon/encounter.js';
import { ROSTER } from '../dungeon/simulation/mob-rules.js';
import { PreloadRegistry } from '../vendor/gamekit/three-kit.js';
import { TRAP_WARDEN } from '../dungeon/simulation/trap-warden.js';
import { RaidArcherFactory } from './raid-archer-authority.js';
import { RaidSceneResources } from './raid-scene-resources.js';
import { LIFE_PHASES, MOB_PHASES, RAID_POSE, RaidFrameCodec } from './raid-worker-frame.js';

export function applyPose(node, pose, visible) {
    node.position.set(pose[0], pose[1], pose[2]);
    node.rotation.set(pose[3], pose[4], pose[5]);
    node.scale.set(pose[6], pose[7], pose[8]);
    node.visible = visible;
}

function createProjectedArchers(actors, samplePose, isLocal) {
    const units = new Map();
    function update(metadata) {
        for (const [id, unit] of units) {
            const next = metadata.find((item) => item.id === id);
            if (next?.look === unit.look && next.soul === unit.isUserSoul) continue;
            actors.destroy(unit);
            RaidSceneResources.disposeGroup(unit.root);
            units.delete(id);
        }
        for (const item of metadata) {
            if (units.has(item.id)) continue;
            const unit = {
                ...RaidArcherFactory.rig(actors.makePart, item.look, item.soul),
                id: item.id,
                look: item.look,
                isUserSoul: item.soul,
                isPlayer: item.player,
                ownerId: item.ownerId,
                participant: { profile: { look: item.look } },
                dashDirection: new THREE.Vector3(),
                deathAnchor: new THREE.Vector3(),
                nickname: item.nickname,
                hp: 0,
            };
            unit.root.visible = false;
            actors.create(unit);
            units.set(item.id, unit);
        }
    }
    function apply(kind, id, visible, pose) {
        const unit = units.get(id);
        if (!unit) return;
        switch (kind) {
            case RAID_POSE.archer:
                unit.hp = pose[9];
                samplePose(unit.root, pose, visible, isLocal(unit.id));
                break;
            case RAID_POSE.rig:
                samplePose(unit.rig, pose, visible, isLocal(unit.id));
                break;
            case RAID_POSE.archerMotion:
                unit.legL.rotation.x = pose[0];
                unit.legR.rotation.x = pose[1];
                unit.armR.position.z = pose[2];
                unit.bowPivot.position.z = pose[3];
                unit.bowString.position.z = pose[4];
                unit.nockedArrow.position.z = pose[5];
                unit.nockedArrow.visible = visible;
                unit.dashRemaining = pose[6];
                unit.dashVisualClock = pose[7];
                unit.deathTick = pose[8];
                unit.airborne = pose[9] === 1;
                break;
            case RAID_POSE.archerLife:
                unit.participant.phase = LIFE_PHASES[pose[0]];
                unit.deathOrigin = visible ? unit.deathAnchor.set(pose[1], pose[2], pose[3]) : null;
                unit.participant.rescueProgress = pose[4];
                unit.participant.profile.soulDurationMs = pose[5];
                unit.dashDirection.set(pose[6], 0, pose[7]);
                unit.reviveRemaining = pose[8];
                break;
            case RAID_POSE.archerAction:
                unit.dash = { durationMs: pose[0], speed: pose[1], height: pose[2] };
                unit.shotCharge = pose[3];
                unit.attackIntervalMs = pose[4];
                unit.soulRemaining = pose[5];
                unit.shotCount = pose[6];
                unit.recoilAnim = pose[7];
                unit.lastShotScatter = pose[8] === 1;
                unit.emergenceKind = pose[9] === 1 ? 'visual' : null;
                unit.offline = !visible;
                break;
        }
    }
    return { units, update, apply };
}

class ProjectedDungeonHazards {
    #effects;
    #world;
    #room;
    #warningNodes = new Map();
    #boltNodes = new Map();
    constructor({ scene, world, preload, room }) {
        this.#effects = new DungeonEffectPool(THREE, scene, preload);
        this.#world = world;
        this.#room = room;
    }

    #paint(nodes, id, visible, pose, type, spec) {
        let mesh = nodes.get(id);
        if (!mesh) {
            const error = 'Projected dungeon effect capacity exceeded';
            mesh = spec
                ? this.#effects.takeWarning(type, spec, error)
                : this.#effects.takeBolt(error);
            nodes.set(id, mesh);
            this.#world.add(mesh);
        } else if (spec) this.#effects.updateWarningGeometry(mesh, type, spec);
        applyPose(mesh, pose, visible);
        mesh.userData.drawn = true;
    }
    #sweep(nodes, all, warning) {
        for (const [id, node] of nodes) {
            if (all || !node.userData.drawn) {
                node.removeFromParent();
                node.position.set(0, 0, 0);
                node.rotation.set(0, 0, 0);
                node.scale.set(1, 1, 1);
                node.visible = true;
                if (warning) this.#effects.releaseWarning(node);
                else this.#effects.releaseBolt(node);
                nodes.delete(id);
            }
            node.userData.drawn = false;
        }
    }
    apply(kind, id, visible, pose) {
        if (kind === RAID_POSE.dungeonBolt) this.#paint(this.#boltNodes, id, visible, pose);
        else {
            const info = this.#room();
            const type = info.roster[id];
            const spec = info.trap ? TRAP_WARDEN : ROSTER[type];
            if (!spec) return;
            this.#paint(this.#warningNodes, id, visible, pose, type, spec);
        }
    }
    sweep(all = false) {
        this.#sweep(this.#warningNodes, all, true);
        this.#sweep(this.#boltNodes, all, false);
    }
}

class ProjectedDungeonMob {
    #art;
    constructor(kind, trap, actors) {
        this.#art = new DungeonMobRig(THREE, kind, actors.makePart);
        this.rig = this.#art.rig;
        this.root = new THREE.Group();
        this.root.add(this.rig);
        this.hp = 0;
        if (trap) this.rig.scale.setScalar(TRAP_WARDEN.scale);
        const actor = actors.create(this);
        for (const part of this.#art.movingParts) actor.add(part);
    }
    project(visible, pose, samplePose) {
        this.hp = pose[9];
        samplePose(this.root, pose, visible);
    }
    animate(walking, pose, trap) {
        this.#art.animate({ phase: MOB_PHASES[pose[0]], age: pose[1], clock: pose[2], walking });
        if (trap) {
            this.rig.scale.y *= TRAP_WARDEN.scale;
            this.rig.rotation.z = pose[3] >= 0 ? Math.sin(pose[3] * 12) * 0.53 : 0;
        }
    }
}
class ProjectedDungeon {
    #art;
    #trap;
    #mobs = new Map();
    #room;
    #hazards;
    #drawn = new Set();
    #actors;
    #samplePose;
    constructor({ scene, makeBox, actors, preload = new PreloadRegistry() }, samplePose) {
        this.#actors = actors;
        this.#samplePose = samplePose;
        this.#art = new DungeonRoomArt(THREE, scene, makeBox);
        this.#trap = new TrapFloorArt(THREE, this.#art.world);
        this.#hazards = new ProjectedDungeonHazards({
            scene,
            world: this.#art.world,
            preload,
            room: () => this.#room,
        });
    }
    #remove(id, mob) {
        this.#actors.destroy(mob);
        RaidSceneResources.disposeGroup(mob.root);
        this.#mobs.delete(id);
    }
    update(info) {
        if (this.#room?.roomKey !== info.roomKey)
            for (const [id, mob] of this.#mobs) this.#remove(id, mob);
        if (this.#room?.roomKey !== info.roomKey) {
            this.#trap.draw(null);
            this.#hazards.sweep(true);
        }
        this.#room = info;
        this.#art.world.visible = info.active;
    }
    apply(id, visible, pose) {
        let mob = this.#mobs.get(id);
        const kind = this.#room.roster[id];
        if (!kind) return;
        if (!mob) {
            mob = new ProjectedDungeonMob(kind, this.#room.trap, this.#actors);
            this.#mobs.set(id, mob);
        }
        mob.project(visible, pose, this.#samplePose);
        this.#drawn.add(id);
    }
    animate(id, walking, pose) {
        const mob = this.#mobs.get(id);
        if (!mob) return;
        mob.animate(walking, pose, this.#room.trap);
    }
    endFrame(remaining) {
        for (const [id, mob] of this.#mobs) if (!this.#drawn.has(id)) this.#remove(id, mob);
        this.#drawn.clear();
        this.#art.updateDoors(this.#room.entry, remaining);
        this.#hazards.sweep();
    }
    drawTrap(frame) {
        this.#trap.draw(frame);
    }
    applyHazard(kind, id, visible, pose) {
        this.#hazards.apply(kind, id, visible, pose);
    }
}

function createProjectedArrows(readArcher, samplePose) {
    const records = new Map();
    const arrows = [];
    const pool = [];
    function begin() {
        arrows.length = 0;
    }
    function apply(kind, id, visible, values) {
        if (kind === RAID_POSE.projectile) {
            let arrow = records.get(id);
            if (!arrow) {
                arrow = pool.pop() ?? {
                    group: new THREE.Group(),
                    start: new THREE.Vector3(),
                    end: new THREE.Vector3(),
                };
                records.set(id, arrow);
            }
            arrow.order = id;
            arrow.age = values[9];
            samplePose(arrow.group, values, visible);
        } else {
            const arrow = records.get(id);
            const shooter = readArcher(values[9]);
            if (!arrow || !shooter) return;
            arrow.start.set(values[0], values[1], values[2]);
            arrow.end.set(values[3], values[4], values[5]);
            arrow.flightTime = values[6];
            arrow.arcHeight = values[7];
            arrow.shot = values[8];
            arrow.isScatter = visible;
            arrow.shooter = shooter;
            arrows.push(arrow);
        }
    }
    function end() {
        for (const arrow of arrows) arrow.live = true;
        for (const [id, arrow] of records) {
            if (arrow.live) arrow.live = false;
            else {
                records.delete(id);
                arrow.shooter = null;
                pool.push(arrow);
            }
        }
    }
    return { begin, apply, arrows, end };
}

function createProjectedWisps(visual, readSoul, samplePose) {
    const live = new Map();
    const wisps = [];
    return {
        wisps,
        begin() {
            wisps.length = 0;
        },
        apply(kind, id, visible, pose) {
            let wisp = live.get(id);
            const soul = readSoul(id);
            if (!soul || !visual.effects) return;
            if (!wisp && kind === RAID_POSE.soulWisp) {
                const group = new THREE.Group();
                const { core, halo } = visual.effects.makeWisp();
                group.add(core, halo);
                visual.scene.add(group);
                wisp = { group, core, halo, soul };
                live.set(id, wisp);
            }
            if (!wisp) return;
            if (kind === RAID_POSE.soulWisp) {
                wisp.soul = soul;
                samplePose(wisp.group, pose, visible);
                wisps.push(wisp);
            } else {
                wisp.core.rotation.set(pose[0], pose[1], 0);
                wisp.core.position.y = pose[2];
                wisp.halo.rotation.y = pose[3];
                wisp.halo.position.y = pose[4];
            }
        },
        end() {
            for (const wisp of wisps) wisp.live = true;
            for (const [id, wisp] of live) {
                if (wisp.live) wisp.live = false;
                else {
                    visual.effects.removeWisp(wisp);
                    live.delete(id);
                }
            }
        },
    };
}

// The actual art factories consume view-owned transforms. No combat or
// checkpoint objects are present here; stale scene poses are rejected.
export function createRaidWorkerActorView(visual) {
    let local = -1;
    const interpolate = createWorkerPoseInterpolation(DT * 1000);
    const archers = createProjectedArchers(visual.actors, interpolate.sample, (id) => id === local);
    const dungeon = new ProjectedDungeon(visual, interpolate.sample);
    const readActor = (id) => archers.units.get(id);
    const arrows = createProjectedArrows(readActor, interpolate.sample);
    const wisps = createProjectedWisps(visual, readActor, interpolate.sample);
    let epoch;
    const players = new Map();
    return {
        setScene(info) {
            if (epoch !== undefined && info.epoch <= epoch) return false;
            epoch = info.epoch;
            interpolate.reset();
            archers.update(info.archers);
            players.clear();
            for (const item of info.archers)
                if (item.seat) players.set(item.seat, archers.units.get(item.id));
            dungeon.update(info);
            return true;
        },
        readFrame(bytes, extraPose = () => {}, now = performance.now()) {
            const state = RaidFrameCodec.visitRaidWorkerFrame(
                bytes,
                epoch,
                (kind, id, visible, pose) => {
                    if (
                        [
                            RAID_POSE.archer,
                            RAID_POSE.rig,
                            RAID_POSE.archerMotion,
                            RAID_POSE.archerAction,
                            RAID_POSE.archerLife,
                        ].includes(kind)
                    )
                        archers.apply(kind, id, visible, pose);
                    else if (kind === RAID_POSE.dungeonMob) dungeon.apply(id, visible, pose);
                    else if (kind === RAID_POSE.dungeonMobMotion)
                        dungeon.animate(id, visible, pose);
                    else if (kind === RAID_POSE.projectile || kind === RAID_POSE.projectileMotion)
                        arrows.apply(kind, id, visible, pose);
                    else if (kind === RAID_POSE.warning || kind === RAID_POSE.dungeonBolt)
                        dungeon.applyHazard(kind, id, visible, pose);
                    else if (kind === RAID_POSE.soulWisp || kind === RAID_POSE.wispMotion)
                        wisps.apply(kind, id, visible, pose);
                    else extraPose(kind, id, visible, pose);
                },
                () => {
                    interpolate.begin(now);
                    arrows.begin();
                    wisps.begin();
                },
            );
            if (state) {
                interpolate.end(state.tick);
                interpolate.update(now);
                dungeon.endFrame(state.remaining);
                arrows.end();
                wisps.end();
            }
            return state;
        },
        setLocalActor(id) {
            local = id;
        },
        interpolate: interpolate.update,
        drawTrap: dungeon.drawTrap.bind(dungeon),
        players,
        arrows: arrows.arrows,
        wisps: wisps.wisps,
        archer(id) {
            return archers.units.get(id);
        },
    };
}
