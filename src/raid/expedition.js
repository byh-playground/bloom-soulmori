// Derived from the same cast and world pose on every replica. No second RNG or clock.
export function expeditionPattern(form, count, close, enraged) {
    if (form === 'bear') return null;
    if (form === 'twins') return count % 2 === 0 ? 'LEAP' : 'BOLT';
    const moves = {
        boar: ['LEAP', 'BOLT', close ? 'SLAM' : 'LEAP', 'SWEEP'],
        toad: ['SPIN', 'LEAP', 'SLAM', 'BOLT'],
        wyvern: ['LEAP', 'SWEEP', 'BOLT', enraged ? 'LEAP' : 'SWEEP'],
        storm: [
            'BOLT',
            'SPIN',
            'LEAP',
            close ? 'SLAM' : 'BOLT',
            'SWEEP',
            enraged ? 'SPIN' : 'LEAP',
        ],
    }[form];
    return moves[count % moves.length];
}

// The cursor is part of the checkpoint (basicCount). It advances only for
// aimed attacks, so an alternating area skill cannot skip every second body.
export function raidTarget(players, cursor) {
    const alive = Array.from(players).filter((body) => body.hp > 0);
    const exposed = alive.filter((body) => !body.impactProtection);
    const candidates = exposed.length ? exposed : alive;
    if (!candidates.length) return null;
    candidates.sort((a, b) => a.id - b.id);
    return candidates.find((body) => body.id >= cursor) ?? candidates[0];
}

// Sweep the moving contact stripe between consecutive simulation samples.
// A wide lane still admits a short dash through the oncoming front.
export function chargeTouches(pos, start, end, pattern, from, to) {
    const dx = end.x - start.x,
        dz = end.z - start.z;
    const length = Math.hypot(dx, dz);
    const x = pos.x - start.x,
        z = pos.z - start.z;
    if (length < 1e-6) return Math.hypot(x, z) <= pattern.depth;
    const along = (x * dx + z * dz) / length;
    const across = Math.abs(x * dz - z * dx) / length;
    return (
        across <= pattern.radius &&
        along >= from * length - pattern.depth &&
        along <= to * length + pattern.depth
    );
}

// Rotate a quarter turn so both twins take independent lanes with shared timing and health.
export function twinPoint(p) {
    return p.clone().set(p.z, p.y, -p.x);
}

export function chargeProgress(pattern, t, second = false) {
    return Math.min(
        1,
        Math.max(
            0,
            (pattern.activeMs * t - (second ? pattern.delayMs : 0)) /
                (pattern.activeMs - pattern.delayMs),
        ),
    );
}
export function closestLane(pos, start, end) {
    const dx = end.x - start.x,
        dz = end.z - start.z;
    const fraction = ((pos.x - start.x) * dx + (pos.z - start.z) * dz) / (dx * dx + dz * dz || 1);
    return start.clone().lerp(end, Math.max(0, Math.min(1, fraction)));
}
export function chargeEnd(origin, direction, edge, reach, distance, overshoot) {
    // A player can stand beyond the boss's travel boundary. Aim at their
    // nearest legal position first so an outward component doesn't pin the charge.
    if (distance > 0) {
        const aim = origin.clone().addScaledVector(direction, distance);
        aim.x = Math.max(-edge, Math.min(edge, aim.x));
        aim.z = Math.max(-edge, Math.min(edge, aim.z));
        const path = aim.sub(origin);
        if (path.lengthSq() < 0.01) path.copy(origin).multiplyScalar(-1);
        if (path.lengthSq() > 0) direction = path.normalize();
    }
    // Continue through the locked position, just as a landing disk covers
    // the ground beyond its centre. Never retarget after the warning starts.
    let length = Math.max(reach, distance + overshoot);
    for (const axis of ['x', 'z']) {
        const component = direction[axis];
        if (Math.abs(component) > 1e-6)
            length = Math.min(length, (Math.sign(component) * edge - origin[axis]) / component);
    }
    return origin.clone().addScaledVector(direction, Math.max(0, length));
}

export const WAVE_HALF_WIDTH = 0.52;

export function waveTouches(distance, previous, progress, radius) {
    return (
        distance >= previous * radius - WAVE_HALF_WIDTH &&
        distance <= progress * radius + WAVE_HALF_WIDTH
    );
}

