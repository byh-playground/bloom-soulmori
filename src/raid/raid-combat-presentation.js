import { resetRaidComicText } from '../ui/raid-comic-text.js';
import { time, DT } from './simulation/rules.js';
import { ROLLBACK_BLEND_MS } from './raid-mount-shared.js';
import * as THREE from '../vendor/three/three.module.js';

export function createRaidPresentationStep({
    isReplaying,
    readPlayer,
    isDungeonActive,
    clouds,
    clock,
    playerRing,
    screenEffects,
    reducedMotion,
    spectatorTarget,
    camOffset,
    camera,
}) {
    function updatePresentation(dt) {
        if (isReplaying()) return;
        for (const cl of clouds) {
            cl.angle += cl.speed * dt;
            cl.mesh.position.x = Math.cos(cl.angle) * cl.radius;
            cl.mesh.position.z = Math.sin(cl.angle) * cl.radius;
            cl.mesh.position.y = cl.baseY + Math.sin(clock.simTimeMs * 0.001 + cl.angle) * 0.45;
        }
        const player = readPlayer();
        playerRing.position.set(
            player.root.position.x,
            isDungeonActive() ? 0.29 : 0.085,
            player.root.position.z,
        );
        playerRing.visible = player.id >= 0 && player.hp > 0;
        screenEffects.decayHurt(dt);

        const followDeath =
            player.deathOrigin &&
            !reducedMotion.matches &&
            time.tickToMs(clock.simTick - player.deathTick) < 1100;
        const followed = followDeath ? null : spectatorTarget()?.target;
        const focus = (followed ?? player).root.position;
        const weight = followed ? 0.78 : 0.45;
        const focal = new THREE.Vector3(focus.x * weight, 1.5, focus.z * weight);
        const targetCam = focal.clone().add(camOffset);
        camera.position.lerp(targetCam, Math.min(1, 7 * dt));
        camera.lookAt(camera.position.clone().sub(camOffset));
        screenEffects.applyShake(dt);
    }

    return updatePresentation;
}

export function createRaidEffectReset({ hitEffects, stuckArrows, screenEffects }) {
    function resetRaidEffects(continueBossHits) {
        hitEffects.clearGround();
        stuckArrows.clear();
        hitEffects.clearDebris();
        hitEffects.clearFlashes();
        screenEffects.clear();
        resetRaidComicText(continueBossHits, ROLLBACK_BLEND_MS);
    }

    return resetRaidEffects;
}

export function createRaidResultAnimation({
    raid,
    updateBoss,
    advanceEffects,
    updatePresentation,
    showRaidResult,
}) {
    function advanceTerminalPresentation() {
        if (!raid.resultClock) return;
        raid.resultClock = time.advance(raid.resultClock);
        if (raid.status === 'cleared') updateBoss(DT);
        advanceEffects(DT);
        updatePresentation(DT);
        if (time.done(raid.resultClock)) showRaidResult();
    }

    return advanceTerminalPresentation;
}
