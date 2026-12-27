import { deterministicMath as fixedMath } from '../../vendor/gamekit/deterministic.js';
// A single path for both fixed-tick collisions and interpolated trails.
export function sampleArrowArc(out, arrow, progress) {
    out.lerpVectors(arrow.start, arrow.end, progress);
    out.y += fixedMath.sin(progress * Math.PI) * arrow.arcHeight;
    return out;
}
