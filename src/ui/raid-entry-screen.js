import { ArcherLooks } from '../progression/looks.js';
import { bossForTier } from '../raid/boss-roster.js';

// Left halves of the 24px portrait sprites, from the outside to the centre.
const portraitArt = {
    bear: {
        colors: [
            '#211e29',
            '#49434a',
            '#756f6c',
            '#a09a8f',
            '#fff0cd',
            '#dbb789',
            '#e78122',
            '#ffcc47',
            '#c9ec48',
            '#7cbe33',
            '#416c29',
            '#fffef6',
        ],
        rows: [
            '...0000....b',
            '..011110..bb',
            '.01222108bb7',
            '.01776198bbb',
            '.0166188899b',
            '.01109999a9a',
            '..002aaa3333',
            '..0233333333',
            '..0233333333',
            '..0233303333',
            '..0233333344',
            '..0233333444',
            '.89023333440',
            '899902233444',
            '9aa221125555',
            'a33332110006',
            '032222101167',
            '02222110167b',
            '013131101167',
            '.01010011116',
            '......011111',
            '.......00000',
        ],
    },
    boar: {
        colors: [
            '#341d27',
            '#6c342c',
            '#ae5037',
            '#e17b44',
            '#ffad20',
            '#ffec82',
            '#fff2d3',
            '#ce9676',
            '#686075',
            '#b6d42b',
            '#739327',
            '#ee796a',
        ],
        rows: [
            '.....0000...',
            '...0099990.0',
            '..09999aa005',
            '..0aa9888045',
            '.000a8800345',
            '.03208023344',
            '.03322222334',
            '..0223333333',
            '..0223333333',
            '..0223333333',
            '.06223303333',
            '.062233333bb',
            '.06722333bbb',
            '.06772233bb0',
            '.07767223bbb',
            '..0777722222',
            '...011122222',
            '.....0011111',
            '.......00000',
        ],
    },
    toad: {
        colors: [
            '#302029',
            '#754328',
            '#b87439',
            '#efaa55',
            '#8e261e',
            '#eb4934',
            '#28553f',
            '#5f984b',
            '#9bcb69',
            '#ffcd44',
            '#ffe5a2',
            '#99ffca',
        ],
        rows: [
            '.........000',
            '........0399',
            '........0100',
            '.......05555',
            '......032223',
            '.....0322123',
            '....03222123',
            '...055555555',
            '..0544444444',
            '.05512222233',
            '.04410000000',
            '.024078870bb',
            '.09578888877',
            '.05478888888',
            '054678808888',
            '040678888888',
            '..0677788880',
            '.06777777777',
            '.06777aaaaaa',
            '.0aaa66aaaaa',
            '..0000000000',
        ],
    },
    wyvern: {
        colors: [
            '#14204b',
            '#233779',
            '#3855ba',
            '#587bef',
            '#1ea9c6',
            '#55e4ed',
            '#f9a51b',
            '#ffdf64',
            '#cfc9dd',
            '#fff6e3',
        ],
        rows: [
            '...0770.....',
            '..076210....',
            '..021110.07.',
            '.0245410.076',
            '.02554100306',
            '024541023333',
            '025410233333',
            '025410233333',
            '024410230333',
            '021410233333',
            '061412233555',
            '004102335550',
            '.01022555555',
            '..0399555555',
            '..0898999555',
            '..0220889999',
            '...080210077',
            '.....0322106',
            '....03221000',
            '....098810..',
            '....00000...',
        ],
    },
    storm: {
        colors: [
            '#171134',
            '#37246a',
            '#6941b5',
            '#ab8bf3',
            '#ffb429',
            '#fff8ae',
            '#4390e7',
            '#a7f7ff',
            '#f8fbff',
        ],
        rows: [
            '..07....0..0',
            '..076..04004',
            '...06.045445',
            '..0770444444',
            '..0602333333',
            '.07023111111',
            '.00021000000',
            '078021000000',
            '076021070000',
            '067021000000',
            '066602100007',
            '.00002211111',
            '.03220111117',
            '.02210122774',
            '001110017458',
            '078870012774',
            '066610.01117',
            '011110.03220',
            '.0000.032210',
            '......000000',
        ],
    },
};

