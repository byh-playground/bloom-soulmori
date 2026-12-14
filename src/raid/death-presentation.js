import { createDeathTumble } from './death-tumble.js';
import { createSoulReturn } from './soul-return.js';
import { captureRaidRenderPose, applyRaidRenderPose } from './render-presentation.js';
import { DUNGEON, time } from './simulation/rules.js';

function ease(value) {
    const t = Math.min(1, Math.max(0, value));
    return t * t * (3 - 2 * t);
}

export function resultDelay(reason) {
    if (reason === 'eliminated') return 2600;
    if (reason === 'timeout') return 1800;
    return DUNGEON.resultDelayMs;
}

// Copies are presentation-only; rollback and late join can reuse the replicated death tick.
function createDeathSamples() {
    const events = new WeakMap();
    function fall(body, direction, units, wisps) {
        const sources = [];
        if (body.participant.phase === 'eliminated') {
            for (const u of units) {
                if (!u.isUserSoul || u.ownerId !== body.id) continue;
                const pos =
                    u.hp > 0 ? u.root.position : wisps.find((w) => w.soul === u)?.group.position;
                if (pos) sources.push(pos.clone());
            }
        }
        events.set(body, {
            tick: body.deathTick,
            origin: body.deathOrigin.clone(),
            direction: direction.clone(),
            sources,
        });
    }

    function rescue(body, tick) {
        const previous = events.get(body);
        events.set(body, {
            ...(previous?.tick === body.deathTick ? previous : {}),
            tick: body.deathTick,
            origin: body.root.position.clone(),
            rescueTick: tick,
        });
    }

    return { events, fall, rescue };
}

function poseDeathBody(tumble, hidden, u, elapsed, direction, reduced) {
    if (u.root.visible) {
        if (elapsed < DUNGEON.reviveMs) {
            // Ease into the last tumble, then catch up before the first bounce.
            const slow =
                !reduced && u.participant.phase === 'eliminated' && elapsed < 420
                    ? 50 * Math.sin((Math.PI * elapsed) / 420)
                    : 0;
            tumble.apply(u, elapsed - slow, direction, reduced);
        } else {
            u.root.visible = false;
            hidden.push(u.root);
        }
    }
}

function createReturnDisplay(lights, tumble, events) {
    const hidden = [];
    const returning = new Set();
    const empty = [];
    function showPlayer(u, tick, reason, endMs, reduced) {
        const record = events.get(u);
        const event = record?.tick === u.deathTick ? record : null;
        if (u.hp > 0) {
            if (event?.rescueTick != null && tick >= event.rescueTick) {
                const ms = time.tickToMs(tick - event.rescueTick) + endMs;
                if (ms < 650) lights.draw(event.origin, empty, ms, 'rescue', reduced);
            }
            return;
        }
        if (!u.deathOrigin || u.deathTick < 0) return;
        const prior = time.tickToMs(Math.max(0, tick - u.deathTick));
        const elapsed = prior + endMs;
        poseDeathBody(tumble, hidden, u, elapsed, event?.direction, reduced);
        if (u.participant.phase !== 'eliminated') return;
        if (reason === 'eliminated') {
            // Souls already waiting for rescue join the final ascent.
            const ms = Math.max(endMs, Math.min(1650, elapsed));
            lights.draw(u.deathOrigin, event?.sources ?? empty, ms, 'wipe', reduced);
        } else if (!reduced && elapsed < 1650 && event?.sources) {
            lights.draw(u.deathOrigin, event.sources, elapsed, 'fallen', reduced);
            returning.add(u.id);
        }
    }
    function begin(players, tick, reason, endMs, reduced) {
        returning.clear();
        lights.begin();
        for (const player of players.values()) showPlayer(player, tick, reason, endMs, reduced);
        lights.end();
    }
    function restore() {
        tumble.restore();
        for (const node of hidden) node.visible = true;
        hidden.length = 0;
    }
    return { begin, restore, returning };
}

