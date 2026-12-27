import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { RAID_NETWORK_SETTINGS } from './network-settings.js';

const clamp = (u) => Math.min(1, Math.max(0, u));
function smooth(value) {
    const u = clamp(value);
    return u * u * (3 - 2 * u);
}
const { sin, cos, PI } = Math;
const ink = 0x10243b;
const aqua = 0x5cfff2;
const sun = 0xffbc38;
const white = 0xfffcec;

function prepareSoulBatch(THREE, scene) {
    // 5 trails × 16 boxes + 3 core boxes + 51 burst boxes. The 38-box
    // winged form replaces the trails before its first visible frame.
    const capacity = RAID_NETWORK_SETTINGS.capacity * 134;
    const geometry = new THREE.BoxGeometry();
    const tint = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
    tint.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute('color', tint);
    const mesh = new THREE.InstancedMesh(
        geometry,
        new THREE.MeshBasicMaterial({
            vertexColors: true,
            transparent: true,
            depthWrite: false,
            fog: false,
        }),
        capacity,
    );
    mesh.name = 'Soul return';
    mesh.count = 0;
    mesh.visible = false;
    mesh.frustumCulled = false;
    mesh.renderOrder = 6;
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(mesh);

    return { mesh, tint, capacity };
}
function createSoulBatch(THREE, scene) {
    const { mesh, tint, capacity } = prepareSoulBatch(THREE, scene);
    const color = new THREE.Color();
    const part = new THREE.Matrix4();
    let opacity = 1;

    function stamp(rgb, alpha = 1, intensity = 1) {
        if (mesh.count >= capacity || alpha * opacity < 0.005) return;
        const i = mesh.count++;
        mesh.setMatrixAt(i, part);
        color.setHex(rgb).multiplyScalar(intensity);
        tint.setXYZW(i, color.r, color.g, color.b, alpha * opacity);
    }
    function box(x, y, z, w, h, d, rgb, alpha = 1, light = 1, frame = null) {
        part.makeScale(w, h, d).setPosition(x, y, z);
        if (frame) part.premultiply(frame);
        stamp(rgb, alpha, light);
    }
    function mote(x, y, z, r, rgb) {
        box(x, y, z, 2 * r, 2 * r, 2 * r, rgb, 0.16, 1.7);
        box(x, y, z, r, r, r, rgb, 1, 2);
        box(x, y, z, r * 0.54, r * 0.54, r * 0.54, white, 1, 2.8);
    }

    return {
        begin() {
            mesh.count = 0;
        },
        box,
        stamp,
        mote,
        part,
        setOpacity(value) {
            opacity = value;
        },
        end() {
            mesh.visible = mesh.count > 0;
            if (!mesh.visible) return;
            for (const attribute of [mesh.instanceMatrix, tint]) {
                attribute.clearUpdateRanges();
                attribute.addUpdateRange(0, mesh.count * attribute.itemSize);
                attribute.needsUpdate = true;
            }
        },
    };
}

