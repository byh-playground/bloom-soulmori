import { RenderObject, TransformPose } from '../vendor/gamekit/multiplayer.js';

export const RAID_RENDER_MIN_HZ = 60;

// GameKit reads own data properties only. Three.Euler x/y/z are prototype accessors.
export class RaidRenderPose extends TransformPose {
    static capture(out, node) {
        return captureRaidRenderPose(out, node);
    }
    static apply(node, pose) {
        // Euler setters recompute the quaternion even for an unchanged angle.
        const rotation = node.rotation;
        if (rotation.x !== pose.rx || rotation.y !== pose.ry || rotation.z !== pose.rz) {
            rotation.set(pose.rx, pose.ry, pose.rz);
        }
        node.position.set(pose.x, pose.y, pose.z);
        node.scale.set(pose.sx, pose.sy, pose.sz);
    }
    static renderSchema = {
        ...TransformPose.renderSchema,
        sx: this.LINEAR,
        sy: this.LINEAR,
        sz: this.LINEAR,
        flight: this.LINEAR,
    };
}

// Only these four joint channels change between combat ticks. Tumble and
// roll offsets are applied and restored separately during drawing.
export class RaidLimbPose extends RenderObject {
    static renderSchema = {
        leftStride: this.ANGLE,
        rightStride: this.ANGLE,
        pull: this.LINEAR,
        recoil: this.LINEAR,
    };
    static capture(out, unit) {
        out.leftStride = unit.legL.rotation.x;
        out.rightStride = unit.legR.rotation.x;
        out.pull = unit.armR.position.z;
        out.recoil = unit.bowPivot.position.z;
        return out;
    }
    static apply(unit, pose) {
        if (unit.legL.rotation.x !== pose.leftStride) unit.legL.rotation.x = pose.leftStride;
        if (unit.legR.rotation.x !== pose.rightStride) unit.legR.rotation.x = pose.rightStride;
        unit.armR.position.z = pose.pull;
        unit.bowPivot.position.z = pose.recoil;
    }
}

export function captureRaidRenderPose(out, node, flight = 0) {
    TransformPose.capture(out, node);
    out.sx = node.scale.x;
    out.sy = node.scale.y;
    out.sz = node.scale.z;
    out.flight = flight;
    return out;
}

export function applyRaidRenderPose(node, pose) {
    TransformPose.apply(node, pose);
    node.scale.set(pose.sx, pose.sy, pose.sz);
}

// The trail head uses the displayed mesh, while the tail uses the same sampled flight phase.
export function sampleArrowArc(out, arrow, progress) {
    out.lerpVectors(arrow.start, arrow.end, progress);
    out.y += Math.sin(progress * Math.PI) * arrow.arcHeight;
    return out;
}
