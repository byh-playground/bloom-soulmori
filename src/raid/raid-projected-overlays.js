import * as THREE from '../vendor/three/three.module.js';
import { OnlineNameLabels } from '../ui/online-raid-ui.js';
import { DUNGEON, time } from './simulation/rules.js';
import { DashRollPose, DashRollTrail, DASH_ROLL_RECOVERY_MS } from './dash-roll.js';
import { RaidWorldPresentation } from './raid-world-presentation.js';

export class ProjectedOverlays {
    #ports;
    #nameLabels;
    #roll;
    #trail;
    constructor({ markers, visual, actorView, hud }) {
        const nameLabels = new OnlineNameLabels(
            markers.labels,
            new THREE.Vector3(),
            DUNGEON.rescueRadius,
        );
        const roll = new DashRollPose();
        const trail = visual.reducedMotion.matches
            ? null
            : new DashRollTrail(THREE, visual.scene, visual.boxGeo);
        this.#ports = { markers, visual, actorView, hud };
        this.#nameLabels = nameLabels;
        this.#roll = roll;
        this.#trail = trail;
    }
    decorate(player, now) {
        const { markers, visual, actorView } = this.#ports,
            roll = this.#roll,
            trail = this.#trail;
        const { units } = visual.actors;
        const { players, wisps } = actorView;
        markers.soulOwners.prepare(players, player, units, wisps);
        let localRoll = null;
        for (const unit of units) {
            if (!unit.isPlayer && !unit.isUserSoul) continue;
            if (
                !unit.root.visible ||
                !unit.rig.visible ||
                unit.hp <= 0 ||
                unit.airborne ||
                unit.emergenceKind
            )
                continue;
            const active = unit.dashRemaining > 0;
            const elapsed =
                unit.dashVisualClock > 0
                    ? DASH_ROLL_RECOVERY_MS - time.remainingMs(unit.dashVisualClock)
                    : Infinity;
            if (!active && !(elapsed >= 0 && elapsed < DASH_ROLL_RECOVERY_MS)) continue;
            const phase = roll.apply(unit, !active, elapsed / DASH_ROLL_RECOVERY_MS);
            if (unit === player) localRoll = phase;
        }
        trail?.draw(player, localRoll, now);
    }
    overlay(player, camera, localSeat) {
        const { markers, visual, actorView, hud } = this.#ports,
            nameLabels = this.#nameLabels;
        const { units } = visual.actors;
        const { players, wisps } = actorView;
        const { owners } = markers.soulOwners;
        nameLabels.syncNames(players, localSeat, owners, camera);
        markers.soulOwners.drawDrops(wisps, camera, hud.isPlaying());
        markers.drawSoulTimers?.(units, player, camera, hud.isPlaying(), owners);
        markers.drawMainSouls?.(players, player, camera, hud.isPlaying(), owners);
    }
    restore() {
        this.#roll.restore();
    }
}

export class ProjectedFramePainter {
    #ports;
    constructor({
        visual,
        scene,
        camera,
        clock,
        encounter,
        hud,
        overlays,
        painter,
        playerForPaint,
        markers,
        seat,
        actorView,
        foundation,
    }) {
        this.#ports = {
            visual,
            scene,
            camera,
            clock,
            encounter,
            hud,
            overlays,
            painter,
            playerForPaint,
            markers,
            seat,
            actorView,
            foundation,
        };
    }
    draw(now, dt) {
        const {
            visual,
            scene,
            camera,
            clock,
            encounter,
            hud,
            overlays,
            painter,
            playerForPaint,
            markers,
            seat,
            actorView,
            foundation,
        } = this.#ports;
        const {
            drawArrows,
            drawLoot,
            drawLootIcons,
            loot,
            updateCamera,
            bossView,
            stuckArrows,
            actorFrame,
        } = painter;

        const player = playerForPaint();
        if (!player) return;
        updateCamera(dt);
        visual.advanceEffects(dt);
        stuckArrows.advance(dt);
        const ending = encounter.finaleClock.started == null ? null : encounter.raid.reason;
        const endMs = ending ? Math.max(0, now - encounter.finaleClock.started) : 0;
        const reduced = visual.reducedMotion.matches;
        const view = encounter.deathFx.frame(camera, player, clock.simTick, ending, endMs, reduced);
        RaidWorldPresentation.paintFinaleFade(ending, endMs, {
            finale: encounter.finale,
            onlineConfig: true,
            hurtFlash: visual.screenEffects.hurtFlash,
        });
        bossView.draw(ending, endMs, encounter.deathFx.victoryPose(ending, endMs, reduced));
        encounter.deathFx.begin(actorView.players, clock.simTick, ending, endMs, reduced);
        drawArrows(view);
        drawLoot(loot);
        visual.artLandscape.update(now / 1000);
        actorFrame.localRoot = player.root;
        actorFrame.time = now;
        const focus = (hud.target() ?? player).root.position
            .clone()
            .add(new THREE.Vector3(0, 1.2, 0));
        overlays.decorate(player, now);
        try {
            if (view !== camera) visual.archerPresentation.render(actorFrame.units, view);
            visual.artPost.render(
                scene,
                view,
                focus,
                false,
                visual.artControls.enabled,
                view === camera ? actorFrame : undefined,
            );
        } finally {
            overlays.restore();
            encounter.deathFx.restore();
        }
        markers.pointToPlayer(view, false, 0);
        overlays.overlay(player, view, seat());
        foundation.emoteLifecycle?.current?.draw(view);
        drawLootIcons(loot, view, hud.isPlaying());
    }
}
