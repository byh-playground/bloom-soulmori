import { PixelQuads, ActorPixelShaderExtension } from './actor-pixel-surface.js';
import { ActorTiles, ActorAtlasState } from './actor-pixel-tiles.js';
export { PixelMotion } from './actor-pixel-motion.js';

// The full instance batches still own archer meshes and normal shadows.
const ACTORS = 3;

// Fixed initial render-target allocation boundary recognized by the preload gate.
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

class ActorPixelResources {
    static createActorUniforms(T) {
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
}
class ActorAtlasRenderer {
    #ports;
    #atlasCamera;
    #clearColor;
    constructor(T, renderer, target, mode, clearTiles, screenCamera, { dirty, tracked, state }) {
        this.#ports = {
            T,
            renderer,
            target,
            mode,
            clearTiles,
            screenCamera,
            dirty,
            tracked,
            state,
        };
        this.#atlasCamera = new T.OrthographicCamera();
        this.#clearColor = new T.Color();
    }
    render(scene, archer, rasterCamera) {
        const { T, renderer, target, mode, clearTiles, screenCamera, dirty, tracked, state } =
            this.#ports;
        const atlasCamera = this.#atlasCamera,
            clearColor = this.#clearColor;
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
                clearTiles.write(dirty);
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
            state.markInitialized();
        } finally {
            mode.value = 0;
            scene.background = previousBackground;
            scene.matrixWorldAutoUpdate = updateWorld;
            scene.onBeforeRender = beforeWorldRender;
            renderer.shadowMap.autoUpdate = shadowAuto;
            renderer.autoClear = auto;
            renderer.setClearColor(clearColor, previousClearAlpha);
        }
    }
}
class ActorAtlasCompositor {
    #ports;
    constructor(renderer, screenCamera, solid, soul, list) {
        this.#ports = { renderer, screenCamera, solid, soul, list };
    }
    composite() {
        const { renderer, screenCamera, solid, soul, list } = this.#ports;
        const auto = renderer.autoClear;
        renderer.autoClear = false;
        try {
            solid.write(list.filter((r) => !r.isUserSoul));
            if (solid.geom.instanceCount) renderer.render(solid.scene, screenCamera);
            soul.write(list.filter((r) => r.isUserSoul).sort((a, b) => b.z - a.z));
            if (soul.geom.instanceCount) renderer.render(soul.scene, screenCamera);
        } finally {
            renderer.autoClear = auto;
        }
    }
}
export class ActorPixelLayer {
    #state = new ActorAtlasState();
    #uniforms;
    #tiles;
    #renderer;
    #compositor;
    layer = ACTORS;
    batchExtension;
    constructor(T, renderer, maxActors, hdr, grade, density, reserveSlots) {
        const target = createAtlasTarget(T, hdr);
        const uniforms = ActorPixelResources.createActorUniforms(T);
        this.#uniforms = uniforms;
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
        const clearTiles = new PixelQuads(T, 'clear', maxActors, { ...fragment }, grade.shader);
        const solid = new PixelQuads(T, 'solid', maxActors, { ...fragment }, grade.shader);
        const soul = new PixelQuads(T, 'soul', maxActors, { ...fragment }, grade.shader);
        const screenCamera = new T.Camera();
        const state = this.#state;
        const tiles = new ActorTiles(
            T,
            renderer,
            maxActors,
            uniforms,
            target,
            density,
            state,
            reserveSlots,
        );
        this.#tiles = tiles;
        renderer.domElement.addEventListener('webglcontextrestored', () => state.invalidate());
        this.batchExtension = new ActorPixelShaderExtension({
            mode,
            actorRasterSize,
            atlasSize,
            tileSize,
        });
        this.#renderer = new ActorAtlasRenderer(
            T,
            renderer,
            target,
            mode,
            clearTiles,
            screenCamera,
            { dirty: tiles.dirty, tracked: tiles.tracked, state },
        );
        this.#compositor = new ActorAtlasCompositor(
            renderer,
            screenCamera,
            solid,
            soul,
            tiles.list,
        );
    }
    get mode() {
        return this.#uniforms.mode;
    }
    get outputBlock() {
        return this.#uniforms.actorBlock.value;
    }
    prepare(...args) {
        return this.#tiles.prepare(...args);
    }
    render(...args) {
        return this.#renderer.render(...args);
    }
    composite() {
        return this.#compositor.composite();
    }
}
export function createActorPixelLayer(...args) {
    return new ActorPixelLayer(...args);
}
