import { createDeathTumble } from './death-tumble.js';
import { createSoulReturn } from './soul-return.js';
import { captureRaidRenderPose, applyRaidRenderPose } from './render-presentation.js';
import { DUNGEON, time } from './simulation/rules.js';

class DeathTiming {
    static ease(value) {
        const t = Math.min(1, Math.max(0, value));
        return t * t * (3 - 2 * t);
    }

    static resultDelay(reason) {
        if (reason === 'eliminated') return 2600;
        if (reason === 'timeout') return 1800;
        return DUNGEON.resultDelayMs;
    }
}
export const resultDelay = DeathTiming.resultDelay;

// Copies are presentation-only; rollback and late join can reuse the replicated death tick.
class DeathSamples {
    #events = new WeakMap();
    get(body) {
        return this.#events.get(body);
    }
    fall(body, direction, units, wisps) {
        const sources = [];
        if (body.participant.phase === 'eliminated') {
            for (const u of units) {
                if (!u.isUserSoul || u.ownerId !== body.id) continue;
                const pos =
                    u.hp > 0 ? u.root.position : wisps.find((w) => w.soul === u)?.group.position;
                if (pos) sources.push(pos.clone());
            }
        }
        this.#events.set(body, {
            tick: body.deathTick,
            origin: body.deathOrigin.clone(),
            direction: direction.clone(),
            sources,
        });
    }

    rescue(body, tick) {
        const previous = this.#events.get(body);
        this.#events.set(body, {
            ...(previous?.tick === body.deathTick ? previous : {}),
            tick: body.deathTick,
            origin: body.root.position.clone(),
            rescueTick: tick,
        });
    }
}

class DeathReturnDisplay {
    #lights;
    #tumble;
    #events;
    #hidden = [];
    #returning = new Set();
    #empty = [];
    constructor(lights, tumble, events) {
        this.#lights = lights;
        this.#tumble = tumble;
        this.#events = events;
    }
    get returning() {
        return this.#returning;
    }
    #poseDeathBody(tumble, hidden, u, elapsed, direction, reduced) {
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

    #showPlayer(u, tick, reason, endMs, reduced) {
        const record = this.#events.get(u);
        const event = record?.tick === u.deathTick ? record : null;
        if (u.hp > 0) {
            if (event?.rescueTick != null && tick >= event.rescueTick) {
                const ms = time.tickToMs(tick - event.rescueTick) + endMs;
                if (ms < 650) this.#lights.draw(event.origin, this.#empty, ms, 'rescue', reduced);
            }
            return;
        }
        if (!u.deathOrigin || u.deathTick < 0) return;
        const prior = time.tickToMs(Math.max(0, tick - u.deathTick));
        const elapsed = prior + endMs;
        this.#poseDeathBody(this.#tumble, this.#hidden, u, elapsed, event?.direction, reduced);
        if (u.participant.phase !== 'eliminated') return;
        if (reason === 'eliminated') {
            // Souls already waiting for rescue join the final ascent.
            const ms = Math.max(endMs, Math.min(1650, elapsed));
            this.#lights.draw(u.deathOrigin, event?.sources ?? this.#empty, ms, 'wipe', reduced);
        } else if (!reduced && elapsed < 1650 && event?.sources) {
            this.#lights.draw(u.deathOrigin, event.sources, elapsed, 'fallen', reduced);
            this.#returning.add(u.id);
        }
    }
    begin(players, tick, reason, endMs, reduced) {
        this.#returning.clear();
        this.#lights.begin();
        for (const player of players.values())
            this.#showPlayer(player, tick, reason, endMs, reduced);
        this.#lights.end();
    }
    restore() {
        this.#tumble.restore();
        for (const node of this.#hidden) node.visible = true;
        this.#hidden.length = 0;
    }
}

