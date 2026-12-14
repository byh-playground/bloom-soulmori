import { mountEmotes } from '../vendor/gamekit/emotes.js';
import { RAID_NETWORK_SETTINGS } from '../raid/network-settings.js';

// GameKit keeps its sender list fixed for a match. The relay admits new
// players mid-raid, so bind each verified ID to a private slot on first use.
// Slots are never recycled or transmitted; reconnects retain the same session.
const slots = Array.from({ length: RAID_NETWORK_SETTINGS.inputLimits.maxPlayers }, (_, i) => i);

function mountMuteToggle(hud) {
    const display = document.getElementById('raid-emote-display');
    const key = 'soulmori:emotes:muted';
    function setMuted(muted) {
        hud.setMuted(muted);
        display.setAttribute('aria-pressed', String(!hud.muted));
    }
    try {
        setMuted(localStorage.getItem(key) === '1');
    } catch {
        setMuted(false);
    }
    display.onclick = () => {
        setMuted(!hud.muted);
        try {
            localStorage.setItem(key, hud.muted ? '1' : '0');
        } catch {
            /* Keep the setting for this raid when storage is unavailable. */
        }
    };
    return () => {
        display.onclick = null;
    };
}

function drawAnchor(anchor, body, point, camera, isLocal) {
    const fallen = body.participant.phase === 'eliminated';
    point.copy(body.hp <= 0 && body.deathOrigin ? body.deathOrigin : body.root.position);
    if (!fallen) point.y += 3;
    point.project(camera);
    const x = Math.round(((1 + point.x) * innerWidth) / 2);
    const y = Math.round(((1 - point.y) * innerHeight) / 2);
    const gap = fallen ? 92 : isLocal ? 34 : 20;
    const scale = innerHeight <= 480 ? 0.72 : 1;
    const left = Math.max(2, Math.min(innerWidth - 64 * scale - 2, x - 32 * scale));
    const top = Math.max(2, Math.min(innerHeight - 72 * scale - 2, y - gap - 58 * scale));
    anchor.style.visibility = 'visible';
    anchor.style.transform = `translate(${left}px,${top}px) scale(${scale})`;
}

function createEmoteAnchor(id, isLocal) {
    const anchor = document.createElement('div');
    anchor.className = 'raid-emote-anchor';
    anchor.dataset.playerId = id;
    anchor.dataset.owner = isLocal ? 'mine' : 'ally';
    anchor.style.visibility = 'hidden';
    document.body.append(anchor);
    return anchor;
}

export function createRaidEmotes({ controls, players, localId, send, point }) {
    const ids = [localId];
    const slotById = new Map([[localId, 0]]);
    const anchors = new Map();
    let connected = true;

    function anchorFor(slot) {
        const id = ids[slot];
        if (!players.has(id)) return null;
        let anchor = anchors.get(id);
        if (!anchor) {
            anchor = createEmoteAnchor(id, slot === 0);
            anchors.set(id, anchor);
        }
        return anchor;
    }

    const hud = mountEmotes({
        controls,
        localId: 0,
        players: slots,
        anchorFor,
        send(bytes) {
            return connected && !document.hidden && players.has(localId) && send(bytes);
        },
    });
    // A mouse click on a HUD button would otherwise keep WASD and Space
    // focused on the button after the drag. Keyboard navigation stays native.
    const retainFocus = (event) => event.preventDefault();
    controls.addEventListener('mousedown', retainFocus, true);
    const disposeMuteToggle = mountMuteToggle(hud);
    controls.hidden = false;

    function receive(id, bytes) {
        const body = players.get(id);
        if (!connected || document.hidden || id === localId || !body || body.offline) return false;
        let slot = slotById.get(id);
        if (slot === undefined) {
            if (ids.length >= slots.length) return false;
            slot = ids.length;
            ids.push(id);
            slotById.set(id, slot);
        }
        return hud.receive(slot, bytes);
    }

    function clearAnchors() {
        for (const node of anchors.values()) node.remove();
        anchors.clear();
    }
    function draw(camera) {
        for (const [id, anchor] of anchors) {
            const body = players.get(id);
            if (!body || body.offline || !anchor.childElementCount) {
                anchor.remove();
                anchors.delete(id);
                continue;
            }
            drawAnchor(anchor, body, point, camera, id === localId);
        }
    }

    return {
        receive,
        draw,
        // Slot zero belongs to the local player even before the first welcome.
        assignLocalId(id) {
            slotById.delete(localId);
            localId = id;
            ids[0] = id;
            slotById.set(id, 0);
        },
        setConnected(value) {
            connected = value;
            controls.hidden = !value;
            if (!value) clearAnchors();
        },
        destroy() {
            connected = false;
            controls.removeEventListener('mousedown', retainFocus, true);
            disposeMuteToggle();
            hud.destroy();
            controls.hidden = true;
            clearAnchors();
        },
    };
}
