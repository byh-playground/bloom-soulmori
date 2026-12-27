import { mountEmotes } from '../vendor/gamekit/emotes.js';
import { RAID_NETWORK_SETTINGS } from '../raid/network-settings.js';

// GameKit keeps its sender list fixed for a match. The relay admits new
// players mid-raid, so bind each verified ID to a private slot on first use.
// Slots are never recycled or transmitted; reconnects retain the same session.
const slots = Array.from({ length: RAID_NETWORK_SETTINGS.inputLimits.maxPlayers }, (_, i) => i);

class RaidEmoteMute {
    constructor(hud) {
        this.#hud = hud;
        this.#display = document.getElementById('raid-emote-display');
        const display = this.#display,
            key = RaidEmoteMute.storageKey;
        try {
            this.#setMuted(localStorage.getItem(key) === '1');
        } catch {
            this.#setMuted(false);
        }
        display.onclick = () => {
            this.#setMuted(!hud.muted);
            try {
                localStorage.setItem(key, hud.muted ? '1' : '0');
            } catch {
                /* Keep the setting for this raid when storage is unavailable. */
            }
        };
    }
    #hud;
    #display;
    static storageKey = 'soulmori:emotes:muted';
    #setMuted(muted) {
        this.#hud.setMuted(muted);
        this.#display.setAttribute('aria-pressed', String(!this.#hud.muted));
    }
    destroy() {
        this.#display.onclick = null;
    }
}

export class RaidEmotes {
    #players;
    #controls;
    #localId;
    #point;
    #ids;
    #slotById;
    #anchors = new Map();
    #connected = true;
    #hud;
    #retainFocus;
    #mute;
    #drawAnchor(anchor, body, point, camera, isLocal) {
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

    createEmoteAnchor(id, isLocal) {
        const anchor = document.createElement('div');
        anchor.className = 'raid-emote-anchor';
        anchor.dataset.playerId = id;
        anchor.dataset.owner = isLocal ? 'mine' : 'ally';
        anchor.style.visibility = 'hidden';
        document.body.append(anchor);
        return anchor;
    }

    constructor({ controls, players, localId, send, point }) {
        this.#controls = controls;
        this.#players = players;
        this.#localId = localId;
        this.#point = point;
        this.#ids = [localId];
        this.#slotById = new Map([[localId, 0]]);

        this.#hud = mountEmotes({
            controls,
            localId: 0,
            players: slots,
            anchorFor: this.#anchorFor.bind(this),
            send: (bytes) =>
                this.#connected &&
                !document.hidden &&
                this.#players.has(this.#localId) &&
                send(bytes),
        });
        // A mouse click on a HUD button would otherwise keep WASD and Space
        // focused on the button after the drag. Keyboard navigation stays native.
        this.#retainFocus = (event) => event.preventDefault();
        controls.addEventListener('mousedown', this.#retainFocus, true);
        this.#mute = new RaidEmoteMute(this.#hud);
        controls.hidden = false;
    }
    #anchorFor(slot) {
        const id = this.#ids[slot];
        if (!this.#players.has(id)) return null;
        let anchor = this.#anchors.get(id);
        if (!anchor) {
            anchor = this.createEmoteAnchor(id, slot === 0);
            this.#anchors.set(id, anchor);
        }
        return anchor;
    }

    receive(id, bytes) {
        const body = this.#players.get(id);
        if (!this.#connected || document.hidden || id === this.#localId || !body || body.offline)
            return false;
        let slot = this.#slotById.get(id);
        if (slot === undefined) {
            if (this.#ids.length >= slots.length) return false;
            slot = this.#ids.length;
            this.#ids.push(id);
            this.#slotById.set(id, slot);
        }
        return this.#hud.receive(slot, bytes);
    }

    #clearAnchors() {
        for (const node of this.#anchors.values()) node.remove();
        this.#anchors.clear();
    }
    draw(camera) {
        for (const [id, anchor] of this.#anchors) {
            const body = this.#players.get(id);
            if (!body || body.offline || !anchor.childElementCount) {
                anchor.remove();
                this.#anchors.delete(id);
                continue;
            }
            this.#drawAnchor(anchor, body, this.#point, camera, id === this.#localId);
        }
    }

    // Slot zero belongs to the local player even before the first welcome.
    assignLocalId(id) {
        this.#slotById.delete(this.#localId);
        this.#localId = id;
        this.#ids[0] = id;
        this.#slotById.set(id, 0);
    }
    setConnected(value) {
        this.#connected = value;
        this.#controls.hidden = !value;
        if (!value) this.#clearAnchors();
    }
    destroy() {
        this.#connected = false;
        this.#controls.removeEventListener('mousedown', this.#retainFocus, true);
        this.#mute.destroy();
        this.#hud.destroy();
        this.#controls.hidden = true;
        this.#clearAnchors();
    }
}

export function createRaidEmotes(options) {
    const owner = new RaidEmotes(options);
    return Object.fromEntries(
        ['receive', 'draw', 'assignLocalId', 'setConnected', 'destroy'].map((name) => [
            name,
            owner[name].bind(owner),
        ]),
    );
}
