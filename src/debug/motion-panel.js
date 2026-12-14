import { ReplayTimeline } from '../vendor/gamekit/debug-tools.js';
import { LOOT } from '../progression/model.js';
import { bossForTier } from '../raid/boss-roster.js';
import { RAID_COMBAT_TPS } from '../raid/network-settings.js';

const phases = { IDLE: '대기', WINDUP: '준비', ACTIVE: '공격', RECOVER: '회복' };
const cameras = { game: '게임', front: '정면', side: '측면' };

const symbols = {
    prev: 'M5 4v16M19 5 8 12l11 7Z',
    next: 'M19 4v16M5 5l11 7-11 7Z',
    play: 'M6 4v16l13-8Z',
    pause: 'M6 5h3v14H6ZM15 5h3v14h-3Z',
    peak: 'M2 13h5l3-9 4 16 3-9h5',
};

function icon(id) {
    return `<svg aria-hidden="true" viewBox="0 0 24 24" fill="${id === 'peak' ? 'none' : 'currentColor'}" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="${symbols[id]}"/></svg>`;
}

function panelMarkup(tier) {
    const names =
        tier === 6
            ? { armL: '왼손', armR: '오른쪽 드릴' }
            : { armL: '왼쪽 앞발', armR: '오른쪽 앞발' };
    return `
    <header class="mp-header">
        <h1><span aria-hidden="true" class="mp-mark">${icon('peak')}</span>소울모리 <span>·</span> 보스 모션 검수</h1>
        <div class="mp-selects">
            <label>스테이지<select id="motion-tier"></select></label>
            <label>공격 패턴<select id="motion-attack"></select></label>
            <label>패턴 난수<select id="motion-roll" title="0은 최솟값, 1은 최댓값"></select></label>
        </div>
    </header>
    <div class="mp-workspace">
        <section class="mp-view">
            <div class="mp-camera">
                <div role="group" aria-label="카메라 시점">${Object.entries(cameras)
                    .map(
                        ([angle, name]) =>
                            `<button type="button" data-angle="${angle}">${name}</button>`,
                    )
                    .join('')}</div>
                <strong id="motion-phase"></strong>
            </div>
            <div class="mp-screen">
                <canvas id="motion-main" aria-label="현재 프레임의 보스 자세"></canvas>
            </div>
        </section>
        <aside>
            <section class="mp-strip">
                <div class="mp-inline"><h2>프레임 비교</h2><span id="motion-valid"></span></div>
                <div class="mp-film">${['이전', '현재', '다음'].map((title, i) => `<button type="button" data-offset="${i - 1}" aria-label="${title} 프레임"><canvas aria-hidden="true"></canvas><span>${title} <b></b></span></button>`).join('')}</div>
            </section>
            <section class="mp-data">
                <div class="mp-inline"><h2>${tier === 6 ? '팔' : tier === 5 ? '첫째 앞발' : '앞발'} 위치</h2><span id="motion-parts"></span></div>
                <table>
                    <thead><tr><th>관절</th><th>X</th><th>Y</th><th>Z</th></tr></thead>
                    <tbody>${Object.entries(names)
                        .map(
                            ([key, name]) =>
                                `<tr data-joint="${key}"><th>${name}</th><td></td><td></td><td></td></tr>`,
                        )
                        .join('')}</tbody>
                </table>
                <div class="mp-travel">
                    <div class="mp-left">왼쪽 이동량<strong id="motion-left"></strong></div>
                    <div class="mp-right">오른쪽 이동량<strong id="motion-right"></strong></div>
                </div>
            </section>
        </aside>
    </div>
    <section class="mp-timeline">
        <div class="mp-chart-header"><h2>프레임 간 이동량</h2>
            <div class="mp-legend"><span class="mp-left">왼쪽</span><span class="mp-right">오른쪽</span></div>
            <div class="mp-phases">${Object.entries(phases)
                .map(([id, name]) => `<span data-phase="${id}">${name}</span>`)
                .join('')}</div>
        </div>
        <div class="mp-plot">
            <div class="mp-scale"><span></span><span></span><span>0</span></div>
            <div class="mp-track">
                <svg id="motion-timeline" viewBox="0 0 1000 100" preserveAspectRatio="none" aria-hidden="true"></svg>
                <i class="mp-head"></i>
                <input type="range" min="0" step="1" id="motion-seek" aria-label="프레임 이동">
            </div>
        </div>
        <div class="mp-controls">
            <div class="mp-playback">
                <button type="button" id="motion-prev" aria-label="이전 프레임" title="이전 프레임 (←)">${icon('prev')}</button>
                <button type="button" id="motion-play" aria-keyshortcuts="Space"></button>
                <button type="button" id="motion-next" aria-label="다음 프레임" title="다음 프레임 (→)">${icon('next')}</button>
                <select id="motion-speed" aria-label="재생 속도"></select>
            </div>
            <div class="mp-position"><strong id="motion-frame"></strong><span id="motion-time"></span></div>
            <small>← → 한 프레임 · Space 재생</small>
            <button type="button" id="motion-peak" title="가장 많이 움직인 프레임으로 이동 (P)">${icon('peak')}최대 이동 <b></b></button>
        </div>
    </section>`;
}

