import { statelessRandom } from '../vendor/gamekit/deterministic.js';
import { RAID_COMBAT_TPS } from '../raid/network-settings.js';

export const MOB_DROP_PERCENT = 5;
export const MAX_FIELD_DROPS = 18;
const STRIDE = 32;
const PICKUP_RADIUS = 1.65;
const REVEAL_TICKS = Math.ceil(RAID_COMBAT_TPS / 4);

// One owner per raid: receipts, drops, and snapshot revision always travel together.
export class FieldLoot {
    static #lootKey(depth, mobId) {
        return depth * STRIDE + mobId;
    }

    static #pickupWinner(players, drop) {
        let winner = null;
        let best = PICKUP_RADIUS ** 2;
        for (const body of players) {
            if (body.offline || body.hp <= 0 || body.emergenceKind) continue;
            const p = body.root.position;
            const distance = (p.x - drop.x) ** 2 + (p.z - drop.z) ** 2;
            if (distance < best || (distance === best && (!winner || body.id < winner.id))) {
                best = distance;
                winner = body;
            }
        }
        return winner;
    }

    static #validUInt(n) {
        return Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff;
    }

    static #validLoot(x) {
        return (
            x &&
            FieldLoot.#validUInt(x.key) &&
            x.key < 224 &&
            FieldLoot.#validUInt(x.rollSeed) &&
            Number.isInteger(x.rarity) &&
            x.rarity >= 0 &&
            x.rarity <= 4
        );
    }

    static #validateLootSnapshot(data) {
        if (
            !data ||
            !FieldLoot.#validUInt(data.seed) ||
            typeof data.firstRoomDropped !== 'boolean' ||
            !Array.isArray(data.drops) ||
            data.drops.length > MAX_FIELD_DROPS ||
            !Array.isArray(data.claims) ||
            data.claims.length > 57 ||
            !Array.isArray(data.firstRoom) ||
            !data.firstRoom.every(FieldLoot.#validUInt) ||
            !data.drops.every(
                (x) =>
                    FieldLoot.#validLoot(x) &&
                    Number.isFinite(x.x) &&
                    Number.isFinite(x.z) &&
                    FieldLoot.#validUInt(x.appearAt),
            ) ||
            !data.claims.every((x) => FieldLoot.#validLoot(x) && FieldLoot.#validUInt(x.owner))
        )
            throw Error('잘못된 루팅 상태');
        const all = [...data.drops, ...data.claims];
        if (new Set(all.map((x) => x.key)).size !== all.length) throw Error('중복 루팅 상태');
    }

    #seed;
    #grade;
    #drops = [];
    #claims = [];
    #firstRoom = [];
    #firstRoomDropped = false;
    #revision = 0;
    #snapshotRevision = -1;
    #savedSnapshot;

    constructor(initialSeed, tier) {
        this.#seed = initialSeed;
        this.#grade = Math.min(3, tier - 1);
    }

    get drops() {
        return this.#drops;
    }
    get revision() {
        return this.#revision;
    }

    #put(key, rarity, point, tick) {
        const rollSeed = statelessRandom(this.#seed, key * 3 + 2);
        this.#drops.push({
            key,
            rarity,
            rollSeed,
            x: point.x,
            z: point.z,
            appearAt: tick + REVEAL_TICKS,
        });
        this.#revision++;
    }

    forPlayer(id) {
        return {
            receipts: this.#claims.filter((claim) => claim.owner === id),
            firstRoom: this.#firstRoom.includes(id),
        };
    }

    mob(depth, mobId, point, tick) {
        const key = FieldLoot.#lootKey(depth, mobId);
        if (statelessRandom(this.#seed, key * 3) % 100 >= MOB_DROP_PERCENT) return;
        if (depth === 1) this.#firstRoomDropped = true;
        this.#put(
            key,
            Math.min(3, this.#grade + +(statelessRandom(this.#seed, key * 3 + 1) % 10 === 0)),
            point,
            tick,
        );
    }

    finishFirstRoom(players, point, tick) {
        this.#firstRoom = [...players].filter((body) => !body.offline).map((body) => body.id);
        this.#revision++;
        if (
            !this.#firstRoomDropped &&
            [...players].some(
                (body) => !body.offline && body.participant.profile.freshLoot === true,
            )
        ) {
            this.#firstRoomDropped = true;
            this.#put(FieldLoot.#lootKey(1, STRIDE - 1), this.#grade, point, tick);
        }
    }

    boss(depth, point, tick) {
        this.#put(FieldLoot.#lootKey(depth, STRIDE - 1), Math.min(4, this.#grade + 1), point, tick);
    }

    collect(players, tick) {
        for (let i = 0; i < this.#drops.length;) {
            const drop = this.#drops[i];
            const winner = drop.appearAt > tick ? null : FieldLoot.#pickupWinner(players, drop);
            if (!winner) {
                i++;
                continue;
            }
            this.#claims.push({
                key: drop.key,
                rarity: drop.rarity,
                rollSeed: drop.rollSeed,
                owner: winner.id,
            });
            this.#drops.splice(i, 1);
            this.#revision++;
        }
    }

    nextRoom() {
        this.#drops.length = 0;
        this.#revision++;
    }

    reset(nextSeed) {
        this.#seed = nextSeed;
        this.#drops = [];
        this.#claims = [];
        this.#firstRoom = [];
        this.#firstRoomDropped = false;
        this.#revision++;
    }

    snapshot() {
        if (this.#snapshotRevision !== this.#revision) {
            this.#savedSnapshot = {
                seed: this.#seed,
                drops: this.#drops.map((drop) => ({ ...drop })),
                claims: this.#claims.map((claim) => ({ ...claim })),
                firstRoom: this.#firstRoom.slice(),
                firstRoomDropped: this.#firstRoomDropped,
            };
            this.#snapshotRevision = this.#revision;
        }
        return this.#savedSnapshot;
    }

    restore(data) {
        FieldLoot.#validateLootSnapshot(data);
        this.#seed = data.seed;
        this.#drops = data.drops.map((drop) => ({ ...drop }));
        this.#claims = data.claims.map((claim) => ({ ...claim }));
        this.#firstRoom = data.firstRoom.slice();
        this.#firstRoomDropped = data.firstRoomDropped;
        this.#revision++;
    }
}
