// Rebuild the shrine's own render assets from the repository root with
// node scripts/build-interior.mjs (Playwright Chromium is only needed for authoring).
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { SeededPRNG } from '../src/vendor/gamekit/deterministic.js';

const pads = [
    {
        id: 'help',
        x: 350,
        y: 180,
        radius: 31,
        icon: [0, 0, 24, 24],
        color: '#79d9ee',
        symbol: 'book',
    },
    {
        id: 'equipment',
        x: 480,
        y: 180,
        radius: 31,
        icon: [24, 0, 24, 24],
        color: '#ffbc57',
        symbol: 'armor',
    },
    {
        id: 'showcase',
        x: 610,
        y: 180,
        radius: 31,
        icon: [48, 0, 24, 24],
        color: '#ea9fef',
        symbol: 'star',
    },
    {
        id: 'solo',
        x: 382,
        y: 300,
        radius: 31,
        icon: [72, 0, 24, 24],
        color: '#70e3a0',
        symbol: 'sword',
    },
    {
        id: 'multi',
        x: 578,
        y: 300,
        radius: 31,
        icon: [96, 0, 24, 24],
        color: '#a6afff',
        symbol: 'group',
    },
    {
        id: 'exit',
        x: 480,
        y: 430,
        radius: 31,
        icon: [120, 0, 24, 24],
        color: '#ffdfa0',
        symbol: 'exit',
    },
];
const rng = new SeededPRNG(782);
const random = Array.from({ length: 18 * 16 * 9 }, () => rng.nextUint32());
const browser = await chromium.launch();
try {
    const page = await browser.newPage();
    const result = await page.evaluate(
        ({ pads, random }) => {
            const symbols = {
                book: [
                    '............',
                    '.wwww..wwww.',
                    'whhhhwwhhhhw',
                    'whhhhwwhhhhw',
                    'whhbbwwbbhhw',
                    'whhhhwwhhhhw',
                    'whbbbwwbbbhw',
                    'whhhhwwhhhhw',
                    'wwwwhwwhwwww',
                    'bbbbwwwwbbbb',
                    '....bbbb....',
                    '............',
                ],
                star: [
                    '.....ww.....',
                    '.....wy.....',
                    '....wyyy....',
                    '....wyyy....',
                    'wwwwwyyyyyyy',
                    '.wyyyyyyyyy.',
                    '..wyyyyyyy..',
                    '...yyyyyy...',
                    '..yyyyyyyy..',
                    '..yyy..yyy..',
                    '.yy......yy.',
                    '............',
                ],
                armor: [
                    '..ww....ww..',
                    '.whww..wwhw.',
                    'whhbwwwwbhhw',
                    'whhhbbbbhhhw',
                    'hhwhhhhhhwhh',
                    'bbwhhyyhhwbb',
                    '..whhyyhhw..',
                    '..whhhhhhw..',
                    '..whhbbhhw..',
                    '..whhhhhhw..',
                    '..wyyyyyyw..',
                    '...bbbbbb...',
                ],
                sword: [
                    '.........www',
                    '........wwhw',
                    '.......wwhhw',
                    '......wwhhb.',
                    '.....wwhhb..',
                    '....wwhhb...',
                    '..y.whhb....',
                    '..yyhhb.....',
                    '...yyy......',
                    '..bbyyy.....',
                    '.bb...y.....',
                    'yy..........',
                ],
                group: [
                    '....wwww....',
                    '....whhh....',
                    '.ww.whhh.ww.',
                    'whhw.hh.whhw',
                    'whhw....whhw',
                    '.hh.wwww.hh.',
                    '...whhhhw...',
                    '.wwwhhhhwww.',
                    'whbwhhhhwbhw',
                    'hhbwhhhhwbhh',
                    'bbbwhhhhwbbb',
                    '...bbbbbb...',
                ],
                exit: [
                    '.yyyyyyy....',
                    '.yhh...y....',
                    '.yhhh..y....',
                    '.yhhh..y.w..',
                    '.yhhh....ww.',
                    '.yhbh.wwwwww',
                    '.yhhh.wwwwww',
                    '.yhhh....ww.',
                    '.yhhh..y.w..',
                    '.yhhh..y....',
                    '.yhhh..y....',
                    '.yyyyyyy....',
                ],
            };
            const gold = '#efbc65',
                cream = '#fff1b5',
                ink = '#211933';
            function fill(c, x, y, w, h, color) {
                c.fillStyle = color;
                c.fillRect(x, y, w, h);
            }

            const icons = document.createElement('canvas');
            icons.width = 24 * pads.length;
            icons.height = 24;
            const context = icons.getContext('2d');
            for (const {
                icon: [left],
                color,
                symbol,
            } of pads) {
                const palette = { b: color, h: '#ffdd96', w: '#fffce1', y: '#ffba34' };
                symbols[symbol].forEach((row, j) =>
                    [...row].forEach((key, i) => {
                        if (palette[key]) fill(context, left + i * 2, j * 2, 2, 2, palette[key]);
                    }),
                );
            }
            const ground = document.createElement('canvas');
            ground.width = 960;
            ground.height = 552;
            function drawFloor() {
                const c = ground.getContext('2d');
                let cursor = 0;
                fill(c, 0, 0, c.canvas.width, c.canvas.height, '#171326');
                const tiles = ['#5c5173', '#584e70', '#625877', '#594d6e'];
                for (let y = 96; y < 480; y += 24)
                    for (let x = 264; x < 696; x += 24) {
                        fill(c, x, y, 23, 23, '#3a304e');
                        fill(c, x, y, 23, 21, tiles[random[cursor++] % 4]);
                        fill(c, x, y, 23, 1, '#807092');
                        for (let i = 0; i < 4; i++)
                            fill(
                                c,
                                x + (random[cursor++] % 19),
                                y + (random[cursor++] % 19),
                                3,
                                2,
                                '#a994b322',
                            );
                    }
                for (const x of [272, 684]) fill(c, x, 110, 4, 366, gold);
                fill(c, 272, 464, 416, 4, gold);
                fill(c, 418, 108, 124, 372, '#32213d');
                fill(c, 421, 108, 118, 372, '#672c74');
                fill(c, 432, 108, 96, 372, '#803988');
                for (const x of [425, 533]) {
                    fill(c, x, 108, 2, 372, gold);
                    for (let y = 120; y < 477; y += 24) {
                        fill(c, x - 2, y, 6, 6, gold);
                        fill(c, x, y - 2, 2, 10, cream);
                    }
                }
                for (let y = 119; y < 475; y += 24)
                    for (let x = 444; x < 528; x += 24) {
                        fill(c, x, y, 6, 2, '#aa519c');
                        fill(c, x + 2, y - 2, 2, 6, '#aa519c');
                    }
                for (const x of [280, 415, 545, 680]) {
                    const glow = c.createRadialGradient(x, 140, 1, x, 140, 90);
                    glow.addColorStop(0, '#ffcd7870');
                    glow.addColorStop(1, '#ffaf4000');
                    fill(c, x - 90, 110, 180, 120, glow);
                }
            }
            drawFloor();
            const texture = document.createElement('canvas');
            texture.width = 256;
            texture.height = 128;
            const c = texture.getContext('2d');
            const objects = [];
            for (let y = 0; y < 96; y += 12)
                for (let x = -12 * ((y / 12) % 2); x < 88; x += 24) {
                    fill(c, x, y, 24, 12, '#352944');
                    fill(c, x, y, 23, 10, '#665674');
                    fill(c, x, y, 23, 1, '#92829e');
                    fill(c, x + 1, y + 1, 1, 8, '#76638b');
                    fill(c, x + 8, y + 7, 5, 1, '#53496c');
                }
            const wall = [0, 0, 84, 96];
            const column = [128, 0, 24, 32];
            for (const [i, color] of [
                '#372943',
                '#65557b',
                '#9482a5',
                '#bcb0cc',
                '#8c7895',
                '#594663',
            ].entries())
                fill(c, 128 + i * 4, 0, 4, 32, color);
            const trim = [160, 0, 8, 8],
                dark = [172, 0, 8, 8],
                light = [184, 0, 8, 8];
            fill(c, 160, 0, 8, 8, gold);
            fill(c, 172, 0, 8, 8, ink);
            fill(c, 184, 0, 8, 8, cream);
            const glass = [196, 0, 48, 82];
            for (let x = -24; x < 24; x++)
                for (let y = 0; y < 82; y++) {
                    const rim = Math.max(Math.abs(x), Math.hypot(x, Math.min(0, y - 25)));
                    if (rim > 23) continue;
                    const pane = Math.floor((y + x) / 13) + Math.floor((y - x) / 13);
                    const frame = rim > 21 || Math.abs(x) < 2 || y > 79;
                    const lead = (y + x) % 13 === 0 || (y - x) % 13 === 0;
                    const tint = frame
                        ? ink
                        : rim > 18
                          ? gold
                          : lead
                            ? '#493875'
                            : ['#6b50bd', '#c497ff', '#729ce0', '#d9b3ff'][(pane + 8) % 4];
                    fill(c, 220 + x, y, 1, 1, tint);
                }
            for (let y = -12; y <= 12; y++) {
                const r = Math.floor(8 * (1 - Math.abs(y) / 12));
                fill(c, 220 - r, 34 + y, 2 * r + 1, 1, gold);
                if (r > 1) fill(c, 221 - r, 34 + y, 2 * r - 1, 1, cream);
            }
            function solid(x, y, z, w, d, h, uv, emission = 0) {
                const faces = [],
                    o = { x, y, width: w, depth: d, height: z + h, faces };
                const rim = [
                    [x - w / 2, y + d / 2],
                    [x + w / 2, y + d / 2],
                    [x + w / 2, y - d / 2],
                    [x - w / 2, y - d / 2],
                ];
                const top = rim.map((p) => [...p, z + h]);
                for (let i = 0; i < 4; i++) {
                    const j = (i + 1) % 4;
                    faces.push({
                        points: [top[i], top[j], [...rim[j], z], [...rim[i], z]],
                        uv,
                        light: emission,
                    });
                }
                faces.push({ points: top, uv, light: emission });
                objects.push(o);
                return o;
            }
            for (const x of [350, 480, 610]) {
                const section = solid(x, 101, 0, 128, 18, 120, wall);
                section.faces.push({
                    points: [
                        [x - 33, 111, 111],
                        [x + 33, 111, 111],
                        [x + 33, 111, 11],
                        [x - 33, 111, 11],
                    ],
                    uv: glass,
                    light: 0.22,
                });
                solid(x, 109, 4, 126, 14, 7, dark);
                solid(x, 111, 11, 126, 16, 3, trim);
            }
            for (const x of [285, 415, 545, 675]) {
                solid(x, 110, 0, 30, 32, 12, dark);
                solid(x, 110, 12, 28, 28, 5, trim);
                solid(x, 110, 17, 22, 22, 87, column);
                solid(x, 110, 104, 28, 28, 6, trim);
                solid(x, 110, 110, 34, 34, 14, dark);
                solid(x, 126, 44, 16, 12, 5, trim);
                solid(x, 126, 49, 12, 10, 18, light, 0.9).lamp = [x, 128, 58];
                solid(x, 126, 67, 16, 12, 4, dark);
            }
            for (const x of [253, 707]) {
                for (let y = 130; y <= 460; y += 60) solid(x, y, 0, 30, 59, 65, wall);
                solid(x, 280, 65, 36, 360, 5, trim);
                for (const y of [150, 270, 390]) {
                    solid(x, y, 70, 24, 24, 8, dark);
                    solid(x, y, 78, 16, 16, 21, light, 1).lamp = [x, y, 88];
                    solid(x, y, 99, 24, 24, 6, trim);
                }
            }

            return {
                objects,
                floor: ground.toDataURL(),
                hall: texture.toDataURL(),
                icons: icons.toDataURL(),
            };
        },
        { pads, random },
    );
    for (const name of ['floor', 'hall', 'icons']) {
        writeFileSync(
            'community/' + name + '.png',
            Buffer.from(result[name].split(',')[1], 'base64'),
        );
    }
    const interior = {
        version: 1,
        bounds: { left: 284, right: 676, top: 133, bottom: 460 },
        spawn: [480, 335],
        floor: 'floor.png',
        texture: 'hall.png',
        objects: result.objects,
        icons: 'icons.png',
        pads: pads.map(({ id, x, y, radius, icon, color }) => ({ id, x, y, radius, icon, color })),
    };
    writeFileSync('community/interior.json', JSON.stringify(interior) + '\n');
} finally {
    await browser.close();
}
