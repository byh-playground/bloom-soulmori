import { RaidHud } from '../ui/raid-hud.js';
import { RoomNotice } from '../ui/raid-hud-bridge.js';
import { time } from './simulation/rules.js';

class WorkerSpectator {
    constructor({ readControls, readActor, redraw }) {
        this.#ports = { readControls, readActor, redraw };
    }
    #ports;
    #focusId = null;
    #wasSpectating = false;
    #targets = [];
    update(player, pool, eliminated) {
        const { readControls, readActor } = this.#ports;
        this.#targets = pool;
        if (eliminated !== this.#wasSpectating) {
            this.#wasSpectating = eliminated;
            readControls()?.resetInputs();
            if (!eliminated) readControls()?.view?.focus({ preventScroll: true });
        }
        if (!eliminated) {
            this.#focusId = null;
            return null;
        }
        const target = this.#targets.find(({ id }) => id === this.#focusId) ?? this.#targets[0];
        this.#focusId = target?.id ?? null;
        return {
            target: target && readActor(target.id),
            count: this.#targets.length,
            name: target?.name || (target ? '동료 궁수' : '동료 복귀 대기'),
            progress: player.participant.rescueProgress,
        };
    }
    next() {
        const { redraw } = this.#ports;
        if (!this.#targets.length) return;
        const index = this.#targets.findIndex((item) => item.id === this.#focusId);
        this.#focusId = this.#targets[(index + 1) % this.#targets.length].id;
        redraw();
    }
    target() {
        return this.#ports.readActor(this.#focusId);
    }
}

export class RaidWorkerHudView {
    #ports;
    #wireHud = null;
    #ready = false;
    #outcome = null;
    #raid = { status: 'playing', lootUntil: null };
    #room = {};
    #loot = { drops: [] };
    constructor({
        boss,
        combat,
        dungeonTier,
        weapon,
        firstRaid,
        readControls,
        readActor,
        roomNotice,
    }) {
        const spectator = new WorkerSpectator({
            readControls,
            readActor,
            redraw: () => this.redraw(),
        });
        const notifyRoom = new RoomNotice(roomNotice, this.#room, this.#raid, this.#loot);
        const draw = new RaidHud({
            boss,
            combat,
            dungeonTier,
            weapon,
            firstRaid,
            online: true,
            onNextSpectator: spectator.next.bind(spectator),
        });
        this.#ports = { boss, readControls, spectator, notifyRoom, draw };
    }
    redraw() {
        const { readControls, spectator, notifyRoom, draw } = this.#ports;
        if (!this.#wireHud) return;
        const { state, targets, room: projectedRoom } = this.#wireHud;
        Object.assign(this.#room, projectedRoom);
        this.#raid.status = projectedRoom.status;
        this.#raid.lootUntil = projectedRoom.lootUntil;
        const handsMoving = readControls()?.commands.moving;
        const eliminated = state.player.participant.phase === 'eliminated' && !this.#outcome;
        const spectating = spectator.update(state.player, targets, eliminated);
        notifyRoom.updateDungeonHint(projectedRoom.simTick);
        draw.render({
            ...state,
            ready: this.#ready && state.ready,
            outcome: this.#outcome,
            spectating,
            resonanceReady: this.#ready && state.resonanceReady && !handsMoving && !this.#outcome,
        });
        if (this.#room.active && !this.#room.remaining)
            document.getElementById('raid-guide').hidden = true;
    }
    update(message) {
        const { boss } = this.#ports;
        this.#wireHud = message;
        const { armor, ...meters } = message.boss;
        Object.assign(boss, meters);
        for (const [i, part] of boss.armorChunks.entries()) part.visible = armor[i];
        this.redraw();
    }
    setDrops(drops) {
        this.#loot.drops = drops;
    }
    setReady(value) {
        this.#ready = value;
        this.redraw();
    }
    setResult(value) {
        this.#outcome = value;
        this.redraw();
    }
    readSouls() {
        return this.#wireHud?.state.souls ?? 0;
    }
    readPlayer() {
        return this.#wireHud?.state.player;
    }
    canResonate() {
        return Boolean(this.#ready && this.#wireHud?.state.resonanceReady && !this.#outcome);
    }
    isPlaying() {
        return this.#raid.status === 'playing';
    }
    readTime() {
        return time.tickToMs(this.#room.simTick ?? 0);
    }
    target() {
        return this.#ports.spectator.target();
    }
}
