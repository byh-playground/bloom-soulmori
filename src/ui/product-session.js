import { createProgressSave } from '../progression/storage.js';
export class ProductSaveSession {
    #createStore;
    constructor(createStore = createProgressSave) {
        this.#createStore = createStore;
    }
    #store = null;
    #busy = false;
    #error = null;
    #conflict = false;
    get available() {
        return Boolean(this.#store && !this.#error);
    }
    get error() {
        return this.#error;
    }
    get busy() {
        return this.#busy;
    }
    get conflicted() {
        return this.#conflict;
    }
    async load(seed, community, onConflict) {
        try {
            this.#store = this.#createStore(seed);
            if (community) community.onDeactivate(() => this.#store.dispose());
            await this.#store.load();
            this.#store.onExternalChange(() => {
                this.noteConflict();
                onConflict();
            });
        } catch (error) {
            this.#error = error;
        }
    }
    noteConflict() {
        this.#conflict = true;
    }
    async reloadAfterConflict() {
        if (this.#conflict) {
            await this.#store.load();
            this.#conflict = false;
        }
    }
    update(change) {
        return this.#store.update(change);
    }
    get data() {
        return this.#store.data;
    }
    async mutate(fn) {
        if (this.#busy || !this.#store || this.#error || this.#conflict)
            throw Error(
                this.#conflict
                    ? '저장이 변경되었습니다. 새로고침해 주세요.'
                    : '저장 작업이 진행 중이거나 사용할 수 없습니다.',
            );
        this.#busy = true;
        try {
            let result;
            await this.#store.update((p) => {
                result = fn(p);
                if (result === null) return false;
            });
            return result;
        } finally {
            this.#busy = false;
        }
    }
}
export class ProductRaidSession {
    #mode = 'menu';
    #run = null;
    #tier = 1;
    get mode() {
        return this.#mode;
    }
    get run() {
        return this.#run;
    }
    get tier() {
        return this.#tier;
    }
    inspectLab() {
        this.#mode = 'lab';
    }
    resume(ticket) {
        this.#run = structuredClone(ticket);
        this.#mode = 'raid';
        this.#tier = this.#run.tier;
    }
    enter(ticket, party = false) {
        this.#run = party ? ticket : structuredClone(ticket);
        this.#mode = 'raid';
        this.#tier = this.#run.tier;
    }
    configureTier(fallback) {
        this.#tier = this.#run?.tier || fallback;
    }
}
export class MenuInteraction {
    #pending = null;
    #focus = null;
    #timer = 0;
    #element;
    constructor(el) {
        this.#element = el;
    }
    get pending() {
        return this.#pending;
    }
    get focus() {
        return this.#focus;
    }
    waitFor(entry) {
        this.#pending = entry;
    }
    cancelEntry() {
        this.#pending = null;
    }
    returnFocusTo(el) {
        this.#focus = el;
    }
    showStatus(text, persistent = false) {
        const el = this.#element;
        el.textContent = text;
        el.hidden = false;
        clearTimeout(this.#timer);
        if (!persistent) this.#timer = setTimeout(() => (el.hidden = true), 3000);
    }
}
