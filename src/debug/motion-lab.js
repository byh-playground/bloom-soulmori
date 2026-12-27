import * as THREE from 'three';
import { installDebugHost } from '../vendor/gamekit/debug-tools.js';
import { LOOT } from '../progression/model.js';
import { MotionPanel } from './motion-panel.js';
import { MotionSamples } from './motion-samples.js';

// Keep the projection locked across the entire clip. Fitting each pose separately
// would conceal real changes in joint position and introduce apparent camera shake.
const gameDirection = new THREE.Vector3(29, 30, 29);

class MotionStudio {
    static #measureClip(samples) {
        const { root, frames } = samples;
        const pose = samples.pose.bind(samples);
        const bounds = new THREE.Box3();
        const gameBounds = new THREE.Box3();
        const gameView = new THREE.Matrix4()
            .lookAt(gameDirection, new THREE.Vector3(), new THREE.Vector3(0, 1, 0))
            .transpose();
        const transform = new THREE.Matrix4();
        const box = new THREE.Box3();
        const vertex = new THREE.Vector3();
        for (let i = 0; i < frames.length; i++) {
            if (!frames[i].valid) continue;
            pose(i);
            root.updateMatrixWorld(true);
            root.traverseVisible((node) => {
                if (!node.isMesh) return;
                const geometry = node.geometry;
                if (node.isSkinnedMesh) {
                    for (let j = 0; j < geometry.attributes.position.count; j++) {
                        node.getVertexPosition(j, vertex).applyMatrix4(node.matrixWorld);
                        bounds.expandByPoint(vertex);
                        gameBounds.expandByPoint(vertex.applyMatrix4(gameView));
                    }
                    return;
                }
                if (!geometry.boundingBox) geometry.computeBoundingBox();
                for (let j = 0; j < (node.isInstancedMesh ? node.count : 1); j++) {
                    if (node.isInstancedMesh) {
                        node.getMatrixAt(j, transform);
                        transform.premultiply(node.matrixWorld);
                    } else transform.copy(node.matrixWorld);
                    bounds.union(box.copy(geometry.boundingBox).applyMatrix4(transform));
                    gameBounds.union(
                        box
                            .copy(geometry.boundingBox)
                            .applyMatrix4(transform.premultiply(gameView)),
                    );
                }
            });
        }
        if (bounds.isEmpty()) throw Error('표시할 보스 자세가 없습니다.');
        return { bounds, gameBounds, gameView };
    }

    static #buildStudioScene(scene, root) {
        scene.background = new THREE.Color(0x101d2e);
        scene.fog = new THREE.Fog(0x101d2e, 52, 88);
        const grid = new THREE.GridHelper(120, 120, 0x55758c, 0x344e65);
        grid.material.transparent = true;
        grid.material.opacity = 0.58;
        const floor = new THREE.Mesh(
            new THREE.PlaneGeometry(120, 120),
            new THREE.ShadowMaterial({ color: 0x01050c, opacity: 0.58 }),
        );
        floor.rotation.x = -Math.PI / 2;
        floor.position.y = -0.01;
        floor.receiveShadow = true;
        const key = new THREE.DirectionalLight(0xfff1dd, 2.5);
        key.position.set(5, 12, 7);
        key.castShadow = true;
        Object.assign(key.shadow.camera, {
            left: -14,
            right: 14,
            top: 14,
            bottom: -14,
            near: 0.1,
            far: 45,
        });
        key.shadow.camera.updateProjectionMatrix();
        key.shadow.mapSize.set(1024, 1024);
        key.shadow.normalBias = 0.025;
        const rim = new THREE.DirectionalLight(0x8ed7ff, 1.6);
        rim.position.set(-5, 7, -8);
        const sky = new THREE.HemisphereLight(0xfffaff, 0xc7d8f6, 1.75);
        scene.add(root, grid, floor, sky, key, rim);
        return { grid, floor, key };
    }

    constructor(samples) {
        const { bounds, gameBounds, gameView } = MotionStudio.#measureClip(samples);
        const scene = new THREE.Scene();
        const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 150);
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFShadowMap;
        const { grid, floor, key } = MotionStudio.#buildStudioScene(scene, samples.root);
        const directions = {
            game: gameDirection,
            front: new THREE.Vector3(0, 0, 1),
            side: new THREE.Vector3(1, 0, 0),
        };
        this.#ports = {
            bounds,
            gameBounds,
            gameView,
            scene,
            camera,
            renderer,
            grid,
            floor,
            key,
            directions,
            samples,
        };
    }
    #ports;
    #previousAngle;
    #crop;
    #configure(width, height, angle) {
        const { renderer, gameBounds, gameView, bounds, camera, grid, floor, directions } =
            this.#ports;
        renderer.setSize(width, height, false);
        const center =
            angle === 'game'
                ? gameBounds
                      .getCenter(new THREE.Vector3())
                      .applyMatrix4(gameView.clone().transpose())
                : bounds.getCenter(new THREE.Vector3());
        camera.position.copy(directions[angle]).setLength(52).add(center);
        camera.lookAt(center);
        camera.updateMatrixWorld(true);
        const viewBounds =
            angle === 'game' ? gameBounds : bounds.clone().applyMatrix4(camera.matrixWorldInverse);
        const span = viewBounds.getSize(new THREE.Vector3());
        const aspect = width / height;
        const halfHeight = Math.max(span.y, span.x / aspect) * 0.55;
        this.#crop = {
            width: (span.x * 0.55 * height) / halfHeight,
            height: (span.y * 0.55 * height) / halfHeight,
        };
        camera.top = halfHeight;
        camera.bottom = -halfHeight;
        camera.right = halfHeight * aspect;
        camera.left = -camera.right;
        camera.updateProjectionMatrix();
        grid.rotation.set(0, 0, 0);
        grid.position.set(0, 0, 0);
        floor.visible = angle === 'game';
        if (!floor.visible) {
            grid.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), directions[angle]);
            grid.position.copy(directions[angle]).multiplyScalar(-14);
        }
        this.#previousAngle = angle;
    }
    paint(canvas, tick, angle) {
        const { renderer, samples, scene, camera } = this.#ports;
        const { width, height } = canvas;
        const view = renderer.domElement;
        if (angle !== this.#previousAngle || view.width !== width || view.height !== height)
            this.#configure(width, height, angle);
        samples.pose(tick);
        renderer.render(scene, camera);
        canvas.getContext('2d').drawImage(view, 0, 0);
        return this.#crop;
    }
    dispose() {
        const { scene, key, renderer } = this.#ports;
        const resources = new Set();
        scene.traverse((node) => {
            if (node.isInstancedMesh) resources.add(node);
            if (node.geometry) resources.add(node.geometry);
            if (node.material) resources.add(node.material);
            if (node.skeleton) resources.add(node.skeleton);
        });
        for (const resource of resources) resource.dispose();
        key.shadow.dispose();
        renderer.dispose();
    }
}

