import { createRaidHud } from '../ui/raid-hud.js';
import { createRoomNotice } from '../ui/raid-hud-bridge.js';
import { time } from './simulation/rules.js';

function createSpectating({ readControls, readActor, redraw }) {
    let focusId = null;
    let wasSpectating = false;
    let targets = [];
    function update(player, pool, eliminated) {
        targets = pool;
        if (eliminated !== wasSpectating) {
            wasSpectating = eliminated;
            readControls()?.resetInputs();
            if (!eliminated) readControls()?.view?.focus({ preventScroll: true });
        }
        if (!eliminated) {
            focusId = null;
            return null;
        }
        const target = targets.find(({ id }) => id === focusId) ?? targets[0];
        focusId = target?.id ?? null;
        return {
            target: target && readActor(target.id),
            count: targets.length,
            name: target?.name || (target ? '동료 궁수' : '동료 복귀 대기'),
            progress: player.participant.rescueProgress,
        };
    }
    function next() {
        if (!targets.length) return;
        const index = targets.findIndex((item) => item.id === focusId);
        focusId = targets[(index + 1) % targets.length].id;
        redraw();
    }
    return { next, update, target: () => readActor(focusId) };
}

export function createRaidWorkerHudView({
    boss,
    combat,
    dungeonTier,
    weapon,
    firstRaid,
    readControls,
    readActor,
    roomNotice,
}) {
    let wireHud = null;
    let ready = false;
    let outcome = null;
    const raid = { status: 'playing', lootUntil: null };
    const room = {};
    const loot = { drops: [] };
    const spectator = createSpectating({ readControls, readActor, redraw });
    const notifyRoom = createRoomNotice(roomNotice, room, raid, loot);
    const draw = createRaidHud({
        boss,
        combat,
        dungeonTier,
        weapon,
        firstRaid,
        online: true,
        onNextSpectator: spectator.next,
    });
    function redraw() {
        if (!wireHud) return;
        const { state, targets, room: projectedRoom } = wireHud;
        Object.assign(room, projectedRoom);
        raid.status = projectedRoom.status;
        raid.lootUntil = projectedRoom.lootUntil;
        const handsMoving = readControls()?.commands.moving;
        const eliminated = state.player.participant.phase === 'eliminated' && !outcome;
        const spectating = spectator.update(state.player, targets, eliminated);
        notifyRoom(projectedRoom.simTick);
        draw({
            ...state,
            ready: ready && state.ready,
            outcome,
            spectating,
            resonanceReady: ready && state.resonanceReady && !handsMoving && !outcome,
        });
        if (room.active && !room.remaining) document.getElementById('raid-guide').hidden = true;
    }
    return {
        update(message) {
            wireHud = message;
            const { armor, ...meters } = message.boss;
            Object.assign(boss, meters);
            for (const [i, part] of boss.armorChunks.entries()) part.visible = armor[i];
            redraw();
        },
        setDrops(drops) {
            loot.drops = drops;
        },
        setReady(value) {
            ready = value;
            redraw();
        },
        setResult(value) {
            outcome = value;
            redraw();
        },
        readSouls() {
            return wireHud?.state.souls ?? 0;
        },
        readPlayer() {
            return wireHud?.state.player;
        },
        redraw,
        canResonate: () => Boolean(ready && wireHud?.state.resonanceReady && !outcome),
        isPlaying: () => raid.status === 'playing',
        readTime: () => time.tickToMs(room.simTick ?? 0),
        target: spectator.target,
    };
}
