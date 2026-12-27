import { ROOM_EDGE } from './route.js';
import { ROSTER } from './mob-rules.js';
import { DungeonSnapshotSchema } from '../encounter-save.js';

// A live projectile owns the exact checkpoint fields and mesh position.
export class DungeonBolt {
    #x;
    #z;
    #age;
    #damage;
    constructor(mesh, position, x, z, age, damage) {
        this.mesh = mesh;
        mesh.position.fromArray(position);
        this.#x = x;
        this.#z = z;
        this.#age = age;
        this.#damage = damage;
    }
    get age() {
        return this.#age;
    }
    get damage() {
        return this.#damage;
    }
    get x() {
        return this.#x;
    }
    get z() {
        return this.#z;
    }
    advance(dt) {
        this.#age += dt;
        const p = this.mesh.position;
        p.x += this.#x * ROSTER.mushroom.boltSpeed * dt;
        p.z += this.#z * ROSTER.mushroom.boltSpeed * dt;
    }
    get expired() {
        const p = this.mesh.position;
        return this.#age > 1.65 || Math.max(Math.abs(p.x), Math.abs(p.z)) > ROOM_EDGE;
    }
    snapshot() {
        return {
            position: this.mesh.position.toArray(),
            x: this.#x,
            z: this.#z,
            age: this.#age,
            damage: this.#damage,
        };
    }
    restore(saved) {
        DungeonSnapshotSchema.validateDungeonBolt(saved);
        this.mesh.position.fromArray(saved.position);
        this.#x = saved.x;
        this.#z = saved.z;
        this.#age = saved.age;
        this.#damage = saved.damage;
    }
}
