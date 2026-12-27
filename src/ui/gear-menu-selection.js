export class GearMenuSelection {
    #tier = null;
    get tier() {
        return this.#tier;
    }
    #slot = 'weapon';
    get slot() {
        return this.#slot;
    }
    #item = null;
    get item() {
        return this.#item;
    }
    #main = null;
    get main() {
        return this.#main;
    }
    #donor = null;
    get donor() {
        return this.#donor;
    }
    #donorPage = 0;
    get donorPage() {
        return this.#donorPage;
    }
    #forgeResult = null;
    get forgeResult() {
        return this.#forgeResult;
    }
    #rewardSelectionApplied = null;
    get rewardSelectionApplied() {
        return this.#rewardSelectionApplied;
    }

    selectTier(value) {
        this.#tier = value;
    }
    selectItem(value) {
        this.#item = value;
    }
    changeSlot(slot, equipped) {
        this.#slot = slot;
        this.#donorPage = 0;
        this.#item = this.#main = equipped;
        this.#donor = null;
        this.#forgeResult = null;
    }
    selectMain(id) {
        this.#main = id;
        this.#donor = null;
        this.#donorPage = 0;
        this.#forgeResult = null;
    }
    viewDonorPage(page) {
        this.#donorPage = page;
    }
    toggleDonor(id) {
        this.#donor = this.#donor === id ? null : id;
        this.#forgeResult = null;
    }
    reconcileDonor(id) {
        this.#donor = id;
    }
    finishForge(rows) {
        this.#forgeResult = rows;
        this.#donor = null;
        this.#donorPage = 0;
    }
    viewResult(id) {
        this.#rewardSelectionApplied = id;
    }
    inspectReward(item, slot) {
        this.#item = item;
        this.#slot = slot;
    }
    reconcileForgeMain(main, slot) {
        this.#main = main;
        this.#slot = slot;
    }
}
