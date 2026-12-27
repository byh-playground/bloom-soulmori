import { ART } from './diorama-style.js';
import { DioramaSampling } from './diorama-art-math.js';

import { DioramaMaterials } from './diorama-materials.js';

const BATCH_ROUGHNESS = { stone: 0.92, wood: 0.84, building: 0.88, flowers: 0.96 };

// Scene startup only. The shared preload rule permits this exact named GPU loader; frame updates never call it.
function makeGrainTexture(THREE, renderer) {
    const texData = new Uint8Array(64 * 64 * 4);
    for (let z = 0; z < 64; z++)
        for (let x = 0; x < 64; x++) {
            const r = DioramaSampling.hash(Math.floor(x / 3) + 312, Math.floor(z / 3) + 91),
                q = DioramaSampling.hash(x + 822, z + 41);
            const c = Math.floor(
                ART.texture.grayBase + r * ART.texture.clusterRange + q * ART.texture.detailRange,
            );
            let i = (z * 64 + x) * 4;
            texData.set([c, c, c, 255], i);
        }
    const texture = new THREE.DataTexture(texData, 64, 64, THREE.RGBAFormat);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    texture.needsUpdate = true;
    return texture;
}

export class DioramaLandscape {
    #applyUv2(geo) {
        const uv = geo.getAttribute('uv');
        if (uv && !geo.getAttribute('uv2')) geo.setAttribute('uv2', uv.clone());
        return geo;
    }

    #addGround(THREE, root, data, createMaterial) {
        // One terrain mesh, geometry contains palette colors. UV density 32 texels/world unit.
        const ground = new THREE.BufferGeometry();
        ground.setAttribute('position', new THREE.Float32BufferAttribute(data.terrain.p, 3));
        ground.setAttribute('color', new THREE.Float32BufferAttribute(data.terrain.c, 3));
        const uv = [];
        for (let i = 0; i < data.terrain.p.length; i += 3)
            uv.push(
                (data.terrain.p[i] * ART.texelsPerUnit) / 64,
                (data.terrain.p[i + 2] * ART.texelsPerUnit) / 64,
            );
        ground.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        this.#applyUv2(ground);
        ground.computeVertexNormals();
        let gm = createMaterial('terrain', { vertexColors: true, roughness: 0.96, metalness: 0 });
        gm.vertexColors = true;
        const land = new THREE.Mesh(ground, gm);
        land.receiveShadow = true;
        land.castShadow = true;
        root.add(land);
    }

    // Four broad tapered blades per clump. Local root at y=0.
    #grassBlades(THREE) {
        const pos = [],
            uv = [];
        for (let i = 0; i < 4; i++) {
            const a = i * 2.399963,
                h = [1, 0.75, 0.92, 0.65][i],
                r = i === 0 ? 0 : 0.27,
                cx = Math.cos(a) * r,
                cz = Math.sin(a) * r,
                w = 0.24;
            const dx = Math.cos(a) * w,
                dz = Math.sin(a) * w,
                tx = cx + Math.sin(a) * 0.19,
                tz = cz - Math.cos(a) * 0.19;
            const b = [cx - dx, 0, cz - dz],
                c = [cx + dx, 0, cz + dz],
                tl = [tx - dx * 0.54, h, tz - dz * 0.54],
                tr = [tx + dx * 0.54, h, tz + dz * 0.54];
            pos.push(...b, ...c, ...tl, ...c, ...tr, ...tl);
            uv.push(0, 0, 1, 0, 0, 1, 1, 0, 1, 1, 0, 1);
        }
        let geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
        this.#applyUv2(geo);
        geo.computeVertexNormals();
        return geo;
    }
    #wind(mat, isGrass, clock) {
        mat.onBeforeCompile = (s) => {
            s.uniforms.artTime = clock;
            s.vertexShader = 'uniform float artTime;\n' + s.vertexShader;
            s.vertexShader = s.vertexShader.replace(
                '#include <begin_vertex>',
                `#include <begin_vertex>
      #ifdef USE_INSTANCING
      vec3 artRoot=instanceMatrix[3].xyz;
      float sway=sin(artTime*${(ART.vegetation.windHz * 6.283185).toFixed(5)}+artRoot.x*.45+artRoot.z*.31)+.25*sin(artTime*1.7+artRoot.z*.65);
      transformed.x+=sway*${isGrass ? '.08*pow(max(position.y,0.0),2.0)' : '.035'};
      transformed.z+=sway*${isGrass ? '.05*pow(max(position.y,0.0),2.0)' : '.02'};
      #endif`,
            );
        };
        mat.customProgramCacheKey = () => (isGrass ? 'art-grass-wind-v71' : 'art-leaf-wind-v71');
    }

    #addInstanceBatch(THREE, root, key, items, geo, mat, dummy, color, clock) {
        const mesh = new THREE.InstancedMesh(geo, mat, items.length);
        mesh.name = 'Art / ' + key;
        mesh.receiveShadow = true;
        mesh.castShadow = key !== 'flowers' && key !== 'grass';
        if (key === 'leaves') {
            const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
            this.#wind(depth, false, clock);
            mesh.customDepthMaterial = depth;
        } // no costly individual grass shadow; ground shade is baked visually.
        for (let i = 0; i < items.length; i++) {
            let [x, y, z, w, h, d, c, yaw, rx, rz] = items[i];
            dummy.position.set(x, y, z);
            dummy.rotation.set(rx, yaw, rz, 'YXZ');
            dummy.scale.set(w, h, d);
            dummy.updateMatrix();
            mesh.setMatrixAt(i, dummy.matrix);
            mesh.setColorAt(i, color.setHex(c));
        }
        mesh.instanceMatrix.needsUpdate = true;
        mesh.instanceColor.needsUpdate = true;
        mesh.computeBoundingSphere();
        root.add(mesh);
    }

    #addSceneBatches(THREE, root, data, createMaterial, cube, dummy, color, clock) {
        const grassGeo = this.#grassBlades(THREE);
        let total = 0;
        for (const [key, items] of Object.entries(data.batches)) {
            if (!items.length) continue;
            const geo = key === 'grass' ? grassGeo : cube;
            const mat = createMaterial(key, {
                roughness: Object.hasOwn(BATCH_ROUGHNESS, key) ? BATCH_ROUGHNESS[key] : 0.9,
                metalness: key === 'stone' ? 0.06 : 0.02,
                side: key === 'grass' ? THREE.DoubleSide : THREE.FrontSide,
            });
            if (key === 'grass' || key === 'leaves') this.#wind(mat, key === 'grass', clock);
            this.#addInstanceBatch(THREE, root, key, items, geo, mat, dummy, color, clock);
            total += items.length;
        }
        return total;
    }

    #addContactShadows(THREE, root, data, dummy) {
        // Small static contact shadow disks beneath trees and rocks, batched. No interaction with combat.
        const shadeGeo = new THREE.CircleGeometry(1, 16);
        shadeGeo.rotateX(-Math.PI / 2);
        let trunks = data.batches.wood.filter((p) => p[4] > 2.3);
        let shade = new THREE.InstancedMesh(
            shadeGeo,
            new THREE.MeshBasicMaterial({
                color: 0x25361e,
                transparent: true,
                opacity: ART.contactOpacity,
                depthWrite: false,
                polygonOffset: true,
                polygonOffsetFactor: -1,
            }),
            trunks.length,
        );
        for (let i = 0; i < trunks.length; i++) {
            let p = trunks[i];
            dummy.position.set(p[0], p[1] - p[4] / 2 + 0.015, p[2]);
            dummy.rotation.set(0, 0, 0);
            dummy.scale.set(1.6, 1, 1.6);
            dummy.updateMatrix();
            shade.setMatrixAt(i, dummy.matrix);
        }
        shade.instanceMatrix.needsUpdate = true;
        root.add(shade);
    }

    #addWaterMesh(THREE, root, scene, source, fall, clock, sunDirection) {
        if (!source.p.length) return;
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(source.p, 3));
        g.setAttribute('uv', new THREE.Float32BufferAttribute(source.uv, 2));
        g.computeVertexNormals();
        let mat = new THREE.ShaderMaterial({
            side: THREE.DoubleSide,
            uniforms: {
                artTime: clock,
                lightDir: { value: sunDirection },
                shallow: { value: new THREE.Color(ART.water.shallow) },
                deep: { value: new THREE.Color(ART.water.deep) },
                sky: { value: new THREE.Color(0xbcd8e8) },
                isFall: { value: fall ? 1 : 0 },
                fogColorArt: { value: scene.fog.color },
                fogNearArt: { value: scene.fog.near },
                fogFarArt: { value: scene.fog.far },
                normalStrength: { value: ART.water.normalStrength },
                absorption: { value: ART.water.absorption },
                waterRoughness: { value: ART.water.roughness },
            },
            vertexShader: `varying vec3 wp; varying vec2 flowUV; varying float viewDepth; void main(){vec4 world=modelMatrix*vec4(position,1.);wp=world.xyz;flowUV=uv;vec4 mv=viewMatrix*world;viewDepth=-mv.z;gl_Position=projectionMatrix*mv;}`,
            fragmentShader: `uniform float artTime;uniform vec3 lightDir,shallow,deep,sky,fogColorArt;uniform float isFall,fogNearArt,fogFarArt,normalStrength,absorption,waterRoughness;varying vec3 wp;varying vec2 flowUV;varying float viewDepth;
    float waterHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float waterNoise(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(waterHash(i),waterHash(i+vec2(1,0)),f.x),mix(waterHash(i+vec2(0,1)),waterHash(i+vec2(1,1)),f.x),f.y);}void main(){float edge=1.-abs(flowUV.x*2.-1.);float t=artTime;vec2 p=wp.xz;float a=sin(p.x*3.77+p.y*1.3+t*.76+sin(p.y*.42)*1.8),b=sin(p.y*10.68-p.x*2.3-t*2.45+cos(p.x*.7)*1.7),c=cos(p.x*7.2+p.y*5.1+t*1.4);float n1=waterNoise(p*vec2(1.2,2.7)+vec2(t*.19,-t*.26));float n2=waterNoise(p*vec2(2.3,1.3)+vec2(-t*.13,t*.21)+21.);vec3 N=normalize(vec3(normalStrength*(n1*2.-1.+a*.46+c*.18),1.,normalStrength*(n2*2.-1.+b*.56)));vec3 V=normalize(cameraPosition-wp);float F=.02+.98*pow(1.-max(0.,dot(N,V)),5.);float depth=clamp(edge*2.8,0.,2.4);vec3 water=mix(shallow,deep,1.-exp(-depth*absorption));vec3 reflected=mix(sky,vec3(1.0,.83,.56),pow(max(0.,dot(reflect(-V,N),lightDir)),5.));float ndh=max(0.,dot(N,normalize(lightDir+V)));float spec=pow(ndh,clamp(2./(waterRoughness*waterRoughness),64.,240.));float ripple=.5+.5*sin(p.y*18.+p.x*2.8+a*2.7-t*3.);float glint=spec*(.35+.65*smoothstep(.48,.85,ripple));float broad=pow(ndh,38.)*.10;vec3 col=mix(water,reflected,clamp(F+.045,0.,.78))+vec3(1.,.88,.67)*(glint*2.2+broad);col*=.94+.10*n1+.045*b;float foam=(1.-smoothstep(.012,.065,edge)) * smoothstep(.05,.65,sin(p.y*14.+a*3.-t*2.)*.5+.5);col=mix(col,vec3(.92,.96,.91),foam*.64);if(isFall>.5){float streak=.5+.5*sin(flowUV.x*90.+sin(flowUV.y*11.-t*5.)*2.);float flow=.5+.5*sin(flowUV.y*25.-t*8.+streak*2.);col=mix(shallow,vec3(.95,1.05,1.1),.55+streak*.22+flow*.12);}col=mix(col,fogColorArt,smoothstep(fogNearArt,fogFarArt,viewDepth));gl_FragColor=vec4(col,1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    }`,
        });
        let mesh = new THREE.Mesh(g, mat);
        mesh.name = fall ? 'Flow sheet' : 'Fresnel river';
        root.add(mesh);
    }

    #addDust(THREE, root, data, clock) {
        const dustGeo = new THREE.BufferGeometry(),
            points = [],
            sizes = [],
            phases = [];
        for (const d of data.dust) {
            points.push(d[0], d[1], d[2]);
            sizes.push(d[3]);
            phases.push(d[4]);
        }
        dustGeo.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
        dustGeo.setAttribute('size', new THREE.Float32BufferAttribute(sizes, 1));
        dustGeo.setAttribute('phase', new THREE.Float32BufferAttribute(phases, 1));
        const dust = new THREE.Points(
            dustGeo,
            new THREE.ShaderMaterial({
                transparent: true,
                depthWrite: false,
                uniforms: {
                    artTime: clock,
                    pointScale: { value: Math.min(devicePixelRatio || 1, 1.5) * 700 },
                },
                vertexShader: `attribute float size;attribute float phase;uniform float artTime,pointScale;varying float alpha;void main(){vec3 p=position+vec3(sin(artTime*.39+phase)*.36,sin(artTime*.48+phase)*.21,cos(artTime*.31+phase)*.32);vec4 m=modelViewMatrix*vec4(p,1.);gl_Position=projectionMatrix*m;gl_PointSize=clamp(size*pointScale/max(1.,-m.z),1.5,7.);alpha=.55+.35*sin(phase+artTime*.7);}`,
                fragmentShader: `varying float alpha;void main(){float d=length(gl_PointCoord-.5)*2.;gl_FragColor=vec4(1.0,.89,.56,alpha*(1.-smoothstep(.15,1.,d)));}`,
            }),
        );
        dust.frustumCulled = false;
        root.add(dust);
    }

    // Three.js adapter for the immutable procedural world data.
    static create(THREE, renderer, scene, data, mobile) {
        const landscape = new DioramaLandscape();
        landscape.#buildDiorama(THREE, renderer, scene, data, mobile);
        return landscape;
    }
    #buildDiorama(THREE, renderer, scene, data, mobile) {
        const root = new THREE.Group();
        root.name = 'Diorama / ' + data.kind;
        scene.add(root);
        const clock = { value: 0 },
            sunDirection = new THREE.Vector3(
                Math.sin((ART.sunAzimuth * Math.PI) / 180) *
                    Math.cos((ART.sunElevation * Math.PI) / 180),
                Math.sin((ART.sunElevation * Math.PI) / 180),
                Math.cos((ART.sunAzimuth * Math.PI) / 180) *
                    Math.cos((ART.sunElevation * Math.PI) / 180),
            ).normalize();
        const cube = new THREE.BoxGeometry(1, 1, 1),
            dummy = new THREE.Object3D(),
            color = new THREE.Color();
        if (cube.getAttribute('uv') && !cube.getAttribute('uv2'))
            cube.setAttribute('uv2', cube.getAttribute('uv').clone());
        const texture = makeGrainTexture(THREE, renderer);
        const createMaterial = new DioramaMaterials(THREE, renderer).createMaterial;
        this.#addGround(THREE, root, data, createMaterial);
        const total = this.#addSceneBatches(
            THREE,
            root,
            data,
            createMaterial,
            cube,
            dummy,
            color,
            clock,
        );
        this.#addContactShadows(THREE, root, data, dummy);
        this.#addWaterMesh(THREE, root, scene, data.water, false, clock, sunDirection);
        this.#addWaterMesh(THREE, root, scene, data.falls, true, clock, sunDirection);
        this.#addDust(THREE, root, data, clock);
        Object.assign(this, {
            root,
            clock,
            texture,
            sunDirection,
            createMaterial,
            counts: { instances: total, terrainTriangles: data.terrain.p.length / 9 },
        });
    }
    update(t) {
        this.clock.value = t;
    }
}
