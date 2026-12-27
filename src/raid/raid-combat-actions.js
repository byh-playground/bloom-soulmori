import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { DUNGEON, RUNTIME, time } from './simulation/rules.js';
import * as THREE from '../vendor/three/three.module.js';

export function updateDeathPose(u) {
    if (!u.deathOrigin || !u.root.visible) return;
    u.deathClock = time.advance(u.deathClock);
    if (time.done(u.deathClock)) u.root.visible = false;
}

export function createArcherRevive({
    raid,
    resetArcherAction,
    beginEmergence,
    restoreOwnedSouls,
    deathFx,
    clock,
    cue,
    readPlayer,
    spawnComicText,
    spawnShockwaveRing,
    spawnDebris,
}) {
    function revivePlayer(u) {
        const rescued = u.participant.phase === 'eliminated';
        if (raid.status !== 'playing' || u.hp > 0 || !u.participant.revive()) return;
        if (rescued) u.root.position.copy(u.deathOrigin);
        else u.root.position.set(0, 0, 14.5);
        u.hp = u.maxHp;
        u.shieldHp = u.participant.profile.shield;
        u.root.visible = true;
        u.deathOrigin = null;
        resetArcherAction(u);
        u.impactProtection = time.start(950);
        beginEmergence(u, 'revive');
        if (!rescued) restoreOwnedSouls(u);
        else {
            deathFx.rescue(u, clock.simTick);
            cue('soulRevive');
            if (u !== readPlayer())
                spawnComicText(u.root.position, '동료 복귀!', '#ffdb88', '17px');
        }
        spawnShockwaveRing(u.root.position, 3.1, 0xfde047);
        spawnDebris(u.root.position, 0xfde047, 14, 6);
        if (u === readPlayer())
            spawnComicText(
                u.root.position.clone().add(new THREE.Vector3(0, 3.8, 0)),
                rescued ? '구조 완료 · 부활 ' + DUNGEON.maxRevives + '회' : '본체 복귀!',
                '#fde047',
                '16px',
            );
    }

    return revivePlayer;
}

export function createBowTick({ isSoulEmerging, findBowTarget, clamp, fireBowVolley }) {
    function updateBow(u) {
        if (u.airborne || u.dashRemaining > 0 || isSoulEmerging(u)) return;
        const target = findBowTarget(u);
        if (!target) {
            u.shotCharge = Math.min(u.shotCharge, time.start(Math.round(u.attackIntervalMs * 0.4)));
            u.bowString.position.z = -0.28;
            u.nockedArrow.position.z = 0.15;
            u.nockedArrow.visible = true;
            return;
        }
        u.shotCharge = time.charge(u.shotCharge, u.attackIntervalMs);
        const drawProgress = clamp(u.shotCharge / time.start(u.attackIntervalMs), 0, 1);
        const pull = u.recoilAnim > 0 ? -0.15 * u.recoilAnim : drawProgress * 0.28;
        u.bowString.position.z = -0.28 - pull;
        u.nockedArrow.position.z = 0.15 - pull;
        u.nockedArrow.visible = u.recoilAnim < 0.25;
        u.armR.position.z = 0.1 - pull * 0.9;
        u.bowPivot.position.z = 0.52 - u.recoilAnim * 0.16;
        if (time.charged(u.shotCharge, u.attackIntervalMs)) {
            u.shotCharge = time.spend(u.shotCharge, u.attackIntervalMs);
            fireBowVolley(u, target);
        }
    }

    return updateBow;
}

export function createBossMotionCapture({ boss, twin, motion, clock, clamp, secondBoar }) {
    function actionProgress(action) {
        if (!action) return 0;
        const pattern = action.pattern;
        const duration =
            action.phase === 'WINDUP'
                ? pattern.windupMs
                : action.phase === 'ACTIVE'
                  ? pattern.activeMs
                  : pattern.recoveryMs;
        return clamp(time.elapsedMs(action.clock, duration) / duration, 0, 1);
    }

    function recordMotion() {
        const a = boss.action;
        const shot = twin && a?.volley?.[1];
        motion.record({
            tick: clock.simTick,
            seconds: clock.simTimeMs / 1000,
            id: a?.id ?? 0,
            kind: a?.kind,
            phase: a?.phase ?? 'IDLE',
            t: actionProgress(a),
            pattern: a?.pattern,
            windupMs: a?.pattern.windupMs,
            activeMs: a?.pattern.activeMs,
            recoveryMs: a?.pattern.recoveryMs,
            volley: a?.volley,
            stride: boss.leftLeg.rotation.x / 0.32,
            down: boss.state === 'DOWN',
            dead: boss.hp <= 0,
            phase2: boss.phase2,
            armor: boss.armorChunks.filter((c) => c.visible).length / boss.armorChunks.length,
            position: boss.root.position.clone(),
            yaw: boss.root.rotation.y,
            twin: twin && secondBoar(),
            twinYaw: shot
                ? fixedMath.atan2(shot.point.x - shot.start.x, shot.point.z - shot.start.z)
                : boss.root.rotation.y + Math.PI / 2,
        });
    }

    return { actionProgress, recordMotion };
}

export function createRaidCommandRunner({
    record,
    simulateRaidTick,
    recordMotion,
    neutralInput,
    readLocalId,
    online,
    stageLoot,
    publishLoot,
    clock,
}) {
    function advanceRaidTick(commands) {
        simulateRaidTick(commands);
        recordMotion();
    }

    function advanceSimulation(input = neutralInput) {
        const movement = Uint8Array.of(input[0], input[1], 0);
        const commands = [{ playerId: readLocalId(), payload: movement }];
        if (input[2]) {
            const dash = Uint8Array.of(128, 128, input[2]);
            commands.push({ playerId: readLocalId(), payload: dash });
        }
        advanceRaidTick(commands);
        if (record) record(commands);
        if (!online) {
            stageLoot(clock.simTick);
            publishLoot(clock.simTick + 1);
        }
    }

    return { advanceRaidTick, advanceSimulation };
}

export function createLocalRaidDriver({ resetInputs, neutralInput, takeEdge, advanceSimulation }) {
    return {
        inputSize: RUNTIME.inputSize,
        profile: { tickRate: RUNTIME.tickRate, maxCatchupSteps: RUNTIME.maxCatchupSteps },
        closed: false,
        resimulating: false,
        pace: 1,
        tick: 0,
        poll() {},
        releaseInput: resetInputs,
        advance(input) {
            const packet = input?.length === RUNTIME.inputSize ? input : neutralInput;
            const edge = takeEdge(packet);
            advanceSimulation(Uint8Array.of(packet[0], packet[1], edge));
            return { status: 'advanced', tick: ++this.tick };
        },
    };
}
