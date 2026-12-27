import { PixelMotion } from './actor-pixel-motion.js';

const radius = 3.5; // covers the bow, sideways poses and the death pose around the feet
class ActorRasterConfig {
    static apply(
        { worldSize, outputSize, worldDepth, offset, worldBlock, actorBlock, actorRasterSize },
        density,
        config,
    ) {
        worldSize.value.set(config.width, config.height);
        outputSize.value.set(config.outWidth, config.outHeight);
        worldDepth.value = config.depth;
        offset.value = config.offset;
        worldBlock.value = config.zoom;
        actorBlock.value = Math.max(1, Math.round(config.zoom / density));
        // Both grids use whole output pixels. Cancel the world camera's padded
        // viewport scale, then project into the actor tile at its own density.
        actorRasterSize.value
            .copy(worldSize.value)
            .multiplyScalar(worldBlock.value / actorBlock.value);
    }
}
class ActorAtlasPlacement {
    #ports;
    #columns = 0;
    #rows = 0;
    #slotBudget;
    #layoutScale = 0;
    #viewKey = '';
    #layout = { cols: 0, tile: 0, changed: false };
    constructor(
        renderer,
        maxActors,
        { actorBlock, tileSize, atlasSize },
        target,
        state,
        reserveSlots,
    ) {
        this.#ports = {
            renderer,
            maxActors,
            actorBlock,
            tileSize,
            atlasSize,
            target,
            state,
            reserveSlots,
        };
        this.#slotBudget = Math.min(4, maxActors);
    }
    updateLayout(units, camera, config) {
        const {
            renderer,
            maxActors,
            actorBlock,
            tileSize,
            atlasSize,
            target,
            state,
            reserveSlots,
        } = this.#ports;
        const layout = this.#layout;
        let count = 0;
        for (const { root, rig } of units) if (root.visible && rig.visible) count++;
        // Grow in buckets so the title/solo case doesn't reserve the full raid atlas.
        while (this.#slotBudget < count && this.#slotBudget < maxActors) {
            this.#slotBudget = Math.min(this.#slotBudget * 2, maxActors);
        }
        // The atlas uses compatible size on viewport changes; each slot is an odd grid so
        // the root projects to a texel center, even after a fractional world translation.
        const scale =
            (config.outHeight / (actorBlock.value * (camera.top - camera.bottom))) * camera.zoom;
        const tile = 2 * Math.ceil(radius * scale) + 3;
        const tilesPerSide = Math.floor(renderer.capabilities.maxTextureSize / tile);
        const budget = Math.max(
            this.#slotBudget,
            Math.min(maxActors, reserveSlots, tilesPerSide * tilesPerSide),
        );
        const cols = Math.min(tilesPerSide, Math.ceil(Math.sqrt(budget)));
        const rowCount = Math.ceil(budget / Math.max(1, cols));
        if (cols < 1 || rowCount * tile > renderer.capabilities.maxTextureSize) return null;
        const key = camera.quaternion
            .toArray()
            .map((n) => Math.round(n * 100000))
            .join(',');
        const layoutChanged =
            tileSize.value !== tile ||
            this.#columns !== cols ||
            this.#rows !== rowCount ||
            Math.abs(scale - this.#layoutScale) > 1e-8 ||
            this.#viewKey !== key;
        if (layoutChanged) {
            this.#columns = cols;
            this.#rows = rowCount;
            this.#layoutScale = scale;
            this.#viewKey = key;
            tileSize.value = tile;
            atlasSize.value.set(cols * tile, this.#rows * tile);
            target.setSize(cols * tile, this.#rows * tile);
            state.invalidate();
        }
        layout.cols = cols;
        layout.tile = tile;
        layout.changed = layoutChanged;
        return layout;
    }
}
class ActorAtlasTracking {
    #T;
    #maxActors;
    #state;
    #anchor;
    #list = [];
    #dirty = [];
    #owners = [];
    #tracked = new WeakMap();
    constructor(T, maxActors, state) {
        this.#T = T;
        this.#maxActors = maxActors;
        this.#state = state;
        this.#anchor = new T.Vector3();
    }
    get list() {
        return this.#list;
    }
    get dirty() {
        return this.#dirty;
    }
    get tracked() {
        return this.#tracked;
    }
    clear() {
        this.#list.length = 0;
        this.#dirty.length = 0;
    }

    #projectUnit(u, slot, archer, camera, rasterCamera, config, frame, layout) {
        const T = this.#T,
            anchor = this.#anchor,
            tracked = this.#tracked,
            owners = this.#owners;
        const { root } = u;
        let r = tracked.get(root);
        if (!r) {
            r = {
                signature: archer.createSignature(u),
                motion: new PixelMotion(T, frame.tickMs, 3),
                projected: new T.Vector3(),
            };
            tracked.set(root, r);
        }
        r.tx = ((slot % layout.cols) + 0.5) * layout.tile;
        r.ty = (Math.floor(slot / layout.cols) + 0.5) * layout.tile;
        r.slotChanged = owners[slot] !== root;
        owners[slot] = root;
        r.isUserSoul = u.isUserSoul;
        // Rendering can ease the already predicted position, but never write it back.
        const position =
            root === frame.localRoot ? r.motion.sample(root.position, frame.time) : root.position;
        anchor.copy(position).project(camera);
        r.px = (anchor.x + 1) * config.outWidth * 0.5;
        r.py = (anchor.y + 1) * config.outHeight * 0.5;
        r.z = anchor.z * 0.5;
        r.projected.copy(root.position).project(rasterCamera);
        return r;
    }
    trackUnits(units, archer, camera, rasterCamera, config, frame, layout) {
        const maxActors = this.#maxActors,
            state = this.#state,
            list = this.#list,
            dirty = this.#dirty,
            owners = this.#owners;
        camera.updateMatrixWorld();
        rasterCamera.updateMatrixWorld();
        let i = 0;
        for (const u of units) {
            const { root, rig } = u;
            if (!root.visible || !rig.visible) continue;
            if (i >= maxActors) return false;
            root.updateMatrixWorld(true);
            const r = this.#projectUnit(
                u,
                i++,
                archer,
                camera,
                rasterCamera,
                config,
                frame,
                layout,
            );
            const poseChanged = archer.changed(u, r.signature);
            if (layout.changed || !state.initialized || r.slotChanged || poseChanged) {
                dirty.push(r);
            }
            r.unit = u;
            list.push(r);
        }
        // A retired slot must not keep a removed archer and its rig alive.
        // Reusing this atlas tile will now mark it dirty, even for the same root.
        owners.length = i;
        return true;
    }
}

export class ActorAtlasState {
    #initialized = false;
    get initialized() {
        return this.#initialized;
    }
    markInitialized() {
        this.#initialized = true;
    }
    invalidate() {
        this.#initialized = false;
    }
}
export class ActorTiles {
    #uniforms;
    #density;
    #placement;
    #tracking;
    constructor(T, renderer, maxActors, uniforms, target, density, state, reserveSlots = 4) {
        this.#uniforms = uniforms;
        this.#density = density;
        this.#placement = new ActorAtlasPlacement(
            renderer,
            maxActors,
            uniforms,
            target,
            state,
            reserveSlots,
        );
        this.#tracking = new ActorAtlasTracking(T, maxActors, state);
    }
    get list() {
        return this.#tracking.list;
    }
    get dirty() {
        return this.#tracking.dirty;
    }
    get tracked() {
        return this.#tracking.tracked;
    }
    prepare(units, archer, camera, rasterCamera, config, frame) {
        this.#tracking.clear();
        ActorRasterConfig.apply(this.#uniforms, this.#density, config);
        const layout = this.#placement.updateLayout(units, camera, config);
        return Boolean(
            layout &&
            this.#tracking.trackUnits(units, archer, camera, rasterCamera, config, frame, layout),
        );
    }
}
