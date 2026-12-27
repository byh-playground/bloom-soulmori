const sleeves = { feather: 0x274ba2, sprout: 0x6db1ff, bunny: 0x243970 };
// Keep 17 of the 24 batched boxes for the outfit. The other seven are
// the animated sleeves and the shared bow, string and nocked arrow.
const leather = 0x83502e;
const ink = 0x1b1826;
const lavender = 0xb699fc;
const plum = 0x7046bc;
const pearl = 0xe9daff;
const violet = 0x8b5cf6;

export class ArcherOutfit {
    #options;
    constructor(options) {
        this.#options = options;
    }
    #box = (pack, color, soulColor, x, y, z, w, h, d, tumble) => {
        const { makePart, rig, isUserSoul, spiritOpts = {} } = this.#options;
        const part = makePart(w, h, d, isUserSoul ? soulColor : color, { pack, ...spiritOpts });
        part.position.set(x, y, z);
        if (tumble) part.userData.tumble = tumble;
        rig.add(part);
        return part;
    };
    static #outfitColors(look) {
        if (look === 'sprout') return { tunic: 0x508ce0, hood: 0x292431 };
        if (look === 'bunny') return { tunic: 0x243970, hood: 0x2b418a };
        return { tunic: 0x274ba2, hood: 0x2399fc };
    }

    #addQuiver(box) {
        // Offset the quiver so both arrow tips remain visible past the hood.
        box('wood', leather, plum, -0.39, 0.7, -0.405, 0.39, 0.53, 0.28, 'quiver').rotation.z =
            0.22;
        for (const side of [-1, 1]) {
            box(
                'trim',
                0xffedc9,
                pearl,
                -0.49 + side * 0.106,
                1.055 + side * 0.03,
                -0.505,
                0.135,
                0.27,
                0.14,
                'quiver',
            ).rotation.z = 0.22;
        }
    }

    #addHood(box, sprout, hood) {
        // The full hood also supplies the head silhouette for the dash trail.
        const head = box(
            'cloth',
            hood,
            sprout ? plum : lavender,
            0,
            1.455,
            -0.025,
            sprout ? 1.01 : 1.12,
            sprout ? 0.73 : 0.96,
            0.94,
        );
        box(
            'skin',
            0xffe3bd,
            pearl,
            0,
            sprout ? 1.352 : 1.4,
            0.435,
            0.82,
            sprout ? 0.56 : 0.665,
            0.095,
        );
        for (const side of [-1, 1]) {
            box('generic', ink, 0x291e57, side * 0.224, 1.36, 0.493, 0.103, 0.105, 0.041);
        }
        box('generic', ink, 0x291e57, 0, 1.245, 0.493, 0.168, 0.055, 0.041);

        return head;
    }

    #dressSprout(box, isUserSoul) {
        box('cloth', 0x6db1ff, lavender, 0, 0.755, 0.005, 1.025, 0.365, 0.7);
        box('cloth', 0x2c55c7, violet, 0, 1.8, 0, 1.43, 0.182, 1.16, 'hat');
        box('cloth', 0x284bbb, plum, 0, 1.985, -0.025, 0.87, 0.215, 0.8, 'hat');
        box('generic', 0x76c322, violet, 0, 2.188, 0, 0.116, 0.24, 0.126, 'hat');
        for (const side of [-1, 1]) {
            const leaf = box(
                'generic',
                side < 0 ? 0xb5dd2b : 0xc9ec39,
                pearl,
                side * 0.208,
                2.32,
                0,
                0.4,
                0.195,
                0.235,
                'hat',
            );
            leaf.rotation.z = side * 0.33;
            if (!isUserSoul) {
                leaf.material.emissive.setHex(0x9ccc16);
                leaf.material.emissiveIntensity = 0.48;
            }
        }
    }

    #dressBunny(box, hood) {
        const cyan = 0x42e2fa;
        box('cloth', cyan, pearl, 0, 0.89, 0.035, 0.91, 0.194, 0.834);
        box('cloth', cyan, pearl, 0.71, 0.923, -0.17, 0.784, 0.181, 0.24, 'scarf').rotation.y =
            0.29;
        for (const side of [-1, 1]) {
            const height = side < 0 ? 0.58 : 0.39;
            box(
                'cloth',
                hood,
                lavender,
                side * 0.269,
                1.915 + height / 2,
                0,
                0.295,
                height,
                0.305,
                'ear',
            );
            box(
                'cloth',
                0x86ebff,
                pearl,
                side * 0.269,
                1.915 + (height - 0.102) / 2,
                0,
                0.145,
                height - 0.102,
                0.34,
                'ear',
            );
        }
    }

    #dressFeather(box) {
        box('wood', 0x6d4028, plum, 0, 0.585, 0, 0.72, 0.128, 0.606);
        box('trim', 0xffcc24, pearl, 0, 0.585, 0.314, 0.182, 0.165, 0.07);
        box('cloth', 0x335cc5, lavender, 0, 0.939, 0, 0.583, 0.127, 0.638);
        for (let i = 0; i < 3; i++) {
            box(
                'trim',
                0xffd328,
                pearl,
                -0.343 - i * 0.103,
                2.002 + i * 0.122,
                0.088,
                0.144,
                0.198,
                0.155,
                'feather',
            );
        }
    }

    buildBody() {
        const { look, isUserSoul } = this.#options;
        const sprout = look === 'sprout';
        const bunny = look === 'bunny';
        const { tunic, hood } = ArcherOutfit.#outfitColors(look);
        const box = this.#box;
        const boots = bunny ? 0x253350 : leather;
        const legL = box('wood', boots, plum, -0.2, 0.19, 0, 0.255, 0.38, 0.37);
        const legR = box('wood', boots, plum, 0.2, 0.19, 0, 0.255, 0.38, 0.37);
        const body = box('cloth', tunic, violet, 0, 0.68, 0, 0.69, 0.72, 0.57);

        this.#addQuiver(box);
        const head = this.#addHood(box, sprout, hood);
        if (sprout) this.#dressSprout(box, isUserSoul);
        else if (bunny) this.#dressBunny(box, hood);
        else this.#dressFeather(box);
        return { legL, legR, body, head };
    }

    buildBow() {
        const { THREE, makePart, rig, look, isUserSoul, spiritOpts } = this.#options;
        const tunicColor = isUserSoul ? 0xa78bfa : sleeves[look];
        const bowPivot = new THREE.Group();
        bowPivot.position.set(-0.47, 0.84, 0.52);

        const bowWood = isUserSoul ? 0xfde047 : 0x995526;
        const grip = makePart(0.14, 0.46, 0.16, bowWood, spiritOpts);
        const limbTop = makePart(0.12, 0.52, 0.14, bowWood, spiritOpts);
        limbTop.position.set(0, 0.42, -0.14);
        limbTop.rotation.x = -0.48;
        const limbBot = makePart(0.12, 0.52, 0.14, bowWood, spiritOpts);
        limbBot.position.set(0, -0.42, -0.14);
        limbBot.rotation.x = 0.48;

        const bowString = makePart(0.04, 1.32, 0.04, 0xe0f2fe, {
            emissive: 0x7dd3fc,
            emissiveIntensity: 0.9,
            ...spiritOpts,
        });
        bowString.position.set(0, 0, -0.28);

        const nockedArrow = makePart(0.08, 0.08, 0.95, 0xfef08a, {
            emissive: 0xfde047,
            emissiveIntensity: 0.8,
            ...spiritOpts,
        });
        nockedArrow.position.set(0, 0, 0.15);

        bowPivot.add(grip, limbTop, limbBot, bowString, nockedArrow);

        const armL = makePart(0.24, 0.48, 0.28, tunicColor, spiritOpts);
        armL.position.set(-0.46, 0.82, 0.22);
        armL.rotation.x = -0.6;
        const armR = makePart(0.24, 0.48, 0.28, tunicColor, spiritOpts);
        armR.position.set(0.46, 0.82, 0.1);

        rig.add(armL, armR, bowPivot);
        return { armL, armR, bowPivot, bowString, nockedArrow };
    }
}
