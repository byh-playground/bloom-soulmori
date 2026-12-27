import {
    ART,
    ART_RAID_FOG,
    ART_STYLE,
    DioramaWorld,
    DioramaLandscape,
    DioramaPost,
} from './diorama.js';

class RaidArtControls {
    #enabled;
    constructor(paramsArt, artMode, appMode, preview) {
        this.#enabled = appMode === 'raid' || preview || paramsArt.get('post') !== '0';
        const artPostBtn = document.getElementById('art-post');
        const paintArtPost = () => {
            artPostBtn.textContent = '후처리 ' + (this.#enabled ? 'ON' : 'OFF');
        };
        paintArtPost();
        artPostBtn.onclick = () => {
            this.#enabled = !this.#enabled;
            paintArtPost();
            for (const a of document.querySelectorAll('[data-art], [data-style]')) {
                const u = new URL(a.href);
                if (this.#enabled) u.searchParams.delete('post');
                else u.searchParams.set('post', '0');
                a.href = u.href;
            }
        };
        for (const a of document.querySelectorAll('[data-art], [data-style]')) {
            const q = new URLSearchParams(location.search);
            q.set('scene', a.dataset.art || artMode);
            q.set('style', a.dataset.style || ART_STYLE);
            if (!this.#enabled) q.set('post', '0');
            else q.delete('post');
            a.href = '?' + q.toString();
            const active = a.dataset.art === artMode || a.dataset.style === ART_STYLE;
            a.classList.toggle('active', active);
            a.setAttribute('aria-current', active ? 'page' : 'false');
        }
        window.addEventListener('keydown', (e) => {
            if (e.code === 'KeyH' && !e.repeat) document.body.classList.toggle('art-hide-ui');
        });
        if (paramsArt.get('clean') === '1') document.body.classList.add('art-hide-ui');
    }
    get enabled() {
        return this.#enabled;
    }
}
export class RaidStage {
    static readArtProfile() {
        const paramsArt = new URLSearchParams(location.search),
            artMode = ['R1', 'R2', 'R3'].includes(paramsArt.get('scene'))
                ? paramsArt.get('scene')
                : 'R4';
        const referenceArt = artMode !== 'R4',
            artMobile = matchMedia('(pointer: coarse)').matches || innerWidth < 700;
        const qualityArt = artMobile ? ART.quality.mobile : ART.quality.desktop;
        const pixelPreview = paramsArt.get('debug') === '1' ? paramsArt.get('pixel') : null;
        const pixelHeight =
            referenceArt || pixelPreview === '0'
                ? 0
                : pixelPreview === '144'
                  ? 144
                  : ART.post.pixelHeight;
        return { paramsArt, artMode, referenceArt, artMobile, qualityArt, pixelHeight };
    }

    static createStageCamera(THREE, artMode, referenceArt, zoomLevel) {
        const aspect = innerWidth / Math.max(1, innerHeight),
            artView = ART.views[artMode];
        const camera = referenceArt
            ? new THREE.PerspectiveCamera(artView.fov, aspect, 0.1, 240)
            : new THREE.OrthographicCamera(
                  -zoomLevel * aspect,
                  zoomLevel * aspect,
                  zoomLevel,
                  -zoomLevel,
                  0.1,
                  240,
              );
        const camOffset = new THREE.Vector3(29, 30, 29); // v6 combat framing retained pending approval
        camera.position.copy(camOffset);
        camera.lookAt(0, 1.5, 0);
        return { camera, camOffset, artView };
    }

    static createStageRenderer(THREE, container, qualityArt) {
        const renderer = new THREE.WebGLRenderer({
            antialias: true,
            powerPreference: 'high-performance',
        });
        renderer.setPixelRatio(Math.min(devicePixelRatio || 1, qualityArt.dpr));
        renderer.setSize(innerWidth, innerHeight);
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.toneMapping = THREE.ACESFilmicToneMapping;
        renderer.toneMappingExposure = ART.post.exposure;
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        container.appendChild(renderer.domElement);
        return renderer;
    }

    static lightStage(THREE, scene, artMobile, camOffset) {
        scene.add(
            new THREE.HemisphereLight(
                ART.hemisphere.sky,
                ART.hemisphere.ground,
                ART.hemisphere.intensity,
            ),
        );
        scene.add(new THREE.AmbientLight(ART.ambient.color, ART.ambient.intensity));
        const sunLight = new THREE.DirectionalLight(ART.sun, ART.sunIntensity),
            sunEl = (ART.sunElevation * Math.PI) / 180,
            sunAz = (ART.sunAzimuth * Math.PI) / 180;
        sunLight.position
            .set(
                Math.sin(sunAz) * Math.cos(sunEl),
                Math.sin(sunEl),
                Math.cos(sunAz) * Math.cos(sunEl),
            )
            .multiplyScalar(55);
        sunLight.castShadow = true;
        const shadowSize = artMobile ? ART.shadow.mobile : ART.shadow.desktop;
        sunLight.shadow.mapSize.set(shadowSize, shadowSize);
        const d = ART.shadow.coverage / 2;
        Object.assign(sunLight.shadow.camera, {
            left: -d,
            right: d,
            top: d,
            bottom: -d,
            near: 1,
            far: 130,
        });
        sunLight.shadow.camera.updateProjectionMatrix();
        sunLight.shadow.bias = ART.shadow.bias;
        sunLight.shadow.normalBias = ART.shadow.normalBias;
        scene.add(sunLight);
        scene.add(sunLight.target);
        const fillLight = new THREE.DirectionalLight(ART.fill.color, ART.fill.intensity);
        fillLight.position.copy(camOffset);
        scene.add(fillLight);
        scene.add(fillLight.target);
        const bossCoreLight = new THREE.PointLight(0x38bdf8, 2.2, 14);
        bossCoreLight.position.set(0, 3.8, 0);
        scene.add(bossCoreLight);
        return { sunLight, fillLight, bossCoreLight };
    }

    constructor(THREE, zoomLevel, appMode, preview) {
        const container = document.getElementById('canvas-container');
        const scene = new THREE.Scene();
        const { paramsArt, artMode, referenceArt, artMobile, qualityArt, pixelHeight } =
            RaidStage.readArtProfile();
        scene.background = new THREE.Color(ART.sky);
        // Linear start distance avoids washing out the actual combat range.
        scene.fog = new THREE.Fog(
            ART.fog,
            referenceArt ? ART.views[artMode].fogNear : ART_RAID_FOG[0],
            referenceArt ? ART.views[artMode].fogFar : ART_RAID_FOG[1],
        );
        const { camera, camOffset, artView } = RaidStage.createStageCamera(
            THREE,
            artMode,
            referenceArt,
            zoomLevel,
        );
        const renderer = RaidStage.createStageRenderer(THREE, container, qualityArt);
        const { sunLight, fillLight, bossCoreLight } = RaidStage.lightStage(
            THREE,
            scene,
            artMobile,
            camOffset,
        );
        const artData = DioramaWorld.create(artMode, artMobile),
            artLandscape = DioramaLandscape.create(THREE, renderer, scene, artData, artMobile),
            artPost = new DioramaPost(THREE, renderer, artMobile, pixelHeight);
        const artControls = new RaidArtControls(paramsArt, artMode, appMode, preview);
        Object.assign(this, {
            scene,
            paramsArt,
            artMode,
            referenceArt,
            artView,
            camera,
            camOffset,
            renderer,
            sunLight,
            fillLight,
            bossCoreLight,
            artLandscape,
            artPost,
            artControls,
        });
    }
}
