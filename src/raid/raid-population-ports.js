import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { RaidParticipant } from './simulation/participant.js';
import { createRaidEmotes } from '../ui/raid-emotes.js';
import * as THREE from '../vendor/three/three.module.js';

export function createSoulBurst({ spawnShockwaveRing, spawnDebris, spawnComicText }) {
    function spawnSoulBurst(pos, label) {
        spawnShockwaveRing(pos, 2.8, 0xc4b5fd);
        spawnDebris(pos, 0xc4b5fd, 12, 6);
        if (label) spawnComicText(pos, label, '#e9d5ff', '19px');
    }

    return spawnSoulBurst;
}
export function isSoulEmerging(u) {
    return u.isUserSoul && u.emergence > 0;
}

export function createArenaConstraint({ clamp, arenaEdge }) {
    function clampArena(p) {
        p.x = clamp(p.x, -arenaEdge, arenaEdge);
        p.z = clamp(p.z, -arenaEdge, arenaEdge);
        return p;
    }

    return clampArena;
}

function createOwnedSoulSpawn({ units, createArcher, beginEmergence, spawnSoulBurst }) {
    function spawnUserSoulAtPlayer(owner, deathPos, direction) {
        const soul = createArcher({
            isUserSoul: true,
            x: deathPos.x,
            z: deathPos.z,
            styleIdx: units.length + 1,
            participant: owner.participant,
            ownerId: owner.id,
        });
        soul.lastMove.copy(direction);
        soul.root.rotation.y = fixedMath.atan2(direction.x, direction.z);
        beginEmergence(soul, 'born', direction);
        units.push(soul);
        spawnSoulBurst(deathPos, null);
        return soul;
    }

    return spawnUserSoulAtPlayer;
}

export function createRaidPopulation({
    clock,
    createArcher,
    beginEmergence,
    spawnSoulBurst,
    launchProfile,
    clearEntity,
}) {
    const units = [];
    const players = new Map();
    let player;
    let localPlayerId = 'local';
    function joinPlayer(id, profile, x, z, nickname = '') {
        if (typeof id !== 'string' || !id || players.has(id)) {
            throw Error('잘못된 레이드 참가자');
        }
        const participant = new RaidParticipant(profile);
        const body = createArcher({
            isPlayer: true,
            mode: id === localPlayerId ? 'predicted' : 'interpolated',
            id: clock.simTick === 0 && players.size === 0 ? 0 : clock.nextUnitId++,
            x,
            z,
            participant,
        });
        body.nickname = nickname;
        players.set(id, body);
        units.push(body);
        return body;
    }

    function placeholder() {
        const body = createArcher({
            isPlayer: true,
            mode: 'predicted',
            id: -1,
            x: 0,
            z: 12,
            participant: new RaidParticipant(launchProfile),
        });
        body.root.visible = false;
        return body;
    }

    function setLocalBody(body) {
        if (player.id === -1 && player !== body) {
            clearEntity(player);
        }
        player = body;
    }

    return {
        units,
        players,
        get player() {
            return player;
        },
        get localPlayerId() {
            return localPlayerId;
        },
        writeLocalId(id) {
            localPlayerId = id;
        },
        replacePlayer(body) {
            player = body;
        },
        spawnUserSoulAtPlayer: createOwnedSoulSpawn({
            units,
            createArcher,
            beginEmergence,
            spawnSoulBurst,
        }),
        joinPlayer,
        placeholder,
        setLocalBody,
    };
}

export function createRaidEmoteLifecycle({
    preview,
    referenceArt,
    readRaidStatus,
    readEmotes,
    writeEmotes,
    players,
    readLocalId,
    online,
    send,
}) {
    function enableEmotes() {
        if (preview || referenceArt || readRaidStatus() !== 'playing') return;
        const emotes = readEmotes();
        if (emotes) {
            emotes.setConnected(true);
            return;
        }
        writeEmotes(
            createRaidEmotes({
                controls: document.getElementById('raid-emotes'),
                players: players,
                localId: readLocalId(),
                send: (bytes) => readRaidStatus() === 'playing' && (!online || send(bytes)),
                point: new THREE.Vector3(),
            }),
        );
    }

    function destroyEmotes() {
        readEmotes()?.destroy();
        writeEmotes(null);
    }

    return { enableEmotes, destroyEmotes };
}
