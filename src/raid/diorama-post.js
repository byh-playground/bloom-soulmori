import { warmUp } from '../vendor/gamekit/three-kit.js';
import { createActorPixelLayer } from './actor-pixel-layer.js';
import { ART } from './diorama-style.js';

// r160: offscreen MSAA is independent of the canvas antialias setting.
class DioramaPixelGrid {
    #targetHeight;
    #view;
    #anchor;
    #zoom = 1;
    #width = 1;
    #height = 1;
    #insetX = 0;
    #insetY = 0;
    #scaleX = 1;
    #scaleY = 1;
    #centerX = 0;
    #centerY = 0;
    constructor(THREE, targetHeight) {
        this.#targetHeight = targetHeight;
        this.#view = new THREE.OrthographicCamera();
        this.#anchor = new THREE.Vector3();
        this.offset = new THREE.Vector2();
    }
    get zoom() {
        return this.#zoom;
    }
    resize(outputWidth, outputHeight) {
        this.#zoom = Math.max(1, Math.round(outputHeight / this.#targetHeight));
        if (this.#zoom === 1) return [outputWidth, outputHeight];

        // One extra texel on each edge leaves room for the camera phase correction.
        this.#width = Math.ceil(outputWidth / this.#zoom) + 2;
        this.#height = Math.ceil(outputHeight / this.#zoom) + 2;
        const expandedWidth = this.#width * this.#zoom;
        const expandedHeight = this.#height * this.#zoom;
        this.#insetX = Math.floor((expandedWidth - outputWidth) / 2);
        this.#insetY = Math.floor((expandedHeight - outputHeight) / 2);
        this.#scaleX = outputWidth / expandedWidth;
        this.#scaleY = outputHeight / expandedHeight;
        this.#centerX = (2 * this.#insetX + outputWidth) / expandedWidth - 1;
        this.#centerY = (2 * this.#insetY + outputHeight) / expandedHeight - 1;
        return [this.#width, this.#height];
    }
    cameraFor(camera) {
        if (this.#zoom === 1) return camera;
        camera.updateMatrixWorld();
        this.#anchor.set(0, 0, 0).project(camera);
        const texelX = (this.#scaleX * this.#anchor.x + this.#centerX + 1) * this.#width * 0.5;
        const texelY = (this.#scaleY * this.#anchor.y + this.#centerY + 1) * this.#height * 0.5;
        const shiftX = Math.floor(texelX) + 0.5 - texelX;
        const shiftY = Math.floor(texelY) + 0.5 - texelY;

        // Stabilize the world raster at a fixed texel phase, then undo that shift at output-pixel precision.
        this.#view.copy(camera, false);
        const matrix = this.#view.projectionMatrix.elements;
        matrix[0] *= this.#scaleX;
        matrix[5] *= this.#scaleY;
        matrix[12] = matrix[12] * this.#scaleX + this.#centerX + (2 * shiftX) / this.#width;
        matrix[13] = matrix[13] * this.#scaleY + this.#centerY + (2 * shiftY) / this.#height;
        this.#view.projectionMatrixInverse.copy(this.#view.projectionMatrix).invert();
        this.offset.set(
            this.#insetX + Math.round(shiftX * this.#zoom),
            this.#insetY + Math.round(shiftY * this.#zoom),
        );
        return this.#view;
    }
}

// Scene startup only. The shared preload rule permits this exact named GPU loader; frame updates never call it.
function createPostTargets(THREE, hdr, pixelGrid, samples) {
    // All offscreen passes stay linear; tone mapping and sRGB happen at final display.
    const type = hdr ? THREE.HalfFloatType : THREE.UnsignedByteType;

    const filter = pixelGrid ? THREE.NearestFilter : THREE.LinearFilter;
    const rt = new THREE.WebGLRenderTarget(1, 1, {
        type,
        samples,
        depthBuffer: true,
        minFilter: filter,
        magFilter: filter,
    });
    rt.depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
    rt.texture.colorSpace = THREE.LinearSRGBColorSpace;
    const bloomA = new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false }),
        bloomB = new THREE.WebGLRenderTarget(1, 1, { type, depthBuffer: false });
    return { rt, bloomA, bloomB, samples, hdr };
}

export class DioramaPost {
    #THREE;
    #renderer;
    #mobile;
    #pixelGrid;
    #targets;
    #passes;
    #viewport;
    #actorState;
    #choosePostSamples(renderer, hdr, mobile) {
        if (!renderer.capabilities.isWebGL2) return 0;
        const gl = renderer.getContext(),
            budget = mobile ? 2 : 4;
        const color = Array.from(
            gl.getInternalformatParameter(
                gl.RENDERBUFFER,
                hdr ? gl.RGBA16F : gl.RGBA8,
                gl.SAMPLES,
            ) || [],
        );
        const depth = Array.from(
            gl.getInternalformatParameter(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, gl.SAMPLES) || [],
        );
        return Math.max(
            0,
            ...color.filter(
                (n) =>
                    n > 1 &&
                    n <= budget &&
                    n <= renderer.capabilities.maxSamples &&
                    depth.includes(n),
            ),
        );
    }

    #colorGrade(p) {
        const grade = {
            uniforms: {
                contrast: { value: p.contrast },
                saturation: { value: p.saturation },
                tint: { value: p.tint },
                vignette: { value: p.vignette },
            },
            shader: `
            vec3 gradeDiorama(vec3 col, vec2 uv){
                float l=dot(col,vec3(.2126,.7152,.0722));
                col*=mix(vec3(1.),mix(vec3(.94,1.01,1.08),vec3(1.08,1.01,.9),smoothstep(.12,.9,l)),tint);
                l=dot(col,vec3(.2126,.7152,.0722)); col=mix(vec3(l),col,saturation);
                l=max(0.,dot(col,vec3(.2126,.7152,.0722)));
                float gain=1.+(contrast-1.)*smoothstep(.08,.22,l)*(1.-smoothstep(.65,2.,l));
                float graded=max(l*.98,(l-.18)*gain+.18); col*=l>1e-5?graded/l:1.;
                return col*(1.-vignette*smoothstep(.23,.72,length((uv-.5)*vec2(1.,.85))));
            }`,
        };
        return grade;
    }

    #makeOutputPass(THREE, pass, p, grade, { rt, bloomA, samples, hdr }, pixelGrid) {
        const output = pass(
            {
                src: { value: rt.texture },
                depth: { value: rt.depthTexture },
                bloomTex: { value: bloomA.texture },
                resolution: { value: new THREE.Vector2(1, 1) },
                pixelZoom: { value: 1 },
                pixelOffset: { value: pixelGrid?.offset ?? new THREE.Vector2() },
                nearZ: { value: 0.1 },
                farZ: { value: 240 },
                persp: { value: 0 },
                focusZ: { value: 25 },
                dof: { value: 0 },
                bloomAmount: { value: hdr ? p.bloom : 0 },
                ...grade.uniforms,
                sharpen: { value: samples ? p.sharpen : 0 },
                edgeAA: { value: pixelGrid || samples ? 0 : 1 },
            },
            `varying vec2 v;uniform sampler2D src,depth,bloomTex;uniform vec2 resolution,pixelOffset;uniform float pixelZoom,nearZ,farZ,persp,focusZ,dof,bloomAmount,contrast,saturation,sharpen,edgeAA,tint,vignette;
  ${grade.shader}
  vec2 sourceUV(){return pixelZoom>1.? (floor((gl_FragCoord.xy+pixelOffset)/pixelZoom)+.5)/resolution : v;}
  float viewZ(vec2 uv){float d=texture2D(depth,uv).r;return persp>.5?nearZ*farZ/(farZ-d*(farZ-nearZ)):mix(nearZ,farZ,d);}
  float aaLuma(vec3 c){return sqrt(max(0.,dot(c,vec3(.2126,.7152,.0722))));}
  vec3 edgeColor(vec2 uv){
    vec3 center=texture2D(src,uv).rgb;
    if(edgeAA<.5)return center;
    vec2 px=1./resolution;
    vec3 nw=texture2D(src,uv+vec2(-1.,-1.)*px).rgb;
    vec3 ne=texture2D(src,uv+vec2( 1.,-1.)*px).rgb;
    vec3 sw=texture2D(src,uv+vec2(-1., 1.)*px).rgb;
    vec3 se=texture2D(src,uv+vec2( 1., 1.)*px).rgb;
    float m=aaLuma(center),a=aaLuma(nw),b=aaLuma(ne),c=aaLuma(sw),d=aaLuma(se);
    float lo=min(m,min(min(a,b),min(c,d))),hi=max(m,max(max(a,b),max(c,d)));
    if(hi-lo<max(.045,hi*.125))return center;
    vec2 dir=vec2(-((a+b)-(c+d)),(a+c)-(b+d));
    float reduce=max((a+b+c+d)*.03125,.0078125);
    dir=clamp(dir/(min(abs(dir.x),abs(dir.y))+reduce),vec2(-4.),vec2(4.))*px;
    vec3 inner=.5*(texture2D(src,uv-dir/6.).rgb+texture2D(src,uv+dir/6.).rgb);
    vec3 outer=inner*.5+.25*(texture2D(src,uv-dir*.5).rgb+texture2D(src,uv+dir*.5).rgb);
    float y=aaLuma(outer);
    return mix(center,(y<lo||y>hi)?inner:outer,.85);
  }
  void main(){vec2 uv=sourceUV();vec3 col=edgeColor(uv);float z=viewZ(uv),dif=z-focusZ;float coc=clamp((abs(dif)-${p.focusHalf.toFixed(1)})/(dif<0.?${p.nearRamp.toFixed(1)}:${p.farRamp.toFixed(1)}),0.,1.);float radius=dof*coc*(dif<0.?${p.nearBlur.toFixed(1)}:${p.farBlur.toFixed(1)})*resolution.y/1080.;if(radius>.35){vec3 sum=col*2.;float weight=2.;for(int i=0;i<12;i++){float a=float(i)*2.399963;vec2 ofs=vec2(cos(a),sin(a))*sqrt((float(i)+.5)/12.)*radius/resolution;vec2 tap=clamp(uv+ofs,vec2(.001),vec2(.999));float q=viewZ(tap);float w=1.-.8*smoothstep(1.,6.,abs(z-q));sum+=texture2D(src,tap).rgb*w;weight+=w;}col=sum/weight;}// Depth-gated, focus-only detail contrast. Clamp correction to avoid ringing around silhouettes.
  if(radius<.4 && sharpen>0.){vec3 avg=vec3(0.);float wt=0.;for(int j=0;j<4;j++){vec2 axis=j<2?vec2(j==0?1.:-1.,0.):vec2(0.,j==2?1.:-1.);vec2 tap=clamp(uv+axis/resolution,vec2(.001),vec2(.999));float w=1.-smoothstep(.12,.7,abs(viewZ(tap)-z));avg+=texture2D(src,tap).rgb*w;wt+=w;}if(wt>0.){vec3 delta=clamp(col-avg/wt,vec3(-.10),vec3(.10));col=max(vec3(0.),col+delta*sharpen);}}
  gl_FragColor=vec4(gradeDiorama(col + texture2D(bloomTex,uv).rgb*bloomAmount,uv),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`,
            true,
        );
        return output;
    }

