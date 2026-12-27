import { ObjectPool } from '../vendor/gamekit/object-pool.js';

class RaidDebris {
    #pool;
    #capacity;
    #objects;
    #batch;
    #transform;
    #isReplaying;
    constructor(THREE, scene, boxGeo, isReplaying) {
        const { debrisPool, DEBRIS_CAPACITY, debrisObjects, debrisBatch, debrisTransform } =
            RaidDebris.createDebrisBatch(THREE, scene, boxGeo);
        this.#pool = debrisPool;
        this.#capacity = DEBRIS_CAPACITY;
        this.#objects = debrisObjects;
        this.#batch = debrisBatch;
        this.#transform = debrisTransform;
        this.#isReplaying = isReplaying;
    }
    get debrisBatch() {
        return this.#batch;
    }
    static createDebrisBatch(THREE, scene, boxGeo) {
        const debrisPool = [];
        const DEBRIS_CAPACITY = 170;
        const debrisObjects = new ObjectPool(
            () => ({
                pos: new THREE.Vector3(),
                vel: new THREE.Vector3(),
                rotation: new THREE.Vector3(),
                spin: new THREE.Vector3(),
                color: new THREE.Color(),
                size: 0,
                life: 0,
            }),
            null,
            DEBRIS_CAPACITY,
        );
        const debrisBatch = new THREE.InstancedMesh(
            boxGeo,
            new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.58, metalness: 0.08 }),
            DEBRIS_CAPACITY,
        );
        const debrisTransform = new THREE.Object3D();
        debrisBatch.castShadow = true;
        debrisBatch.receiveShadow = false;
        debrisBatch.frustumCulled = false;
        // Allocate and warm the instance-color variant before play.
        for (let i = 0; i < DEBRIS_CAPACITY; i++)
            debrisBatch.setColorAt(i, new THREE.Color(0xffffff));
        debrisTransform.scale.setScalar(0);
        debrisTransform.updateMatrix();
        debrisBatch.setMatrixAt(0, debrisTransform.matrix);
        debrisBatch.count = 1;
        scene.add(debrisBatch);
        return { debrisPool, DEBRIS_CAPACITY, debrisObjects, debrisBatch, debrisTransform };
    }

    spawnDebris(pos, color, count = 6, force = 8) {
        const debrisPool = this.#pool,
            DEBRIS_CAPACITY = this.#capacity,
            debrisObjects = this.#objects,
            isReplaying = this.#isReplaying;
        if (isReplaying()) return;
        const available = Math.min(count, Math.max(0, DEBRIS_CAPACITY - debrisPool.length));
        for (let i = 0; i < available; i++) {
            const p = debrisObjects.acquire();
            p.size = 0.18 + Math.random() * 0.22;
            p.color.setHex(color);
            p.pos.copy(pos);
            p.pos.y += 0.6;
            p.rotation.set(0, 0, 0);
            const angle = Math.random() * Math.PI * 2,
                speed = (0.3 + Math.random() * 0.7) * force;
            p.vel.set(Math.cos(angle) * speed, 4 + Math.random() * force, Math.sin(angle) * speed);
            p.spin.set(
                (Math.random() - 0.5) * 15,
                (Math.random() - 0.5) * 15,
                (Math.random() - 0.5) * 15,
            );
            p.life = 0.7 + Math.random() * 0.4;
            debrisPool.push(p);
        }
    }
    #syncDebrisBatch() {
        const debrisPool = this.#pool,
            debrisTransform = this.#transform,
            debrisBatch = this.#batch;
        for (let i = 0; i < debrisPool.length; i++) {
            const p = debrisPool[i];
            debrisTransform.position.copy(p.pos);
            debrisTransform.rotation.set(p.rotation.x, p.rotation.y, p.rotation.z);
            debrisTransform.scale.setScalar(p.size);
            debrisTransform.updateMatrix();
            debrisBatch.setMatrixAt(i, debrisTransform.matrix);
            debrisBatch.setColorAt(i, p.color);
        }
        debrisBatch.count = debrisPool.length;
        if (!debrisBatch.count) return;
        debrisBatch.instanceMatrix.needsUpdate = true;
        debrisBatch.instanceColor.needsUpdate = true;
    }

    advance(dt) {
        const debrisPool = this.#pool,
            debrisObjects = this.#objects;
        for (let i = debrisPool.length - 1; i >= 0; i--) {
            const p = debrisPool[i];
            p.life -= dt;
            p.vel.y -= 25 * dt;
            p.pos.addScaledVector(p.vel, dt);
            p.rotation.addScaledVector(p.spin, dt);
            if (p.pos.y < 0.14) {
                p.pos.y = 0.14;
                p.vel.y *= -0.45;
                p.vel.x *= 0.68;
                p.vel.z *= 0.68;
            }
            if (p.life <= 0) {
                debrisPool.splice(i, 1);
                debrisObjects.release(p);
            }
        }
        this.#syncDebrisBatch();
    }
    clear() {
        for (const debris of this.#pool.splice(0)) this.#objects.release(debris);
        this.#syncDebrisBatch();
    }
}

