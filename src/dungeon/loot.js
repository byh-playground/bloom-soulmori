import { statelessRandom } from '../vendor/gamekit/deterministic.js';
import { RAID_COMBAT_TPS } from '../raid/network-settings.js';

export const MOB_DROP_PERCENT = 5;
const STRIDE = 32;
const PICKUP_RADIUS = 1.65;
const REVEAL_TICKS = Math.ceil(RAID_COMBAT_TPS / 4);

export function lootKey(depth, mobId) {
    return depth * STRIDE + mobId;
}

function pickupWinner(players, drop) {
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

const validUInt = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff;

function validLoot(x) {
    return (
        x &&
        validUInt(x.key) &&
        x.key < 224 &&
        validUInt(x.rollSeed) &&
        Number.isInteger(x.rarity) &&
        x.rarity >= 0 &&
        x.rarity <= 4
    );
}

function validateLootSnapshot(data) {
    if (
        !data ||
        !validUInt(data.seed) ||
        typeof data.firstRoomDropped !== 'boolean' ||
        !Array.isArray(data.drops) ||
        data.drops.length > 18 ||
        !Array.isArray(data.claims) ||
        data.claims.length > 57 ||
        !Array.isArray(data.firstRoom) ||
        !data.firstRoom.every(validUInt) ||
        !data.drops.every(
            (x) =>
                validLoot(x) &&
                Number.isFinite(x.x) &&
                Number.isFinite(x.z) &&
                validUInt(x.appearAt),
        ) ||
        !data.claims.every((x) => validLoot(x) && validUInt(x.owner))
    )
        throw Error('잘못된 루팅 상태');
    const all = [...data.drops, ...data.claims];
    if (new Set(all.map((x) => x.key)).size !== all.length) throw Error('중복 루팅 상태');
}

// One owner per raid: receipts, drops, and snapshot revision always travel together.
class FieldLoot {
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
        const key = lootKey(depth, mobId);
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
            this.#put(lootKey(1, STRIDE - 1), this.#grade, point, tick);
        }
    }

    boss(depth, point, tick) {
        this.#put(lootKey(depth, STRIDE - 1), Math.min(4, this.#grade + 1), point, tick);
    }

    collect(players, tick) {
        for (let i = 0; i < this.#drops.length;) {
            const drop = this.#drops[i];
            const winner = drop.appearAt > tick ? null : pickupWinner(players, drop);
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
        validateLootSnapshot(data);
        this.#seed = data.seed;
        this.#drops = data.drops.map((drop) => ({ ...drop }));
        this.#claims = data.claims.map((claim) => ({ ...claim }));
        this.#firstRoom = data.firstRoom.slice();
        this.#firstRoomDropped = data.firstRoomDropped;
        this.#revision++;
    }
}

export function createFieldLoot(initialSeed, tier) {
    return new FieldLoot(initialSeed, tier);
}

export function createLootMarkers(THREE, scene) {
    const geometry = new THREE.BoxGeometry(0.55, 0.4, 0.42);
    const trim = new THREE.BoxGeometry(0.13, 0.42, 0.45);
    const metal = new THREE.MeshBasicMaterial({ color: 0xffe19b });
    const materials = [0xc4d4d5, 0x6befac, 0x7faeff, 0xd5a5ff, 0xffbd60].map(
        (color) => new THREE.MeshBasicMaterial({ color }),
    );
    const bins = new Map();
    let revision;
    return (loot) => {
        if (revision === loot.revision) return;
        revision = loot.revision;
        const present = new Set();
        for (const drop of loot.drops) {
            present.add(drop.key);
            let marker = bins.get(drop.key);
            if (!marker) {
                marker = new THREE.Group();
                marker.add(
                    new THREE.Mesh(geometry, materials[drop.rarity]),
                    new THREE.Mesh(trim, metal),
                );
                bins.set(drop.key, marker);
                scene.add(marker);
            }
            marker.position.set(drop.x, 0.67, drop.z);
            marker.rotation.y = Math.PI / 4;
        }
        for (const [key, marker] of bins)
            if (!present.has(key)) {
                marker.removeFromParent();
                bins.delete(key);
            }
    };
}
