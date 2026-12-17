import { createGroundWarning } from './ground-warning.js';
import { time } from './simulation/rules.js';
import * as THREE from '../vendor/three/three.module.js';

export function createBossVolleyWarnings({
    raid,
    reducedMotion,
    preview,
    referenceArt,
    scene,
    drawShots,
}) {
    const emptyVolley = [];
    const landingWarnings = [];
    function drawVolley(action, t) {
        const shots =
            raid.status === 'playing' && action?.kind === 'BOLT' && action.phase !== 'RECOVER'
                ? action.volley
                : emptyVolley;
        const active = action?.phase === 'ACTIVE';
        drawShots(active ? shots : emptyVolley, t, reducedMotion.matches);
        for (let i = 0; i < Math.max(shots.length, landingWarnings.length); i++) {
            const shot = shots[i];
            let marker = landingWarnings[i];
            if (!marker) {
                marker = createGroundWarning(THREE, !preview && !referenceArt);
                landingWarnings.push(marker);
                scene.add(marker.disk);
            }
            marker.disk.visible = Boolean(shot) && (!active || t < shot.impact);
            if (!marker.disk.visible) continue;
            marker.disk.position.set(shot.point.x, 0.075, shot.point.z);
            marker.disk.scale.setScalar(shot.radius);
            marker.update(
                action,
                action.pattern,
                time.remainingMs(action.clock),
                reducedMotion.matches,
                shot.impact,
            );
        }
    }

    return drawVolley;
}

export function createBossVolleyLanding({
    raid,
    hitBossArea,
    spawnBossImpact,
    spawnDebris,
    triggerShake,
    impactColor,
}) {
    function landVolley(action, previous, t) {
        for (const shot of action.volley) {
            if (previous >= shot.impact || t < shot.impact) continue;
            hitBossArea(action, shot.point, shot.radius);
            spawnBossImpact(shot.point, shot.radius, impactColor);
            spawnDebris(shot.point, impactColor, action.volley.length === 1 ? 22 : 9, 10);
            triggerShake(0.48 / action.volley.length);
            if (raid.status !== 'playing') break;
        }
        if (t >= 1) action.landed = true;
    }

    return landVolley;
}
