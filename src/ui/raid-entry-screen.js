export function raidEntryHome({
    guest,
    version,
    nextTier,
    completed,
    totalClears,
    canForge,
    blocked,
    bossPortrait,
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
        <h2 class="hero-copy" id="soulmori-title"><span class="hero-wordmark">SOULMORI</span><span class="hero-subtitle">소울모리</span></h2>
    </section>
    <section class="home-actions" aria-label="레이드 입장">
        <div class="raid-target">
            <small class="raid-target-caption">${caption}</small>
            <span class="raid-portrait" aria-hidden="true">${bossPortrait}</span>
            <div class="raid-target-info"><h3>천공의 석상 거수</h3><span>${nextTier}단계${totalClears ? ` · 정복 ${totalClears}회` : ''}</span></div>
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
