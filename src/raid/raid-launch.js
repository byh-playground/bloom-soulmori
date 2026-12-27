import { RaidOverlayPreparation } from '../ui/raid-hud.js';
import { ART, ART_STYLE } from './diorama.js';
import { RaidJoinError } from './entry.js';
import { installRaidCapture } from '../debug/raid-capture.js';
import { bindShowcasePause } from '../vendor/community/bridge.js';

export class RaidLaunch {
    static composeReferenceScene(
        THREE,
        {
            boss,
            bossCoreLight,
            playerRing,
            artMode,
            scene,
            artLandscape,
            player,
            artView,
            camera,
            sunLight,
            fillLight,
        },
    ) {
        document.body.classList.add('art-reference');
        boss.root.visible = false;
        bossCoreLight.visible = false;
        playerRing.visible = false;
        const names = { R1: '하천과 풀숲', R2: '초원과 폭포', R3: '유적 길과 언덕' };
        const label = document.getElementById('art-scene-name');
        label.hidden = false;
        label.innerHTML =
            '<b>' +
            names[artMode] +
            '</b>' +
            (ART_STYLE === 'sharp' ? 'A · 선명' : 'B · 부드러움') +
            ' · ' +
            artMode +
            ' · H: UI 숨기기';
        const pos = { R1: [4.3, 1.08, 1], R2: [3.1, 1.55, -5.4], R3: [-11.18, 2.25, -5] }[artMode];
        // Sample the actual heightfield from its mesh, not gameplay physics.
        const ray = new THREE.Raycaster(
            new THREE.Vector3(pos[0], 30, pos[2]),
            new THREE.Vector3(0, -1, 0),
        );
        scene.updateMatrixWorld(true);
        const land = artLandscape.root.children[0];
        const hit = ray.intersectObject(land, false)[0];
        player.root.position.set(pos[0], hit ? hit.point.y : pos[1], pos[2]);
        player.root.rotation.y = 2.15;
        const target = new THREE.Vector3(...artView.target);
        if (artMode === 'R1' || artMode === 'R3') {
            target.x = pos[0];
            target.z = pos[2];
            target.y = player.root.position.y + 1.2;
        }
        const elev = (artView.elevation * Math.PI) / 180,
            az = (artView.azimuth * Math.PI) / 180;
        camera.position
            .copy(target)
            .add(
                new THREE.Vector3(
                    Math.sin(az) * Math.cos(elev),
                    Math.sin(elev),
                    Math.cos(az) * Math.cos(elev),
                ).multiplyScalar(artView.distance),
            );
        camera.lookAt(target);
        sunLight.target.position.copy(target);
        sunLight.position.add(target);
        fillLight.position.copy(camera.position);
        fillLight.target.position.copy(target);
    }

    static async launchArtReference(THREE, options) {
        const {
            loading,
            prepareRaidGraphics,
            artLandscape,
            stats,
            artPost,
            scene,
            camera,
            player,
            artControls,
            debug,
            debugStats,
        } = options;
        RaidLaunch.composeReferenceScene(THREE, options);
        await prepareRaidGraphics();
        loading.hidden = true;
        let lastStatsAt = -1000;
        function artFrame(now) {
            artLandscape.update(now / 1000);
            stats.begin();
            artPost.render(
                scene,
                camera,
                player.root.position.clone().add(new THREE.Vector3(0, 1.2, 0)),
                true,
                artControls.enabled,
            );
            stats.end();
            if (debug && now - lastStatsAt >= 500) {
                lastStatsAt = now;
                debugStats.textContent =
                    ART.id +
                    '\n' +
                    stats.line() +
                    '\n환경 인스턴스 ' +
                    artLandscape.counts.instances.toLocaleString() +
                    ' · ' +
                    (artControls.enabled ? artPost.aaLabel : 'Canvas AA');
            }
            requestAnimationFrame(artFrame);
        }
        requestAnimationFrame(artFrame);
    }

    static async launchRaidPlay(options) {
        const {
            dungeon,
            boss,
            prepareRaidGraphics,
            onlineConfig,
            loading,
            enableEmotes,
            startOnline,
            manualTest,
            loop,
        } = options;
        if (dungeon) boss.root.visible = true;
        try {
            await prepareRaidGraphics();
        } finally {
            if (dungeon?.active) boss.root.visible = false;
        }
        if (onlineConfig) loading.textContent = '레이드에 연결하는 중…';
        if (!onlineConfig && !options.preview)
            await new RaidOverlayPreparation(loading).prepareRaidOverlay();
        loading.hidden = Boolean(!onlineConfig);
        if (!onlineConfig) enableEmotes();
        if (onlineConfig) {
            try {
                await startOnline();
            } catch (error) {
                if (error instanceof RaidJoinError) throw error;
                throw new RaidJoinError(error.message, { cause: error });
            }
        } else if (manualTest) installRaidCapture(options);
        else RaidLaunch.startOfflineLoop(loop, options.preview);
    }

    // The showcase host may keep the preloaded demo paused until it is revealed.
    // Binding after start lets an already-paused host stop the loop synchronously,
    // before its first frame; resuming restarts it and the GameKit loop resets
    // its timing, so no large dt accrues. Paint one frame if pausing before the
    // first render, so the demo still reports showcase-ready while paused.
    static startOfflineLoop(loop, preview) {
        loop.start();
        if (!preview) return;
        bindShowcasePause({
            pause() {
                loop.stop();
                if (document.documentElement.dataset.showcaseReady !== '1')
                    loop.render(performance.now());
            },
            resume: () => loop.start(),
        });
    }

    static showInitializationError({ loading, preview, routeTo }, error) {
        loading.hidden = false;
        loading.textContent = '3D 렌더러 초기화 오류: ' + error.message;
        if (preview) {
            loading.textContent = '';
            loading.style.background = 'transparent';
        } else {
            const back = document.createElement('button');
            back.type = 'button';
            back.className = 'load-back';
            back.textContent = '메인으로 돌아가기';
            back.onclick = () => routeTo('/');
            loading.append(back);
        }
    }

    static async startRaidView(THREE, options) {
        const { resizeView, updateRaidHud, boss, recordMotion, referenceArt } = options;
        resizeView();
        updateRaidHud();
        boss.primeSolo();
        recordMotion();
        try {
            if (referenceArt) await RaidLaunch.launchArtReference(THREE, options);
            else await RaidLaunch.launchRaidPlay(options);
        } catch (error) {
            if (!(error instanceof RaidJoinError))
                RaidLaunch.showInitializationError(options, error);
            throw error;
        }
    }
}
