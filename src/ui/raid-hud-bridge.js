import { RaidHud } from './raid-hud.js';
import { ResonanceRules } from '../raid/simulation/resonance.js';
import { DUNGEON, time } from '../raid/simulation/rules.js';
import { BOSS_DEPTH } from '../dungeon/simulation/route.js';

class RaidSpectatorSelection {
    #followId = null;
    #players;
    #readPlayer;
    constructor(players, readPlayer) {
        this.#players = players;
        this.#readPlayer = readPlayer;
    }
    spectatorTarget(next = false) {
        const players = this.#players,
            readPlayer = this.#readPlayer;
        const player = readPlayer();
        if (player.participant.phase !== 'eliminated') return null;
        const candidates = Array.from(players.values()).filter(
            (body) => body !== player && !body.offline && body.hp > 0,
        );
        const index = candidates.findIndex((body) => body.id === this.#followId);
        const target = candidates[index < 0 ? 0 : next ? (index + 1) % candidates.length : index];
        this.#followId = target?.id ?? null;
        return {
            target,
            count: candidates.length,
            name: target?.nickname || (target ? '동료 궁수' : '동료 복귀 대기'),
            progress: player.participant.rescueProgress,
        };
    }
    setFollowId(id) {
        this.#followId = id;
    }
}
export class RoomNotice {
    static #activeRoomHint(dungeon) {
        if (dungeon.trap)
            return dungeon.remaining
                ? '함정방 · 유도해서 수호몹 처치'
                : '문 열림 · 함정을 피해 탈출';
        if (!dungeon.remaining) return '문이 열렸어요 · 세 문 중 하나로 이동';
        return `남은 몹 ${dungeon.remaining}${dungeon.reserves ? ` · 대기 증원 ${dungeon.reserves}` : ''}`;
    }

    #ports;
    #lastRoomHint = '';
    constructor(roomNotice, dungeon, raid, fieldLoot) {
        this.#ports = { roomNotice, dungeon, raid, fieldLoot };
    }
    updateDungeonHint(simTick) {
        const { roomNotice, dungeon, raid, fieldLoot } = this.#ports;
        if (!roomNotice) return;
        document.body.classList.toggle('dungeon-rooms', dungeon.active);
        const message = dungeon.active
            ? `방 ${dungeon.depth}/${BOSS_DEPTH} · ${RoomNotice.#activeRoomHint(dungeon)}`
            : raid.lootUntil !== null
              ? `보스 처치 · 장비에 다가가 루팅 ${Math.max(0, Math.ceil(time.tickToMs(raid.lootUntil - simTick) / 1000))}초`
              : `마지막 방 ${BOSS_DEPTH}/${BOSS_DEPTH}`;
        const hint =
            dungeon.active && fieldLoot.drops.length
                ? `${message} · 주울 장비 ${fieldLoot.drops.length}`
                : message;
        if (hint !== this.#lastRoomHint) roomNotice.textContent = this.#lastRoomHint = hint;
        roomNotice.toggleAttribute(
            'hidden',
            (!dungeon.active && raid.lootUntil === null) || raid.status !== 'playing',
        );
    }
}

class RaidSpectatorStatus {
    #ports;
    #wasSpectating = false;
    constructor(spectatorTarget, setFollowId, commands, resetInputs, view) {
        this.#ports = { spectatorTarget, setFollowId, commands, resetInputs, view };
    }
    spectatorStatus(outcome) {
        const { spectatorTarget, setFollowId, commands, resetInputs, view } = this.#ports;
        const spectating = outcome ? null : spectatorTarget();
        if (Boolean(spectating) !== this.#wasSpectating) {
            this.#wasSpectating = Boolean(spectating);
            setFollowId(spectating?.target?.id ?? null);
            commands.clearHeld();
            resetInputs();
            if (!spectating && !outcome) view.focus({ preventScroll: true });
        }
        return spectating;
    }
}

export class RaidHudBridge {
    static #countRaidHudUnits(units, player, onlineConfig, isSoulEmerging) {
        let fighters = 0,
            souls = 0,
            activeSouls = 0;
        for (const u of units) {
            const active = u.hp > 0 && !isSoulEmerging(u);
            if (onlineConfig ? u.isPlayer && !u.offline : active) fighters++;
            if (!u.isUserSoul || u.ownerId !== player.id) continue;
            souls++;
            if (active) activeSouls++;
        }
        return { fighters, souls, activeSouls };
    }

