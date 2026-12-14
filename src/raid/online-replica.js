import { createRegionInputClient } from '../vendor/gamekit/multiplayer.js';
import { RAID_CHANNELS } from './network-settings.js';

export function createOnlineReplica(
    controller,
    { group, tick, admissions },
    localPlayerId,
    { socket, readInbox, checkpoint, onRestore, onTick, membership, onCorrection },
) {
    return controller.createRollbackReplica({
        group,
        tick,
        admissions,
        allowPartialFirstBatch: true,
        localPlayerId,
        pollAcceptedCommands: socket.pollEarlyFrames
            ? (accept) =>
                  socket.pollEarlyFrames((buffer) =>
                      readInbox().receiveCommands(new Uint8Array(buffer), accept),
                  )
            : undefined,
        adapter: {
            saveGraph: checkpoint.saveGraph,
            loadGraph: (graph) => onRestore(checkpoint.loadGraph(graph)),
            estimateGraphBytes: checkpoint.estimateGraphBytes,
            exportConfirmed: checkpoint.exportConfirmed,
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
    return createRegionInputClient({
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
}
