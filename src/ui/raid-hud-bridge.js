import { createRaidHud } from './raid-hud.js';
import { ResonanceRules } from '../raid/simulation/resonance.js';
import { DUNGEON, time } from '../raid/simulation/rules.js';
import { BOSS_DEPTH } from '../dungeon/simulation/route.js';

function createSpectating(players, readPlayer) {
    let followId = null;
    function spectatorTarget(next = false) {
        const player = readPlayer();
        if (player.participant.phase !== 'eliminated') return null;
        const candidates = Array.from(players.values()).filter(
            (body) => body !== player && !body.offline && body.hp > 0,
        );
        const index = candidates.findIndex((body) => body.id === followId);
        const target = candidates[index < 0 ? 0 : next ? (index + 1) % candidates.length : index];
        followId = target?.id ?? null;
        return {
            target,
            count: candidates.length,
            name: target?.nickname || (target ? '동료 궁수' : '동료 복귀 대기'),
            progress: player.participant.rescueProgress,
        };
    }
    return {
        spectatorTarget,
        setFollowId: (id) => {
            followId = id;
        },
    };
}

function activeRoomHint(dungeon) {
    if (dungeon.trap)
        return dungeon.remaining ? '함정방 · 유도해서 수호몹 처치' : '문 열림 · 함정을 피해 탈출';
    if (!dungeon.remaining) return '문이 열렸어요 · 세 문 중 하나로 이동';
    return `남은 몹 ${dungeon.remaining}${dungeon.reserves ? ` · 대기 증원 ${dungeon.reserves}` : ''}`;
}

export function createRoomNotice(roomNotice, dungeon, raid, fieldLoot) {
    let lastRoomHint = '';
    return function updateDungeonHint(simTick) {
        if (!roomNotice) return;
        document.body.classList.toggle('dungeon-rooms', dungeon.active);
        const message = dungeon.active
            ? `방 ${dungeon.depth}/${BOSS_DEPTH} · ${activeRoomHint(dungeon)}`
            : raid.lootUntil !== null
              ? `보스 처치 · 장비에 다가가 루팅 ${Math.max(0, Math.ceil(time.tickToMs(raid.lootUntil - simTick) / 1000))}초`
              : `마지막 방 ${BOSS_DEPTH}/${BOSS_DEPTH}`;
        const hint =
            dungeon.active && fieldLoot.drops.length
                ? `${message} · 주울 장비 ${fieldLoot.drops.length}`
                : message;
        if (hint !== lastRoomHint) roomNotice.textContent = lastRoomHint = hint;
        roomNotice.toggleAttribute(
            'hidden',
            (!dungeon.active && raid.lootUntil === null) || raid.status !== 'playing',
        );
    };
}

function countRaidHudUnits(units, player, onlineConfig, isSoulEmerging) {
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

function showWarningForPlayer(boss, player, currentSoulHazard, planarDistance) {
    const action = boss.action;
    const canLocateVolley =
        action?.kind === 'BOLT' && action.volley?.length && player.id >= 0 && player.hp > 0;
    const hazard = canLocateVolley ? currentSoulHazard(player.root.position) : null;
    const personalWarning =
        !canLocateVolley ||
        Boolean(hazard && planarDistance(player.root.position, hazard.center) <= hazard.radius);
    return personalWarning;
}

function createSpectatingHud(spectatorTarget, setFollowId, commands, resetInputs, view) {
    let wasSpectating = false;
    return function spectatorStatus(outcome) {
        const spectating = outcome ? null : spectatorTarget();
        if (Boolean(spectating) !== wasSpectating) {
            wasSpectating = Boolean(spectating);
            setFollowId(spectating?.target?.id ?? null);
            commands.clearHeld();
            resetInputs();
            if (!spectating && !outcome) view.focus({ preventScroll: true });
        }
        return spectating;
    };
}

function currentOutcome(onlineConfig, settlement, raid) {
    return onlineConfig
        ? settlement.result?.outcome
        : raid.status === 'playing'
          ? null
          : raid.status;
}

function canShowResonance(outcome, raid, ready, commands, player, dungeon, findBowTarget) {
    return (
        !outcome &&
        raid.status === 'playing' &&
        ready &&
        !commands.moving &&
        ResonanceRules.canUseResonance(player) &&
        (!dungeon?.active || Boolean(findBowTarget(player)))
    );
}

function createHudUpdater(options, notice, spectator, renderHud) {
    const { boss, players, dungeon, readPlayer, onlineConfig, raid, commands } = options;
    return function updateRaidHud(animateDashCharge = false) {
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
        notice(simTick);
        const outcome = currentOutcome(onlineConfig, settlement, raid);
        const { fighters, souls, activeSouls } = countRaidHudUnits(
            units,
            player,
            onlineConfig,
            isSoulEmerging,
        );
        const spectating = spectator(outcome);
        const ready = !onlineConfig || onlineReady();
        renderHud({
            personalWarning: showWarningForPlayer(boss, player, currentSoulHazard, planarDistance),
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
            resonanceReady: canShowResonance(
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
    };
}

export function createRaidHudBridge(options) {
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
    const { spectatorTarget, setFollowId } = createSpectating(players, readPlayer);
    const { roomNotice, dungeon, raid, fieldLoot, commands, resetInputs, view } = options;
    const notice = createRoomNotice(roomNotice, dungeon, raid, fieldLoot);
    const spectator = createSpectatingHud(
        spectatorTarget,
        setFollowId,
        commands,
        resetInputs,
        view,
    );
    const renderHud = createRaidHud({
        onNextSpectator() {
            spectatorTarget(true);
            updateRaidHud();
        },
        firstRaid,
        boss,
        combat,
        dungeonTier,
        weapon: equippedWeapon,
        online: Boolean(onlineConfig),
    });

    if (rehearsal) document.getElementById('raid-mode').textContent = '연습';
    const updateRaidHud = createHudUpdater(options, notice, spectator, renderHud);
    return { spectatorTarget, updateRaidHud };
}
