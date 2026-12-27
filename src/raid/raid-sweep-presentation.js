export class BossSweepPresentation {
    static #writeSweepWindVertices(out, radius, middle, halfAngle, segments) {
        let at = 0;
        for (const side of [-1, 1]) {
            const center = middle + (side * Math.PI) / 2;
            for (let i = 0; i < segments; i++) {
                const a = center - halfAngle + (2 * halfAngle * i) / segments;
                const b = center - halfAngle + (2 * halfAngle * (i + 1)) / segments;
                out[at++] = 0;
                out[at++] = 0;
                out[at++] = 0;
                out[at++] = Math.sin(a) * radius;
                out[at++] = 0;
                out[at++] = Math.cos(a) * radius;
                out[at++] = Math.sin(b) * radius;
                out[at++] = 0;
                out[at++] = Math.cos(b) * radius;
            }
        }
    }

    #ports;
    #pending = { radius: 0, middle: 0, halfAngle: 0, dirty: false };
    constructor(ports) {
        this.#ports = ports;
    }
    sweptWindInterval(prevYaw, nextYaw) {
        const { sweepHalfAngleRad } = this.#ports;
        return {
            middle: (prevYaw + nextYaw) * 0.5,
            halfAngle: Math.abs(nextYaw - prevYaw) * 0.5 + sweepHalfAngleRad,
        };
    }

    showSweepWind(action, prevYaw, nextYaw) {
        const pending = this.#pending,
            { boss, sweepWind } = this.#ports;
        const { middle, halfAngle } = this.sweptWindInterval(prevYaw, nextYaw);
        pending.radius = action.pattern.radius;
        pending.middle = middle;
        pending.halfAngle = halfAngle;
        pending.dirty = true;
        sweepWind.position.set(boss.root.position.x, 0.12, boss.root.position.z);
        sweepWind.visible = true;
    }

    applyProjectedSweep(sample) {
        const pending = this.#pending,
            { sweepWind } = this.#ports;
        sweepWind.visible = Boolean(sample);
        if (!sample) return;
        pending.radius = sample.radius;
        pending.middle = sample.middle;
        pending.halfAngle = sample.halfAngle;
        pending.dirty = true;
        sweepWind.position.fromArray(sample.position);
    }
    readProjectedSweep() {
        const pending = this.#pending,
            { sweepWind } = this.#ports;
        return sweepWind.visible
            ? {
                  radius: pending.radius,
                  middle: pending.middle,
                  halfAngle: pending.halfAngle,
                  position: sweepWind.position.toArray(),
              }
            : null;
    }

    submitSweepWind() {
        const pending = this.#pending,
            { sweepWind, windVertices, windGeometry, segments } = this.#ports;
        if (!sweepWind.visible || !pending.dirty) return;
        BossSweepPresentation.#writeSweepWindVertices(
            windVertices,
            pending.radius,
            pending.middle,
            pending.halfAngle,
            segments,
        );
        windGeometry.attributes.position.needsUpdate = true;
        pending.dirty = false;
    }
}
// Projected stage still passes this instance directly; mount attaches bound methods.
