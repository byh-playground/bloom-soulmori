// One box batch for the entire volley. All motion comes from the action clock,
// including the trail, so a restored tick needs no history or particle reset.
class VolleyFacets {
    static paintFacets(box, water, accent) {
        // Stepped facets leave a bright central band and a squared glint.
        const rim = water ? 0x1177dc : 0xea570a;
        box(0, 0, 0, 1.53, 1.53, 1.53, rim);
        box(0, 0, 0, 1.97, 1.12, 1.17, accent, 1.35);
        box(0, 0, 0, 1.18, 1.9, 1.19, water ? 0x26b7ff : 0xff9514);
        box(0, 0, 0, 1.12, 1.16, 1.99, accent, 1.35);
        box(-0.28, 0.4, 0.95, 0.45, 0.35, 0.2, 0xfffcec, 2);
        box(0.44, 0.9, -0.25, 0.33, 0.23, 0.33, 0xfffcec, 1.7);
    }
    static paintStone(box, accent) {
        box(0, 0, 0, 1.72, 1.52, 1.71, 0x544563);
        box(0, 0, 0, 1.38, 1.91, 1.5, 0x786981);
        box(0, 0, 0, 1.99, 1.16, 1.18, 0x93889b);
        box(0, 0, 0, 1.18, 1.26, 1.93, 0x786981);
        box(-0.09, 0.91, 0, 1.33, 0.38, 1.43, accent, 1.3);
        box(-0.54, 0.58, 0.79, 0.45, 0.65, 0.35, accent);
        box(0.73, 0.59, 0.13, 0.38, 0.68, 0.47, accent);
        box(0, -0.73, -0.32, 1.22, 0.38, 1.24, accent);
        // The coloured vein stays legible as the cap turns away.
        box(0, 0.21, 0, 2.04, 0.3, 1.45, accent, 1.2);
        box(0, 0.07, 0, 1.28, 0.28, 1.98, accent, 1.2);
    }

    static paintThrowTrail(pivot, box, start, dx, dz, y0, arc, u, size, accent) {
        pivot.matrix.identity();
        for (let j = 1; j <= 4; j++) {
            const p = u - j * 0.047;
            if (p < 0) break;
            const scale = (0.77 - j * 0.13) * size;
            box(
                start.x + p * dx,
                y0 * (1 - p) + arc * 4 * p * (1 - p) + 0.15 * p,
                start.z + p * dz,
                scale,
                scale,
                scale,
                j === 1 ? 0xfff6d0 : accent,
                1.42,
            );
        }
    }
}
class VolleyThrownShot {
    #style;
    #pivot;
    #box;
    constructor(form, pivot, box) {
        const water = form === 'toad';
        const amber = form === 'bear';
        const boar = form === 'boar';
        const twins = form === 'twins';
        const launchHeight = amber ? 4.15 : water ? 2.85 : 3.45;
        const normalArc = water ? 4.7 : 6.25;
        const normalAccent = water ? 0x63eaff : boar ? 0xb8db29 : 0xffbe25;
        const normalSize = water ? 0.77 : 1;
        this.#pivot = pivot;
        this.#box = box;
        this.#style = {
            water,
            amber,
            boar,
            twins,
            launchHeight,
            normalArc,
            normalAccent,
            normalSize,
        };
    }
    draw(shot, i, u, reduced) {
        const { water, amber, boar, twins, launchHeight, normalArc, normalAccent, normalSize } =
            this.#style;
        const pivot = this.#pivot,
            box = this.#box;
        const start = shot.start;
        const dx = shot.point.x - start.x;
        const dz = shot.point.z - start.z;
        const bounce = boar && shot.launch > 0;
        const y0 = bounce ? 0.18 : launchHeight;
        const arc = bounce ? 3.25 : normalArc;
        const accent = twins && i === 1 ? 0x20f8f4 : normalAccent;
        const size = bounce ? 0.86 : normalSize;
        pivot.position.set(
            start.x + u * dx,
            y0 * (1 - u) + arc * 4 * u * (1 - u) + 0.15 * u,
            start.z + u * dz,
        );
        const roll = reduced ? 0 : u * Math.PI;
        pivot.rotation.set(0.32 + roll, 0.42 + roll * 1.5, 0.3 + (i % 2 ? roll : -roll));
        pivot.scale.setScalar(size);
        pivot.updateMatrix();
        if (water || amber) VolleyFacets.paintFacets(box, water, accent);
        else VolleyFacets.paintStone(box, accent);
        if (reduced) return;
        VolleyFacets.paintThrowTrail(pivot, box, start, dx, dz, y0, arc, u, size, accent);
    }
}
class VolleyLightning {
    #up;
    #direction;
    #tint;
    #bends;
    #pivot;
    #box;
    constructor(THREE, form, pivot, box) {
        const up = new THREE.Vector3(0, 1, 0);
        const direction = new THREE.Vector3();
        const tint = form === 'storm' ? 0xb286ff : 0x49ccff;
        // Zigzags lie in the camera-facing vertical plane. The tip descends to
        // the actual strike point, never wandering into a neighbouring warning.
        const bends = [0, 0.72, -0.48, 0.22, -0.83, 0.43, 0];
        this.#up = up;
        this.#direction = direction;
        this.#tint = tint;
        this.#bends = bends;
        this.#pivot = pivot;
        this.#box = box;
    }
    draw({ point }, i, u, reduced) {
        const up = this.#up,
            direction = this.#direction,
            tint = this.#tint,
            bends = this.#bends,
            pivot = this.#pivot,
            box = this.#box;
        const sign = i % 2 ? -1 : 1;
        const segments = bends.length - 1;
        const reach = (0.09 + 0.91 * u) * segments;
        let tipX = 0,
            tipY = 0;
        for (let j = 0; j < reach; j++) {
            const part = Math.min(1, reach - j);
            const x = sign * bends[j];
            const dx = sign * (bends[j + 1] - bends[j]) * part;
            const y = 14 - 2.3 * j;
            const dy = -2.3 * part;
            tipX = x + dx;
            tipY = y + dy;
            direction.set(dx, dy, -dx);
            const length = direction.length();
            pivot.quaternion.setFromUnitVectors(up, direction.normalize());
            pivot.position.set(point.x + x + dx / 2, y + dy / 2, point.z - x - dx / 2);
            pivot.updateMatrix();
            // Move the white filament toward the camera, clear of its blue casing.
            box(0, 0, 0, 0.61, length + 0.17, 0.61, tint, 1.58);
            pivot.position.x += 0.29;
            pivot.position.z += 0.29;
            pivot.updateMatrix();
            box(0, 0, 0, 0.27, length + 0.08, 0.27, 0xf8ffff, 2.1);
        }
        pivot.position.set(point.x + tipX, tipY, point.z - tipX);
        pivot.rotation.set(0.25, reduced ? 0 : u * 4, 0.68);
        pivot.updateMatrix();
        box(0, 0, 0, 0.92, 0.92, 0.92, 0xe3ffff, 2.3);
    }
}