function createBossVictoryPose(boss) {
    const poses = [boss.root, boss.torso, boss.leftArmPivot, boss.rightArmPivot].map((node) => ({
        node,
        pose: {},
    }));
    let posed = false;
    function victoryPose(reason, elapsed, reduced) {
        if (!reason || reduced) return 0;
        const ms = elapsed - (reason === 'timeout' ? 0 : 750);
        if (ms <= 0) return 0;
        const rise = ease(ms / 500);
        const pose = rise * (0.85 + 0.15 * Math.cos(Math.max(0, ms - 500) * 0.011));
        for (const item of poses) captureRaidRenderPose(item.pose, item.node);
        posed = true;
        boss.root.position.y *= 1 - rise;
        boss.root.rotation.x -= pose * 0.21;
        boss.root.position.y += 0.26 * pose;
        boss.torso.rotation.x *= 1 - rise;
        boss.rightArmPivot.rotation.z -= pose * 1.7;
        boss.leftArmPivot.rotation.z += pose * 1.7;
        return pose;
    }

    function restore() {
        if (!posed) return;
        for (const item of poses) applyRaidRenderPose(item.node, item.pose);
        posed = false;
    }
    return { victoryPose, restore };
}

function deathFocusWeight(timeout, final, age, reason, endMs) {
    return timeout
        ? ease(endMs / 380)
        : ease(age / 215) *
              (reason ? 1 : 1 - ease((age - (final ? 1100 : 430)) / (final ? 550 : 370)));
}

function focusWeights(player, tick, reason, endMs, weights) {
    const dying = player.hp <= 0 && player.deathOrigin;
    const age = dying ? time.tickToMs(Math.max(0, tick - player.deathTick)) + endMs : Infinity;
    const final = player.participant.phase === 'eliminated';
    const focusEnd = final ? 1650 : DUNGEON.reviveMs;
    if (!reason && age >= focusEnd) return false;
    const timeout = reason === 'timeout';
    const pullback = reason ? ease((endMs - (timeout ? 370 : 1250)) / (timeout ? 1120 : 1230)) : 0;
    const weight = deathFocusWeight(timeout, final, age, reason, endMs);
    weights.timeout = timeout;
    weights.final = final;
    weights.pullback = pullback;
    weights.weight = weight;
    return !(weight <= 0 && !pullback);
}

function createDeathCamera(THREE, camera, camOffset, boss) {
    const shot = camera.clone();
    const center = new THREE.Vector3();
    const weights = {};
    return function frame(view, player, tick, reason, endMs, reduced) {
        if (reduced) return view;
        if (!focusWeights(player, tick, reason, endMs, weights)) return view;
        const { timeout, final, pullback, weight } = weights;
        shot.copy(view, false);
        center.copy(timeout ? boss.root.position : (player.deathOrigin ?? player.root.position));
        if (reason) center.lerp(boss.root.position, pullback * 0.72);
        center.y = 1.5 + pullback * 3.8;
        center.add(camOffset);
        shot.position.lerp(center, weight * 0.83);
        shot.zoom = view.zoom * (1 + weight * (final || timeout ? 0.26 : 0.12) - pullback * 0.47);
        shot.updateProjectionMatrix();
        return shot;
    };
}

export function createDeathPresentation(THREE, scene, camera, camOffset, boss) {
    const { events, fall, rescue } = createDeathSamples();
    const display = createReturnDisplay(
        createSoulReturn(THREE, scene),
        createDeathTumble(THREE),
        events,
    );
    const victory = createBossVictoryPose(boss);
    return {
        fall,
        rescue,
        begin: display.begin,
        frame: createDeathCamera(THREE, camera, camOffset, boss),
        victoryPose: victory.victoryPose,
        restore() {
            display.restore();
            victory.restore();
        },
        returning: display.returning,
    };
}
