import { RaidCommandBatch } from './simulation/participant.js';
import { createRegionInputClient } from '../vendor/gamekit/multiplayer.js';
import { RAID_CHANNELS } from './network-settings.js';

export class OnlineReplicaPorts {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    static canPrime(replica, activation) {
        return replica.tick > activation && replica.sealedThrough - replica.tick <= 1;
    }
    pollAcceptedCommands(accept) {
        const { socket, readInbox } = this.#ports;
        return socket.pollEarlyFrames((buffer) =>
            readInbox().receiveCommands(new Uint8Array(buffer), accept),
        );
    }
    saveGraph(...args) {
        return this.#ports.checkpoint.saveGraph(...args);
    }
    loadGraph(graph) {
        const { checkpoint, onRestore } = this.#ports;
        return onRestore(checkpoint.loadGraph(graph));
    }
    estimateGraphBytes(...args) {
        return this.#ports.checkpoint.estimateGraphBytes(...args);
    }
    exportConfirmed(...args) {
        return this.#ports.checkpoint.exportConfirmed(...args);
    }
    step({ tick, commands, resimulating, predicted }) {
        const { onTick, membership } = this.#ports;
        onTick(commands, { tick, resimulating, predicted, membership: membership.get(tick) ?? [] });
    }
    receive(event) {
        if (event.type === 'reconciled' || event.type === 'prediction-reset')
            this.#ports.onCorrection(event);
    }
    connect(controller, { group, tick, admissions }, localPlayerId) {
        const { timing, socket } = this.#ports;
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
                ? this.pollAcceptedCommands.bind(this)
                : undefined,
            adapter: {
                saveGraph: this.saveGraph.bind(this),
                loadGraph: this.loadGraph.bind(this),
                estimateGraphBytes: this.estimateGraphBytes.bind(this),
                exportConfirmed: this.exportConfirmed.bind(this),
                step: this.step.bind(this),
            },
            onEvent: this.receive.bind(this),
        });
    }
}
export class OnlineInput {
    #client;
    #currentSocket;
    #listeners;
    constructor(replica, localPlayerId, { currentSocket, listeners, onReservation }) {
        this.submit = this.submit.bind(this);
        this.#currentSocket = currentSocket;
        this.#listeners = listeners;
        this.#client = createRegionInputClient({
            replica,
            localPlayerId,
            observer: true,
            transport: {
                send: this.#send.bind(this),
                subscribe: this.#subscribe.bind(this),
            },
            onReservation,
            onError: () => currentSocket()?.close(1012, 'Input continuity lost'),
        });
    }
    #send(bytes) {
        const socket = this.#currentSocket();
        if (socket?.readyState !== 1 || socket.bufferedAmount > RAID_CHANNELS.snapshotBytes)
            return false;
        socket.send(bytes);
        return true;
    }
    #subscribe(listener) {
        this.#listeners.add(listener);
        return () => this.#listeners.delete(listener);
    }
    get failed() {
        return this.#client.failed;
    }
    close() {
        return this.#client.close();
    }
    submit(sequence, payload, tick) {
        const accepted = this.#client.submit(sequence, payload, tick);
        const socket = this.#currentSocket();
        if (accepted && socket?.supportsProvisional)
            socket.publishProvisional({ sequence, payload, tick });
        return accepted;
    }
}
export class ProvisionalRaidInput {
    #worldForCurrent;
    #localId;
    constructor(socket, worldForCurrent, localId) {
        this.#worldForCurrent = worldForCurrent;
        this.#localId = localId;
        socket.addEventListener('raid-provisional', this.receive.bind(this));
    }
    receive({ data }) {
        const world = this.#worldForCurrent();
        const replica = world?.replica;
        if (
            !replica ||
            data?.epoch !== replica.group.epoch ||
            !RaidCommandBatch.valid(data.payload)
        )
            return;
        const playerId = replica.playerIdAt(data.playerIndex);
        if (playerId && playerId !== this.#localId())
            world.receiveAcceptedCommand({ ...data, playerId });
    }
}
