import { bossForTier } from '../raid/boss-roster.js';

// Left halves of the 24px portrait sprites, from the outside to the centre.
const portraitArt = {
    giant: {
        colors: [
            '#0d1c34',
            '#1e3d60',
            '#325983',
            '#89b7d6',
            '#70eeff',
            '#fffbd0',
            '#884323',
            '#db8244',
            '#ffc671',
        ],
        rows: [
            '........0000',
            '.......03333',
            '.......03222',
            '.......01111',
            '..0000000441',
            '.08888801111',
            '087777760000',
            '077776611333',
            '066666012224',
            '000000122144',
            '.03220112145',
            '.02210112114',
            '001110011222',
            '033320001111',
            '022210.00000',
            '011110.03220',
            '.0000..02210',
            '......032210',
            '......000000',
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
            '.03208021344',
            '..0321211334',
            '.00122111133',
            '.06601221001',
            '.06670100500',
            '066670105501',
            '067770110022',
            '07777020bbbb',
            '.0766710b01b',
            '.0177770b01b',
            '..0111100222',
            '...000111000',
            '......011111',
            '.......00110',
            '.........00.',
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
            '........0322',
            '........0100',
            '.......05555',
            '......032223',
            '.....0322123',
            '....03222123',
            '....02221123',
            '...055555555',
            '..0544444444',
            '.05512222233',
            '.04411000000',
            '.024007760bb',
            '.03506777766',
            '.05406990777',
            '054067999067',
            '040667aaa770',
            '..0677aaaaaa',
            '.067770aaaaa',
            '.0aaa6600000',
            '..00000.....',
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
            '#f55962',
        ],
        rows: [
            '...0770.....',
            '..076210....',
            '..021110.07.',
            '.0245441.067',
            '.0255441..06',
            '024544110332',
            '025441002232',
            '025414401552',
            '024144012333',
            '021440911000',
            '061409991a99',
            '004109889000',
            '.01022208899',
            '..0322211077',
            '..0812101067',
            '..0900101066',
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
            '..077.044344',
            '..06..032222',
            '.07...011551',
            '.00000021111',
            '078877601200',
            '076766613223',
            '067766012227',
            '066660122074',
            '.00001220745',
            '.03220122074',
            '.02210112207',
            '001110011222',
            '078870001111',
            '066610.00000',
            '011110.03220',
            '.0000.032210',
            '......000000',
        ],
    },
};

function drawPortrait({ colors, rows }) {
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

export function bossPortrait(tier) {
    const { form } = bossForTier(tier);
    const twins = form === 'twins';
    const art = drawPortrait(portraitArt[twins ? 'boar' : form]);
    const pair = twins
        ? `<g transform="translate(0 3) scale(.61)">${art}</g><g transform="translate(9 7) scale(.61)">${art}</g>`
        : art;
    return `<svg viewBox="0 0 24 22" shape-rendering="crispEdges" aria-hidden="true">${pair}</svg>`;
}

export function raidEntryHome({
    guest,
    version,
    nextTier,
    completed,
    totalClears,
    canForge,
    blocked,
}) {
    const caption = completed ? '최종 보스' : '다음 보스';
    const stages =
        nextTier > 1
            ? '<button type="button" class="stage-select" data-nav="/dungeons">스테이지 선택</button>'
            : `<div class="stage-locked">
                <svg width="16" height="18" viewBox="0 0 16 18" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true"><rect x="2" y="8" width="12" height="9" rx="2"/><path d="M4 8V5a4 4 0 0 1 8 0v3M8 11v3"/></svg>
                <span>스테이지 선택<small>1단계 정복 후</small></span>
            </div>`;
    return `<section class="hero" id="home-hero" aria-labelledby="soulmori-title">
        <div class="hero-meta">
            <button type="button" class="guest-edit" data-guest-edit aria-label="닉네임 변경"><span id="guest-label">${guest}</span> ✎</button>
        </div>
        <h2 class="hero-copy" id="soulmori-title"><span class="hero-wordmark">SOULMORI</span><span class="hero-subtitle">소울모리</span><span class="soul-promise">쓰러진 자리에서 내 영혼이 함께 싸운다</span></h2>
    </section>
    <section class="home-actions" aria-label="레이드 입장">
        <div class="raid-target">
            <small class="raid-target-caption">${caption}</small>
            <span class="raid-portrait" aria-hidden="true">${bossPortrait(nextTier)}</span>
            <div class="raid-target-info"><h3>${bossForTier(nextTier).name}</h3><span>${nextTier}단계${totalClears ? ` · 정복 ${totalClears}회` : ''}</span></div>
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

export function setEntryFeedback(root, pending) {
    const control = root.querySelector('[data-entry-action]');
    if (!control) return false;
    control.toggleAttribute('data-entry-pending', pending);
    control.setAttribute('aria-disabled', String(pending));
    control.setAttribute('aria-busy', String(pending));
    const status = root.querySelector('[data-entry-live]');
    if (status) status.textContent = pending ? '레이드에 연결하는 중입니다.' : '';
    return true;
}
