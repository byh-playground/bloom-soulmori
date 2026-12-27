import { ExpeditionContact } from './simulation/expedition.js';

export class EncounterTelegraph {
    #lanes;
    #twins;
    #ring;
    #quickEdge;
    #wideEdge;
    #waveOpacity;
    constructor(lanes, ring, twins, quickEdge, wideEdge) {
        this.#lanes = lanes;
        this.#ring = ring;
        this.#twins = twins;
        this.#quickEdge = quickEdge;
        this.#wideEdge = wideEdge;
        this.#waveOpacity = 0.92;
    }

    static prepare(THREE, scene, { charge, twins, wave }, preload) {
        const group = new THREE.Group();
        scene.add(group);
        const read = preload.registerFactory(
            'expedition-telegraphs',
            () => {
                const lanes = [];
                const shapes = [];
                if (charge)
                    for (let i = 0; i < (twins ? 2 : 1); i++) {
                        const pair = {};
                        lanes.push(pair);
                        shapes.push(
                            [
                                pair,
                                'lane',
                                new THREE.PlaneGeometry(2, 1),
                                i ? 0xe83368 : 0xff641c,
                                0.39,
                            ],
                            [pair, 'stripe', new THREE.PlaneGeometry(2, 1), 0xffdb65, 0.85],
                        );
                    }
                const ringSlot = { ring: null };
                if (wave)
                    shapes.push([
                        ringSlot,
                        'ring',
                        new THREE.RingGeometry(0.01, 1, 80),
                        0xffc132,
                        0.92,
                    ]);
                for (const [owner, key, geometry, color, opacity] of shapes) {
                    const mesh = new THREE.Mesh(
                        geometry,
                        new THREE.MeshBasicMaterial({
                            color,
                            transparent: true,
                            opacity,
                            depthWrite: false,
                        }),
                    );
                    mesh.rotation.x = -Math.PI / 2;
                    mesh.visible = false;
                    group.add(mesh);
                    owner[key] = mesh;
                }
                const { ring } = ringSlot;
                return new EncounterTelegraph(
                    lanes,
                    ring,
                    twins,
                    new THREE.Color(0xfff78a),
                    new THREE.Color(0xff9580),
                );
            },
            { sample: (resource, draw) => resource.sample(draw) },
        );
        return (...args) => read().render(...args);
    }

    sample(draw) {
        const meshes = this.#lanes.flatMap(({ lane, stripe }) => [lane, stripe]);
        if (this.#ring) meshes.push(this.#ring);
        const previous = meshes.map((mesh) => [mesh.visible, mesh.frustumCulled]);
        try {
            for (const mesh of meshes) {
                mesh.visible = true;
                mesh.frustumCulled = false;
            }
            return draw();
        } finally {
            meshes.forEach((mesh, i) => {
                [mesh.visible, mesh.frustumCulled] = previous[i];
            });
        }
    }

    #drawCharge(a, p, t) {
        for (const [i, pair] of this.#lanes.entries()) this.#drawLane(pair, i, a, p, t);
    }

    #drawLane({ lane, stripe }, i, a, p, t) {
        const leap = a?.kind === 'LEAP' && a.phase !== 'RECOVER';
        const finished =
            leap &&
            a.phase === 'ACTIVE' &&
            !i &&
            this.#twins &&
            ExpeditionContact.chargeProgress(p, t) >= 1;
        lane.visible = stripe.visible = leap && !finished;
        if (!lane.visible) return;
        const start = i ? ExpeditionContact.twinPoint(a.origin) : a.origin;
        const end = i ? ExpeditionContact.twinPoint(a.point) : a.point;
        const dx = end.x - start.x,
            dz = end.z - start.z;
        const distance = Math.hypot(dx, dz);
        const angle = Math.atan2(dx, dz);
        lane.rotation.set(-Math.PI / 2, angle, 0, 'YXZ');
        stripe.rotation.copy(lane.rotation);
        stripe.material.color.lerpColors(this.#quickEdge, this.#wideEdge, a.roll ?? 0.5);
        lane.position.set(start.x + dx / 2, 0.09, start.z + dz / 2);
        const width = distance < 1e-6 ? p.depth : p.radius;
        lane.scale.set(width, distance + 2 * p.depth, 1);
        // Only the active front travels down the lane. During the warning the
        // marker builds up at the boar instead of crossing the player twice.
        const fraction = a.phase === 'WINDUP' ? 0 : ExpeditionContact.chargeProgress(p, t, i === 1);
        const moving = fraction > 0;
        lane.material.opacity = a.phase === 'WINDUP' ? 0.24 + 0.19 * t : moving ? 0.19 : 0.43;
        stripe.position.set(start.x + dx * fraction, 0.12, start.z + dz * fraction);
        stripe.scale.set(width, moving ? 2 * p.depth : 0.5, 1);
        stripe.material.opacity = moving ? 0.6 : 0.9;
    }

    #drawWave(a, p, t, position) {
        if (!this.#ring) return;
        // Keep the last contact at the final radius as a fading impact, not a
        // still-active warning. No extra damage tick or presentation clock.
        const fading = a?.kind === 'SPIN' && a.phase === 'RECOVER';
        const fade = fading ? 1 - (t * p.recoveryMs) / 100 : 0;
        this.#ring.visible = a?.kind === 'SPIN' && (a.phase === 'ACTIVE' || fade > 0);
        if (!this.#ring.visible) return;
        const radius = (fading ? 1 : t) * p.radius;
        this.#ring.material.opacity = this.#waveOpacity * (fading ? 0.5 * fade : 1);
        const pos = this.#ring.geometry.attributes.position;
        const inner = Math.max(0, radius - ExpeditionContact.WAVE_HALF_WIDTH);
        const outer = radius + ExpeditionContact.WAVE_HALF_WIDTH;
        for (let i = 0; i <= 80; i++) {
            const angle = (i * Math.PI) / 40;
            pos.setXY(i, Math.cos(angle) * inner, Math.sin(angle) * inner);
            pos.setXY(i + 81, Math.cos(angle) * outer, Math.sin(angle) * outer);
        }
        pos.needsUpdate = true;
        this.#ring.frustumCulled = false;
        this.#ring.position.set(position.x, 0.12, position.z);
    }

    render(a, p, t, position) {
        this.#drawCharge(a, p, t);
        this.#drawWave(a, p, t, position);
    }
}