class RaidImpactGround {
    #scene;
    #effects;
    #cue;
    #isReplaying;
    #shockwaves = [];
    constructor(scene, effects, cue, isReplaying) {
        this.#scene = scene;
        this.#effects = effects;
        this.#cue = cue;
        this.#isReplaying = isReplaying;
    }
    spawnShockwaveRing(pos, maxRadius = 6.5, color = 0x38bdf8) {
        const scene = this.#scene,
            effects = this.#effects,
            shockwaves = this.#shockwaves,
            isReplaying = this.#isReplaying;
        if (isReplaying()) return;
        const ring = effects.makeGround('shockwave', color, 0.9);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(pos.x, 0.08, pos.z);
        scene.add(ring);
        shockwaves.push({ mesh: ring, age: 0, maxAge: 0.42, maxRadius });
    }

    // The impact flash covers the exact damaging disk at the hit tick; the
    // expanding ring is secondary feedback, not a second damage event.
    spawnBossImpact(point, radius, color) {
        const scene = this.#scene,
            effects = this.#effects,
            shockwaves = this.#shockwaves,
            isReplaying = this.#isReplaying,
            cue = this.#cue;
        cue('slam');
        if (isReplaying()) return;
        const disk = effects.makeGround('bossDisk', color, 0.26);
        disk.rotation.x = -Math.PI / 2;
        disk.position.set(point.x, 0.09, point.z);
        disk.scale.set(radius, radius, 1);
        scene.add(disk);
        shockwaves.push({ mesh: disk, age: 0, maxAge: 0.2, maxRadius: radius, kind: 'bossDisk' });
        const ring = effects.makeGround('bossRing', color, 0.9);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(point.x, 0.11, point.z);
        ring.scale.set(radius * 0.12, radius * 0.12, 1);
        scene.add(ring);
        shockwaves.push({ mesh: ring, age: 0, maxAge: 0.42, maxRadius: radius, kind: 'bossRing' });
    }

    advance(dt) {
        const shockwaves = this.#shockwaves,
            effects = this.#effects;
        for (let i = shockwaves.length - 1; i >= 0; i--) {
            const sw = shockwaves[i];
            sw.age += dt;
            const t = sw.age / sw.maxAge;
            if (sw.kind === 'bossDisk') {
                sw.mesh.material.opacity = (1 - t) * 0.26;
            } else if (sw.kind === 'bossRing') {
                const s = sw.maxRadius * (0.12 + 0.88 * Math.min(1, t));
                sw.mesh.scale.set(s, s, 1);
                sw.mesh.material.opacity = (1 - t) * 0.9;
            } else {
                const s = 1 + t * sw.maxRadius;
                sw.mesh.scale.set(s, s, 1);
                sw.mesh.material.opacity = (1 - t) * 0.85;
            }
            if (sw.age >= sw.maxAge) {
                effects.removeGround(sw.mesh);
                shockwaves.splice(i, 1);
            }
        }
    }
    clear() {
        for (const effect of this.#shockwaves.splice(0)) this.#effects.removeGround(effect.mesh);
    }
}

class RaidMeshFlashes {
    #isReplaying;
    #flashIntensity;
    #flashing = new Set();
    constructor(isReplaying, flashIntensity) {
        this.#isReplaying = isReplaying;
        this.#flashIntensity = flashIntensity;
    }
    get flashing() {
        return this.#flashing;
    }
    flashMesh(mesh, duration = 0.08) {
        const isReplaying = this.#isReplaying,
            flashIntensity = this.#flashIntensity,
            flashing = this.#flashing;
        if (isReplaying()) return;
        if (!mesh || !mesh.material) return;
        if (mesh.userData.origEmissive === undefined) {
            mesh.userData.origEmissive = mesh.material.emissive.getHex();
            mesh.userData.origEmissiveInt = mesh.material.emissiveIntensity;
        }
        mesh.material.emissive.setHex(0xffffff);
        mesh.material.emissiveIntensity = flashIntensity;
        mesh.userData.flashTimer = duration;
        flashing.add(mesh);
    }

