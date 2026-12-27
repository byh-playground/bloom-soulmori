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

export class RaidPopulation {
    #player;
    #localId = 'local';
    #ports;
    units = [];
    players = new Map();
    connect(ports) {
        this.#ports = ports;
    }
    detachUnitsForCheckpoint() {
        return new Map(this.units.splice(0).map((unit) => [unit.id, unit]));
    }
    get player() {
        return this.#player;
    }
    get localPlayerId() {
        return this.#localId;
    }
    writeLocalId = (id) => {
        this.#localId = id;
    };
    replacePlayer = (body) => {
        this.#player = body;
    };
    spawnUserSoulAtPlayer = (owner, deathPos, direction) => {
        const { createArcher, beginEmergence, spawnSoulBurst } = this.#ports;
        const units = this.units;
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
    };
    joinPlayer = (id, profile, x, z, nickname = '') => {
        const { createArcher, clock } = this.#ports;
        const { units, players, localPlayerId } = this;
        if (typeof id !== 'string' || !id || players.has(id)) {
            throw Error('잘못된 레이드 참가자');
        }
        const participant = new RaidParticipant(profile);
        const body = createArcher({
            isPlayer: true,
            mode: id === localPlayerId ? 'predicted' : 'interpolated',
            id: clock.simTick === 0 && players.size === 0 ? 0 : clock.issueUnitId(),
            x,
            z,
            participant,
        });
        body.nickname = nickname;
        players.set(id, body);
        units.push(body);
        return body;
    };

    placeholder = () => {
        const { createArcher, launchProfile } = this.#ports;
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
    };

    setLocalBody = (body) => {
        const { clearEntity } = this.#ports;
        const player = this.#player;
        if (player.id === -1 && player !== body) {
            clearEntity(player);
        }
        this.#player = body;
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
