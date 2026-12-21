import { writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';

// Pixel materials. Keep a transparent gutter around each UV rectangle.
const size = 256,
    stride = 1 + size * 4;
const pixels = Buffer.alloc(stride * size);
const wall = [2, 2, 120, 54],
    roof = [2, 60, 134, 48],
    side = [126, 2, 48, 54];
const windowPane = [180, 2, 16, 26],
    entrance = [200, 2, 36, 42],
    emblem = [142, 60, 24, 24];
const wood = [174, 60, 12, 16],
    gold = [190, 60, 8, 8],
    stone = [174, 82, 32, 8],
    jewel = [212, 60, 12, 16],
    fascia = [2, 112, 134, 6];
const ink = 0x39253d;
function paint([x, y, w, h], color) {
    for (let j = 0; j < h; j++)
        for (let i = 0; i < w; i++) {
            const c = typeof color === 'function' ? color(i, j) : color;
            if (c !== null) pixels.writeUInt32BE(c * 256 + 255, (j + y) * stride + (i + x) * 4 + 1);
        }
}
function noise(x, y) {
    return Math.imul(x + 357 * y, 2654435761) >>> 24;
}
for (const rect of [wall, side]) {
    paint(rect, (x, y) => {
        const row = Math.floor(y / 6),
            col = x + (row % 2) * 6,
            u = col % 12;
        if (y < 6) return [0x532c39, 0x77433e, 0x956047, 0xc4794b, 0xbf7c52, 0xd29560][y];
        if (y >= 44)
            return y === 44
                ? 0x784745
                : y === 45
                  ? 0xffe6aa
                  : y % 4 === 1 || u === 0
                    ? 0x655060
                    : 0xa28178;
        if (y % 6 === 0 || !u) return 0xd59661;
        if (y % 6 === 1) return 0xffe8b2;
        if (noise(x, y) < 6) return 0xf0ac73;
        return [0xf8bf77, 0xffd38e, 0xffcd88, 0xfec880][noise(Math.floor(col / 12), row) % 4];
    });
}
paint(roof, (x, y) => {
    const r = Math.floor(y / 6),
        u = (x + 4 * (r % 2)) % 9,
        v = y % 6;
    const edge = Math.min(u, 8 - u);
    if (edge + 1 < v - 3 || (v === 0 && edge > 1)) return 0x47295d;
    if (edge < 1) return 0x73408c;
    if (v === 5) return 0xc796ef;
    if (v === 1) return 0x79419f;
    return [0x9759c5, 0xad70d7, 0x9557c4, 0xac74d7][
        noise(Math.floor((x + 4 * (r % 2)) / 9), r) % 4
    ];
});
paint(wood, (x, y) => [0x563044, 0x8a4d3e, 0xb86d40, 0x945339, 0x894333, 0x733540][x % 6]);
paint(
    gold,
    (x, y) => [0xfff8c3, 0xffe78d, 0xffcb52, 0xffc046, 0xee9c33, 0xd67c26, 0xa1522c, 0x7e442c][y],
);
paint(stone, (x, y) =>
    y === 0 ? 0xffdc99 : y === 7 || x % 8 === 0 ? 0x574259 : y < 3 ? 0xd4ae8d : 0x987777,
);
paint(
    fascia,
    (x, y) =>
        [0xffe59b, 0xe89941, 0x8f413b, 0x60314a, x % 8 < 3 ? 0xc47845 : 0x693441, 0x462a41][y],
);
paint(windowPane, (x, y) => {
    const a = Math.abs(x - 7.5),
        b = Math.max(0, 8 - y),
        d = Math.hypot(a, b);
    if (d > 8) return null;
    if (d > 6 || y > 23) return ink;
    if (d > 5 || y === 23) return 0xc57a33;
    if (a < 1 || y === 10 || y === 18) return 0x955138;
    return y < 11 ? 0xfffdd5 : y < 19 ? 0xffda64 : 0xffad39;
});
paint(entrance, (x, y) => {
    const a = Math.abs(x - 17.5),
        b = Math.max(0, 18 - y),
        d = Math.hypot(a, b);
    if (d > 18) return null;
    if (d > 17 || (d < 13 && d > 11)) return ink;
    if (d > 13)
        return y > 17
            ? y % 6 === 0
                ? 0x99564b
                : 0xf6c384
            : Math.sin(Math.atan2(a, b) * 16) > 0.91
              ? 0x914f4d
              : 0xffdc91;
    if (d > 10) return 0xc994ff;
    if (y > 39) return 0xffe291;
    if (y > 37) return 0x8646ab;
    if ((y === 22 && a < 4) || (a < 1 && y > 16 && y < 29)) return 0xffedb3;
    if (noise(x, y) === 0) return 0xffffff;
    return [0x39204f, 0x532778, 0x7941aa, 0xa969ce][Math.min(3, Math.floor(y / 10))];
});
paint(emblem, (x, y) => {
    const a = Math.abs(x - 11.5),
        d = Math.hypot(a, y - 11.5);
    if (d > 12) return null;
    if (d > 11) return ink;
    if (d > 9) return 0xffc954;
    if (Math.hypot(a, Math.max(0, 10 - y)) < 6.5 && y < 17 + (x % 5 < 3 ? 2 : 0)) {
        if (a > 1 && a < 4 && y >= 9 && y < 13) return ink;
        return y < 15 ? 0xffffef : 0xcaf8fa;
    }
    return 0x532e7b;
});
paint(jewel, (x, y) => (x < 3 ? 0x9961da : x < 6 ? 0xe3faff : x < 9 ? 0x6cdfea : 0x439bda));
function be(n) {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
}
function chunk(type, data) {
    const payload = Buffer.concat([Buffer.from(type), data]);
    return Buffer.concat([be(data.length), payload, be(crc32(payload))]);
}
writeFileSync(
    'community/building.png',
    Buffer.concat([
        Buffer.from('89504e470d0a1a0a', 'hex'),
        chunk('IHDR', Buffer.concat([be(size), be(size), Buffer.from([8, 6, 0, 0, 0])])),
        chunk('IDAT', deflateSync(pixels)),
        chunk('IEND', Buffer.alloc(0)),
    ]),
);

// +x east, +y south, +z up. UV order is top left, top right, bottom right, bottom left.
const faces = [];
// Author in texture pixels and convert the entire model, including collision, to world units.
const world = (pixels) => Number((pixels * 1.4).toFixed(5));
function face(points, uv, light = 0) {
    faces.push({
        points: points.map((point) => point.map(world)),
        uv,
        ...(light ? { light } : {}),
    });
}
function front(x, y, z, w, h, uv, light) {
    face(
        [
            [x, y, z + h],
            [x + w, y, z + h],
            [x + w, y, z],
            [x, y, z],
        ],
        uv,
        light,
    );
}
function box(x, y, z, w, d, h, mat, ends = mat) {
    const X = x + w,
        Y = y + d,
        Z = z + h;
    front(x, Y, z, w, h, mat);
    front(X, y, z, -w, h, mat);
    face(
        [
            [X, Y, Z],
            [X, y, Z],
            [X, y, z],
            [X, Y, z],
        ],
        ends,
    );
    face(
        [
            [x, y, Z],
            [x, Y, Z],
            [x, Y, z],
            [x, y, z],
        ],
        ends,
    );
    face(
        [
            [x, y, Z],
            [X, y, Z],
            [X, Y, Z],
            [x, Y, Z],
        ],
        mat,
    );
}
box(0, 0, 0, 120, 48, 54, wall, side);
// Separate front and rear posts. A full-depth outer post would cover the
// side wall with another face at exactly the same depth.
for (const x of [-1, 35, 81, 117]) {
    box(x, -1, 0, 4, 4, 53, wood);
    box(x, 45, 0, 4, 4, 53, wood);
}
for (const x of [17, 103]) {
    front(x - 8, 49, 14, 16, 26, windowPane, 0.54);
    front(x + 8, -1, 14, -16, 26, windowPane, 0.44);
    box(x - 10, -2, 11, 20, 52, 3, stone);
}
for (const x of [-0.5, 120.5]) {
    const a = x < 0 ? 16 : 32,
        b = 48 - a;
    face(
        [
            [x, a, 40],
            [x, b, 40],
            [x, b, 14],
            [x, a, 14],
        ],
        windowPane,
        0.5,
    );
}
front(42, 49, 0, 36, 42, entrance, 0.25);
// Sink the backs of the jambs and steps into the wall. The lower tread
// also extends under each stone plinth to avoid coincident side faces.
for (const x of [38, 77]) {
    box(x, 46, 0, 5, 6, 37, wood);
    box(x - 1, 47, 0, 7, 6, 7, stone);
    box(x - 1, 47, 36, 7, 6, 4, gold);
}
box(42, 45, 0, 36, 10, 2, stone);
box(46, 46, 2, 28, 7, 2, stone);
box(-7, -7, 51, 134, 62, 5, fascia);
face(
    [
        [-7, 55, 51],
        [127, 55, 51],
        [127, -7, 51],
        [-7, -7, 51],
    ],
    wood,
);
const corners = [
    [-7, 55, 56],
    [127, 55, 56],
    [127, -7, 56],
    [-7, -7, 56],
];
const ridge = [
    [17, 25, 86],
    [103, 25, 86],
    [103, 23, 86],
    [17, 23, 86],
];
for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    face([ridge[i], ridge[j], corners[j], corners[i]], i % 2 ? [2, 60, 62, 48] : roof);
}
box(14, 21, 85, 92, 6, 4, fascia);
for (const x of [13, 101]) box(x, 20, 84, 6, 8, 7, gold);
box(52, 44, 49, 16, 11.5, 14, wood);
front(48, 56, 43, 24, 24, emblem, 0.3);
box(53, 18, 89, 14, 12, 3, gold);
const ring = [
    [60, 31, 103],
    [67, 24, 103],
    [60, 17, 103],
    [53, 24, 103],
];
for (let i = 0; i < 4; i++) {
    const a = ring[i],
        b = ring[(i + 1) % 4];
    const tip = ([x, y], z = 115) => [60 + (x - 60) / 14, 24 + (y - 24) / 14, z];
    face([tip(a), tip(b), b, a], jewel, 0.6);
    face([a, b, tip(b, 92), tip(a, 92)], jewel, 0.36);
}
writeFileSync(
    'community/building.json',
    JSON.stringify({
        texture: 'building.png',
        width: world(120),
        depth: world(48),
        door: [48, 48, 24, 24].map(world),
        faces,
    }) + '\n',
);
