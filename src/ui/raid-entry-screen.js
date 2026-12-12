const chevron = '<span class="raid-chevron" aria-hidden="true">›</span>';

export function raidEntryHome({
    guest,
    version,
    nextTier,
    completed,
    run,
    totalClears,
    canForge,
    blocked,
}) {
    const tier = run?.tier ?? nextTier;
    const eyebrow = run ? '진행 중인 레이드' : completed ? '마지막 스테이지' : '다음 레이드';
    const action = run ? '이어 도전' : '게임 시작';
    return `<section class="hero" id="home-hero" aria-labelledby="soulmori-title">
        <div class="hero-meta">
            <span class="home-version">v${version}</span>
            <button type="button" class="guest-edit" data-guest-edit aria-label="닉네임 변경"><span id="guest-label">${guest}</span> ✎</button>
        </div>
        <div class="hero-copy"><small>SOULMORI</small><h2 id="soulmori-title">소울모리</h2><p>쓰러진 자리에서, 영혼과 다시 싸워라.</p></div>
    </section>
    <section class="home-actions" aria-label="레이드 입장">
        <div class="raid-target">
            <div><small>${eyebrow} <span>·</span> ${tier}단계</small><h3>천공의 석상 거수</h3></div>
            ${totalClears ? `<span class="raid-record">✓ 정복 ${totalClears}회</span>` : ''}
        </div>
        ${!totalClears && !run ? '<p class="raid-first-tip">사거리 안에서는 자동으로 쏴요. 보스 공격은 대시로 피하세요.</p>' : ''}
        <div class="home-entry">
            <button type="button" class="primary main-play" data-play data-entry-action data-idle-label="${action}" ${blocked ? 'disabled' : ''}>
                <span class="action-title" data-entry-label>${action}</span>${chevron}
            </button>
            <button type="button" class="stage-select" data-nav="/dungeons">스테이지 선택</button>
        </div>
        <span class="entry-sr-only" data-entry-live role="status" aria-atomic="true"></span>
        <nav class="home-tools" aria-label="보조 메뉴">
            <button type="button" data-nav="/equipment">장비</button>
            ${canForge ? '<button type="button" data-nav="/forge">계승 강화</button>' : ''}
            <button type="button" data-install-app hidden>앱 설치</button>
            <details class="home-more"><summary aria-label="게임 정보">더보기</summary><div><a href="?scene=R3">그래픽 실험실</a></div></details>
        </nav>
    </section>`;
}

export function setEntryFeedback(root, pending) {
    const control = root.querySelector('[data-entry-action]');
    const label = control?.querySelector('[data-entry-label]');
    if (!control || !label) return false;
    control.toggleAttribute('data-entry-pending', pending);
    control.setAttribute('aria-disabled', String(pending));
    control.setAttribute('aria-busy', String(pending));
    label.textContent = pending ? '입장 준비 중…' : control.dataset.idleLabel;
    const status = root.querySelector('[data-entry-live]');
    if (status) status.textContent = pending ? '레이드에 연결하는 중입니다.' : '';
    return true;
}
