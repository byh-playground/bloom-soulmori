import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { DUNGEON, RUNTIME, time } from './simulation/rules.js';
import * as THREE from '../vendor/three/three.module.js';

export class ArcherRevive {
    #ports;
    constructor({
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
        this.#ports = {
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
        };
    }
    revivePlayer(u) {
        const {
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
        } = this.#ports;
        const rescued = u.participant.phase === 'eliminated';
        if (raid.status !== 'playing' || !u.reviveBody(rescued)) return;
        resetArcherAction(u);
        u.protectImpact(950);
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
}

export class ArcherBowAction {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    updateBow(unit) {
        return unit.updateBow(this.#ports);
    }
}
export class BossMotionCapture {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    actionProgress(action) {
        const { clamp } = this.#ports;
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

    recordMotion() {
        const { boss, twin, motion, clock, secondBoar } = this.#ports;
        const a = boss.action;
        const shot = twin && a?.volley?.[1];
        motion.record({
            tick: clock.simTick,
            seconds: clock.simTimeMs / 1000,
            id: a?.id ?? 0,
            kind: a?.kind,
            phase: a?.phase ?? 'IDLE',
            t: this.actionProgress(a),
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
}

export class RaidCommandRunner {
    #ports;
    constructor(ports) {
        this.#ports = ports;
    }
    advanceRaidTick(commands) {
        const { simulateRaidTick, recordMotion } = this.#ports;
        simulateRaidTick(commands);
        recordMotion();
    }

    advanceSimulation(input = this.#ports.neutralInput) {
        const { readLocalId, record, online, stageLoot, publishLoot, clock } = this.#ports;
        const movement = Uint8Array.of(input[0], input[1], 0);
        const commands = [{ playerId: readLocalId(), payload: movement }];
        if (input[2]) {
            const dash = Uint8Array.of(128, 128, input[2]);
            commands.push({ playerId: readLocalId(), payload: dash });
        }
        this.advanceRaidTick(commands);
        if (record) record(commands);
        if (!online) {
            stageLoot(clock.simTick);
            publishLoot(clock.simTick + 1);
        }
    }
}

export class LocalRaidDriver {
    #neutralInput;
    #takeEdge;
    #advanceSimulation;
    inputSize = RUNTIME.inputSize;
    profile = { tickRate: RUNTIME.tickRate, maxCatchupSteps: RUNTIME.maxCatchupSteps };
    closed = false;
    resimulating = false;
    pace = 1;
    tick = 0;
    constructor({ resetInputs, neutralInput, takeEdge, advanceSimulation }) {
        this.releaseInput = resetInputs;
        this.#neutralInput = neutralInput;
        this.#takeEdge = takeEdge;
        this.#advanceSimulation = advanceSimulation;
    }
    poll() {}
    advance(input) {
        const packet = input?.length === RUNTIME.inputSize ? input : this.#neutralInput;
        const edge = this.#takeEdge(packet);
        this.#advanceSimulation(Uint8Array.of(packet[0], packet[1], edge));
        return { status: 'advanced', tick: ++this.tick };
    }
}
