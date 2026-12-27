import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { DUNGEON } from './simulation/rules.js';
import { BASE } from '../progression/model.js';

function moveRemnant(w, dt, simTimeMs) {
    // No lifetime: remnants stay recoverable for the whole dungeon.
    w.vel.y -= 18 * dt;
    w.group.position.addScaledVector(w.vel, dt);
    if (w.group.position.y < 0.75) {
        w.group.position.y = 0.75;
        w.vel.x *= fixedMath.exp(-9 * dt);
        w.vel.z *= fixedMath.exp(-9 * dt);
        w.vel.y = 0;
    }
    w.core.rotation.y += dt * 4.2;
    w.core.rotation.x += dt * 2.5;
    w.halo.rotation.y -= dt * 3.0;
    const bob = fixedMath.sin(simTimeMs * 0.008 + w.soul.id) * 0.14;
    w.core.position.y = bob;
    w.halo.position.y = -0.15 + bob;
}

function createRemnantObjects(THREE, actors, effects, scene, soulWisps) {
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
            vel: new THREE.Vector3(fixedMath.cos(a) * 3.0, 5.8, fixedMath.sin(a) * 3.0),
        });
    }

    return { removeWisp, spawnSoulWisp };
}

function collectRemnant({ planarDistance, toward, restoreSoul, readPlayer, cue }, w, owner, dt) {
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
        if (owner === readPlayer()) cue('soulRecover');
        return true;
    }
    return false;
}
const collectors = new Map();
export function createSoulRemnants(
    THREE,
    {
        actors,
        effects,
        scene,
        readPlayer,
        resetArcherAction,
        beginEmergence,
        spawnSoulBurst,
        players: readPlayers,
        planarDistance,
        toward,
        clamp,
        combat,
        cue,
    },
) {
    const soulWisps = [];

    const { removeWisp, spawnSoulWisp } = createRemnantObjects(
        THREE,
        actors,
        effects,
        scene,
        soulWisps,
    );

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
        spawnSoulBurst(soul.root.position, owner === readPlayer() ? '내 영혼 복귀!' : null);
        return true;
    }

    function restoreOwnedSouls(owner) {
        for (const wisp of [...soulWisps]) {
            if (wisp.soul.ownerId === owner.id) restoreSoul(wisp, owner);
        }
    }

    const collection = { planarDistance, toward, restoreSoul, readPlayer, cue };
    function advanceSoulRemnants(dt, simTimeMs) {
        collectors.clear();
        if (!soulWisps.length) return;
        for (const body of readPlayers().values()) {
            if (body.hp > 0 && !body.offline) collectors.set(body.id, body);
        }
        for (let i = soulWisps.length - 1; i >= 0; i--) {
            const w = soulWisps[i];
            moveRemnant(w, dt, simTimeMs);
            // Only the living owner attracts and collects ordinary remnants.
            // The controlled body is viewer-specific, so resolve by simulation ID.
            const owner = collectors.get(w.soul.ownerId);
            if (owner && collectRemnant(collection, w, owner, dt)) continue;
            w.group.position.x = clamp(w.group.position.x, -combat.arenaEdge, combat.arenaEdge);
            w.group.position.z = clamp(w.group.position.z, -combat.arenaEdge, combat.arenaEdge);
        }
    }

    return { soulWisps, removeWisp, spawnSoulWisp, restoreOwnedSouls, advanceSoulRemnants };
}
