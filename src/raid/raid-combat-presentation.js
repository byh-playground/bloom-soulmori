import { RaidComicText } from '../ui/raid-comic-text.js';
import { time, DT } from './simulation/rules.js';
import { ROLLBACK_BLEND_MS } from './raid-mount-shared.js';
import * as THREE from '../vendor/three/three.module.js';

export class RaidPresentationStep {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    updatePresentation(dt) {
        const {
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
        } = this.#ports;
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
}

export class RaidEffectReset {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    resetRaidEffects(continueBossHits) {
        const { hitEffects, stuckArrows, screenEffects } = this.#ports;
        hitEffects.clearGround();
        stuckArrows.clear();
        hitEffects.clearDebris();
        hitEffects.clearFlashes();
        screenEffects.clear();
        RaidComicText.resetRaidComicText(continueBossHits, ROLLBACK_BLEND_MS);
    }
}

export class RaidResultAnimation {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    advanceTerminalPresentation() {
        const { raid, updateBoss, advanceEffects, updatePresentation, showRaidResult } =
            this.#ports;
        if (!raid.resultClock) return;
        raid.advanceResultClock();
        if (raid.status === 'cleared') updateBoss(DT);
        advanceEffects(DT);
        updatePresentation(DT);
        if (time.done(raid.resultClock)) showRaidResult();
    }
}

// Stage callback adapter during projected-stage composition migration.
export function createRaidPresentationStep(options) {
    const owner = new RaidPresentationStep(options);
    return owner.updatePresentation.bind(owner);
}
