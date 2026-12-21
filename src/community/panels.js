import { LOOKS, normalizeLook } from '../progression/looks.js';
import { getStageProgress, LOOT } from '../progression/model.js';
import { bossForTier } from '../raid/boss-roster.js';
import { bossPortrait, raidStill } from '../ui/raid-entry-screen.js';

function renderGuide(content) {
    content.innerHTML = `<div class="shrine-guide">
        <section class="shrine-intro">
            <img src="./src/assets/archer-feather.png" width="64" height="64" alt="">
            <div><h2>화살은 자동으로 발사돼요</h2>
            <p>적을 사거리 안에 두고, 공격 예고가 보이면 대시로 피하세요.</p></div>
        </section>
        <dl class="shrine-keys">
            <dt>이동</dt><dd>WASD · 방향키</dd><dd>조이스틱</dd>
            <dt>대시</dt><dd>Space</dd><dd>대시 버튼</dd>
        </dl>
        <section><h3>던전 탐험</h3><p>방의 몬스터를 모두 처치하면 문이 열려요. 열린 문으로 이동해 보스에게 도전하세요.</p></section>
        <section><h3>영혼 회수</h3><p>쓰러진 영혼의 청록색 ◆에 다가가 회수하세요. 멀티플레이에서는 동료의 메인 영혼 옆에 2초간 머물면 동료가 부활해요.</p></section>
        <section><h3>장비와 합성</h3><p>장비 관리에서 부위를 고르고 보유 장비를 장착하세요. 같은 부위의 미장착 장비를 합성 재료로 쓸 수 있어요.</p></section>
    </div>`;
}

function renderShowcase(content, profile, demo) {
    const archer = LOOKS.find(({ id }) => id === normalizeLook(profile.look));
    const { nextTier } = getStageProgress(profile);
    content.innerHTML = `<div class="shrine-showcase">
        <div class="hero" id="home-hero" data-look="${archer.id}"></div>
        <div class="shrine-stage" aria-live="polite"></div>
        <div class="shrine-bosses" role="group" aria-label="보스 시연 선택"></div>
        <p class="helptext">보스를 선택하면 ${archer.name}의 전투를 미리 볼 수 있어요. 시연은 기록에 영향을 주지 않아요.</p>
    </div>`;
    const hero = content.querySelector('#home-hero');
    const choices = content.querySelector('.shrine-bosses');
    function select(tier) {
        const boss = bossForTier(tier);
        const still = raidStill(tier, archer.id);
        hero.style.backgroundImage = `url("./src/assets/${still}")`;
        hero.dataset.tier = tier;
        content.querySelector('.shrine-stage').innerHTML =
            `<span>${tier}단계</span><h2>${boss.name}</h2>`;
        for (const button of choices.children) {
            button.setAttribute('aria-pressed', String(Number(button.dataset.demo) === tier));
        }
        demo.sync();
    }
    for (let tier = 1; tier <= LOOT.tiers; tier++) {
        const button = document.createElement('button');
        button.type = 'button';
        button.dataset.demo = tier;
        button.setAttribute('aria-label', `${tier}단계 ${bossForTier(tier).name} 시연`);
        button.innerHTML = bossPortrait(tier);
        button.onclick = () => select(tier);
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
    const showcase = community.action === 'showcase';
    document.getElementById('app-title').textContent = showcase ? '쇼케이스' : '도움말';
    if (showcase) renderShowcase(shellContent, profile, menuShowcase);
    else renderGuide(shellContent);
    return true;
}
