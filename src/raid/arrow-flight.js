import { SHOT } from './archer-specialties.js';
import { arrowFamily, isResonance } from './resonance.js';
import { aimResonanceMuzzle } from './resonance-cast.js';
import { sampleArrowArc } from './render-presentation.js';

function cueResonanceLaunch(ar, readPlayer, cue) {
    if (ar.shot === SHOT.resonance && ar.shooter === readPlayer()) {
        const family = arrowFamily(ar);
        cue(family === SHOT.heavy ? 'scatter' : family === SHOT.seed ? 'seedHit' : 'quickHit');
    }
}

export function createArrowFlight(
    THREE,
    {
        arrows,
        readPlayer,
        cue,
        arrowProgress,
        isReplaying,
        resolveArrowImpact,
        releaseArrow,
        raid,
        stuckArrows,
    },
) {
    const arrowPreviousPosition = new THREE.Vector3();
    const arrowArcPosition = new THREE.Vector3();
    const arrowDirection = new THREE.Vector3();
    const arrowFacing = new THREE.Matrix4();
    function traceArrow(ar, t, isReplaying) {
        const prevPos = arrowPreviousPosition.copy(ar.group.position);
        const curPos = sampleArrowArc(arrowArcPosition, ar, t);
        ar.group.position.copy(curPos);

        const tangent = arrowDirection.copy(curPos).sub(prevPos);
        // Arrow transforms use world coordinates. Keep checkpoint
        // rotations without updating the world hierarchy for every replay step.
        if (tangent.lengthSq() > 1e-6 && !(isReplaying() && t >= 1)) {
            arrowFacing.lookAt(curPos.add(tangent), ar.group.position, ar.group.up);
            ar.group.quaternion.setFromRotationMatrix(arrowFacing);
        }
    }
    return function advanceArrows(dt) {
        for (let i = arrows.length - 1; i >= 0; i--) {
            const ar = arrows[i];
            const waiting = ar.age < -1e-8;
            ar.age += dt;
            if (ar.age < -1e-8) continue;
            if (waiting && isResonance(ar.shot)) {
                aimResonanceMuzzle(ar.start, ar.shooter, ar.end);
                ar.group.position.copy(ar.start);
            }
            if (waiting) cueResonanceLaunch(ar, readPlayer, cue);
            ar.group.visible = true;
            const t = arrowProgress(ar);

            traceArrow(ar, t, isReplaying);
            if (t >= 1) {
                resolveArrowImpact(ar);
                releaseArrow(ar);
                arrows.splice(i, 1);
                if (raid.status !== 'playing') return;
            }
        }

        // 이미 표시한 예측 구간을 다시 계산해도 장식용 화살의 수명은 한 번만 흐른다.
        if (!isReplaying()) stuckArrows.advance(dt);
    };
}
