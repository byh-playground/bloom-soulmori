import { RaidEmotes } from '../ui/raid-emotes.js';
import * as THREE from '../vendor/three/three.module.js';

export class RaidEmoteLifecycle {
    #ports;
    #current = null;
    constructor(ports) {
        this.#ports = ports;
    }
    get current() {
        return this.#current;
    }
    enableEmotes() {
        const { preview, referenceArt, readRaidStatus, players, readLocalId, online, send } =
            this.#ports;
        if (preview || referenceArt || readRaidStatus() !== 'playing') return;
        if (this.#current) {
            this.#current.setConnected(true);
            return;
        }
        this.#current = new RaidEmotes({
            controls: document.getElementById('raid-emotes'),
            players,
            localId: readLocalId(),
            send: (bytes) => readRaidStatus() === 'playing' && (!online || send(bytes)),
            point: new THREE.Vector3(),
        });
    }
    destroyEmotes() {
        this.#current?.destroy();
        this.#current = null;
    }
}
