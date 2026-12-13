// The instance batches still own all archer meshes and their normal shadow submissions.
// This pass only changes where their color/depth is rasterized and where it is composited.
const ACTORS = 3;
const radius = 3.5; // covers the bow, sideways poses and the death pose around the feet
const vertBase = `
attribute vec2 tileCenter;
varying vec2 vTile;
varying vec2 vCenter;
uniform vec2 atlasSize;
uniform float tileSize;
`;

export function createPixelMotion(T, tickMs, snapDistance) {
    const target = new T.Vector3(),
        from = new T.Vector3(),
        display = new T.Vector3();
    let start, last;
    return (position, now) => {
        if (
            last === undefined ||
            now < last ||
            target.distanceToSquared(position) > snapDistance ** 2
        ) {
            start = now;
            from.copy(position);
            target.copy(position);
        } else if (!target.equals(position)) {
            from.copy(display);
            target.copy(position);
            start = now - Math.min(now - last, tickMs * 0.5);
        }
        last = now;
        return display.lerpVectors(from, target, Math.min(1, (now - start) / tickMs));
    };
}

export function createActorPixelLayer(T, renderer, maxActors, hdr, grade, density) {
    const target = new T.WebGLRenderTarget(1, 1, {
        type: hdr ? T.HalfFloatType : T.UnsignedByteType,
        minFilter: T.NearestFilter,
        magFilter: T.NearestFilter,
        depthBuffer: true,
    });
    target.depthTexture = new T.DepthTexture(1, 1, T.UnsignedIntType);
    target.texture.colorSpace = T.LinearSRGBColorSpace;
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
    const atlasCamera = new T.OrthographicCamera();
    const screenCamera = new T.Camera();
    const list = [],
        dirty = [],
        tracked = new WeakMap(),
        owners = [];
    const anchor = new T.Vector3();
    const clearColor = new T.Color();
    let columns = 0,
        rows = 0,
        slotBudget = Math.min(4, maxActors),
        layoutScale = 0,
        viewKey = '',
        initialized = false;
    renderer.domElement.addEventListener('webglcontextrestored', () => {
        initialized = false;
    });

    function makeQuads(kind) {
        const clear = kind === 'clear';
        const plane = new T.PlaneGeometry(1, 1);
        const geom = new T.InstancedBufferGeometry().copy(plane);
        plane.dispose();
        const tiles = new T.InstancedBufferAttribute(new Float32Array(maxActors * 2), 2);
        geom.setAttribute('tileCenter', tiles);
        const dest = new T.InstancedBufferAttribute(new Float32Array(maxActors * 3), 3);
        geom.setAttribute('destination', dest);
        const material = new T.ShaderMaterial({
            uniforms: {
                atlasSize,
                tileSize,
                worldSize,
                outputSize,
                worldDepth,
                offset,
                worldBlock,
                actorBlock,
                src: { value: target.texture },
                srcDepth: { value: target.depthTexture },
                ...grade.uniforms,
            },
            vertexShader:
                vertBase +
                `
                attribute vec3 destination;
                varying float vDepth;
                uniform vec2 outputSize;
                uniform float actorBlock;
                void main() {
                    vCenter = tileCenter;
                    vTile = position.xy * tileSize + tileCenter;
                    vDepth = destination.z;
                    vec2 pixel = ${clear ? 'vTile' : 'destination.xy + position.xy * tileSize * actorBlock'};
                    gl_Position = vec4(2. * pixel / ${clear ? 'atlasSize' : 'outputSize'} - 1., 0., 1.);
                }`,
            fragmentShader: clear
                ? `
                void main() { gl_FragColor = vec4(0.); gl_FragDepth = 1.; }`
                : `
                uniform sampler2D src, srcDepth, worldDepth;
                uniform vec2 atlasSize, worldSize, offset;
                uniform float worldBlock, actorBlock, tileSize;
                varying vec2 vTile, vCenter;
                varying float vDepth;
                ${grade.shader}
                vec4 tapAt(vec2 cell, float worldZ, inout float actorZ) {
                    if (any(greaterThanEqual(abs(cell + .5 - vCenter), vec2(tileSize * .5)))) return vec4(0.);
                    vec2 uv = (cell + .5) / atlasSize;
                    vec4 c = texture2D(src, uv);
                    float z = texture2D(srcDepth, uv).r + vDepth;
                    if(c.a < .001 || z > worldZ + .00002) return vec4(0.);
                    actorZ = min(actorZ,z);
                    return c;
                }
                void main() {
                    vec2 worldUv = (floor((gl_FragCoord.xy + offset) / worldBlock) + .5) / worldSize;
                    float worldZ = texture2D(worldDepth, worldUv).r;
                    // Integrate coverage over one physical output pixel, not one coarse texel.
                    vec2 lo = vTile - .5 / actorBlock;
                    vec2 base = floor(lo);
                    vec2 w = clamp((vTile + .5 / actorBlock - base - 1.) * actorBlock, 0., 1.);
                    float z = 1.;
                    vec4 c = tapAt(base, worldZ, z) * (1.-w.x) * (1.-w.y);
                    if(w.x > 0.) c += tapAt(base+vec2(1.,0.),worldZ,z)*w.x*(1.-w.y);
                    if(w.y > 0.) c += tapAt(base+vec2(0.,1.),worldZ,z)*(1.-w.x)*w.y;
                    if(w.x*w.y > 0.) c += tapAt(base+1.,worldZ,z)*w.x*w.y;
                    if(c.a < .001) discard;
                    gl_FragDepth = clamp(z, 0., 1.);
                    gl_FragColor = vec4(gradeDiorama(c.rgb / c.a, worldUv), c.a);
                    #include <tonemapping_fragment>
                    #include <colorspace_fragment>
                }`,
            depthFunc: clear ? T.AlwaysDepth : T.LessEqualDepth,
            depthWrite: kind !== 'soul',
            depthTest: true,
            transparent: !clear,
            toneMapped: !clear,
        });
        const scene = new T.Scene();
        const mesh = new T.Mesh(geom, material);
        mesh.frustumCulled = false;
        scene.add(mesh);
        return { scene, geom, tiles, dest };
    }
    const clearTiles = makeQuads('clear'),
        solid = makeQuads('solid'),
        soul = makeQuads('soul');
    function write(quads, items) {
        quads.geom.instanceCount = items.length;
        if (!items.length) return;
        for (let i = 0; i < items.length; i++) {
            const r = items[i];
            quads.tiles.setXY(i, r.tx, r.ty);
            quads.dest.setXYZ(i, r.px, r.py, r.z);
        }
        for (const attr of [quads.tiles, quads.dest]) {
            attr.clearUpdateRanges();
            attr.addUpdateRange(0, items.length * attr.itemSize);
            attr.needsUpdate = true;
        }
    }
    return {
        mode,
        layer: ACTORS,
        get outputBlock() {
            return actorBlock.value;
        },
        batchExtension: {
            key: 'raid-actor-pixel-atlas',
            inject(s) {
                Object.assign(s.uniforms, {
                    actorPixelMode: mode,
                    actorRasterSize,
                    actorAtlasSize: atlasSize,
                    actorTileSize: tileSize,
                });
                s.vertexShader =
                    `
                    attribute vec3 actorRasterShift;
                    attribute vec2 actorTileCenter;
                    varying vec2 vActorTile;
                    uniform float actorPixelMode;
                    uniform vec2 actorRasterSize, actorAtlasSize;
                ` +
                    s.vertexShader.replace(
                        '#include <project_vertex>',
                        `
                    #include <project_vertex>
                    vActorTile = actorTileCenter;
                    if(actorPixelMode < -.5) gl_Position.xy = vec2(2.) * gl_Position.w;
                    if(actorPixelMode > .5) {
                        gl_Position.xy = (gl_Position.xy - actorRasterShift.xy * gl_Position.w)
                          * actorRasterSize / actorAtlasSize + (2. * actorTileCenter / actorAtlasSize - 1.) * gl_Position.w;
                        gl_Position.z -= actorRasterShift.z * gl_Position.w;
                    }
                `,
                    );
                s.fragmentShader =
                    `
                    varying vec2 vActorTile;
                    uniform float actorPixelMode, actorTileSize;
                ` +
                    s.fragmentShader.replace(
                        'void main() {',
                        `
                    void main() {
                        if(actorPixelMode > .5 &&
                           any(greaterThanEqual(abs(gl_FragCoord.xy - vActorTile), vec2(actorTileSize * .5)))) discard;
                `,
                    );
            },
        },
        prepare(units, archer, camera, rasterCamera, config, frame) {
            list.length = 0;
            dirty.length = 0;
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
            let count = 0;
            for (const { root, rig } of units) if (root.visible && rig.visible) count++;
            // Grow in buckets so the title/solo case doesn't reserve the full raid atlas.
            while (slotBudget < count && slotBudget < maxActors) {
                slotBudget = Math.min(slotBudget * 2, maxActors);
            }
            // The atlas uses compatible size on viewport changes; each slot is an odd grid so
            // the root projects to a texel center, even after a fractional world translation.
            const scale =
                (config.outHeight / (actorBlock.value * (camera.top - camera.bottom))) *
                camera.zoom;
            const tile = 2 * Math.ceil(radius * scale) + 3;
            const cols = Math.min(
                Math.floor(renderer.capabilities.maxTextureSize / tile),
                Math.ceil(Math.sqrt(slotBudget)),
            );
            const rowCount = Math.ceil(slotBudget / Math.max(1, cols));
            if (cols < 1 || rowCount * tile > renderer.capabilities.maxTextureSize) return false;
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
                initialized = false;
            }
            camera.updateMatrixWorld();
            rasterCamera.updateMatrixWorld();
            let i = 0;
            for (const u of units) {
                const { root, rig, isUserSoul } = u;
                if (!root.visible || !rig.visible) continue;
                if (i >= maxActors) return false;
                root.updateMatrixWorld(true);
                const slot = i++;
                let r = tracked.get(root);
                if (!r) {
                    r = {
                        signature: archer.createSignature(u),
                        motion: createPixelMotion(T, frame.tickMs, 3),
                        projected: new T.Vector3(),
                    };
                    tracked.set(root, r);
                }
                r.tx = ((slot % cols) + 0.5) * tile;
                r.ty = (Math.floor(slot / cols) + 0.5) * tile;
                r.slotChanged = owners[slot] !== root;
                owners[slot] = root;
                r.isUserSoul = isUserSoul;
                // Rendering can ease the already predicted position, but never write it back.
                const position =
                    root === frame.localRoot ? r.motion(root.position, frame.time) : root.position;
                anchor.copy(position).project(camera);
                r.px = (anchor.x + 1) * config.outWidth * 0.5;
                r.py = (anchor.y + 1) * config.outHeight * 0.5;
                r.z = anchor.z * 0.5;
                r.projected.copy(root.position).project(rasterCamera);
                const poseChanged = archer.changed(u, r.signature);
                if (layoutChanged || !initialized || r.slotChanged || poseChanged) {
                    dirty.push(r);
                }
                r.unit = u;
                list.push(r);
            }
            // A retired slot must not keep a removed archer and its rig alive.
            // Reusing this atlas tile will now mark it dirty, even for the same root.
            owners.length = i;
            return true;
        },
        render(scene, archer, rasterCamera) {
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
                if (!initialized) renderer.clear();
                else {
                    write(clearTiles, dirty);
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
                initialized = true;
            } finally {
                mode.value = 0;
                scene.background = previousBackground;
                scene.matrixWorldAutoUpdate = updateWorld;
                scene.onBeforeRender = beforeWorldRender;
                renderer.shadowMap.autoUpdate = shadowAuto;
                renderer.autoClear = auto;
                renderer.setClearColor(clearColor, previousClearAlpha);
            }
        },
        composite() {
            const auto = renderer.autoClear;
            renderer.autoClear = false;
            try {
                write(
                    solid,
                    list.filter((r) => !r.isUserSoul),
                );
                if (solid.geom.instanceCount) renderer.render(solid.scene, screenCamera);
                write(
                    soul,
                    list.filter((r) => r.isUserSoul).sort((a, b) => b.z - a.z),
                );
                if (soul.geom.instanceCount) renderer.render(soul.scene, screenCamera);
            } finally {
                renderer.autoClear = auto;
            }
        },
    };
}
