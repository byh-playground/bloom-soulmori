import { ScreenLabel } from '../ui/online-raid-ui.js';
import { MainSoulMarkers } from '../ui/main-souls.js';
import { SoulOwners } from '../ui/soul-owners.js';
import { SoulTimers } from '../ui/soul-timers.js';
import * as THREE from 'three';

function createPlayerRing(scene) {
    const ring = new THREE.Mesh(
        new THREE.RingGeometry(0.76, 1.2, 32),
        new THREE.MeshBasicMaterial({
            color: 0x43f9ff,
            transparent: true,
            opacity: 0.95,
            depthTest: false,
            depthWrite: false,
        }),
    );
    ring.renderOrder = 5;
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(0, 0.082, 12.0);
    scene.add(ring);
    return ring;
}

function makePointer(labels, showPointer) {
    // Use the full-resolution name layer, even when terrain covers the feet.
    const pointer = document.createElement('span');
    pointer.className = 'local-archer-pointer';
    pointer.style.cssText =
        'z-index:1;font-size:13px;line-height:1;text-align:center;white-space:pre;text-shadow:0 1px 2px #071d2c,0 0 3px #071d2c';
    pointer.hidden = true;
    if (showPointer) labels.append(pointer);
    return pointer;
}

function makePlayerIndicator({
    pointer,
    playerRing,
    showPointer,
    readPlayer,
    readRaidStatus,
    readSimTimeMs,
}) {
    const entry = new ScreenLabel(pointer);
    const point = new THREE.Vector3();
    let revealedAt = null;
    let revealedDeath = -1;

    return function pointToPlayer(view, charging, release) {
        if (!showPointer) return;
        const player = readPlayer();
        pointer.toggleAttribute(
            'hidden',
            !playerRing.visible || player.hp <= 0 || readRaidStatus() !== 'playing',
        );
        if (pointer.hidden) return;
        point.copy(player.root.position);
        point.y += 2.95;
        point.project(view);
        entry.project(point);
        pointer.style.color = charging ? '#ffdf4c' : release ? '#fffbe5' : '#72fcff';
        // Identify the local body again on its first visible frame after a death.
        const now = readSimTimeMs();
        if (player.deathTick > revealedDeath) {
            revealedDeath = player.deathTick;
            revealedAt = now;
        }
        revealedAt ??= now;
        const age = now - revealedAt;
        const identify = player.deathTick === revealedDeath && age >= 0 && age < 2500;
        const caption = identify ? '나\n▼' : '▼';
        pointer.toggleAttribute('data-returning', identify && revealedDeath >= 0);
        if (pointer.textContent !== caption) pointer.textContent = caption;
    };
}

// Markers own their DOM and timing. Read ports follow the current player after restore.
export function createRaidMarkers({
    scene,
    deathFx,
    showPointer,
    readPlayer,
    readRaidStatus,
    readSimTimeMs,
}) {
    const playerRing = createPlayerRing(scene);
    const labels = document.getElementById('multiplayer-labels');
    const soulOwners = new SoulOwners(labels, new THREE.Vector3());
    const soulTimers = showPointer ? new SoulTimers(labels, new THREE.Vector3()) : null;
    const mainSouls = showPointer
        ? new MainSoulMarkers(document.body, new THREE.Vector3(), deathFx.returning)
        : null;
    const drawMainSouls = mainSouls?.draw.bind(mainSouls) ?? null;
    const pointer = makePointer(labels, showPointer);
    return {
        playerRing,
        labels,
        soulOwners,
        drawSoulTimers: soulTimers?.drawSoulTimers.bind(soulTimers),
        drawMainSouls,
        pointToPlayer: makePlayerIndicator({
            pointer,
            playerRing,
            showPointer,
            readPlayer,
            readRaidStatus,
            readSimTimeMs,
        }),
    };
}