function createReturnTrails(THREE, { part, stamp, box, mote }) {
    const a = new THREE.Vector3();
    const b = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const size = new THREE.Vector3();
    // A narrow, banked arc from each captured archer or wisp. Different
    // bearings keep the arcs distinct even if several wisps start together.
    function arc(out, start, end, i, t) {
        const p = t * t * (2 - t);
        const belly = 4 * p * (1 - p);
        const bearing = 2.399963 * i + p * 1.55;
        return out
            .lerpVectors(start, end, p)
            .add(
                size.set(
                    sin(bearing) * belly * 3.4,
                    (1 - p) * 0.6 + p * 1.1 + belly * (3.5 + i * 0.55),
                    cos(bearing) * belly * 3.4,
                ),
            );
    }
    return function trail(start, end, i, ms) {
        const t = (ms - 200 - i * 40) / 840;
        if (t < 0 || t >= 1) return;
        const hue = i % 2 ? 0x70eaff : 0xb9a3ff;
        const radius = (0.48 + 0.1 * sin(PI * t)) * smooth((1 - t) / 0.08);
        const spacing = 0.026 * clamp((1 - t) / 0.2);
        arc(a, start, end, i, t);
        for (let j = 1; j <= 11; j++) {
            const u = t - j * spacing;
            if (u < 0) break;
            arc(b, start, end, i, u);
            const w = (1 - j / 12) * radius * 0.73;
            part.identity()
                .lookAt(a, b, up)
                .scale(size.set(w, w, a.distanceTo(b) + w * 0.4));
            part.setPosition((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
            stamp(j <= 3 ? aqua : hue, 1 - j / 13, 1.9);
            if (j === 4 || j === 8) box(b.x, b.y + 0.39, b.z, 0.19, 0.19, 0.19, white, 0.86, 1.9);
            a.copy(b);
        }
        arc(a, start, end, i, t);
        mote(a.x, a.y, a.z, radius * 1.34, hue);
    };
}

function createReturnBurst(THREE, { part, stamp, box }, { pose, front, size }) {
    return function burst(origin, t, rescue) {
        if (t <= 0 || t >= 1) return;
        const fade = 1 - smooth(t);
        const radius = 0.4 + (1 - (1 - t) ** 3) * (rescue ? 4.5 : 3.4);
        for (let j = 0; j < 32; j++) {
            const angle = (j * PI) / 16;
            part.makeRotationY(-angle).scale(size.set(0.29 * fade, 0.17, radius * 0.18));
            part.setPosition(
                origin.x + radius * cos(angle),
                origin.y + 0.15,
                origin.z + radius * sin(angle),
            );
            stamp(j % 4 === 0 ? white : aqua, fade, 2.2);
        }
        for (let j = 0; j < 17; j++) {
            const angle = j * 2.399963;
            const r = radius * (0.42 + (j % 5) * 0.14);
            const y = origin.y + 0.88 + t * (4 + (j % 4)) - 4 * t * t;
            const w = (0.22 + (j % 3) * 0.08) * fade;
            box(
                origin.x + cos(angle) * r,
                y,
                origin.z + sin(angle) * r,
                w,
                w * 1.5,
                w,
                j % 3 === 0 ? sun : white,
                fade,
                2.5,
            );
        }
        const pulse = sin(PI * Math.min(1, t * 2.8));
        if (pulse > 0.01) {
            pose.copy(front).setPosition(origin.x, origin.y + 1, origin.z);
            box(0, 0, 0, 7 * pulse, 0.24, 0.28, white, pulse, 3, pose);
            box(0, 0, 0, 0.24, 5 * pulse, 0.28, white, pulse, 3, pose);
        }
    };
}

function createReturnSpirit({ box }, { pose, front, wing, size }) {
    function tile(x, y, z, w, h, d, rgb, frame = pose) {
        box(x, y, z, w, h, d, rgb, 1, 1, frame);
    }
    return function spirit(origin, y, scale, open, flap) {
        if (scale <= 0.01) return;
        const unit = 0.22 * scale;
        pose.copy(front)
            .scale(size.set(unit, unit, unit))
            .setPosition(origin.x, origin.y + y, origin.z);
        // Independently hinged stepped feathers, behind the rounded spirit.
        for (let side = -1; side <= 1; side += 2) {
            wing.makeRotationZ(side * (flap + (1 - open) * 1.05));
            wing.scale(size.set(side * (0.35 + 0.65 * open), 1, 1));
            wing.setPosition(side * 4, -1, -2).premultiply(pose);
            tile(4.5, 1, 0, 8, 9, 2, ink, wing);
            tile(9, 4, 0, 5, 7, 2, ink, wing);
            tile(7.5, 0, 0, 5, 4, 2, ink, wing);
            tile(4, 1, 1, 7, 7, 2, sun, wing);
            tile(8, 3, 1, 5, 5, 2, sun, wing);
            tile(9, 6, 1, 3, 1, 2, 0xffed95, wing);
            tile(7, 4, 2, 4, 2, 1, white, wing);
            tile(4, 3, 2, 3, 2, 1, white, wing);
            tile(7, 0, 2, 4, 1.5, 1, 0xffef9a, wing);
            tile(3.5, -2, 2, 5, 1, 1, 0xec8528, wing);
        }
        tile(0, 0, 0, 14, 9, 6, ink);
        tile(0, 0, 0, 11, 12, 6, ink);
        tile(0, 0, 0, 7, 14, 5, ink);
        tile(0, -0.5, 1, 12, 8, 6, 0x13babb);
        tile(0, -4, 1, 9, 2, 5, 0x13babb);
        tile(0, -5, 1, 5, 2, 4, 0x13babb);
        tile(0, 1, 2, 12, 6, 6, aqua);
        tile(0, 1, 2, 9, 8, 6, aqua);
        tile(0, 5, 2, 6, 2, 4, 0xdffff8);
        tile(-3.5, 3.5, 5, 2, 2, 1, white);
        tile(-3, 1, 5, 2.25, 2.4, 1, ink);
        tile(3, 1, 5, 2.25, 2.4, 1, ink);
        tile(0, -1.6, 5, 2.5, 1.4, 1, ink);
        tile(0, 9.5, 0, 10, 4, 2, ink);
        tile(0, 9.5, 0, 12, 2, 2, ink);
        tile(0, 9.5, 1, 10, 2.8, 1, sun);
        tile(0, 9.5, 2, 7, 1.1, 1, ink);
        tile(-1, 10.5, 2, 6, 0.85, 1, white);
    };
}

function gatherTraces(origin, sources, ms, { trail, mote, burst }) {
    if (ms < 1200) {
        for (let i = 0; i < Math.min(5, sources.length); i++) trail(sources[i], origin, i, ms);
    }
    if (ms < 1320) {
        const charge = smooth((ms - 180) / 1020) * smooth((1320 - ms) / 120);
        if (charge > 0) mote(origin.x, origin.y + 1.1, origin.z, 1.48 * charge, aqua);
    }
    burst(origin, (ms - 1120) / 530, false);
}

function writeContrail(box, origin, flight) {
    for (let j = 1; j <= 12; j++) {
        const p = flight - j * 0.029;
        if (p < 0) break;
        const r = 0.34 * (1 - j / 13);
        box(
            origin.x + sin(j * 2.4) * 0.74,
            origin.y + 2.5 + p * p * 23,
            origin.z + cos(j * 2.4) * 0.74,
            r,
            r * 1.65,
            r,
            j % 3 ? white : sun,
            1 - j / 13,
            2.2,
        );
    }
}

function ascendSpirit(origin, ms, wipe, end, { box, spirit, setOpacity }) {
    if (ms < 1200) return;
    const spring = clamp((ms - 1200) / 450);
    const lift = 1 - (1 - spring) ** 2 + sin(PI * spring) * 0.37;
    const flight = clamp((ms - 1650) / 950);
    const y = 1 + 1.65 * lift + flight * flight * 23;
    setOpacity(smooth((end - ms) / (wipe ? 210 : 80)));
    if (flight > 0) writeContrail(box, origin, flight);
    spirit(
        origin,
        y,
        lift * (1 - 0.42 * flight),
        smooth(spring * 2.4),
        0.1 + 0.25 * sin(spring * 2 * PI + flight * 4 * PI),
    );
    setOpacity(1);
}

function createSoulChoreography(paint) {
    const { spirit, burst, setOpacity } = paint;
    return function draw(origin, sources, ms, mode, reduced) {
        const rescue = mode === 'rescue',
            wipe = mode === 'wipe';
        const end = rescue ? 650 : wipe ? 2600 : 1650;
        if (ms < 0 || ms >= end) return;
        if (reduced) {
            setOpacity(smooth(ms / 180) * smooth((end - ms) / 200));
            spirit(origin, 2.55, 0.92, 1, 0.07);
            setOpacity(1);
            return;
        }
        if (rescue) {
            const t = smooth(ms / 460);
            spirit(origin, 2.65 - 1.75 * t, 1 - t * t, 1 - t, 0.08);
            burst(origin, (ms - 230) / 420, true);
            return;
        }
        gatherTraces(origin, sources, ms, paint);
        ascendSpirit(origin, ms, wipe, end, paint);
    };
}

// All bodies share one box batch; every trajectory is evaluated from the presentation clock.
export function createSoulReturn(THREE, scene) {
    const batch = createSoulBatch(THREE, scene);
    const pose = new THREE.Matrix4();
    const wing = new THREE.Matrix4();
    const front = new THREE.Matrix4().makeRotationFromEuler(
        new THREE.Euler(-fixedMath.atan2(30, fixedMath.hypot(29, 29)), PI / 4, 0, 'YXZ'),
    );
    const space = { pose, wing, front, size: new THREE.Vector3() };
    const paint = {
        ...batch,
        trail: createReturnTrails(THREE, batch),
        burst: createReturnBurst(THREE, batch, space),
        spirit: createReturnSpirit(batch, space),
    };
    return { begin: batch.begin, end: batch.end, draw: createSoulChoreography(paint) };
}
