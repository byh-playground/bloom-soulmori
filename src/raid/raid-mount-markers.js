import { projectLabel } from '../ui/online-raid-ui.js';
import { createMainSouls } from '../ui/main-souls.js';
import { createSoulOwners } from '../ui/soul-owners.js';
import { createSoulTimers } from '../ui/soul-timers.js';
import * as THREE from 'three';

// Owns viewer-only local and teammate markers at full output resolution.
function pointToPlayer(mountState, view, charging, release) {
    if (mountState.options.preview || mountState.visual.referenceArt) return;
    mountState.markers.pointer.toggleAttribute(
        'hidden',
        !mountState.markers.playerRing.visible ||
            mountState.population.player.hp <= 0 ||
            mountState.encounter.raid.status !== 'playing',
    );
    if (mountState.markers.pointer.hidden) return;
    mountState.markers.pointerPoint.copy(mountState.population.player.root.position);
    mountState.markers.pointerPoint.y += 2.95;
    mountState.markers.pointerPoint.project(view);
    projectLabel(mountState.markers.pointerEntry, mountState.markers.pointerPoint);
    mountState.markers.pointer.style.color = charging ? '#ffdf4c' : release ? '#fffbe5' : '#72fcff';
    // The first visible living frame after a death may be a long way from
    // the old body. Reuse the entry marker, not another floating popup.
    if (mountState.population.player.deathTick > mountState.markers.revealedDeath) {
        mountState.markers.revealedDeath = mountState.population.player.deathTick;
        mountState.markers.revealedAt = mountState.population.clock.simTimeMs;
    }
    mountState.markers.revealedAt ??= mountState.population.clock.simTimeMs;
    const age = mountState.population.clock.simTimeMs - mountState.markers.revealedAt;
    const identify =
        mountState.population.player.deathTick === mountState.markers.revealedDeath &&
        age >= 0 &&
        age < 2500;
    const caption = identify ? '나\n▼' : '▼';
    mountState.markers.pointer.toggleAttribute(
        'data-returning',
        identify && mountState.markers.revealedDeath >= 0,
    );
    if (mountState.markers.pointer.textContent !== caption)
        mountState.markers.pointer.textContent = caption;
}

export function bindMarkersPorts(mountState) {
    mountState.markers.pointToPlayer = pointToPlayer.bind(null, mountState);
}

export function prepareRaidMarkers(mountState) {
    mountState.markers.playerRing = new THREE.Mesh(
        new THREE.RingGeometry(0.76, 1.2, 32),
        new THREE.MeshBasicMaterial({
            color: 0x43f9ff,
            transparent: true,
            opacity: 0.95,
            depthTest: false,
            depthWrite: false,
        }),
    );
    mountState.markers.playerRing.renderOrder = 5;
    mountState.markers.playerRing.rotation.x = -Math.PI / 2;
    mountState.markers.playerRing.position.set(0, 0.082, 12.0);
    mountState.visual.scene.add(mountState.markers.playerRing);
    // The terrain and character atlas can cover the feet in a crowded raid.
    // Keep the pointer in the existing full-resolution name layer.
    mountState.markers.labels = document.getElementById('multiplayer-labels');
    mountState.markers.soulOwners = createSoulOwners(
        mountState.markers.labels,
        new THREE.Vector3(),
    );
    mountState.markers.drawSoulTimers =
        mountState.options.preview || mountState.visual.referenceArt
            ? null
            : createSoulTimers(mountState.markers.labels, new THREE.Vector3());
    mountState.markers.drawMainSouls =
        mountState.options.preview || mountState.visual.referenceArt
            ? null
            : createMainSouls(document.body, new THREE.Vector3());
    mountState.markers.pointer = document.createElement('span');
    mountState.markers.pointerPoint = new THREE.Vector3();
    mountState.markers.revealedAt = null;
    mountState.markers.revealedDeath = -1;
    mountState.markers.pointer.className = 'local-archer-pointer';
    mountState.markers.pointer.style.cssText =
        'z-index:1;font-size:13px;line-height:1;text-align:center;white-space:pre;text-shadow:0 1px 2px #071d2c,0 0 3px #071d2c';
    mountState.markers.pointer.hidden = true;
    if (!mountState.options.preview && !mountState.visual.referenceArt)
        mountState.markers.labels.append(mountState.markers.pointer);
    mountState.markers.pointerEntry = { label: mountState.markers.pointer };
}