export function createEncounterFx(THREE, scene, { charge, twins, wave }) {
    const group = new THREE.Group();
    scene.add(group);
    const lanes = [];
    const quickEdge = new THREE.Color(0xfff78a);
    const wideEdge = new THREE.Color(0xff9580);
    const makeFloor = (geometry, color, opacity) => {
        const m = new THREE.Mesh(
            geometry,
            new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false }),
        );
        m.rotation.x = -Math.PI / 2;
        m.visible = false;
        group.add(m);
        return m;
    };
    if (charge) {
        for (let i = 0; i < (twins ? 2 : 1); i++) {
            const lane = makeFloor(new THREE.PlaneGeometry(2, 1), i ? 0xe83368 : 0xff641c, 0.39);
            const stripe = makeFloor(new THREE.PlaneGeometry(2, 1), 0xffdb65, 0.85);
            lanes.push({ lane, stripe });
        }
    }
    const waveOpacity = 0.92;
    const ring = wave
        ? makeFloor(new THREE.RingGeometry(0.01, 1, 80), 0xffc132, waveOpacity)
        : null;
    function drawCharge(a, p, t) {
        for (const [i, pair] of lanes.entries()) drawLane(pair, i, a, p, t);
    }

    function drawLane({ lane, stripe }, i, a, p, t) {
        const leap = a?.kind === 'LEAP' && a.phase !== 'RECOVER';
        const finished = leap && a.phase === 'ACTIVE' && !i && twins && chargeProgress(p, t) >= 1;
        lane.visible = stripe.visible = leap && !finished;
        if (!lane.visible) return;
        const start = i ? twinPoint(a.origin) : a.origin;
        const end = i ? twinPoint(a.point) : a.point;
        const dx = end.x - start.x,
            dz = end.z - start.z;
        const distance = Math.hypot(dx, dz);
        const angle = Math.atan2(dx, dz);
        lane.rotation.set(-Math.PI / 2, angle, 0, 'YXZ');
        stripe.rotation.copy(lane.rotation);
        stripe.material.color.lerpColors(quickEdge, wideEdge, a.roll ?? 0.5);
        lane.position.set(start.x + dx / 2, 0.09, start.z + dz / 2);
        const width = distance < 1e-6 ? p.depth : p.radius;
        lane.scale.set(width, distance + 2 * p.depth, 1);
        // Only the active front travels down the lane. During the warning the
        // marker builds up at the boar instead of crossing the player twice.
        const fraction = a.phase === 'WINDUP' ? 0 : chargeProgress(p, t, i === 1);
        const moving = fraction > 0;
        lane.material.opacity = a.phase === 'WINDUP' ? 0.24 + 0.19 * t : moving ? 0.19 : 0.43;
        stripe.position.set(start.x + dx * fraction, 0.12, start.z + dz * fraction);
        stripe.scale.set(width, moving ? 2 * p.depth : 0.5, 1);
        stripe.material.opacity = moving ? 0.6 : 0.9;
    }

    function drawWave(a, p, t, position) {
        if (!ring) return;
        // Keep the last contact at the final radius as a fading impact, not a
        // still-active warning. No extra damage tick or presentation clock.
        const fading = a?.kind === 'SPIN' && a.phase === 'RECOVER';
        const fade = fading ? 1 - (t * p.recoveryMs) / 100 : 0;
        ring.visible = a?.kind === 'SPIN' && (a.phase === 'ACTIVE' || fade > 0);
        if (!ring.visible) return;
        const radius = (fading ? 1 : t) * p.radius;
        ring.material.opacity = waveOpacity * (fading ? 0.5 * fade : 1);
        const pos = ring.geometry.attributes.position;
        const inner = Math.max(0, radius - WAVE_HALF_WIDTH);
        const outer = radius + WAVE_HALF_WIDTH;
        for (let i = 0; i <= 80; i++) {
            const angle = (i * Math.PI) / 40;
            pos.setXY(i, Math.cos(angle) * inner, Math.sin(angle) * inner);
            pos.setXY(i + 81, Math.cos(angle) * outer, Math.sin(angle) * outer);
        }
        pos.needsUpdate = true;
        ring.frustumCulled = false;
        ring.position.set(position.x, 0.12, position.z);
    }

    return (a, p, t, position) => {
        drawCharge(a, p, t);
        drawWave(a, p, t, position);
    };
}
