// Callback ports supplied by the simulation, admission and presentation owners.
export class RaidConnectionCallbacks {
    #ports;
    constructor({
        onWelcome,
        onCredentials = () => {},
        onStart,
        onRestore,
        onCorrection = () => {},
        onConfirmedBoundary = () => {},
        onMissedRound,
        onEmote,
        onTick,
        onState,
    }) {
        this.#ports = {
            onWelcome,
            onCredentials,
            onStart,
            onRestore,
            onCorrection,
            onConfirmedBoundary,
            onMissedRound,
            onEmote,
            onTick,
            onState,
        };
    }

    state(...args) {
        (0, this.#ports.onState)(...args);
    }
    credentials(value) {
        (0, this.#ports.onCredentials)(value);
    }
    start(value) {
        (0, this.#ports.onStart)(value);
    }
    welcome(value) {
        (0, this.#ports.onWelcome)(value);
    }
    confirmed(boundary) {
        (0, this.#ports.onConfirmedBoundary)(boundary);
    }
    get handlesMissedRound() {
        return Boolean(this.#ports.onMissedRound);
    }
    missedRound() {
        (0, this.#ports.onMissedRound)();
    }
    get simulation() {
        return {
            onTick: this.#ports.onTick,
            onCorrection: this.#ports.onCorrection,
            onRestore: this.#ports.onRestore,
        };
    }
    get emoteReceiver() {
        return this.#ports.onEmote;
    }
}