    #createPostPasses(THREE, renderer, targets, pixelGrid, p) {
        const { rt, bloomA } = targets;
        const screen = new THREE.Scene(),
            camera2 = new THREE.Camera(),
            plane = new THREE.PlaneGeometry(2, 2),
            vert = `varying vec2 v;void main(){v=uv;gl_Position=vec4(position.xy,0.,1.);}`;
        function pass(uniforms, fragment, toneMapped = false) {
            return new THREE.ShaderMaterial({
                uniforms,
                vertexShader: vert,
                fragmentShader: fragment,
                depthTest: false,
                depthWrite: false,
                toneMapped,
            });
        }
        const extract = pass(
            { src: { value: rt.texture }, threshold: { value: p.threshold } },
            `varying vec2 v;uniform sampler2D src;uniform float threshold;void main(){vec3 c=texture2D(src,v).rgb;float l=dot(c,vec3(.2126,.7152,.0722));float f=smoothstep(threshold-.20,threshold+.25,l)*max(0.,l-threshold+.20)/max(l,.0001);gl_FragColor=vec4(c*f,1.);}`,
        );
        const blur = pass(
            { src: { value: bloomA.texture }, delta: { value: new THREE.Vector2() } },
            `varying vec2 v;uniform sampler2D src;uniform vec2 delta;void main(){vec3 c=texture2D(src,v).rgb*.227027; c+=(texture2D(src,v+delta*1.384615).rgb+texture2D(src,v-delta*1.384615).rgb)*.316216;c+=(texture2D(src,v+delta*3.230769).rgb+texture2D(src,v-delta*3.230769).rgb)*.070270;gl_FragColor=vec4(c,1.);}`,
        );
        const grade = this.#colorGrade(p);
        const output = this.#makeOutputPass(THREE, pass, p, grade, targets, pixelGrid);
        let quad = new THREE.Mesh(plane, output);
        quad.frustumCulled = false;
        screen.add(quad);
        function draw(mat, target) {
            quad.material = mat;
            renderer.setRenderTarget(target);
            renderer.render(screen, camera2);
        }
        return { extract, blur, output, grade, draw };
    }

    #resizePostView(renderer, viewport, mobile, pixelGrid, targets, output) {
        const { size } = viewport;
        const { rt, bloomA, bloomB } = targets;
        renderer.getDrawingBufferSize(size);
        if (size.x !== viewport.width || size.y !== viewport.height) {
            viewport.width = size.x;
            viewport.height = size.y;
            const scale = mobile ? ART.quality.mobile.scale : 1;
            const [width, height] = pixelGrid
                ? pixelGrid.resize(Math.max(1, size.x), Math.max(1, size.y))
                : [
                      Math.max(1, Math.round(size.x * scale)),
                      Math.max(1, Math.round(size.y * scale)),
                  ];
            rt.setSize(width, height);
            bloomA.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2));
            bloomB.setSize(Math.max(1, width >> 2), Math.max(1, height >> 2));
            output.uniforms.resolution.value.set(width, height);
            output.uniforms.pixelZoom.value = pixelGrid?.zoom ?? 1;
        }
    }

    #renderPostWorld(
        renderer,
        rt,
        scene,
        camera,
        rasterCamera,
        { layer: actors, config: actorConfig },
        actorFrame,
        pixelGrid,
        viewport,
    ) {
        let withActors = false;
        if (actors && actorFrame && pixelGrid.zoom > 1 && camera.isOrthographicCamera) {
            Object.assign(actorConfig, {
                width: rt.width,
                height: rt.height,
                outWidth: viewport.width,
                outHeight: viewport.height,
                zoom: pixelGrid.zoom,
            });
            withActors = actors.prepare(
                actorFrame.units,
                actorFrame.archer,
                camera,
                rasterCamera,
                actorConfig,
                actorFrame,
            );
        }
        // Submit full color only on the non-atlas path (including capacity fallback).
        actorFrame?.archer.render(actorFrame.units, camera, undefined, withActors);
        if (withActors) actors.mode.value = -1;
        try {
            renderer.setRenderTarget(rt);
            renderer.render(scene, rasterCamera);
        } finally {
            if (withActors) actors.mode.value = 0;
        }
        if (withActors) actors.render(scene, actorFrame.archer, rasterCamera);
        return withActors;
    }

    #drawBloom({ extract, blur, draw }, { bloomA, bloomB }, p) {
        draw(extract, bloomA);
        blur.uniforms.src.value = bloomA.texture;
        blur.uniforms.delta.value.set(p.bloomRadius / bloomA.width, 0);
        draw(blur, bloomB);
        blur.uniforms.src.value = bloomB.texture;
        blur.uniforms.delta.value.set(0, p.bloomRadius / bloomA.height);
        draw(blur, bloomA);
    }

    #drawOutput({ output, draw }, camera, focus, reference) {
        camera.updateMatrixWorld();
        output.uniforms.focusZ.value = -focus.clone().applyMatrix4(camera.matrixWorldInverse).z;
        output.uniforms.nearZ.value = camera.near;
        output.uniforms.farZ.value = camera.far;
        output.uniforms.persp.value = camera.isPerspectiveCamera ? 1 : 0;
        output.uniforms.dof.value = reference ? 1 : 0;
        draw(output, null);
    }

    constructor(THREE, renderer, mobile, pixelHeight = 0) {
        const p = ART.post;
        const hdr = renderer.extensions.has('EXT_color_buffer_float');
        const pixelGrid = pixelHeight ? new DioramaPixelGrid(THREE, pixelHeight) : null;
        const targets = createPostTargets(
            THREE,
            hdr,
            pixelGrid,
            pixelGrid ? 0 : this.#choosePostSamples(renderer, hdr, mobile),
        );
        const { rt, samples } = targets;
        const passes = this.#createPostPasses(THREE, renderer, targets, pixelGrid, p);

        const viewport = { width: 0, height: 0, size: new THREE.Vector2() };
        const actorState = {
            layer: undefined,
            config: { depth: rt.depthTexture, offset: pixelGrid?.offset },
        };
        this.#THREE = THREE;
        this.#renderer = renderer;
        this.#mobile = mobile;
        this.#pixelGrid = pixelGrid;
        this.#targets = targets;
        this.#passes = passes;
        this.#viewport = viewport;
        this.#actorState = actorState;
        this.hdr = hdr;
        this.samples = samples;
    }
    warmUpWorld(scene, camera, enabled) {
        const renderer = this.#renderer,
            { rt } = this.#targets;
        // Use the same tone mapping and output color space as the world pass.
        // The offscreen target is still 1x1 before its first resize.
        warmUp(renderer, scene, camera, { target: enabled ? rt : null });
    }
    configureActors(maxActors, density, reserveSlots) {
        const pixelGrid = this.#pixelGrid,
            actorState = this.#actorState,
            THREE = this.#THREE,
            renderer = this.#renderer,
            hdr = this.hdr,
            grade = this.#passes.grade;
        if (!pixelGrid) return null;
        actorState.layer = createActorPixelLayer(
            THREE,
            renderer,
            maxActors,
            hdr,
            {
                ...grade,
                shader: 'uniform float contrast, saturation, tint, vignette;\n' + grade.shader,
            },
            density,
            reserveSlots,
        );
        return actorState.layer;
    }
    get aaLabel() {
        const actorState = this.#actorState,
            pixelGrid = this.#pixelGrid,
            { samples, rt } = this.#targets;
        const actors = actorState.layer;
        if (pixelGrid)
            return `${rt.width}×${rt.height} · Nearest ${pixelGrid.zoom}x${actors && pixelGrid.zoom > 1 ? ` · 궁수 ${actors.outputBlock}x` : ''}`;
        return samples ? `MSAA ${samples}x` : 'FXAA fallback';
    }
    render(scene, camera, focus, reference, enabled = true, actorFrame) {
        const { rt, hdr } = this.#targets,
            renderer = this.#renderer,
            viewport = this.#viewport,
            mobile = this.#mobile,
            pixelGrid = this.#pixelGrid,
            targets = this.#targets,
            passes = this.#passes,
            actorState = this.#actorState,
            p = ART.post;
        if (!enabled) {
            actorFrame?.archer.render(actorFrame.units, camera);
            renderer.setRenderTarget(null);
            renderer.render(scene, camera);
            return;
        }
        this.#resizePostView(renderer, viewport, mobile, pixelGrid, targets, passes.output);
        const rasterCamera = pixelGrid ? pixelGrid.cameraFor(camera) : camera;
        const withActors = this.#renderPostWorld(
            renderer,
            rt,
            scene,
            camera,
            rasterCamera,
            actorState,
            actorFrame,
            pixelGrid,
            viewport,
        );
        if (hdr) this.#drawBloom(passes, targets, p);
        this.#drawOutput(passes, camera, focus, reference);
        if (withActors) actorState.layer.composite();
    }
}