    static #showWarningForPlayer(boss, player, currentSoulHazard, planarDistance) {
        const action = boss.action;
        const canLocateVolley =
            action?.kind === 'BOLT' && action.volley?.length && player.id >= 0 && player.hp > 0;
        const hazard = canLocateVolley ? currentSoulHazard(player.root.position) : null;
        const personalWarning =
            !canLocateVolley ||
            Boolean(hazard && planarDistance(player.root.position, hazard.center) <= hazard.radius);
        return personalWarning;
    }

    static #currentOutcome(onlineConfig, settlement, raid) {
        return onlineConfig
            ? settlement.result?.outcome
            : raid.status === 'playing'
              ? null
              : raid.status;
    }

    static #canShowResonance(outcome, raid, ready, commands, player, dungeon, findBowTarget) {
        return (
            !outcome &&
            raid.status === 'playing' &&
            ready &&
            !commands.moving &&
            ResonanceRules.canUseResonance(player) &&
            (!dungeon?.active || Boolean(findBowTarget(player)))
        );
    }

    #options;
    #selection;
    #notice;
    #spectator;
    #renderHud;
    constructor(options) {
        this.#options = options;
        const {
            players,
            readPlayer,
            firstRaid,
            boss,
            combat,
            dungeonTier,
            equippedWeapon,
            onlineConfig,
            rehearsal,
        } = options;
        const selection = new RaidSpectatorSelection(players, readPlayer);
        this.#selection = selection;
        const { roomNotice, dungeon, raid, fieldLoot, commands, resetInputs, view } = options;
        this.#notice = new RoomNotice(roomNotice, dungeon, raid, fieldLoot);
        this.#spectator = new RaidSpectatorStatus(
            selection.spectatorTarget.bind(selection),
            selection.setFollowId.bind(selection),
            commands,
            resetInputs,
            view,
        );
        this.#renderHud = new RaidHud({
            onNextSpectator: () => {
                selection.spectatorTarget(true);
                this.updateRaidHud();
            },
            firstRaid,
            boss,
            combat,
            dungeonTier,
            weapon: equippedWeapon,
            online: Boolean(onlineConfig),
        });

        if (rehearsal) document.getElementById('raid-mode').textContent = '연습';
    }
    spectatorTarget(next = false) {
        return this.#selection.spectatorTarget(next);
    }
    updateRaidHud(animateDashCharge = false) {
        const options = this.#options;
        const { boss, players, dungeon, readPlayer, onlineConfig, raid, commands } = options;
        if (!options.shouldDraw()) return;
        const {
            onlineReady,
            readTick,
            settlement,
            units,
            isSoulEmerging,
            currentSoulHazard,
            planarDistance,
            canStartDash,
            findBowTarget,
            soulWisps,
        } = options;
        const player = readPlayer();
        const simTick = readTick();
        this.#notice.updateDungeonHint(simTick);
        const outcome = RaidHudBridge.#currentOutcome(onlineConfig, settlement, raid);
        const { fighters, souls, activeSouls } = RaidHudBridge.#countRaidHudUnits(
            units,
            player,
            onlineConfig,
            isSoulEmerging,
        );
        const spectating = this.#spectator.spectatorStatus(outcome);
        const ready = !onlineConfig || onlineReady();
        this.#renderHud.render({
            personalWarning: RaidHudBridge.#showWarningForPlayer(
                boss,
                player,
                currentSoulHazard,
                planarDistance,
            ),
            animateDashCharge,
            remainingMs: Math.max(0, DUNGEON.raidLimitMs - time.tickToMs(simTick)),
            spectating,
            player,
            outcome,
            fighters,
            souls,
            activeSouls,
            markedSeeds: [...players.values()].filter((body) => body.seedDamage > 0).length,
            ready: ready && canStartDash(player),
            resonanceReady: RaidHudBridge.#canShowResonance(
                outcome,
                raid,
                ready,
                commands,
                player,
                dungeon,
                findBowTarget,
            ),
            inRange: Boolean(findBowTarget(player)),
            hasRemnants: soulWisps.some((w) => w.soul.ownerId === player.id),
        });
        if (dungeon?.active && !dungeon.remaining)
            document.getElementById('raid-guide').hidden = true;
    }
}
