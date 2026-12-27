import { time } from './rules.js';

// Owns live result transitions; the enumerable lanes are the original replay/checkpoint DTO shape.
export class RaidRoundState {
    status = 'playing';
    reason = null;
    resultClock = 0;
    finishedAt = null;
    lootUntil = null;
    finish(ports, status, reason = null) {
        if (this.status !== 'playing') return;
        this.status = status;
        this.reason = reason;
        ports.onFinished();
        if (ports.online) this.finishedAt = ports.readAuthorityTick();
        else ports.onOfflineFinish(reason);
    }
    completion(ports) {
        return this.finish.bind(this, ports);
    }
    grantLootUntil(tick) {
        this.lootUntil = tick;
    }
    delayResult(delay) {
        this.resultClock = time.start(delay);
    }
    advanceResultClock() {
        this.resultClock = time.advance(this.resultClock);
    }
    abandon() {
        this.status = 'abandoned';
    }
    resume() {
        this.status = 'playing';
    }
    recordReason(reason) {
        this.reason = reason;
    }
    restore(snapshot) {
        Object.assign(this, snapshot);
    }
}
