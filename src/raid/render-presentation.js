import { RenderObject } from '../vendor/gamekit/multiplayer.js';

export const RAID_RENDER_HZ = 60;

// RAF continues to drive inputs and confirmed ticks. Only GPU submissions use this deadline.
export function createRaidDrawGate(hz = RAID_RENDER_HZ) {
    const interval = 1000 / hz;
    let next = null;
    return (now) => {
        if (next !== null && now + 0.5 < next) return false;
        const due = next ?? now;
        next = due + interval * Math.max(1, Math.floor((now + 0.5 - due) / interval) + 1);
        return true;
    };
}

// GameKit reads own data properties only. Three.Euler x/y/z are prototype accessors.
export class RaidRenderPose extends RenderObject {
    static renderSchema = {
        x: this.POSITION_X,
        y: this.POSITION_Y,
        z: this.POSITION_Z,
        rx: this.ANGLE,
        ry: this.ANGLE,
        rz: this.ANGLE,
        sx: this.LINEAR,
        sy: this.LINEAR,
        sz: this.LINEAR,
        flight: this.LINEAR,
    };
}

export function captureRaidRenderPose(out, node, flight = 0) {
    out.x = node.position.x;
    out.y = node.position.y;
    out.z = node.position.z;
    out.rx = node.rotation.x;
    out.ry = node.rotation.y;
    out.rz = node.rotation.z;
    out.sx = node.scale.x;
    out.sy = node.scale.y;
    out.sz = node.scale.z;
    out.flight = flight;
    return out;
}

export function applyRaidRenderPose(node, pose) {
    node.position.set(pose.x, pose.y, pose.z);
    node.rotation.set(pose.rx, pose.ry, pose.rz);
    node.scale.set(pose.sx, pose.sy, pose.sz);
}

// The trail head uses the displayed mesh, while the tail uses the same sampled flight phase.
export function sampleArrowArc(out, arrow, progress) {
    out.lerpVectors(arrow.start, arrow.end, progress);
    out.y += Math.sin(progress * Math.PI) * arrow.arcHeight;
    return out;
}
