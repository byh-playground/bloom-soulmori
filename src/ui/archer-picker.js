import { ArcherSpecialties } from '../raid/simulation/archer-specialties.js';
import { ArcherLooks } from '../progression/looks.js';

export class ArcherPicker {
    static #describe(look) {
        const { dash, every, attack } = ArcherSpecialties.forLook(look);
        return `${dash} · 자동 사격 ${every}타마다 ${attack}`;
    }

    static #archerCard({ id, name }, selected) {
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

    constructor({ selected, onSelect }) {
        this.#selected = selected;
        this.#onSelect = onSelect;
    }
    #selected;
    #onSelect;
    #nodes;
    #route;
    #trigger;
    #initial;
    #close;
    open() {
        if (document.getElementById('archer-picker')) return;
        const initial = ArcherLooks.normalize(this.#selected);
        const trigger = document.activeElement;
        const picker = document.createElement('dialog');
        picker.id = 'archer-picker';
        picker.setAttribute('aria-labelledby', 'archer-title');
        picker.setAttribute('aria-describedby', 'archer-info');
        picker.innerHTML = `<form>
        <header>
            <h2 id="archer-title">궁수 선택</h2>
            <p id="archer-info">모두 무료예요. 구르기와 강화 사격이 달라요.</p>
        </header>
        <fieldset aria-label="궁수 선택">
            ${ArcherLooks.entries.map((look) => ArcherPicker.#archerCard(look, initial)).join('')}
        </fieldset>
        <p class="archer-description" role="status">${ArcherPicker.#describe(initial)}</p>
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
        this.#nodes = { picker, form, cards, status, cancel, confirm };
        this.#route = location.hash;
        this.#trigger = trigger;
        this.#initial = initial;
        this.#close = () => picker.close();
        window.addEventListener('hashchange', this.#close);
        picker.addEventListener('close', () => this.#closed());
        picker.addEventListener('cancel', (event) => {
            if (confirm.disabled) event.preventDefault();
        });
        cancel.addEventListener('click', this.#close);
        cards.addEventListener('change', () => this.#changed());
        form.addEventListener('submit', this.#submit.bind(this));
        document.body.append(picker);
        picker.showModal();
    }

    #closed() {
        const { picker } = this.#nodes;
        window.removeEventListener('hashchange', this.#close);
        picker.remove();
        if (location.hash === this.#route) {
            const target =
                this.#trigger?.isConnected && this.#trigger !== document.body
                    ? this.#trigger
                    : document.querySelector('[data-archer-picker]');
            target?.focus({ preventScroll: true });
        }
    }
    #changed() {
        const { status, form } = this.#nodes;
        status.classList.remove('archer-error');
        status.textContent = ArcherPicker.#describe(form.elements.archer.value);
    }
    async #submit(event) {
        const { picker, form, cards, status, cancel, confirm } = this.#nodes;
        event.preventDefault();
        if (confirm.disabled) return;
        const id = form.elements.archer.value;
        if (id === this.#initial) return this.#close();
        cards.disabled = cancel.disabled = confirm.disabled = true;
        confirm.textContent = '저장 중…';
        try {
            const onSelect = this.#onSelect;
            if (await onSelect(id)) return this.#close();
        } catch (error) {
            console.error(error);
        }
        if (!picker.open) return;
        cards.disabled = cancel.disabled = confirm.disabled = false;
        confirm.textContent = '이 궁수로 선택';
        status.classList.add('archer-error');
        status.textContent = '저장하지 못했어요. 다시 시도해 주세요.';
        confirm.focus();
    }
}