    advance(dt) {
        const flashing = this.#flashing;
        for (const mesh of flashing) {
            mesh.userData.flashTimer -= dt;
            if (mesh.userData.flashTimer <= 0) {
                mesh.material.emissive.setHex(mesh.userData.origEmissive);
                mesh.material.emissiveIntensity = mesh.userData.origEmissiveInt;
                flashing.delete(mesh);
            }
        }
    }
    clear() {
        const flashing = this.#flashing;
        for (const mesh of flashing) {
            mesh.userData.flashTimer = 0;
            mesh.material.emissive.setHex(mesh.userData.origEmissive);
            mesh.material.emissiveIntensity = mesh.userData.origEmissiveInt;
        }
        flashing.clear();
    }
}

export class RaidHitEffects {
    #debris;
    #ground;
    #flashes;
    #isReplaying;
    constructor(THREE, { scene, boxGeo, effects, cue, isReplaying, flashIntensity }) {
        this.#debris = new RaidDebris(THREE, scene, boxGeo, isReplaying);
        this.#ground = new RaidImpactGround(scene, effects, cue, isReplaying);
        this.#flashes = new RaidMeshFlashes(isReplaying, flashIntensity);
        this.#isReplaying = isReplaying;
    }
    get debrisBatch() {
        return this.#debris.debrisBatch;
    }
    get flashing() {
        return this.#flashes.flashing;
    }
    spawnDebris(...args) {
        return this.#debris.spawnDebris(...args);
    }
    spawnShockwaveRing(...args) {
        return this.#ground.spawnShockwaveRing(...args);
    }
    spawnBossImpact(...args) {
        return this.#ground.spawnBossImpact(...args);
    }
    flashMesh(...args) {
        return this.#flashes.flashMesh(...args);
    }
    advance(dt) {
        if (this.#isReplaying()) return;
        this.#debris.advance(dt);
        this.#ground.advance(dt);
        this.#flashes.advance(dt);
    }
    clearGround() {
        this.#ground.clear();
    }
    clearDebris() {
        this.#debris.clear();
    }
    clearFlashes() {
        this.#flashes.clear();
    }
}
export class RaidScreenEffects {
    #hurtFlash = 0;
    #screenShake = 0;
    #camera;
    #isReplaying;
    #isReduced;
    constructor(camera, isReplaying, isReduced) {
        this.#camera = camera;
        this.#isReplaying = isReplaying;
        this.#isReduced = isReduced;
    }
    triggerShake(val) {
        if (this.#isReplaying() || this.#isReduced()) return;
        this.#screenShake = Math.min(1.4, Math.max(this.#screenShake, val));
    }
    get hurtFlash() {
        return this.#hurtFlash;
    }
    set hurtFlash(value) {
        this.#hurtFlash = value;
    }
    decayHurt(dt) {
        this.#hurtFlash = Math.max(0, this.#hurtFlash - dt * 3.5);
        document.getElementById('hurt-overlay').style.opacity = this.#hurtFlash;
    }
    applyShake(dt) {
        if (this.#screenShake > 0) {
            this.#camera.position.x += (Math.random() - 0.5) * this.#screenShake * 0.32;
            this.#camera.position.y += (Math.random() - 0.5) * this.#screenShake * 0.32;
            this.#screenShake = Math.max(0, this.#screenShake - dt * 4);
        }
    }
    clear() {
        this.#hurtFlash = this.#screenShake = 0;
    }
}
export function createRaidHitEffects(...args) {
    return new RaidHitEffects(...args);
}
export function createRaidScreenEffects(...args) {
    return new RaidScreenEffects(...args);
}
