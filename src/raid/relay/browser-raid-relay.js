import { createRaidRelay } from './relay-core.js';
import { RAID_RELAY_CLOCK } from './relay-clock.js';
import { RtcRelaySocket } from '../../vendor/gamekit/transport.js';
import { RAID_CHANNELS } from '../network-settings.js';

// A room owner with already established data channels. Membership and seals use
// the same GameKit room path as the WebSocket owner, not the render or sim clock.
export class BrowserRaidRelay {
    #room;
    #deadline;
    #permit;
    #epoch;
    #fenced = false;
    #paused = false;
    constructor({
        groupId,
        epoch = 0,
        permit = () => true,
        clock = RAID_RELAY_CLOCK,
        ...options
    } = {}) {
        this.#permit = permit;
        this.#epoch = epoch;
        this.#room = createRaidRelay({
            ...options,
            clock,
            createGroup: (playerId) => ({
                id: groupId ?? (options.uuid ?? (() => crypto.randomUUID()))(),
                epoch,
                // The browser's player seat remains a normal client of the virtual relay.
                hostId: 'relay',
                hostKind: 'server',
                players: [playerId],
            }),
        });
        this.#deadline = clock.schedule((due) => {
            if (!this.#allowed()) return;
            this.#room.pulse(due);
        });
    }
    close() {
        if (this.#fenced) return;
        this.#fenced = true;
        this.#deadline.stop();
        this.#room.close();
    }
    #allowed() {
        if (!this.#fenced && !this.#permit()) this.close();
        return !this.#fenced && !this.#paused;
    }
    connectSocket(socket, admission) {
        if (this.#allowed()) this.#room.connect(socket, admission);
        else socket.close(1012, 'Raid authority fenced');
    }
    seatRequest(packet) {
        if (packet?.type !== 'raid-star-seat' || packet.epoch !== this.#epoch || !this.#allowed())
            return null;
        if (!Number.isSafeInteger(packet.id) || packet.id < 1) return null;
        let value;
        if (packet.kind === 'occupancy') value = this.#room.occupancy();
        else if (packet.kind === 'reserve' || packet.kind === 'reserveParty')
            value = this.#room.reserve({
                partySize:
                    packet.kind === 'reserveParty' ? (packet.options?.partySize ?? 0) : undefined,
                emptyBattle: packet.options?.emptyBattle === true,
                playingOnly: packet.options?.playingOnly === true,
            });
        else return null;
        return { type: 'raid-star-seat-reply', epoch: this.#epoch, id: packet.id, value };
    }
    occupancy() {
        return this.#room.occupancy();
    }
    cancelReservation(ticket) {
        return this.#allowed() && this.#room.cancelReservation(ticket);
    }
    reserve(options) {
        return this.#allowed() ? this.#room.reserve(options) : null;
    }
    connect(channel, admission) {
        if (channel.readyState !== 'open') throw new Error('Raid relay channel must be open');
        this.connectSocket(new RtcRelaySocket(channel, RAID_CHANNELS.snapshotBytes), admission);
    }
    pauseForCutover(options) {
        if (!this.#allowed()) return null;
        const cutoff = this.#room.pauseForCutover(options);
        if (!cutoff) return null;
        this.#paused = true;
        this.#deadline.stop();
        return cutoff;
    }
}
export function createBrowserRaidRelay(options) {
    return new BrowserRaidRelay(options);
}
