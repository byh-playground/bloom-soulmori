import { LOOKS, normalizeLook } from '../progression/looks.js';
import { getStageProgress, LOOT } from '../progression/model.js';
import { bossForTier } from '../raid/boss-roster.js';
import { bossPortrait, raidStill } from '../ui/raid-entry-screen.js';
import { BOSS_DEPTH } from '../dungeon/simulation/route.js';
import { DUNGEON } from '../raid/simulation/rules.js';
import { RESONANCE } from '../raid/simulation/resonance.js';

const patterns = {
    bear: '호박석이 떨어질 큰 원 밖으로 빠져나오세요.',
    boar: '바위탄이 한 번 더 튀어요. 두 원을 잇는 선에서 벗어나세요.',
    toad: '물방울 세 발이 함께 떨어져요. 세 원 바깥을 찾으세요.',
    wyvern: '벼락이 일렬로 떨어져요. 줄을 가로질러 피하세요.',
    twins: '두 번째 바위탄은 늦게 떨어져요. 다음 원까지 확인하세요.',
    storm: '번개가 중앙에서 십자로 퍼져요. 대각선으로 피하세요.',
};
const minutes = DUNGEON.raidLimitMs / 60000;
const captions = {
    intro: '이동과 대시로 보스의 공격을 피하세요.',
    goal: `제한 시간 ${minutes}분 안에 마지막 방의 보스를 쓰러뜨리세요.`,
    bow: '적을 사거리 안에 두면 궁수가 자동으로 활을 쏴요.',
    danger: '공격 예고가 보이면 대시로 범위를 벗어나세요.',
    team: '영혼 궁수도 함께 쏴요. 쓰러진 영혼은 다가가서 회수하세요.',
    dash: '이동하면서 대시하면 위험한 순간을 피할 수 있어요.',
    volley: '바닥의 원은 공격이 떨어질 위치예요.',
    down: '보스가 쓰러졌어요. 사거리를 유지해 공격을 이어 가세요.',
};

function guide() {
    return `<details data-guide>
        <summary>이동 · 대시 · 공명과 세부 규칙</summary>
        <dl class="shrine-keys">
            <dt>이동</dt><dd>WASD · 방향키</dd><dd>조이스틱</dd>
            <dt>대시</dt><dd>Space</dd><dd>대시 버튼</dd>
        </dl>
        <div class="shrine-rules">
            <p><b>자동 사격</b> 적을 활 사거리 안에 두고 움직이세요. 공격 예고가 보이면 이동하며 대시하세요.</p>
            <p><b>영혼 공명</b> 보스에게 자동 사격을 ${RESONANCE.volleys}회 적중시키고 잠시 멈추면 대시 버튼이 공명으로 바뀌어요. 그때 누르면 강한 화살이 나가요.</p>
            <p><b>부활과 구조</b> 자동 부활은 ${DUNGEON.maxRevives}회예요. 멀티에서는 동료의 메인 영혼 곁에 ${DUNGEON.rescueMs / 1000}초간 머물러 구조할 수 있어요. 모두 탈락하거나 시간이 다 되면 도전에 실패해요.</p>
            <p><b>장비 관리</b> 전장에서 주운 장비는 신전에서 장착하세요. 같은 부위의 미장착 장비를 재료로 합성할 수 있어요.</p>
        </div>
    </details>`;
}

function renderShowcase(content, profile, demo) {
    const archer = LOOKS.find(({ id }) => id === normalizeLook(profile.look));
    const { nextTier } = getStageProgress(profile);
    content.innerHTML = `<div class="shrine-showcase">
        <div class="shrine-stage"><div><span data-tier-label></span><h2></h2></div>
            <button type="button" data-toggle-demo>시연 보기</button></div>
        <figure>
            <div class="hero" id="home-hero" data-look="${archer.id}" data-guided>
                <span data-demo-state></span>
            </div>
            <figcaption data-demo-caption></figcaption>
        </figure>
        <div class="shrine-bosses" role="group" aria-label="보스 시연 선택"></div>
        <div class="shrine-pattern"><b>공략</b><span></span></div>
        <section class="shrine-summary">
            <h3>쓰러진 자리에 영혼 궁수가 남아요</h3>
            <p>부활하면 내 영혼이 함께 활을 쏴요. 영혼이 쓰러지면 청록색 ◆에 다가가 회수하세요.</p>
            <p>방 안의 적을 모두 처치하면 다음 문이 열려요. <strong>${minutes}분 안에 ${BOSS_DEPTH}번째 방의 보스</strong>를 쓰러뜨리면 승리해요.</p>
        </section>
        ${guide()}
        <p class="shrine-footnote">시연에서는 자동으로 보스와 싸워요. 장비와 진행 기록은 그대로예요.</p>
    </div>`;
    const hero = content.querySelector('#home-hero');
    const choices = content.querySelector('.shrine-bosses');
    const toggle = content.querySelector('[data-toggle-demo]');
    const caption = content.querySelector('[data-demo-caption]');
    const status = hero.querySelector('[data-demo-state]');
    const tip = content.querySelector('.shrine-pattern span');
    hero.addEventListener('demo-state', ({ detail: { state, cue } }) => {
        if (state === 'cue') {
            if (Object.hasOwn(captions, cue)) caption.textContent = captions[cue];
            return;
        }
        const playing = state === 'playing' || state === 'loading';
        status.dataset.state = state;
        status.textContent = {
            loading: '시연 준비 중',
            playing: '자동 시연',
            still: '미리보기',
            failed: '시연 연결 실패',
        }[state];
        toggle.textContent = playing ? '시연 끄기' : state === 'failed' ? '다시 시도' : '시연 보기';
        toggle.onclick = () => {
            hero.dataset.play = playing ? 'off' : 'on';
            demo.sync();
        };
        caption.textContent = playing ? captions.intro : captions.bow;
    });
    function select(tier) {
        const boss = bossForTier(tier);
        hero.style.backgroundImage = `url("./src/assets/${raidStill(tier, archer.id)}")`;
        hero.dataset.tier = tier;
        content.querySelector('[data-tier-label]').textContent = `${tier}단계 · 보스전`;
        content.querySelector('.shrine-stage h2').textContent = boss.name;
        tip.textContent = patterns[boss.form];
        for (const button of choices.children)
            button.setAttribute('aria-pressed', String(Number(button.dataset.demo) === tier));
        demo.sync();
    }
    for (let tier = 1; tier <= LOOT.tiers; tier++) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.demo = tier;
        const title = `${tier}단계 ${bossForTier(tier).name} 시연`;
        button.setAttribute('aria-label', title);
        button.title = title;
        button.innerHTML = bossPortrait(tier);
        button.onclick = () => {
            if (Number(hero.dataset.tier) !== tier) select(tier);
        };
        choices.append(button);
    }
    select(nextTier);
}

// Equipment and forging continue through the same menu renderer and mutation handlers.
export function renderCommunityPanel({ community, shellContent, menuShowcase, profile, path }) {
    const head = document.getElementById('app-head');
    document.body.classList.add('shrine-panel');
    head.hidden = false;
    head.querySelector('p').textContent = 'SOULMORI';
    const home = document.getElementById('app-home');
    home.hidden = path !== '/forge';
    home.textContent = '장비로';
    if (community.action === 'equipment') {
        // Preserve list position on item changes, but open a new page at its heading.
        if (shellContent.dataset.gearPage !== path) {
            shellContent.scrollTop = 0;
            shellContent.dataset.gearPage = path;
        }
        return false;
    }
    shellContent.className = 'app-content';
    head.hidden = true;
    renderShowcase(shellContent, profile, menuShowcase);
    return true;
}
