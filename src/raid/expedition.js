// Derived from the same cast and world pose on every replica. No second RNG or clock.
export function expeditionPattern(form, count, close, enraged) {
    if (form === 'giant') return null;
    if (form === 'twins') return 'LEAP';
    const moves = {
        boar: ['LEAP', close ? 'SLAM' : 'LEAP', 'LEAP', 'SWEEP'],
        toad: ['SPIN', 'LEAP', 'SLAM', 'BOLT'],
        wyvern: ['LEAP', 'SWEEP', 'BOLT', enraged ? 'BOLT' : 'LEAP'],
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
export function chargeEnd(origin, direction, edge, reach) {
    let length = reach;
    for (const axis of ['x', 'z']) {
        const component = direction[axis];
        if (Math.abs(component) > 1e-6)
            length = Math.min(length, (Math.sign(component) * edge - origin[axis]) / component);
    }
    return origin.clone().addScaledVector(direction, Math.max(0, length));
}

export function waveTouches(distance, previous, progress, radius) {
    return distance >= previous * radius - 0.52 && distance <= progress * radius + 0.52;
}

export function createEncounterFx(THREE, scene, { charge, twins, wave }) {
    const group = new THREE.Group();
    scene.add(group);
    const lanes = [];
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
    const ring = wave ? makeFloor(new THREE.RingGeometry(0.01, 1, 80), 0xffc132, 0.92) : null;
    return (a, p, t, position) => {
        for (const [i, { lane, stripe }] of lanes.entries()) {
            lane.visible = stripe.visible = a?.kind === 'LEAP' && a.phase !== 'RECOVER';
            if (lane.visible && a.phase === 'ACTIVE' && !i && twins && chargeProgress(p, t) >= 1)
                lane.visible = stripe.visible = false;
            if (!lane.visible) continue;
            const start = i ? twinPoint(a.origin) : a.origin;
            const end = i ? twinPoint(a.point) : a.point;
            const dx = end.x - start.x,
                dz = end.z - start.z;
            const distance = Math.hypot(dx, dz);
            const angle = Math.atan2(dx, dz);
            lane.rotation.set(-Math.PI / 2, angle, 0, 'YXZ');
            stripe.rotation.copy(lane.rotation);
            lane.position.set(start.x + dx / 2, 0.09, start.z + dz / 2);
            lane.scale.set(p.radius, distance + 2 * p.radius, 1);
            const fraction = a.phase === 'WINDUP' ? t : chargeProgress(p, t, i === 1);
            stripe.position.set(start.x + dx * fraction, 0.12, start.z + dz * fraction);
            stripe.scale.set(p.radius, 0.42, 1);
        }
        if (!ring) return;
        ring.visible = a?.kind === 'SPIN' && a.phase === 'ACTIVE';
        if (!ring.visible) return;
        const radius = t * p.radius;
        const pos = ring.geometry.attributes.position;
        for (let i = 0; i <= 80; i++) {
            const angle = (i * Math.PI) / 40;
            const inner = Math.max(0, radius - 0.52);
            pos.setXY(i, Math.cos(angle) * inner, Math.sin(angle) * inner);
            pos.setXY(i + 81, Math.cos(angle) * (radius + 0.52), Math.sin(angle) * (radius + 0.52));
        }
        pos.needsUpdate = true;
        ring.frustumCulled = false;
        ring.position.set(position.x, 0.12, position.z);
    };
}
