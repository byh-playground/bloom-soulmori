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
export function createRaidMeshIdentity({ authority, roomId, authSeat, socketForSeat, send }) {
    let epoch = null;
    const bindings = new Map();
    function current() {
        const owner = authority();
        if (
            !owner ||
            owner.roomId !== roomId ||
            !Number.isSafeInteger(owner.epoch) ||
            owner.epoch < 1 ||
            (epoch !== null && owner.epoch < epoch)
        )
            return null;
        if (owner.epoch !== epoch) {
            bindings.clear();
            epoch = owner.epoch;
        }
        return owner;
    }
    function bind(ownerSocket, packet) {
        const active = current();
        if (
            !active ||
            active.socket !== ownerSocket ||
            packet?.roomId !== roomId ||
            packet.epoch !== epoch ||
            !validBinding(packet.binding)
        )
            return false;
        const next = packet.binding;
        if (authSeat(socketForSeat(next.controlSeat)) !== next.controlSeat) return false;
        const old = bindings.get(next.controlSeat);
        if (
            old &&
            (next.connection <= old.connection ||
                next.playerId !== old.playerId ||
                next.index !== old.index)
        )
            return false;
        for (const entry of bindings.values()) {
            if (
                entry.controlSeat !== next.controlSeat &&
                (entry.playerId === next.playerId || entry.index === next.index)
            )
                return false;
        }
        bindings.set(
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
    function signal(socket, packet) {
        if (
            !current() ||
            packet?.roomId !== roomId ||
            packet.epoch !== epoch ||
            !SIGNALS.has(packet.message?.type) ||
            !identifier(packet.to)
        )
            return false;
        const from = authSeat(socket);
        const a = bindings.get(from);
        const b = bindings.get(packet.to);
        if (
            !a?.active ||
            !b?.active ||
            a === b ||
            socketForSeat(from) !== socket ||
            a.connection !== packet.fromConnection ||
            b.connection !== packet.toConnection ||
            (packet.message.type === 'offer' && a.index >= b.index) ||
            (packet.message.type === 'answer' && a.index <= b.index) ||
            JSON.stringify(packet.message).length > SIGNAL_MAX
        )
            return false;
        const target = socketForSeat(b.controlSeat);
        if (!target || authSeat(target) !== b.controlSeat) return false;
        return send(target, {
            type: 'raid-mesh-signal',
            roomId,
            epoch,
            from: a.controlSeat,
            to: b.controlSeat,
            fromConnection: a.connection,
            toConnection: b.connection,
            message: packet.message,
        });
    }
    function unbind(socket, connection) {
        if (!current()) return false;
        const seat = authSeat(socket);
        const entry = bindings.get(seat);
        if (!entry || entry.connection !== connection || socketForSeat(seat) !== socket)
            return false;
        // Keep the canonical room binding and generation floor until the epoch changes.
        // A released slot cannot be reassigned by an old signal or claim.
        bindings.set(seat, Object.freeze({ ...entry, active: false }));
        return true;
    }
    return Object.freeze({
        bind,
        signal,
        unbind,
        snapshot: () =>
            current()
                ? [...bindings.values()]
                      .filter((entry) => entry.active)
                      .sort((a, b) => a.index - b.index)
                : [],
    });
}
