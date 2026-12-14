import { chargeProgress, twinPoint, WAVE_HALF_WIDTH } from './simulation/expedition.js';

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
