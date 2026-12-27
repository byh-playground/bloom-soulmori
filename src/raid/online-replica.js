import { RaidCommandBatch } from './simulation/participant.js';
import { createRegionInputClient } from '../vendor/gamekit/multiplayer.js';
import { RAID_CHANNELS } from './network-settings.js';

export function createOnlineReplica(
    controller,
    { group, tick, admissions },
    localPlayerId,
    { socket, readInbox, checkpoint, onRestore, onTick, membership, onCorrection, timing },
) {
    return controller.createRollbackReplica({
        group,
        tick,
        admissions,
        allowPartialFirstBatch: true,
        localPlayerId,
        ...(timing && {
            resolveReservationTick: timing.resolveReservationTick.bind(timing),
            resolvePredictionTarget: timing.resolvePredictionTarget.bind(timing),
        }),
        pollAcceptedCommands: socket.pollEarlyFrames
            ? (accept) =>
                  socket.pollEarlyFrames((buffer) =>
                      readInbox().receiveCommands(new Uint8Array(buffer), accept),
                  )
            : undefined,
        adapter: {
            saveGraph: checkpoint.saveGraph.bind(checkpoint),
            loadGraph: (graph) => onRestore(checkpoint.loadGraph(graph)),
            estimateGraphBytes: checkpoint.estimateGraphBytes.bind(checkpoint),
            exportConfirmed: checkpoint.exportConfirmed.bind(checkpoint),
            step({ tick, commands, resimulating, predicted }) {
                onTick(commands, {
                    tick,
                    resimulating,
                    predicted,
                    membership: membership.get(tick) ?? [],
                });
            },
        },
        onEvent(event) {
            if (event.type === 'reconciled' || event.type === 'prediction-reset')
                onCorrection(event);
        },
    });
}

export function createOnlineInput(
    replica,
    localPlayerId,
    { currentSocket, listeners, onReservation },
) {
    const client = createRegionInputClient({
        replica,
        localPlayerId,
        observer: true,
        transport: {
            send(bytes) {
                const socket = currentSocket();
                if (socket?.readyState !== 1 || socket.bufferedAmount > RAID_CHANNELS.snapshotBytes)
                    return false;
                socket.send(bytes);
                return true;
            },
            subscribe(listener) {
                listeners.add(listener);
                return () => listeners.delete(listener);
            },
        },
        onReservation,
        onError: () => currentSocket()?.close(1012, 'Input continuity lost'),
    });
    return {
        get failed() {
            return client.failed;
        },
        close: client.close,
        submit(sequence, payload, tick) {
            const accepted = client.submit(sequence, payload, tick);
            const socket = currentSocket();
            if (accepted && socket?.supportsProvisional)
                socket.publishProvisional({ sequence, payload, tick });
            return accepted;
        },
    };
}

export function bindProvisionalRaidInput(socket, worldForCurrent, localId) {
    socket.addEventListener('raid-provisional', ({ data }) => {
        const world = worldForCurrent();
        const replica = world?.replica;
        if (
            !replica ||
            data?.epoch !== replica.group.epoch ||
            !RaidCommandBatch.valid(data.payload)
        )
            return;
        const playerId = replica.playerIdAt(data.playerIndex);
        if (playerId && playerId !== localId()) world.receiveAcceptedCommand({ ...data, playerId });
    });
}

export function canPrimeOnlineRaid(replica, activation) {
    return replica.tick > activation && replica.sealedThrough - replica.tick <= 1;
}
