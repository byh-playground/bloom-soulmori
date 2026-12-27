// The active dungeon hides boss geometry until the boss room. The Worker and
// presented raid share this projection; only the latter supplies a core light.
export class BossStageVisibility {
    #stage;
    #boss;
    #twin;
    #light;
    constructor(stage, boss, twin, light = null) {
        this.#stage = stage;
        this.#boss = boss;
        this.#twin = twin;
        this.#light = light;
    }
    sync = () => {
        if (!this.#stage) return;
        const visible = !this.#stage.active;
        this.#boss.root.visible = visible;
        if (this.#light) this.#light.visible = visible;
        if (this.#twin) this.#twin.root.visible = visible;
    };
}
