import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { RaidSceneResources } from './raid-scene-resources.js';
import { RaidLoadout } from '../progression/model.js';
import { parseGuestProfile, formatGuestDisplayTag } from '../vendor/gamekit/transport.js';
import { SIDES } from '../dungeon/simulation/route.js';
import { RaidCommandBatch } from './simulation/participant.js';
import { DungeonTraversal } from './simulation/raid-tick.js';

export class RaidRoster {
    #ctx;
    constructor(context) {
        this.#ctx = context;
    }
    #addOnlineMember(event, id) {
        const {
            THREE,
            players,
            dungeon,
            clock,
            joinPlayer,
            readLocalId,
            setLocalBody,
            replayProfile,
        } = this.#ctx;
        if (players.has(id)) return;
        let profile;
        try {
            profile = replayProfile
                ? replayProfile(event)
                : {
                      ...RaidLoadout.validateRaidLoadout(event.meta.loadout, event.meta.look),
                      freshLoot: event.meta.freshLoot === true,
                  };
        } catch {
            throw Error('참가자 장비 형식이 잘못됐어요.');
        }
        const guest = parseGuestProfile(event.meta?.guest);
        const label = guest
            ? guest.nickname + (formatGuestDisplayTag(guest.displayId) ?? '')
            : '게스트';
        const angle = players.size === 0 ? Math.PI / 2 : clock.nextUnitId * 2.399963;
        const point = dungeon?.active
            ? DungeonTraversal.arrival(THREE, SIDES[dungeon.entry], players.size)
            : new THREE.Vector3(
                  players.size ? 12 * fixedMath.cos(angle) : 0,
                  0,
                  12 * fixedMath.sin(angle),
              );
        const body = joinPlayer(id, profile, point.x, point.z, label);
        if (id === readLocalId()) setLocalBody(body);
    }

    clearEntity = (unit) => {
        const { actors } = this.#ctx;
        actors.destroy(unit);
        RaidSceneResources.disposeGroup(unit.root);
    };

    removeOwnedUnits = (body, includeBody = false) => {
        const { units, projectiles, remnants } = this.#ctx;
        const owned = new Set(
            units.filter(
                (u) => (includeBody && u === body) || (u.isUserSoul && u.ownerId === body.id),
            ),
        );
        projectiles.removeShooters(owned);
        remnants.removeOwned(owned);
        for (let i = units.length - 1; i >= 0; i--) {
            if (!owned.has(units[i])) continue;
            // Area attacks iterate a precomputed list. Invalidate a removed
            // soul before a later hit in this same cast can leave a new wisp.
            units[i].hp = 0;
            this.clearEntity(units[i]);
            units.splice(i, 1);
        }
    };

    #removePlayer(id) {
        const context = this.#ctx;
        const { players, raid, finishRaid } = context;
        const body = players.get(id);
        if (!body) return;
        this.removeOwnedUnits(body, true);
        players.delete(id);
        if (id === context.readLocalId()) context.replacePlayer(context.placeholder());
        if (
            !context.isRestoring() &&
            raid.lootUntil === null &&
            RaidCommandBatch.exhausted(players)
        )
            finishRaid('failed', 'eliminated');
    }
    applyMembership = (event) => {
        const { players } = this.#ctx;
        const { playerId: id, type } = event;
        if (type === 'join') {
            this.#addOnlineMember(event, id);
        } else if (type === 'leave') {
            this.#removePlayer(id);
        } else {
            const body = players.get(id);
            if (!body) return;
            body.offline = type === 'offline';
            body.participant.neutralize();
        }
    };
}
