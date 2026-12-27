import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as next from '../src/raid/checkpoint.js';

class V {
    constructor(x = 0, y = 0, z = 0) {
        this.set(x, y, z);
    }
    set(x, y, z) {
        this.x = x;
        this.y = y;
        this.z = z;
        return this;
    }
    toArray() {
        return [this.x, this.y, this.z];
    }
    fromArray(a) {
        return this.set(...a);
    }
    clone() {
        return new V(...this.toArray());
    }
    copy(v) {
        return this.fromArray(v.toArray());
    }
    project(view) {
        this.x += view.pan;
        return this;
    }
}
const pose = (n) => ({
    position: new V(n, n / 7, -n),
    rotation: new V(n / 5, 0, -n / 3),
    scale: new V(1, 1, 1),
    visible: n % 3 !== 0,
});
const poses = (keys, n) => Object.fromEntries(keys.map((key, i) => [key, pose(n + i)]));
function unpack(mod, graph, codec) {
    const data = codec.loadGraph(graph);
    const reader = data[mod.LOCAL_RAID_READER];
    const units = data.units.map((offset, i) => {
        const unit = reader.unitHeader(offset);
        const body = { ...poses(mod.UNIT_POSES, 0), vel: new V() };
        reader.unitBody(i, body, body, body, (tuple) => new V(...tuple));
        return { ...unit, record: mod.RaidCheckpointImage.captureUnit({ ...body, ...unit }) };
    });
    return {
        units,
        arrows: data.arrows.map((x) => reader.arrow(x)),
        wisps: data.wisps.map((x) => reader.wisp(x)),
    };
}
test('v15 packed checkpoints preserve the wire bytes and historical rollback actors', () => {
    let tick = 0;
    let units = [];
    let arrows = [];
    let wisps = [];
    let boss;
    const capture = (fmt) => ({
        tick,
        players: [],
        boss: fmt.boss(boss),
        units: units.map(fmt.unit),
        arrows: arrows.map(fmt.arrow),
        wisps: wisps.map(fmt.wisp),
    });
    const b = new next.RaidCheckpointCodec(capture);
    const saved = [];
    const hash = createHash('sha256');
    for (tick = 0; tick < 36; tick++) {
        units = Array.from({ length: tick % 7 === 0 ? 60 : 4 + (tick % 6) }, (_, i) => ({
            ...poses(next.UNIT_POSES, i + tick),
            id: i + 1,
            ownerId: i ? 1 : null,
            isPlayer: !i,
            isUserSoul: !!i,
            hp: 100 - i - tick / 7,
            maxHp: 200,
            offline: i % 3 === 0,
            airborne: i % 2 === 0,
            shotCount: i + tick,
            emergenceKind: i % 3 === 0 ? 'revive' : null,
            vel: i % 2 ? new V(tick, i, 1) : null,
            dashDirection: i % 3 ? new V(i, 0, 1) : null,
        }));
        boss = {
            ...poses(next.BOSS_POSES, tick),
            hp: 500 - tick,
            lastRoll: { LEAP: tick / 70 },
            armorChunks: [{ visible: tick % 2 === 0 }],
            action: null,
        };
        arrows = units.map((u, i) => ({
            shooter: u,
            start: new V(0, 1, i),
            end: new V(1, 0, i),
            age: tick * 0.05,
            flightTime: 0.3,
            arcHeight: 1,
            isScatter: i % 3 === 1,
            shot: i % 6,
            damage: 14.3,
            chargeGroup: i % 2 ? i : null,
            resonanceBoosted: i % 3 ? 1 : null,
            group: pose(i),
        }));
        wisps = units.map((u, i) => ({ soul: u, group: pose(i), vel: new V(i, tick, 2) }));
        const graph = b.saveGraph();
        const bytes = b.exportConfirmed(graph);
        const restored = unpack(next, graph, b);
        assert.equal(restored.units.length, units.length);
        for (const [i, unit] of restored.units.entries()) {
            assert.equal(unit.id, units[i].id);
            assert.equal(unit.record.fields.hp, units[i].hp);
            assert.equal(unit.record.fields.emergenceKind, units[i].emergenceKind);
            assert.deepEqual(unit.record.vectors.vel, units[i].vel?.toArray() ?? null);
        }
        hash.update(bytes);
        if (tick % 6 === 0) saved.push({ graph, bytes, restored });
    }
    for (const { graph, bytes, restored } of saved) {
        assert.deepEqual(b.exportConfirmed(graph), bytes);
        assert.deepEqual(unpack(next, graph, b), restored);
    }
    // v15 must pack the same bytes as before the structural refactor.
    assert.equal(
        hash.digest('hex'),
        '4e14a2bc07a96d4bf10a066415e331e80be576e47ea22153984ce344cd7f15ac',
    );
});
