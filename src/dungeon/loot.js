import { statelessRandom } from '../vendor/gamekit/deterministic.js';
import { RAID_COMBAT_TPS } from '../raid/network-settings.js';

export const MOB_DROP_PERCENT = 5;
const STRIDE = 32;
const PICKUP_RADIUS = 1.65;
const REVEAL_TICKS = Math.ceil(RAID_COMBAT_TPS / 4);

export function lootKey(depth, mobId) {
    return depth * STRIDE + mobId;
}

export function createFieldLoot(initialSeed, tier) {
    let seed = initialSeed;
    let drops = [];
    let claims = [];
    let firstRoom = [];
    let firstRoomDropped = false;
    let revision = 0;
    let snapshotRevision = -1;
    let savedSnapshot;
    const grade = Math.min(3, tier - 1);
    function put(key, rarity, point, tick) {
        const rollSeed = statelessRandom(seed, key * 3 + 2);
        drops.push({
            key,
            rarity,
            rollSeed,
            x: point.x,
            z: point.z,
            appearAt: tick + REVEAL_TICKS,
        });
        revision++;
    }
    return {
        get drops() {
            return drops;
        },
        get revision() {
            return revision;
        },
        forPlayer(id) {
            return {
                receipts: claims.filter((claim) => claim.owner === id),
                firstRoom: firstRoom.includes(id),
            };
        },
        mob(depth, mobId, point, tick) {
            const key = lootKey(depth, mobId);
            if (statelessRandom(seed, key * 3) % 100 >= MOB_DROP_PERCENT) return;
            if (depth === 1) firstRoomDropped = true;
            put(
                key,
                Math.min(3, grade + +(statelessRandom(seed, key * 3 + 1) % 10 === 0)),
                point,
                tick,
            );
        },
        finishFirstRoom(players, point, tick) {
            firstRoom = [...players].filter((body) => !body.offline).map((body) => body.id);
            revision++;
            if (
                !firstRoomDropped &&
                [...players].some(
                    (body) => !body.offline && body.participant.profile.freshLoot === true,
                )
            ) {
                firstRoomDropped = true;
                put(lootKey(1, STRIDE - 1), grade, point, tick);
            }
        },
        boss(depth, point, tick) {
            put(lootKey(depth, STRIDE - 1), Math.min(4, grade + 1), point, tick);
        },
        collect(players, tick) {
            if (!drops.length) return;
            for (let i = 0; i < drops.length;) {
                const drop = drops[i];
                if (drop.appearAt > tick) {
                    i++;
                    continue;
                }
                let winner = null;
                let best = PICKUP_RADIUS ** 2;
                for (const body of players) {
                    if (body.offline || body.hp <= 0 || body.emergenceKind) continue;
                    const p = body.root.position;
                    const distance = (p.x - drop.x) ** 2 + (p.z - drop.z) ** 2;
                    if (
                        distance < best ||
                        (distance === best && (!winner || body.id < winner.id))
                    ) {
                        best = distance;
                        winner = body;
                    }
                }
                if (!winner) {
                    i++;
                    continue;
                }
                claims.push({
                    key: drop.key,
                    rarity: drop.rarity,
                    rollSeed: drop.rollSeed,
                    owner: winner.id,
                });
                drops.splice(i, 1);
                revision++;
            }
        },
        nextRoom() {
            drops.length = 0;
            revision++;
        },
        reset(nextSeed) {
            seed = nextSeed;
            drops = [];
            claims = [];
            firstRoom = [];
            firstRoomDropped = false;
            revision++;
        },
        snapshot() {
            if (snapshotRevision !== revision) {
                savedSnapshot = {
                    seed,
                    drops: drops.map((drop) => ({ ...drop })),
                    claims: claims.map((claim) => ({ ...claim })),
                    firstRoom: firstRoom.slice(),
                    firstRoomDropped,
                };
                snapshotRevision = revision;
            }
            return savedSnapshot;
        },
        restore(data) {
            const validUInt = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff;
            const validLoot = (x) =>
                x &&
                validUInt(x.key) &&
                x.key < 224 &&
                validUInt(x.rollSeed) &&
                Number.isInteger(x.rarity) &&
                x.rarity >= 0 &&
                x.rarity <= 4;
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
            seed = data.seed;
            drops = data.drops.map((drop) => ({ ...drop }));
            claims = data.claims.map((claim) => ({ ...claim }));
            firstRoom = data.firstRoom.slice();
            firstRoomDropped = data.firstRoomDropped;
            revision++;
        },
    };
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