function chart(frames, peak) {
    const width = Math.max(1, frames.length - 1);
    const scale = Math.max(0.01, Math.ceil(peak * 100) / 100);
    const x = (i) => ((1000 * i) / width).toFixed(2);
    const bands = [];
    let start = 0;
    for (let i = 1; i <= frames.length; i++) {
        if (frames[i]?.phase === frames[start].phase) continue;
        const left = Math.max(0, start - 0.5);
        const right = i === frames.length ? width : i - 0.5;
        bands.push(
            `<rect data-phase="${frames[start].phase}" x="${x(left)}" width="${x(right - left)}" height="100"/>`,
        );
        start = i;
    }
    for (const key of ['left', 'right']) {
        const points = frames.map(
            (frame, i) =>
                `${x(i)},${(98 - (96 * (Number.isFinite(frame[key]) ? frame[key] : 0)) / scale).toFixed(2)}`,
        );
        bands.push(
            `<polyline class="mp-${key}" fill="none" stroke="currentColor" stroke-width="2" vector-effect="non-scaling-stroke" points="${points.join(' ')}"/>`,
        );
    }
    return { scale, svg: bands.join('') };
}

// Hold exactly the three visible samples. A one-frame step reuses two WebGL renders.
function createFilm(main, strip, paint) {
    let cache = new Map();
    let camera;
    let crop;
    const canvases = [main, ...strip.map((button) => button.querySelector('canvas'))];
    function resize() {
        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        let changed = false;
        for (const canvas of canvases) {
            const width = Math.max(1, Math.round(canvas.clientWidth * dpr));
            const height = Math.max(1, Math.round(canvas.clientHeight * dpr));
            if (canvas.width === width && canvas.height === height) continue;
            if (canvas === main) cache.clear();
            canvas.width = width;
            canvas.height = height;
            changed = true;
        }
        return changed;
    }
    function draw(ticks, angle) {
        if (camera !== angle) cache.clear();
        camera = angle;
        const spare = Array.from(cache)
            .filter(([index]) => !ticks.includes(index))
            .map(([, canvas]) => canvas);
        const samples = new Map();
        for (const index of new Set(ticks)) {
            if (index === null) continue;
            let source = cache.get(index);
            if (!source) {
                source = spare.pop() || document.createElement('canvas');
                if (source.width !== main.width || source.height !== main.height) {
                    source.width = main.width;
                    source.height = main.height;
                }
                crop = paint(source, index, angle);
            }
            samples.set(index, source);
        }
        cache = samples;
        canvases.forEach((canvas, i) => {
            const source = cache.get(i === 0 ? ticks[1] : ticks[i - 1]);
            const context = canvas.getContext('2d');
            context.clearRect(0, 0, canvas.width, canvas.height);
            if (!source) return;
            const region = i === 0 || !crop ? source : crop;
            const scale = Math.min(canvas.width / region.width, canvas.height / region.height);
            const w = source.width * scale,
                h = source.height * scale;
            context.drawImage(source, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
        });
    }
    return { draw, resize };
}

function buildMotionControls({ tier, kind, roll, frames, paint, attacks }) {
    const panel = document.createElement('main');
    panel.id = 'motion-panel';
    panel.innerHTML = panelMarkup(tier);
    document.body.append(panel);
    const find = (selector) => panel.querySelector(selector);
    const all = (selector) => Array.from(panel.querySelectorAll(selector));
    const select = (selector, options, value) => {
        const element = find(selector);
        for (const [id, label] of options) element.add(new Option(label, id));
        element.value = String(value);
        return element;
    };
    const stage = select(
        '#motion-tier',
        Array.from({ length: LOOT.tiers }, (_, i) => [
            i + 1,
            `${i + 1}단계 · ${bossForTier(i + 1).name}`,
        ]),
        tier,
    );
    const attack = select(
        '#motion-attack',
        attacks.map((a) => [a.kind, a.name]),
        kind,
    );
    const rolls = Array.from(new Set([0, 0.25, 0.5, 0.75, 1, roll])).sort((a, b) => a - b);
    const range = select(
        '#motion-roll',
        rolls.map((v) => [v, v.toFixed(2)]),
        roll,
    );
    const speed = select(
        '#motion-speed',
        [0.1, 0.25, 0.5, 1, 2].map((v) => [v, v + '×']),
        1,
    );
    const scrub = find('#motion-seek');
    const strip = all('[data-offset]');
    const film = createFilm(find('#motion-main'), strip, paint);
    const last = frames.length - 1;
    const delta = (f) => Math.max(0, ...[f.left, f.right].filter(Number.isFinite));
    const peak = frames.reduce((best, f, i) => (delta(f) > delta(frames[best]) ? i : best), 0);
    const { scale, svg } = chart(frames, delta(frames[peak]));
    find('#motion-timeline').innerHTML = svg;
    find('.mp-scale span').textContent = scale.toFixed(2);
    find('.mp-scale span:nth-child(2)').textContent = (scale / 2).toFixed(2);
    find('#motion-peak b').textContent = delta(frames[peak]).toFixed(3);
    scrub.max = String(last);
    return { panel, find, all, stage, attack, range, speed, scrub, strip, film, last, peak };
}

function createMotionClock({ find, speed, last }, frames, draw) {
    let tick = 0,
        playing = false,
        request,
        previousTime,
        elapsed = 0;
    const timeline = new ReplayTimeline({
        read: () => ({ tick, firstTick: 0, lastTick: last, playing }),
        seek(index) {
            tick = index;
            draw(tick);
            return tick;
        },
        setPlaying(value) {
            playing = value;
            cancelAnimationFrame(request);
            const button = find('#motion-play');
            const label = playing ? '일시 정지' : '재생';
            button.innerHTML = icon(playing ? 'pause' : 'play');
            button.title = label + ' (Space)';
            button.setAttribute('aria-label', label);
            if (playing) {
                previousTime = performance.now();
                elapsed = 0;
                request = requestAnimationFrame(play);
            }
        },
    });
    function play(now) {
        elapsed += (Math.max(0, now - previousTime) * Number(speed.value) * RAID_COMBAT_TPS) / 1000;
        previousTime = now;
        const steps = Math.floor(elapsed);
        if (steps) {
            elapsed -= steps;
            timeline.seek((tick + steps) % frames.length);
        }
        request = requestAnimationFrame(play);
    }
    function seek(index) {
        if (playing) timeline.setPlaying(false);
        return timeline.seek(index);
    }
    return {
        timeline,
        seek,
        get tick() {
            return tick;
        },
        get playing() {
            return playing;
        },
        stop() {
            cancelAnimationFrame(request);
        },
    };
}

function createMotionFrameView({ panel, find, all, scrub, strip, film, last }, frames, readAngle) {
    return function render(tick) {
        const angle = readAngle();
        const frame = frames[tick];
        const ticks = strip.map((button) => {
            const i = tick + Number(button.dataset.offset);
            button.disabled = i < 0 || i > last;
            button.querySelector('b').textContent = button.disabled ? '—' : i;
            return button.disabled ? null : i;
        });
        const phase = find('#motion-phase');
        phase.dataset.phase = frame.phase;
        phase.textContent = phases[frame.phase] + ' ' + Math.round(frame.t * 100) + '%';
        const valid = find('#motion-valid');
        valid.textContent = !frame.valid
            ? '좌표 확인 필요'
            : frame.parts !== frames[0].parts
              ? '부품 수 변경'
              : '좌표 정상';
        valid.classList.toggle('mp-bad', !frame.valid || frame.parts !== frames[0].parts);
        find('#motion-parts').textContent = `부품 ${frame.parts}개`;
        find('#motion-frame').textContent = `프레임 ${tick} / ${last}`;
        find('#motion-time').textContent =
            `${(tick / RAID_COMBAT_TPS).toFixed(3)}초 · ${RAID_COMBAT_TPS} Hz`;
        for (const key of ['left', 'right'])
            find('#motion-' + key).textContent = Number.isFinite(frame[key])
                ? frame[key].toFixed(3)
                : '—';
        for (const row of all('[data-joint]')) {
            const point = frame.probes?.[row.dataset.joint];
            row.querySelectorAll('td').forEach((cell, i) => {
                cell.textContent = Number.isFinite(point?.[i]) ? point[i].toFixed(2) : '—';
            });
        }
        scrub.value = String(tick);
        scrub.setAttribute('aria-valuetext', `${tick} 프레임, ${phase.textContent}`);
        panel.style.setProperty('--pos', (100 * tick) / Math.max(1, last) + '%');
        find('#motion-prev').disabled = tick === 0;
        find('#motion-next').disabled = tick === last;
        for (const button of all('[data-angle]'))
            button.setAttribute('aria-pressed', String(angle === button.dataset.angle));
        film.draw(ticks, angle);
    };
}

function attachMotionControls(
    { find, all, stage, attack, range, scrub, strip, last, peak },
    clock,
    setAngle,
) {
    const { timeline, seek } = clock;
    for (const control of [stage, attack, range]) {
        control.onchange = () => {
            const params = new URLSearchParams({
                debug: 1,
                scene: 'motion',
                tier: stage.value,
                roll: range.value,
            });
            if (control !== stage) params.set('attack', attack.value);
            location.search = params;
        };
    }
    for (const button of strip) button.onclick = () => timeline.step(Number(button.dataset.offset));
    for (const button of all('[data-angle]'))
        button.onclick = () => {
            setAngle(button.dataset.angle);
        };
    find('#motion-prev').onclick = () => timeline.step(-1);
    find('#motion-next').onclick = () => timeline.step(1);
    find('#motion-play').onclick = () => timeline.setPlaying(!clock.playing);
    find('#motion-peak').onclick = () => seek(peak);
    scrub.oninput = () => seek(scrub.valueAsNumber);
    function keydown(event) {
        if (event.altKey || event.ctrlKey || event.metaKey || event.target.closest?.('select'))
            return;
        const step = event.shiftKey ? 5 : 1;
        if (event.code === 'ArrowLeft') timeline.step(-step);
        else if (event.code === 'ArrowRight') timeline.step(step);
        else if (event.code === 'Home') seek(0);
        else if (event.code === 'End') seek(last);
        else if (event.code === 'KeyP') seek(peak);
        else if (event.code === 'Space' && !event.target.closest?.('button')) {
            if (!event.repeat) timeline.setPlaying(!clock.playing);
        } else return;
        event.preventDefault();
    }
    function visibility() {
        if (document.hidden) timeline.setPlaying(false);
    }
    window.addEventListener('keydown', keydown);
    document.addEventListener('visibilitychange', visibility);
    return () => {
        window.removeEventListener('keydown', keydown);
        document.removeEventListener('visibilitychange', visibility);
    };
}

export function createMotionPanel(options) {
    const { frames, initialTick } = options;
    const controls = buildMotionControls(options);
    const { panel, find, film, peak } = controls;
    let angle = 'game';
    const draw = createMotionFrameView(controls, frames, () => angle);
    const clock = createMotionClock(controls, frames, draw);
    const detach = attachMotionControls(controls, clock, (name) => {
        angle = name;
        draw(clock.tick);
    });
    const observer = new ResizeObserver(() => {
        if (film.resize()) draw(clock.tick);
    });
    observer.observe(find('.mp-screen'));
    observer.observe(find('.mp-film'));
    film.resize();
    clock.timeline.setPlaying(false);
    clock.seek(initialTick ?? peak);
    return {
        seek: clock.seek,
        get tick() {
            return clock.tick;
        },
        dispose() {
            clock.stop();
            observer.disconnect();
            detach();
            panel.remove();
        },
    };
}