class BossVictoryPose {
    #boss;
    #poses;
    #posed = false;
    constructor(boss) {
        this.#boss = boss;
        this.#poses = [boss.root, boss.torso, boss.leftArmPivot, boss.rightArmPivot].map(
            (node) => ({
                node,
                pose: {},
            }),
        );
    }
    victoryPose(reason, elapsed, reduced) {
        const boss = this.#boss;
        if (!reason || reduced) return 0;
        const ms = elapsed - (reason === 'timeout' ? 0 : 750);
        if (ms <= 0) return 0;
        const rise = DeathTiming.ease(ms / 500);
        const pose = rise * (0.85 + 0.15 * Math.cos(Math.max(0, ms - 500) * 0.011));
        for (const item of this.#poses) captureRaidRenderPose(item.pose, item.node);
        this.#posed = true;
        boss.root.position.y *= 1 - rise;
        boss.root.rotation.x -= pose * 0.21;
        boss.root.position.y += 0.26 * pose;
        boss.torso.rotation.x *= 1 - rise;
        boss.rightArmPivot.rotation.z -= pose * 1.7;
        boss.leftArmPivot.rotation.z += pose * 1.7;
        return pose;
    }

    restore() {
        if (!this.#posed) return;
        for (const item of this.#poses) applyRaidRenderPose(item.node, item.pose);
        this.#posed = false;
    }
}

class DeathCamera {
    static #deathFocusWeight(timeout, final, age, reason, endMs) {
        return timeout
            ? DeathTiming.ease(endMs / 380)
            : DeathTiming.ease(age / 215) *
                  (reason
                      ? 1
                      : 1 - DeathTiming.ease((age - (final ? 1100 : 430)) / (final ? 550 : 370)));
    }

    static #focusWeights(player, tick, reason, endMs, weights) {
        const dying = player.hp <= 0 && player.deathOrigin;
        const age = dying ? time.tickToMs(Math.max(0, tick - player.deathTick)) + endMs : Infinity;
        const final = player.participant.phase === 'eliminated';
        const focusEnd = final ? 1650 : DUNGEON.reviveMs;
        if (!reason && age >= focusEnd) return false;
        const timeout = reason === 'timeout';
        const pullback = reason
            ? DeathTiming.ease((endMs - (timeout ? 370 : 1250)) / (timeout ? 1120 : 1230))
            : 0;
        const weight = DeathCamera.#deathFocusWeight(timeout, final, age, reason, endMs);
        weights.timeout = timeout;
        weights.final = final;
        weights.pullback = pullback;
        weights.weight = weight;
        return !(weight <= 0 && !pullback);
    }

    #shot;
    #center;
    #weights = {};
    #camOffset;
    #boss;
    constructor(THREE, camera, camOffset, boss) {
        this.#shot = camera.clone();
        this.#center = new THREE.Vector3();
        this.#camOffset = camOffset;
        this.#boss = boss;
    }
    frame(view, player, tick, reason, endMs, reduced) {
        const shot = this.#shot,
            center = this.#center,
            weights = this.#weights,
            boss = this.#boss,
            camOffset = this.#camOffset;
        if (reduced) return view;
        if (!DeathCamera.#focusWeights(player, tick, reason, endMs, weights)) return view;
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
    }
}

export class DeathPresentation {
    #samples = new DeathSamples();
    #display;
    #victory;
    #camera;
    constructor(THREE, scene, camera, camOffset, boss) {
        this.#display = new DeathReturnDisplay(
            createSoulReturn(THREE, scene),
            createDeathTumble(THREE),
            this.#samples,
        );
        this.#victory = new BossVictoryPose(boss);
        this.#camera = new DeathCamera(THREE, camera, camOffset, boss);
    }
    fall(...args) {
        return this.#samples.fall(...args);
    }
    rescue(...args) {
        return this.#samples.rescue(...args);
    }
    begin(...args) {
        return this.#display.begin(...args);
    }
    frame(...args) {
        return this.#camera.frame(...args);
    }
    victoryPose(...args) {
        return this.#victory.victoryPose(...args);
    }
    restore() {
        this.#display.restore();
        this.#victory.restore();
    }
    get returning() {
        return this.#display.returning;
    }
}
export function createDeathPresentation(...args) {
    return new DeathPresentation(...args);
}