export class VolleyVisuals {
    #paint;
    #mesh;
    #pivot;
    #tile;
    #shot;
    static createVolleyMesh(THREE, scene, paint) {
        const geometry = new THREE.BoxGeometry();
        const normal = geometry.attributes.normal;
        const shading = new THREE.BufferAttribute(new Float32Array(normal.count * 3), 3);
        for (let i = 0; i < normal.count; i++) {
            const shade = 0.78 + normal.getY(i) * 0.22 + normal.getZ(i) * 0.1;
            shading.setXYZ(i, shade, shade, shade);
        }
        geometry.setAttribute('color', shading);
        // Up to five concurrent shots, each with at most 16 boxes.
        const mesh = new THREE.InstancedMesh(
            geometry,
            new THREE.MeshBasicMaterial({ vertexColors: true }),
            5 * 16,
        );
        mesh.name = 'Raid volley';
        mesh.frustumCulled = false;
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

        mesh.setColorAt(0, paint);
        mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
        mesh.count = 0;
        mesh.visible = false;
        scene.add(mesh);

        return mesh;
    }

    constructor(THREE, scene, form) {
        const paint = new THREE.Color();
        const mesh = VolleyVisuals.createVolleyMesh(THREE, scene, paint);
        const pivot = new THREE.Object3D();
        const tile = new THREE.Matrix4();
        this.#paint = paint;
        this.#mesh = mesh;
        this.#pivot = pivot;
        this.#tile = tile;
        const sky = form === 'wyvern' || form === 'storm';
        const box = this.#box.bind(this);
        this.#shot = sky
            ? new VolleyLightning(THREE, form, pivot, box)
            : new VolleyThrownShot(form, pivot, box);
    }
    #box(x, y, z, w, h, d, color, light = 1) {
        const tile = this.#tile,
            pivot = this.#pivot,
            mesh = this.#mesh,
            paint = this.#paint;
        tile.makeScale(w, h, d);
        tile.setPosition(x, y, z);
        tile.premultiply(pivot.matrix);
        mesh.setMatrixAt(mesh.count, tile);
        mesh.setColorAt(mesh.count++, paint.setHex(color).multiplyScalar(light));
    }

    draw(shots, t, reducedMotion) {
        const mesh = this.#mesh;
        mesh.count = 0;
        for (let i = 0; i < shots.length; i++) {
            const shot = shots[i];
            if (t < shot.launch || t >= shot.impact) continue;
            const u = (t - shot.launch) / (shot.impact - shot.launch);
            this.#shot.draw(shot, i, u, reducedMotion);
        }
        mesh.visible = mesh.count > 0;
        if (mesh.visible) {
            mesh.instanceMatrix.needsUpdate = true;
            mesh.instanceColor.needsUpdate = true;
        }
    }
}
export function createVolleyVisuals(THREE, scene, form) {
    const owner = new VolleyVisuals(THREE, scene, form);
    return owner.draw.bind(owner);
}