export class RaidEntryScreen {
    static #drawPortrait({ colors, rows }) {
        const paths = colors.map(() => '');
        rows.forEach((row, y) => {
            for (const match of row.matchAll(/([0-9a-z])\1*/g)) {
                const color = parseInt(match[1], 36);
                paths[color] += `M${match.index} ${y}h${match[0].length}v1h-${match[0].length}Z`;
            }
        });
        const half = paths.map((d, i) => `<path fill="${colors[i]}" d="${d}"/>`).join('');
        return `<g transform="translate(0 ${Math.floor((22 - rows.length) / 2)})">${half}<g transform="translate(24 0) scale(-1 1)">${half}</g></g>`;
    }

    static bossPortrait(tier) {
        const { form } = bossForTier(tier);
        const twins = form === 'twins';
        const art = RaidEntryScreen.#drawPortrait(portraitArt[twins ? 'boar' : form]);
        const pair = twins
            ? `<g transform="translate(0 3) scale(.61)">${art}</g><g transform="translate(9 7) scale(.61)">${art}</g>`
            : art;
        return `<svg viewBox="0 0 24 22" shape-rendering="crispEdges" aria-hidden="true">${pair}</svg>`;
    }

    static raidStill(tier, look) {
        return `raid-entry${tier === 1 ? '' : '-' + tier}${look === 'feather' ? '' : '-' + look}.webp`;
    }

    static raidEntryHome({
        look,
        guest,
        version,
        nextTier,
        completed,
        totalClears,
        canForge,
        blocked,
    }) {
        const archer = ArcherLooks.entries.find(
            (entry) => entry.id === ArcherLooks.normalize(look),
        );
        const still = RaidEntryScreen.raidStill(nextTier, archer.id);
        const caption = completed ? '최종 보스' : '다음 보스';
        const stages =
            nextTier > 1
                ? '<button type="button" class="stage-select" data-nav="/dungeons">스테이지 선택</button>'
                : `<div class="stage-locked">
                <svg width="16" height="18" viewBox="0 0 16 18" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="2" y="8" width="12" height="9" rx="2"/><path d="M4 8V5a4 4 0 0 1 8 0v3M8 11v3"/></svg>
                <span>스테이지 선택<small>1단계 정복 후</small></span>
            </div>`;
        return `<section class="hero" data-tier="${nextTier}" data-look="${archer.id}" id="home-hero" style="background-image:url('./src/assets/${still}')" aria-labelledby="soulmori-title">
        <button type="button" class="archer-trigger" data-archer-picker aria-haspopup="dialog" aria-label="궁수 선택, 현재 ${archer.name}" ${blocked ? 'disabled' : ''}>
            <img src="./src/assets/archer-${archer.id}.png" width="38" height="38" alt="">
            <span>${archer.name}</span><svg viewBox="0 0 12 12" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="m4 2 4 4-4 4"/></svg>
        </button>
        <div class="hero-meta">
            <button type="button" class="guest-edit" data-guest-edit aria-label="닉네임 변경"><span id="guest-label">${guest}</span> ✎</button>
        </div>
        <h2 class="hero-copy" id="soulmori-title"><span class="hero-wordmark">SOULMORI</span><span class="hero-subtitle">소울모리</span><span class="soul-promise">쓰러진 자리에서 내 영혼이 함께 싸운다</span></h2>
    </section>
    <section class="home-actions" aria-label="레이드 입장">
        <div class="raid-target">
            <small class="raid-target-caption">${caption}</small>
            <span class="raid-portrait" aria-hidden="true">${RaidEntryScreen.bossPortrait(nextTier)}</span>
            <div class="raid-target-info"><h3>${bossForTier(nextTier).name}</h3><span>${nextTier}단계</span></div>
            ${totalClears ? `<div class="raid-clear-total"><span>누적 정복</span> <strong>${totalClears.toLocaleString('ko-KR')}회</strong></div>` : ''}
        </div>
        <div class="home-entry">
            <button type="button" class="primary main-play" data-play data-entry-action ${!totalClears ? 'aria-describedby="raid-first-tip"' : ''} ${blocked ? 'disabled' : ''}>
                <span class="main-play-icon" aria-hidden="true"></span><span class="main-play-idle">게임 시작</span><span class="main-play-pending" data-entry-label>입장 준비 중…</span>
            </button>
            ${stages}
            <button type="button" class="stage-select" data-nav="/equipment">장비</button>
        </div>
        <span class="entry-sr-only" data-entry-live role="status" aria-atomic="true"></span>
        ${!totalClears ? '<p class="raid-first-tip" id="raid-first-tip"><span class="keys">WASD 이동 · Space 대시</span><span class="touch">스틱 이동 · 대시 버튼</span> · 다가가면 자동 사격</p>' : ''}
        <div class="home-footer">
            <span class="home-version">v${version}</span>
            <nav class="home-tools" aria-label="보조 메뉴">
                ${canForge ? '<button type="button" data-nav="/forge">계승 강화</button>' : ''}
                <button type="button" data-install-app hidden>앱 설치</button>
                <details class="home-more"><summary aria-label="게임 정보">더보기</summary><div><a href="?scene=R3">그래픽 실험실</a></div></details>
            </nav>
        </div>
    </section>`;
    }
}
export const raidEntryHome = RaidEntryScreen.raidEntryHome;
export class RaidEntryFeedback {
    #root;
    constructor(root) {
        this.#root = root;
    }
    setEntryFeedback(pending) {
        const root = this.#root;
        const control = root.querySelector('[data-entry-action]');
        if (!control) return false;
        control.toggleAttribute('data-entry-pending', pending);
        control.setAttribute('aria-disabled', String(pending));
        control.setAttribute('aria-busy', String(pending));
        const status = root.querySelector('[data-entry-live]');
        if (status) status.textContent = pending ? '레이드에 연결하는 중입니다.' : '';
        return true;
    }
}
export function setEntryFeedback(root, pending) {
    return new RaidEntryFeedback(root).setEntryFeedback(pending);
}
