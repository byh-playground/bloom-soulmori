import { LOOKS, normalizeLook } from '../progression/looks.js';

const descriptions = {
    feather: '깃털을 꽂고 천공섬을 누비는 모험가예요.',
    sprout: '머리 위 작은 새싹과 함께 자라는 궁수예요.',
    bunny: '긴 귀로 숲속의 작은 소리까지 들어요.',
};

function archerCard({ id, name }, selected) {
    const portrait = new URL(`../assets/archer-${id}.png`, import.meta.url);
    return `<label class="archer-card" data-look="${id}">
        <input type="radio" name="archer" value="${id}" ${id === selected ? 'checked autofocus' : ''}>
        <span class="archer-stage">
            <img src="${portrait}" alt="" draggable="false">
            <svg class="archer-check" viewBox="0 0 20 20" aria-hidden="true">
                <path d="m5 10 3 3 7-7" fill="none" stroke="currentColor" stroke-width="2.6"/>
            </svg>
        </span>
        <strong>${name}</strong>
    </label>`;
}

export function openArcherPicker({ selected, onSelect }) {
    if (document.getElementById('archer-picker')) return;
    const initial = normalizeLook(selected);
    const trigger = document.activeElement;
    const picker = document.createElement('dialog');
    picker.id = 'archer-picker';
    picker.setAttribute('aria-labelledby', 'archer-title');
    picker.setAttribute('aria-describedby', 'archer-info');
    picker.innerHTML = `<form>
        <header>
            <h2 id="archer-title">궁수 선택</h2>
            <p id="archer-info">모두 무료예요. 능력치는 같아요.</p>
        </header>
        <fieldset aria-label="궁수 외형">
            ${LOOKS.map((look) => archerCard(look, initial)).join('')}
        </fieldset>
        <p class="archer-description" role="status">${descriptions[initial]}</p>
        <footer>
            <button type="button">취소</button>
            <button type="submit">이 궁수로 선택</button>
        </footer>
    </form>`;

    const form = picker.querySelector('form');
    const cards = form.querySelector('fieldset');
    const status = form.querySelector('[role="status"]');
    const cancel = form.querySelector('[type="button"]');
    const confirm = form.querySelector('[type="submit"]');
    const close = () => picker.close();
    const route = location.hash;
    window.addEventListener('hashchange', close);
    picker.addEventListener('close', () => {
        window.removeEventListener('hashchange', close);
        picker.remove();
        if (location.hash === route) {
            const target =
                trigger?.isConnected && trigger !== document.body
                    ? trigger
                    : document.querySelector('[data-archer-picker]');
            target?.focus({ preventScroll: true });
        }
    });
    picker.addEventListener('cancel', (event) => {
        if (confirm.disabled) event.preventDefault();
    });
    cancel.addEventListener('click', close);
    cards.addEventListener('change', () => {
        status.classList.remove('archer-error');
        status.textContent = descriptions[form.elements.archer.value];
    });
    form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (confirm.disabled) return;
        const id = form.elements.archer.value;
        if (id === initial) return close();
        cards.disabled = cancel.disabled = confirm.disabled = true;
        confirm.textContent = '저장 중…';
        try {
            if (await onSelect(id)) return close();
        } catch (error) {
            console.error(error);
        }
        if (!picker.open) return;
        cards.disabled = cancel.disabled = confirm.disabled = false;
        confirm.textContent = '이 궁수로 선택';
        status.classList.add('archer-error');
        status.textContent = '저장하지 못했어요. 다시 시도해 주세요.';
        confirm.focus();
    });
    document.body.append(picker);
    picker.showModal();
}
