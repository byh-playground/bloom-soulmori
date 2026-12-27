// Box proportions and palette follow the five approved motion sketches.
// Simulation never reads mesh transforms below the mob's world root.
export class DungeonMobRig {
    #kind;
    #box;
    #parts = [];
    #buildBoar() {
        const P = this.#piece.bind(this);
        for (const x of [-0.55, 0.55])
            for (const z of [-0.65, 0.65])
                P(x, 0.25, z, 0.36, 0.49, 0.38, 0x66503a, x * z > 0 ? 'legA' : 'legB');
        P(0, 0.77, -0.08, 1.42, 1.02, 1.58, 0x80683f);
        P(0, 1.25, -0.23, 1.26, 0.34, 1.06, 0x829a4d, 'crown');
        P(-0.28, 1.45, -0.4, 0.52, 0.25, 0.56, 0xa0b463, 'crown');
        P(0, 0.95, 0.65, 1.24, 0.86, 0.79, 0x9d7b4e);
        P(0, 0.73, 1.08, 0.76, 0.45, 0.32, 0xbb8464, 'nose');
        for (const x of [-0.46, 0.46]) {
            P(x, 1.42, 0.6, 0.25, 0.4, 0.24, 0x65533b, 'crown');
            P(x, 0.98, 1.02, 0.1, 0.14, 0.12, 0xffe9a0);
            P(x, 0.59, 1.14, 0.14, 0.15, 0.27, 0xeadbb3);
        }
    }

    #buildMushroom() {
        const P = this.#piece.bind(this);
        P(-0.23, 0.17, 0, 0.42, 0.34, 0.4, 0x96745b, 'legA');
        P(0.27, 0.17, 0.1, 0.42, 0.34, 0.4, 0x96745b, 'legB');
        P(0, 0.59, 0, 0.84, 1.07, 0.84, 0xd5b58c);
        P(0, 1.13, 0, 1.7, 0.31, 1.63, 0xa7574c, 'crown');
        P(0, 1.46, -0.06, 1.41, 0.46, 1.4, 0xd47d64, 'crown');
        P(-0.1, 1.76, -0.12, 0.85, 0.19, 0.86, 0xe59c7b, 'crown');
        for (const [x, y, z] of [
            [-0.25, 1.87, -0.2],
            [0.3, 1.73, 0.23],
            [0.58, 1.58, -0.43],
            [-0.57, 1.53, 0.49],
        ])
            P(x, y, z, 0.22, 0.09, 0.24, 0xf7cda3, 'crown');
        for (const x of [-0.23, 0.23]) P(x, 0.68, 0.43, 0.12, 0.16, 0.09, 0x584240);
        P(0, 0.54, 0.46, 0.2, 0.14, 0.14, 0x9d5446);
    }

    #buildBeetle() {
        const P = this.#piece.bind(this);
        for (const x of [-0.68, 0.68])
            for (const z of [-0.53, 0, 0.53])
                P(x, 0.2, z, 0.37, 0.38, 0.31, 0x777468, x * z > 0 ? 'legA' : 'legB');
        P(0, 0.51, -0.13, 1.48, 0.73, 1.58, 0x79796d);
        P(0, 0.94, -0.22, 1.35, 0.63, 1.42, 0xa9ab9a, 'crown');
        P(-0.16, 1.28, -0.3, 0.84, 0.24, 0.97, 0xc5c3a7, 'crown');
        P(-0.32, 1.45, -0.46, 0.38, 0.14, 0.45, 0x889775, 'crown');
        P(0, 0.63, 0.64, 0.91, 0.53, 0.62, 0x77736a, 'nose');
        P(0, 0.81, 0.99, 0.48, 0.34, 0.58, 0xbfa66e, 'nose');
        P(0, 0.75, 1.42, 0.27, 0.2, 0.35, 0xe3ce9a, 'nose');
        for (const x of [-0.27, 0.27]) P(x, 0.65, 0.96, 0.12, 0.11, 0.1, 0xf7bf67, 'nose');
    }

    #buildRoot() {
        const P = this.#piece.bind(this);
        P(-0.29, 0.28, -0.05, 0.35, 0.53, 0.46, 0x795436, 'legA');
        P(0.32, 0.28, 0.16, 0.35, 0.53, 0.46, 0x98704b, 'legB');
        P(0, 0.95, 0, 0.95, 1.03, 0.94, 0xa3714a);
        P(0, 1.49, 0, 1.21, 0.61, 1.12, 0xbd8b5c, 'crown');
        P(-0.1, 1.83, -0.07, 0.92, 0.31, 0.87, 0xd09e6c, 'crown');
        P(-0.25, 2.05, -0.19, 0.36, 0.24, 0.32, 0x698351, 'crown');
        P(-0.4, 2.23, -0.28, 0.38, 0.24, 0.27, 0x8eb074, 'crown');
        P(-0.65, 1.1, 0.08, 0.32, 0.35, 0.56, 0x865538);
        P(0.65, 1.0, 0.33, 0.38, 0.36, 0.69, 0x9a633d, 'sweep');
        P(0.72, 0.91, 0.74, 0.36, 0.41, 0.31, 0xbd8959, 'sweep');
        for (const x of [-0.25, 0.25]) {
            P(x, 1.55, 0.57, 0.17, 0.22, 0.1, 0x493528);
            P(x, 1.57, 0.63, 0.07, 0.09, 0.04, 0xffce83);
        }
    }

    #buildLantern() {
        const P = this.#piece.bind(this);
        P(0, 0.78, 0, 1.08, 0.22, 1.08, 0x587d72);
        P(0, 1.29, 0, 0.58, 0.74, 0.61, 0x91e6c3);
        P(0.2, 1.32, 0.34, 0.13, 0.45, 0.08, 0xc6fae0);
        for (const x of [-0.43, 0.43])
            for (const z of [-0.43, 0.43]) P(x, 1.32, z, 0.15, 0.98, 0.15, 0x597a71);
        P(0, 1.84, 0, 1.09, 0.24, 1.09, 0x769387, 'crown');
        P(-0.08, 2.07, -0.11, 0.7, 0.25, 0.7, 0x98aa94, 'crown');
        P(-0.1, 2.23, -0.14, 0.34, 0.15, 0.34, 0xc1b99c, 'crown');
        P(-0.28, 0.55, 0.25, 0.22, 0.34, 0.18, 0x77ae9b);
    }

    #animateLeg(position, motion, walking, loop) {
        if (!walking) return;
        position.y += Math.max(0, loop * (motion === 'legA' ? 1 : -1)) * 0.19;
        position.z += loop * (motion === 'legA' ? 0.15 : -0.15);
    }

    static #spellPoseOffset(ready, strike, beforeStrike, onStrike) {
        return ready ? beforeStrike : strike ? onStrike : 0;
    }

    #animatePart({ m, x, y, z, motion }, kind, ready, strike, walking, loop) {
        m.position.set(x, y, z);
        switch (motion) {
            case 'legA':
            case 'legB':
                this.#animateLeg(m.position, motion, walking, loop);
                break;
            case 'nose':
                if (ready) m.position.y -= 0.14;
                break;
            case 'crown':
                if (kind === 'mushroom')
                    m.position.y += DungeonMobRig.#spellPoseOffset(ready, strike, -0.1, 0.14);
                break;
            case 'sweep':
                m.position.x += DungeonMobRig.#spellPoseOffset(ready, strike, 0.13, -0.41);
                m.position.z += strike ? 0.28 : 0;
                break;
        }
    }

    static #rigHeight(kind, clock, ready, age) {
        return kind === 'lantern'
            ? 0.17 + Math.sin(clock * 5) * 0.09 + (ready ? Math.min(0.78, age * 1.55) : 0)
            : 0;
    }
    #piece(x, y, z, a, b, c, color, motion = '') {
        const box = this.#box;
        const m = box(a, b, c, color);
        m.position.set(x, y, z);
        this.rig.add(m);
        this.#parts.push({ m, x, y, z, motion });
    }
    constructor(THREE, kind, box) {
        this.#kind = kind;
        this.#box = box;
        this.rig = new THREE.Group();
        switch (kind) {
            case 'boar':
                this.#buildBoar();
                break;
            case 'mushroom':
                this.#buildMushroom();
                break;
            case 'beetle':
                this.#buildBeetle();
                break;
            case 'root':
                this.#buildRoot();
                break;
            default:
                this.#buildLantern();
        }
        this.movingParts = this.#parts.filter((part) => part.motion).map((part) => part.m);
    }
    animate({ phase, age, walking, clock }) {
        const ready = phase === 'windup';
        const strike = phase === 'rush' || (phase === 'recover' && age < 0.19);
        const loop = Math.sin(clock * (this.#kind === 'beetle' ? 25 : 14));
        this.rig.position.y = DungeonMobRig.#rigHeight(this.#kind, clock, ready, age);
        this.rig.scale.y = ready && this.#kind !== 'lantern' ? 0.88 : 1;
        for (const part of this.#parts)
            this.#animatePart(part, this.#kind, ready, strike, walking, loop);
    }
}
