import { ObjectPool } from '../vendor/gamekit/object-pool.js';

function createDebrisBatch(THREE, scene, boxGeo) {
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
    for (let i = 0; i < DEBRIS_CAPACITY; i++) debrisBatch.setColorAt(i, new THREE.Color(0xffffff));
    debrisTransform.scale.setScalar(0);
    debrisTransform.updateMatrix();
    debrisBatch.setMatrixAt(0, debrisTransform.matrix);
    debrisBatch.count = 1;
    scene.add(debrisBatch);
    return { debrisPool, DEBRIS_CAPACITY, debrisObjects, debrisBatch, debrisTransform };
}

function createDebrisEffects(THREE, scene, boxGeo, isReplaying) {
    const { debrisPool, DEBRIS_CAPACITY, debrisObjects, debrisBatch, debrisTransform } =
        createDebrisBatch(THREE, scene, boxGeo);
    function spawnDebris(pos, color, count = 6, force = 8) {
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
    function syncDebrisBatch() {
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

    function advance(dt) {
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
        syncDebrisBatch();
    }
    function clear() {
        for (const debris of debrisPool.splice(0)) debrisObjects.release(debris);
        syncDebrisBatch();
    }
    return { debrisBatch, spawnDebris, advance, clear };
}

function createImpactGround(scene, effects, cue, isReplaying) {
    const shockwaves = [];
    function spawnShockwaveRing(pos, maxRadius = 6.5, color = 0x38bdf8) {
        if (isReplaying()) return;
        const ring = effects.makeGround('shockwave', color, 0.9);
        ring.rotation.x = -Math.PI / 2;
        ring.position.set(pos.x, 0.08, pos.z);
        scene.add(ring);
        shockwaves.push({ mesh: ring, age: 0, maxAge: 0.42, maxRadius });
    }

    // The impact flash covers the exact damaging disk at the hit tick; the
    // expanding ring is secondary feedback, not a second damage event.
    function spawnBossImpact(point, radius, color) {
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

    function advance(dt) {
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
    function clear() {
        for (const effect of shockwaves.splice(0)) effects.removeGround(effect.mesh);
    }
    return { spawnShockwaveRing, spawnBossImpact, advance, clear };
}

function createMeshFlashes(isReplaying, flashIntensity) {
    const flashing = new Set();
    function flashMesh(mesh, duration = 0.08) {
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

    function advance(dt) {
        for (const mesh of flashing) {
            mesh.userData.flashTimer -= dt;
            if (mesh.userData.flashTimer <= 0) {
                mesh.material.emissive.setHex(mesh.userData.origEmissive);
                mesh.material.emissiveIntensity = mesh.userData.origEmissiveInt;
                flashing.delete(mesh);
            }
        }
    }
    function clear() {
        for (const mesh of flashing) {
            mesh.userData.flashTimer = 0;
            mesh.material.emissive.setHex(mesh.userData.origEmissive);
            mesh.material.emissiveIntensity = mesh.userData.origEmissiveInt;
        }
        flashing.clear();
    }
    return { flashing, flashMesh, advance, clear };
}

export function createRaidHitEffects(
    THREE,
    { scene, boxGeo, effects, cue, isReplaying, flashIntensity },
) {
    const debris = createDebrisEffects(THREE, scene, boxGeo, isReplaying);
    const ground = createImpactGround(scene, effects, cue, isReplaying);
    const flashes = createMeshFlashes(isReplaying, flashIntensity);
    return {
        debrisBatch: debris.debrisBatch,
        spawnDebris: debris.spawnDebris,
        spawnShockwaveRing: ground.spawnShockwaveRing,
        spawnBossImpact: ground.spawnBossImpact,
        flashMesh: flashes.flashMesh,
        flashing: flashes.flashing,
        advance(dt) {
            if (isReplaying()) return;
            debris.advance(dt);
            ground.advance(dt);
            flashes.advance(dt);
        },
        clearGround: ground.clear,
        clearDebris: debris.clear,
        clearFlashes: flashes.clear,
    };
}

export function createRaidScreenEffects(camera, isReplaying, isReduced) {
    let hurtFlash = 0;
    let screenShake = 0;
    function triggerShake(val) {
        if (isReplaying() || isReduced()) return;
        screenShake = Math.min(1.4, Math.max(screenShake, val));
    }

    return {
        get hurtFlash() {
            return hurtFlash;
        },
        set hurtFlash(value) {
            hurtFlash = value;
        },
        triggerShake,
        decayHurt(dt) {
            hurtFlash = Math.max(0, hurtFlash - dt * 3.5);
            document.getElementById('hurt-overlay').style.opacity = hurtFlash;
        },
        applyShake(dt) {
            if (screenShake > 0) {
                camera.position.x += (Math.random() - 0.5) * screenShake * 0.32;
                camera.position.y += (Math.random() - 0.5) * screenShake * 0.32;
                screenShake = Math.max(0, screenShake - dt * 4);
            }
        },
        clear() {
            hurtFlash = screenShake = 0;
        },
    };
}
