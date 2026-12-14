import { createPixelQuads, pixelBatchExtension, writePixelQuads } from './actor-pixel-surface.js';
import { createActorTiles } from './actor-pixel-tiles.js';
export { createPixelMotion } from './actor-pixel-motion.js';

// The full instance batches still own archer meshes and normal shadows.
const ACTORS = 3;

function createAtlasTarget(T, hdr) {
    const target = new T.WebGLRenderTarget(1, 1, {
        type: hdr ? T.HalfFloatType : T.UnsignedByteType,
        minFilter: T.NearestFilter,
        magFilter: T.NearestFilter,
        depthBuffer: true,
    });
    target.depthTexture = new T.DepthTexture(1, 1, T.UnsignedIntType);
    target.texture.colorSpace = T.LinearSRGBColorSpace;
    return target;
}

function createActorUniforms(T) {
    const mode = { value: 0 };
    const worldSize = { value: new T.Vector2(1, 1) };
    const actorRasterSize = { value: new T.Vector2(1, 1) };
    const atlasSize = { value: new T.Vector2(1, 1) };
    const tileSize = { value: 1 };
    const worldDepth = { value: null };
    const offset = { value: null };
    const worldBlock = { value: 1 };
    const actorBlock = { value: 1 };
    const outputSize = { value: new T.Vector2() };
    return {
        mode,
        worldSize,
        actorRasterSize,
        atlasSize,
        tileSize,
        worldDepth,
        offset,
        worldBlock,
        actorBlock,
        outputSize,
    };
}

function createAtlasRenderer(
    T,
    renderer,
    target,
    mode,
    clearTiles,
    screenCamera,
    { dirty, tracked, state },
) {
    const atlasCamera = new T.OrthographicCamera();
    const clearColor = new T.Color();
    return function render(scene, archer, rasterCamera) {
        if (!dirty.length) return;
        const previousBackground = scene.background;
        const beforeWorldRender = scene.onBeforeRender;
        const updateWorld = scene.matrixWorldAutoUpdate;
        const previousClearAlpha = renderer.getClearAlpha();
        renderer.getClearColor(clearColor);
        const auto = renderer.autoClear,
            shadowAuto = renderer.shadowMap.autoUpdate;
        try {
            renderer.autoClear = false;
            renderer.shadowMap.autoUpdate = false;
            scene.background = null;
            // The world callback submits boss, stuck arrows and other unchanged batches.
            scene.onBeforeRender = T.Scene.prototype.onBeforeRender;
            renderer.setClearColor(0, 0);
            renderer.setRenderTarget(target);
            if (!state.initialized) renderer.clear();
            else {
                writePixelQuads(clearTiles, dirty);
                renderer.render(clearTiles.scene, screenCamera);
            }
            atlasCamera.copy(rasterCamera, false);
            atlasCamera.layers.set(ACTORS);
            archer.render(
                dirty.map((r) => r.unit),
                atlasCamera,
                tracked,
            );
            // Three uploads instanced attributes once per renderer frame. RenderStats
            // disables automatic resets, so advance its upload epoch without dropping counters.
            if (!renderer.info.autoReset) renderer.info.render.frame++;
            mode.value = 1;
            // The immediately preceding world pass already updated this scene.
            // Only instance attributes and the separate atlas camera changed.
            scene.matrixWorldAutoUpdate = false;
            renderer.render(scene, atlasCamera);
            state.initialized = true;
        } finally {
            mode.value = 0;
            scene.background = previousBackground;
            scene.matrixWorldAutoUpdate = updateWorld;
            scene.onBeforeRender = beforeWorldRender;
            renderer.shadowMap.autoUpdate = shadowAuto;
            renderer.autoClear = auto;
            renderer.setClearColor(clearColor, previousClearAlpha);
        }
    };
}

function createAtlasCompositor(renderer, screenCamera, solid, soul, list) {
    return function composite() {
        const auto = renderer.autoClear;
        renderer.autoClear = false;
        try {
            writePixelQuads(
                solid,
                list.filter((r) => !r.isUserSoul),
            );
            if (solid.geom.instanceCount) renderer.render(solid.scene, screenCamera);
            writePixelQuads(
                soul,
                list.filter((r) => r.isUserSoul).sort((a, b) => b.z - a.z),
            );
            if (soul.geom.instanceCount) renderer.render(soul.scene, screenCamera);
        } finally {
            renderer.autoClear = auto;
        }
    };
}

export function createActorPixelLayer(T, renderer, maxActors, hdr, grade, density, reserveSlots) {
    const target = createAtlasTarget(T, hdr);
    const uniforms = createActorUniforms(T);
    const { mode, actorRasterSize, atlasSize, tileSize, actorBlock } = uniforms;
    const fragment = {
        atlasSize,
        tileSize,
        worldSize: uniforms.worldSize,
        outputSize: uniforms.outputSize,
        worldDepth: uniforms.worldDepth,
        offset: uniforms.offset,
        worldBlock: uniforms.worldBlock,
        actorBlock,
        src: { value: target.texture },
        srcDepth: { value: target.depthTexture },
        ...grade.uniforms,
    };
    const clearTiles = createPixelQuads(T, 'clear', maxActors, { ...fragment }, grade.shader);
    const solid = createPixelQuads(T, 'solid', maxActors, { ...fragment }, grade.shader);
    const soul = createPixelQuads(T, 'soul', maxActors, { ...fragment }, grade.shader);
    const screenCamera = new T.Camera();
    const state = { initialized: false };
    const { list, dirty, tracked, prepare } = createActorTiles(
        T,
        renderer,
        maxActors,
        uniforms,
        target,
        density,
        state,
        reserveSlots,
    );
    renderer.domElement.addEventListener('webglcontextrestored', () => {
        state.initialized = false;
    });
    return {
        mode,
        layer: ACTORS,
        get outputBlock() {
            return actorBlock.value;
        },
        batchExtension: pixelBatchExtension({ mode, actorRasterSize, atlasSize, tileSize }),
        prepare,
        render: createAtlasRenderer(T, renderer, target, mode, clearTiles, screenCamera, {
            dirty,
            tracked,
            state,
        }),
        composite: createAtlasCompositor(renderer, screenCamera, solid, soul, list),
    };
}
