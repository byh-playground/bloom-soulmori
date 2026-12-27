const vertBase = `
attribute vec2 tileCenter;
varying vec2 vTile;
varying vec2 vCenter;
uniform vec2 atlasSize;
uniform float tileSize;
`;

export class PixelQuads {
    static #quadShaders(clear, gradeShader) {
        const vertexShader =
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
                }`;
        const fragmentShader = clear
            ? `
                void main() { gl_FragColor = vec4(0.); gl_FragDepth = 1.; }`
            : `
                uniform sampler2D src, srcDepth, worldDepth;
                uniform vec2 atlasSize, worldSize, offset;
                uniform float worldBlock, actorBlock, tileSize;
                varying vec2 vTile, vCenter;
                varying float vDepth;
                ${gradeShader}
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
                }`;
        return { vertexShader, fragmentShader };
    }
    scene;
    geom;
    tiles;
    dest;
    static createPixelQuads(T, kind, maxActors, uniforms, gradeShader) {
        const clear = kind === 'clear';
        const { vertexShader, fragmentShader } = PixelQuads.#quadShaders(clear, gradeShader);
        const plane = new T.PlaneGeometry(1, 1);
        const geom = new T.InstancedBufferGeometry().copy(plane);
        plane.dispose();
        const tiles = new T.InstancedBufferAttribute(new Float32Array(maxActors * 2), 2);
        geom.setAttribute('tileCenter', tiles);
        const dest = new T.InstancedBufferAttribute(new Float32Array(maxActors * 3), 3);
        geom.setAttribute('destination', dest);
        const material = new T.ShaderMaterial({
            uniforms,
            vertexShader,
            fragmentShader,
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
    constructor(T, kind, maxActors, uniforms, gradeShader) {
        const { scene, geom, tiles, dest } = PixelQuads.createPixelQuads(
            T,
            kind,
            maxActors,
            uniforms,
            gradeShader,
        );
        this.scene = scene;
        this.geom = geom;
        this.tiles = tiles;
        this.dest = dest;
    }
    write(items) {
        const quads = this;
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
}
export class ActorPixelShaderExtension {
    #uniforms;
    key = 'raid-actor-pixel-atlas';
    constructor(uniforms) {
        this.#uniforms = uniforms;
        this.inject = this.inject.bind(this);
    }
    inject(s) {
        const { mode, actorRasterSize, atlasSize, tileSize } = this.#uniforms;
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
    }
}
