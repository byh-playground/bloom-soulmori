const SIGNAL_MAX = 65_536;
const SIGNALS = new Set(['offer', 'answer', 'ice', 'bye']);

const identifier = (value) => typeof value === 'string' && value.length > 0 && value.length <= 128;

function validBinding(data) {
    return (
        identifier(data?.controlSeat) &&
        identifier(data?.playerId) &&
        Number.isSafeInteger(data?.index) &&
        data.index >= 0 &&
        data.index < 256 &&
        Number.isSafeInteger(data?.connection) &&
        data.connection > 0 &&
        Number.isSafeInteger(data.activeAt) &&
        data.activeAt >= 0
    );
}

/** Scoped to one room object; public admission must supply live authenticated WSS seat resolution.
 * Canonical simulation IDs are announced by the active confirmation owner after gameplay admission,
 * never by a direct RTC message. This authenticates identity, not a payload or a seal.
 */
class RaidMeshIdentity {
    #authority;
    #roomId;
    #authSeat;
    #socketForSeat;
    #send;
    #epoch = null;
    #bindings = new Map();

    constructor({ authority, roomId, authSeat, socketForSeat, send }) {
        this.#authority = authority;
        this.#roomId = roomId;
        this.#authSeat = authSeat;
        this.#socketForSeat = socketForSeat;
        this.#send = send;
    }
    #current() {
        const owner = this.#authority();
        if (
            !owner ||
            owner.roomId !== this.#roomId ||
            !Number.isSafeInteger(owner.epoch) ||
            owner.epoch < 1 ||
            (this.#epoch !== null && owner.epoch < this.#epoch)
        )
            return null;
        if (owner.epoch !== this.#epoch) {
            this.#bindings.clear();
            this.#epoch = owner.epoch;
        }
        return owner;
    }
    bind(ownerSocket, packet) {
        const active = this.#current();
        if (
            !active ||
            active.socket !== ownerSocket ||
            packet?.roomId !== this.#roomId ||
            packet.epoch !== this.#epoch ||
            !validBinding(packet.binding)
        )
            return false;
        const next = packet.binding;
        if (this.#authSeat(this.#socketForSeat(next.controlSeat)) !== next.controlSeat)
            return false;
        const old = this.#bindings.get(next.controlSeat);
        if (
            old &&
            (next.connection <= old.connection ||
                next.playerId !== old.playerId ||
                next.index !== old.index)
        )
            return false;
        for (const entry of this.#bindings.values()) {
            if (
                entry.controlSeat !== next.controlSeat &&
                (entry.playerId === next.playerId || entry.index === next.index)
            )
                return false;
        }
        this.#bindings.set(
            next.controlSeat,
            Object.freeze({
                controlSeat: next.controlSeat,
                playerId: next.playerId,
                index: next.index,
                connection: next.connection,
                activeAt: next.activeAt,
                active: true,
            }),
        );
        return true;
    }
    signal(socket, packet) {
        if (
            !this.#current() ||
            packet?.roomId !== this.#roomId ||
            packet.epoch !== this.#epoch ||
            !SIGNALS.has(packet.message?.type) ||
            !identifier(packet.to)
        )
            return false;
        const from = this.#authSeat(socket);
        const a = this.#bindings.get(from);
        const b = this.#bindings.get(packet.to);
        if (
            !a?.active ||
            !b?.active ||
            a === b ||
            this.#socketForSeat(from) !== socket ||
            a.connection !== packet.fromConnection ||
            b.connection !== packet.toConnection ||
            (packet.message.type === 'offer' && a.index >= b.index) ||
            (packet.message.type === 'answer' && a.index <= b.index) ||
            JSON.stringify(packet.message).length > SIGNAL_MAX
        )
            return false;
        const target = this.#socketForSeat(b.controlSeat);
        if (!target || this.#authSeat(target) !== b.controlSeat) return false;
        return this.#send(target, {
            type: 'raid-mesh-signal',
            roomId: this.#roomId,
            epoch: this.#epoch,
            from: a.controlSeat,
            to: b.controlSeat,
            fromConnection: a.connection,
            toConnection: b.connection,
            message: packet.message,
        });
    }
    unbind(socket, connection) {
        if (!this.#current()) return false;
        const seat = this.#authSeat(socket);
        const entry = this.#bindings.get(seat);
        if (!entry || entry.connection !== connection || this.#socketForSeat(seat) !== socket)
            return false;
        // Keep the canonical room binding and generation floor until the this.#epoch changes.
        // A released slot cannot be reassigned by an old signal or claim.
        this.#bindings.set(seat, Object.freeze({ ...entry, active: false }));
        return true;
    }
    snapshot() {
        return this.#current()
            ? [...this.#bindings.values()]
                  .filter((entry) => entry.active)
                  .sort((a, b) => a.index - b.index)
            : [];
    }
}
export function createRaidMeshIdentity(options) {
    return new RaidMeshIdentity(options);
}
