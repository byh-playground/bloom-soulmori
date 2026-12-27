import { BossMotion, BossRigProbeReader } from './boss-motion.js';
import { DeathTiming } from './death-presentation.js';
import { DASH_ROLL_RECOVERY_MS } from './dash-roll.js';
import { RaidRenderPose } from './render-presentation.js';
import { time } from './simulation/rules.js';

export class RaidWorldPresentation {
    static #unitIntensity(value) {
        return Math.max(0, Math.min(1, value));
    }
    static finaleElapsed(ending, { onlineConfig, finaleStarted, raid }) {
        return !ending
            ? 0
            : onlineConfig
              ? Math.max(0, performance.now() - finaleStarted)
              : time.elapsedMs(raid.resultClock, DeathTiming.resultDelay(ending));
    }

    static paintFinaleFade(ending, endMs, { finale, onlineConfig, hurtFlash }) {
        if (!ending) return;
        const fade = RaidWorldPresentation.#unitIntensity(endMs / DeathTiming.resultDelay(ending));
        finale.style.setProperty('--fade', String(0.13 + 0.85 * fade ** 3));
        if (ending === 'timeout')
            finale.firstElementChild.style.opacity = String(
                Math.min(1, endMs / 180, Math.max(0, (1640 - endMs) / 390)),
            );
        if (onlineConfig)
            document.getElementById('hurt-overlay').style.opacity = String(
                hurtFlash * Math.max(0, 1 - endMs / 240),
            );
    }

    static applyDashPoses(units, player, dashRoll, isSoulEmerging) {
        let localRoll = null;
        for (const u of units) {
            if (!u.root.visible || !u.rig.visible || u.hp <= 0 || u.airborne || isSoulEmerging(u))
                continue;
            const active = u.dashRemaining > 0;
            const recovery =
                u.dashVisualClock > 0
                    ? DASH_ROLL_RECOVERY_MS - time.remainingMs(u.dashVisualClock)
                    : Infinity;
            if (active || (recovery >= 0 && recovery < DASH_ROLL_RECOVERY_MS)) {
                const phase = dashRoll.apply(u, !active, recovery / DASH_ROLL_RECOVERY_MS);
                if (u === player) localRoll = phase;
            }
        }
        return localRoll;
    }

    #view;
    #probeReader;
    #lastMotion = null;
    #motionFrame = 0;
    #volleyPoseBackups = [];

    constructor(view) {
        this.#view = view;
    }

    get lastMotion() {
        return this.#lastMotion;
    }

    #applyBossFrame(ending, motionTick, endMs, triumph) {
        const {
            boss,
            simTick,
            motion,
            onlineConfig,
            chestMain,
            correctedFlash,
            flashing,
            twin,
            creature,
            giant,
        } = this.#view;
        const pose = motion.sample(ending ? simTick : motionTick, simTick);
        if (!ending && !onlineConfig) {
            boss.root.position.copy(pose.position);
            boss.root.rotation.y = pose.yaw;
        }
        const hitMesh = boss.phase2 ? boss.coreMesh : chestMain;
        pose.flash = flashing.has(hitMesh)
            ? RaidWorldPresentation.#unitIntensity(hitMesh.userData.flashTimer / 0.065)
            : correctedFlash;
        pose.seconds += endMs / 1000;
        // Combat ticks stop at the result, but the collapse still has to finish.
        if (pose.dead) pose.deadAmount = Math.min(1, pose.deadAmount + endMs / 160);
        if (triumph)
            Object.assign(pose, {
                kind: 'SLAM',
                phase: 'WINDUP',
                t: triumph,
                down: false,
                downAmount: 0,
                flash: 0,
                triumph: true,
            });
        const primary = twin ? BossMotion.twinPose(pose, false) : pose;
        if (creature) creature.animate(primary);
        else if (!triumph) giant.animate(pose);
        if (twin) {
            twin.root.position.copy(pose.twin);
            twin.root.rotation.y = pose.twinYaw;
            twin.animate(BossMotion.twinPose(pose, true));
        }
        this.#captureBossDebug(primary);
    }

    #captureBossDebug(primary) {
        const { debug, simTick, boss, THREE, creature, twin, giant } = this.#view;
        if (!debug) return;
        this.#probeReader ??= new BossRigProbeReader(THREE);
        const { id, kind, phase, t, seconds, flash, armor } = primary;
        this.#lastMotion = {
            id,
            kind,
            phase,
            t,
            seconds,
            flash,
            armor,
            simTick,
            renderFrame: ++this.#motionFrame,
            rigClass: (creature ?? giant).constructor.name,
            creatureMounted: creature?.root.parent === boss.root,
            twinMounted: Boolean(twin?.root.parent),
            yaw: boss.root.rotation.y,
            probes: this.#probeReader.snapshot(
                creature?.root ?? boss.root,
                (creature ?? giant).probes,
            ),
        };
    }

    #applyResonancePose() {
        const { resonanceDraws, isSoulEmerging } = this.#view;
        const volleyPoseBackups = this.#volleyPoseBackups;
        for (const [unit, { shot, pose }] of resonanceDraws) {
            // Visual only. Dash, movement, automatic fire and checkpoints keep their own pose.
            if (unit.hp <= 0 || unit.airborne || unit.dashRemaining > 0 || isSoulEmerging(unit))
                continue;
            volleyPoseBackups.push([
                unit,
                unit.root.rotation.y,
                unit.bowString.position.z,
                unit.nockedArrow.position.z,
                unit.nockedArrow.visible,
                unit.armR.position.z,
            ]);
            const { x, z } = unit.root.position;
            unit.root.rotation.y = Math.atan2(shot.end.x - x, shot.end.z - z);
            unit.bowString.position.z = -0.28 - pose.draw;
            unit.nockedArrow.position.z = 0.15 - pose.draw;
            unit.nockedArrow.visible = pose.visible;
            unit.armR.position.z = 0.1 - pose.draw * 0.9;
        }
    }

    #restoreResonancePose() {
        const volleyPoseBackups = this.#volleyPoseBackups;
        for (const [unit, yaw, stringZ, arrowZ, nocked, armZ] of volleyPoseBackups) {
            unit.root.rotation.y = yaw;
            unit.bowString.position.z = stringZ;
            unit.nockedArrow.position.z = arrowZ;
            unit.nockedArrow.visible = nocked;
            unit.armR.position.z = armZ;
        }
        volleyPoseBackups.length = 0;
    }

    #paintWorldAndHud(view, normalView, charging, release, timeMs) {
        const {
            archerPresentation,
            actorFrame,
            artLandscape,
            artPost,
            scene,
            spectatorTarget,
            player,
            THREE,
            artPostEnabled,
            pointToPlayer,
            drawLootIcons,
            fieldLoot,
            raid,
            emotes,
            preview,
            referenceArt,
            soulOwners,
            soulWisps,
            drawSoulTimers,
            units,
            drawMainSouls,
            players,
        } = this.#view;
        if (view !== normalView) archerPresentation.render(actorFrame.units, view);
        artLandscape.update(timeMs / 1000);
        artPost.render(
            scene,
            view,
            (spectatorTarget()?.target ?? player).root.position
                .clone()
                .add(new THREE.Vector3(0, 1.2, 0)),
            false,
            artPostEnabled,
            // Avoid resizing the per-actor atlas on every cinematic zoom frame.
            view === normalView ? actorFrame : undefined,
        );
        pointToPlayer(view, charging, release);
        drawLootIcons?.(fieldLoot, view, raid.status === 'playing');
        emotes?.draw(view);
        if (!preview && !referenceArt)
            soulOwners.drawDrops(soulWisps, view, raid.status === 'playing');
        drawSoulTimers?.(units, player, view, raid.status === 'playing', soulOwners.owners);
        drawMainSouls?.(players, player, view, raid.status === 'playing', soulOwners.owners);
    }

    #bowCue = { charging: false, release: 0, strength: 0 };

    #prepareWorld() {
        const { drawLootMarkers, fieldLoot, debug, actorFrame, actors } = this.#view;
        drawLootMarkers?.(fieldLoot);
        if (!debug) return;
        for (const { root } of actorFrame.units)
            if (!actors.registry.has(root)) throw Error('미등록 전투 액터를 그릴 수 없습니다.');
    }

    #drawWarnings(ending, reduced) {
        const { boss, actionProgress, drawEncounter, drawVolley, warning, charge, telegraph } =
            this.#view;
        const action = ending ? null : boss.action;
        const pattern = action?.pattern;
        const t = actionProgress(action);
        drawEncounter(action, pattern, t, boss.root.position);
        drawVolley(action, t);
        warning.disk.visible = !(charge && action?.kind === 'LEAP');
        if (telegraph.visible && action) {
            warning.update(action, pattern, time.remainingMs(action.clock), reduced);
        }
    }

    #updateLocalBowCue(player, reduced) {
        const { scatterEvery, playerRing } = this.#view;
        const charging = player.shotCount === (player.specialty?.every ?? scatterEvery) - 1;
        const release = player.lastShotScatter ? player.recoilAnim : 0;
        const draw = charging
            ? RaidWorldPresentation.#unitIntensity(
                  player.shotCharge / time.start(player.attackIntervalMs),
              )
            : 0;
        const strength = reduced ? Number(charging) : Math.max(draw, release);
        playerRing.material.color.setHex(charging ? 0xffdf4c : release ? 0xfffbe5 : 0x43f9ff);
        playerRing.scale.setScalar(reduced ? 1 : 1 - draw * 0.16 + release * 0.4);
        this.#bowCue.charging = charging;
        this.#bowCue.release = release;
        this.#bowCue.strength = strength;
    }

    draw(view, timeMs, motionTick = this.#view.simTick) {
        const {
            raid,
            simTick,
            reducedMotion,
            deathFx,
            player,
            volleyNumbers,
            volleyNumberClock,
            renderBackups,
            units,
            dashRoll,
            isSoulEmerging,
            players,
            dashTrail,
            soulOwners,
            soulWisps,
        } = this.#view;
        this.#prepareWorld();
        const ending = this.#view.finaleStarted !== null ? raid.reason : null;
        const endMs = RaidWorldPresentation.finaleElapsed(ending, this.#view);
        const reduced = reducedMotion.matches;
        RaidWorldPresentation.paintFinaleFade(ending, endMs, this.#view);
        const normalView = view;
        view = deathFx.frame(view, player, simTick, ending, endMs, reduced);
        volleyNumbers.draw(view, volleyNumberClock(), innerWidth, innerHeight, reduced);
        const triumph = deathFx.victoryPose(ending, endMs, reduced);
        this.#drawWarnings(ending, reducedMotion.matches);
        this.#updateLocalBowCue(player, reducedMotion.matches);
        const { charging, release, strength } = this.#bowCue;
        // Only the local bow changes. Keep its original atlas batch and
        // restore the visual exaggeration before the next simulation tick.
        const arrow = player.nockedArrow;
        const arrowWidth = arrow.scale.x;
        const arrowHeight = arrow.scale.y;
        const glow = arrow.material.emissiveIntensity;
        try {
            for (const item of renderBackups) RaidRenderPose.capture(item.pose, item.node);
            this.#applyBossFrame(ending, motionTick, endMs, triumph);
            arrow.scale.x *= 1 + strength * 2;
            arrow.scale.y *= 1 + strength * 2;
            arrow.material.emissiveIntensity += strength * 2;
            const localRoll = RaidWorldPresentation.applyDashPoses(
                units,
                player,
                dashRoll,
                isSoulEmerging,
            );
            deathFx.begin(players, simTick, ending, endMs, reduced);
            dashTrail?.draw(player, localRoll, timeMs);
            soulOwners.prepare(players, player, units, soulWisps);
            this.#applyResonancePose();
            this.#paintWorldAndHud(view, normalView, charging, release, timeMs);
        } finally {
            this.#restoreResonancePose();
            for (const item of renderBackups) RaidRenderPose.apply(item.node, item.pose);
            deathFx.restore();
            arrow.scale.x = arrowWidth;
            arrow.scale.y = arrowHeight;
            arrow.material.emissiveIntensity = glow;
            dashRoll.restore();
        }
    }
}
