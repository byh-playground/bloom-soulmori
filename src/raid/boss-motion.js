import { angleDelta } from '../vendor/gamekit/input.js';
import { ExpeditionContact } from './simulation/expedition.js';

export class BossMotion {
    #frames = new Array(32);
    static twinPose(pose, second) {
        const { kind, phase, pattern, t, volley } = pose;
        if (phase !== 'ACTIVE') return pose;
        if (kind === 'LEAP') {
            if (second && t * pattern.activeMs < pattern.delayMs)
                return { ...pose, phase: 'WINDUP', t: 1 };
            return { ...pose, t: ExpeditionContact.chargeProgress(pattern, t, second) };
        }
        const shot = volley?.[Number(second)];
        if (!shot) return pose;
        const start = shot.launch ?? 0;
        return t < start
            ? { ...pose, phase: 'WINDUP', t: 1 }
            : { ...pose, t: Math.min(1, (t - start) / (shot.impact - start)) };
    }

    static #limit(x, max) {
        return Math.max(-max, Math.min(x, max));
    }
    static #turn(from, to) {
        return from + BossMotion.#limit(angleDelta(to, from), 0.6);
    }

    // Key by simulation tick so replaying a prediction overwrites the previous history.
    // Presentation never feeds animation transforms back into combat or a checkpoint.

    get(tick) {
        const f = this.#frames[tick % this.#frames.length];
        return f?.tick === tick ? f : null;
    }
    record(f) {
        const prev = this.get(f.tick - 1);
        for (const key of ['down', 'dead', 'phase2']) {
            const amount = Number(f[key]);
            const old = prev?.[key + 'Amount'] ?? amount;
            f[key + 'Amount'] = old + BossMotion.#limit(amount - old, 0.2);
        }
        if (prev) {
            // Stagger cancels RECOVER in combat. Finish the visible follow-through
            // while the knees buckle instead of dropping both arms in a tick.
            if (f.down && !f.kind && prev.phase === 'RECOVER' && prev.t < 1) {
                for (const key of [
                    'id',
                    'kind',
                    'phase',
                    'pattern',
                    'windupMs',
                    'activeMs',
                    'recoveryMs',
                ])
                    f[key] = prev[key];
                f.t = Math.min(1, prev.t + 0.2);
            }
            f.yaw = BossMotion.#turn(prev.yaw, f.yaw);
            if (f.twin) f.twinYaw = BossMotion.#turn(prev.twinYaw, f.twinYaw);
            f.stride = prev.stride + BossMotion.#limit(f.stride - prev.stride, 0.32);
        }
        this.#frames[f.tick % this.#frames.length] = f;
    }
    sample(tick, current) {
        tick = Math.min(tick, current);
        const a = this.get(Math.floor(tick)) ?? this.get(current);
        const b = a.tick < current && this.get(a.tick + 1);
        if (!b || a.tick >= tick) return { ...a };
        const weight = tick - a.tick;
        const pose = { ...a };
        for (const k of ['seconds', 'yaw', 'stride', 'downAmount', 'deadAmount', 'phase2Amount']) {
            pose[k] += weight * (b[k] - a[k]);
        }
        pose.position = a.position.clone().lerp(b.position, weight);
        if (a.twin) {
            pose.twin = a.twin.clone().lerp(b.twin, weight);
            pose.twinYaw += weight * (b.twinYaw - a.twinYaw);
        }
        const end =
            a.phase === b.phase && a.id === b.id ? b.t : a.kind && !b.down && !b.dead ? 1 : a.t;
        pose.t += weight * (end - a.t);
        return pose;
    }
}

// Adapter for observing a live Three rig. Scratch belongs to one capture session.
export class BossRigProbeReader {
    #point;
    #inverse;
    constructor(three) {
        this.#point = new three.Vector3();
        this.#inverse = new three.Matrix4();
    }
    // Instanced animals use a detached skeleton. Other bones inherit the world transform.
    snapshot(root, probes) {
        root.updateWorldMatrix(true, false);
        const inverse = this.#inverse.copy(root.matrixWorld).invert();
        const result = {};
        for (const [name, node] of Object.entries(probes)) {
            const point = node.getWorldPosition(this.#point);
            let parent = node;
            while (parent && parent !== root) parent = parent.parent;
            if (parent) point.applyMatrix4(inverse);
            result[name] = point.toArray();
        }
        return result;
    }
}