class MotionScene {
    constructor(params) {
        const tier = Number(params.tier ?? 1);
        const roll = Number(params.roll ?? 0.5);
        if (!Number.isInteger(tier) || tier < 1 || tier > LOOT.tiers)
            throw Error('스테이지 번호를 확인해 주세요.');
        if (!Number.isFinite(roll) || roll < 0 || roll > 1)
            throw Error('패턴 난수는 0부터 1까지 입력해 주세요.');
        const samples = new MotionSamples(THREE, { tier, kind: params.attack, roll });
        const { frames, attacks, kind } = samples;
        const studio = new MotionStudio(samples);
        const initialTick = new URLSearchParams(location.search).has('tick') ? 0 : undefined;
        const panel = new MotionPanel({
            tier,
            roll,
            kind,
            frames,
            attacks,
            paint: studio.paint.bind(studio),
            initialTick,
        });
        this.#ports = { tier, kind, roll, frames, studio, panel };
    }
    #ports;
    #advance = 0;
    step() {
        this.#advance++;
    }
    render() {
        const { panel } = this.#ports;
        if (this.#advance) panel.seek(panel.tick + this.#advance);
        this.#advance = 0;
    }
    state() {
        const { tier, kind, roll, frames, panel } = this.#ports;
        const { tick } = panel;
        return { tier, kind, roll, tick, lastTick: frames.length - 1, ...frames[tick] };
    }
    dispose() {
        const { panel, studio } = this.#ports;
        panel.dispose();
        studio.dispose();
    }
}

export class MotionLab {
    #debug;
    async open() {
        const css = document.createElement('link');
        css.rel = 'stylesheet';
        css.href = new URL('./motion-panel.css', import.meta.url);
        await new Promise((resolve, reject) => {
            css.onload = resolve;
            css.onerror = () => reject(Error('검수 화면 스타일을 불러오지 못했습니다.'));
            document.head.append(css);
        });
        this.#debug = installDebugHost({ scenes: { motion: (params) => new MotionScene(params) } });
        await this.#debug.done;
        if (this.#debug.error) throw Error(this.#debug.error);
        window.addEventListener('pagehide', (event) => {
            if (!event.persisted) this.#debug.dispose();
        });
    }
}
export async function openMotionLab() {
    return new MotionLab().open();
}
