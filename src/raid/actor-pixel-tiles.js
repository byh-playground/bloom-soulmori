import { createPixelMotion } from './actor-pixel-motion.js';

const radius = 3.5; // covers the bow, sideways poses and the death pose around the feet
function rasterConfig(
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
    actorRasterSize.value.copy(worldSize.value).multiplyScalar(worldBlock.value / actorBlock.value);
}

function createAtlasPlacement(
    renderer,
    maxActors,
    { actorBlock, tileSize, atlasSize },
    target,
    state,
    reserveSlots,
) {
    let columns = 0,
        rows = 0,
        slotBudget = Math.min(4, maxActors),
        layoutScale = 0,
        viewKey = '';
    const layout = { cols: 0, tile: 0, changed: false };
    return function updateLayout(units, camera, config) {
        let count = 0;
        for (const { root, rig } of units) if (root.visible && rig.visible) count++;
        // Grow in buckets so the title/solo case doesn't reserve the full raid atlas.
        while (slotBudget < count && slotBudget < maxActors) {
            slotBudget = Math.min(slotBudget * 2, maxActors);
        }
        // The atlas uses compatible size on viewport changes; each slot is an odd grid so
        // the root projects to a texel center, even after a fractional world translation.
        const scale =
            (config.outHeight / (actorBlock.value * (camera.top - camera.bottom))) * camera.zoom;
        const tile = 2 * Math.ceil(radius * scale) + 3;
        const tilesPerSide = Math.floor(renderer.capabilities.maxTextureSize / tile);
        const budget = Math.max(
            slotBudget,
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
            columns !== cols ||
            rows !== rowCount ||
            Math.abs(scale - layoutScale) > 1e-8 ||
            viewKey !== key;
        if (layoutChanged) {
            columns = cols;
            rows = rowCount;
            layoutScale = scale;
            viewKey = key;
            tileSize.value = tile;
            atlasSize.value.set(cols * tile, rows * tile);
            target.setSize(cols * tile, rows * tile);
            state.initialized = false;
        }
        layout.cols = cols;
        layout.tile = tile;
        layout.changed = layoutChanged;
        return layout;
    };
}

function createAtlasTracking(T, maxActors, state) {
    const anchor = new T.Vector3();
    const list = [],
        dirty = [],
        owners = [],
        tracked = new WeakMap();
    function projectUnit(u, slot, archer, camera, rasterCamera, config, frame, layout) {
        const { root } = u;
        let r = tracked.get(root);
        if (!r) {
            r = {
                signature: archer.createSignature(u),
                motion: createPixelMotion(T, frame.tickMs, 3),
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
            root === frame.localRoot ? r.motion(root.position, frame.time) : root.position;
        anchor.copy(position).project(camera);
        r.px = (anchor.x + 1) * config.outWidth * 0.5;
        r.py = (anchor.y + 1) * config.outHeight * 0.5;
        r.z = anchor.z * 0.5;
        r.projected.copy(root.position).project(rasterCamera);
        return r;
    }
    function trackUnits(units, archer, camera, rasterCamera, config, frame, layout) {
        camera.updateMatrixWorld();
        rasterCamera.updateMatrixWorld();
        let i = 0;
        for (const u of units) {
            const { root, rig } = u;
            if (!root.visible || !rig.visible) continue;
            if (i >= maxActors) return false;
            root.updateMatrixWorld(true);
            const r = projectUnit(u, i++, archer, camera, rasterCamera, config, frame, layout);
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
    return { list, dirty, tracked, trackUnits };
}

export function createActorTiles(
    T,
    renderer,
    maxActors,
    uniforms,
    target,
    density,
    state,
    reserveSlots = 4,
) {
    const updateRaster = (config) => rasterConfig(uniforms, density, config);
    const updateLayout = createAtlasPlacement(
        renderer,
        maxActors,
        uniforms,
        target,
        state,
        reserveSlots,
    );
    const { list, dirty, tracked, trackUnits } = createAtlasTracking(T, maxActors, state);
    return {
        list,
        dirty,
        tracked,
        prepare(units, archer, camera, rasterCamera, config, frame) {
            list.length = 0;
            dirty.length = 0;
            updateRaster(config);
            const layout = updateLayout(units, camera, config);
            return Boolean(
                layout && trackUnits(units, archer, camera, rasterCamera, config, frame, layout),
            );
        },
    };
}
