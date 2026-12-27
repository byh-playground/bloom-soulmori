import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import * as THREE from '../vendor/three/three.module.js';

export class RaidArcherControls {
    #ports;
    #inputDirection = new THREE.Vector3();
    constructor(ports) {
        this.#ports = ports;
    }
    getInputDirection(u, axes = null) {
        const x = axes ? (axes[0] - 128) / 127 : u.participant.moveX;
        const y = axes ? (axes[1] - 128) / 127 : u.participant.moveY;
        const strength = Math.min(1, fixedMath.hypot(x, y));
        const d = this.#inputDirection.set(x + y, 0, y - x);
        if (d.lengthSq() > 0) d.normalize().multiplyScalar(strength);
        return d;
    }

    canStartDash(u) {
        return (
            this.#ports.readRaidStatus() === 'playing' &&
            u.dashCharges > 0 &&
            u.dashRemaining <= 0 &&
            !u.airborne &&
            u.landing <= 0 &&
            u.hp > 0 &&
            !this.#ports.isSoulEmerging(u)
        );
    }

    startDash(u, requestedDir = null) {
        if (!this.canStartDash(u)) return false;
        u.startDash(requestedDir);
        if (u.isPlayer) {
            if (u === this.#ports.readPlayer()) {
                this.#ports.cue('dash');
                this.#ports.triggerShake(0.12);
            }
            this.#ports.spawnDebris(u.root.position, 0xbae6fd, 5, 4);
        }
        return true;
    }
}
