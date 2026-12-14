import {
    STATS,
    DYNAMIC_FIELDS,
    UNIT_VECTORS,
    UNIT_POSES,
    UNIT_FLAGS,
    POSE_WORDS,
    MAX_UNIT_WORDS,
    ARROW_WORDS,
    WISP_WORDS,
    scalar,
} from './checkpoint-layout.js';

// A writer belongs to one raid codec. Reset the cursor, not the reusable buffer.
export class PackedRaidWriter {
    #emergenceKinds;
    #words = new Float64Array(4096);
    #used = 0;
    #slot = 0;
    #stats;
    #captureBoss;

    constructor(stats, captureBoss) {
        this.#stats = stats;
        this.#captureBoss = captureBoss;
    }

    // 자세·속도는 대부분 매 틱 바뀐다. 연속 배열에 모아 사용한 부분만 한 번 복사한다.
    #reserve(count) {
        if (this.#used + count <= this.#words.length) return;
        const larger = new Float64Array(this.#words.length * 2);
        larger.set(this.#words);
        this.#words = larger;
    }

    #writeVector({ x, y, z }) {
        this.#words[this.#used++] = x;
        this.#words[this.#used++] = y;
        this.#words[this.#used++] = z;
    }

    #writePose({ position, rotation, scale, visible }) {
        this.#writeVector(position);
        this.#writeVector(rotation);
        this.#writeVector(scale);
        this.#words[this.#used++] = visible;
    }

    #format = {
        boss: (boss) => {
            return this.#captureBoss(boss, (node) => {
                this.#reserve(POSE_WORDS);
                const offset = this.#used;
                this.#writePose(node);
                return offset;
            });
        },
        unit: (unit) => {
            this.#reserve(MAX_UNIT_WORDS);
            const offset = this.#used;
            this.#words[this.#used++] = unit.id;
            this.#words[this.#used++] = unit.ownerId ?? NaN;
            this.#words[this.#used++] = unit.isPlayer;
            this.#words[this.#used++] = unit.isUserSoul;
            // 슬롯은 이번 체크포인트의 units 순서다. 삭제·재배열 때도 모든 필드를 비교한다.
            // 쓰기 자체가 블록을 복사하므로 값이 변한 경우에만 set을 호출한다.
            for (let i = 0; i < STATS.length; i++) {
                const value = unit[STATS[i]] ?? NaN;
                if (!Object.is(this.#stats.get(this.#slot, i), value))
                    this.#stats.set(this.#slot, i, value);
            }
            this.#slot++;
            for (const field of DYNAMIC_FIELDS) {
                const value = unit[field];
                this.#words[this.#used++] =
                    value == null
                        ? NaN
                        : field === 'emergenceKind'
                          ? this.#emergenceKinds.push(value) - 1
                          : value;
            }
            for (const field of UNIT_VECTORS) {
                const vector = unit[field];
                this.#words[this.#used++] = Boolean(vector);
                if (vector) this.#writeVector(vector);
            }
            for (const field of UNIT_POSES) this.#writePose(unit[field]);
            return offset;
        },
        arrow: (arrow) => {
            this.#reserve(ARROW_WORDS);
            const offset = this.#used;
            this.#words[this.#used++] = arrow.shooter.id;
            this.#writeVector(arrow.start);
            this.#writeVector(arrow.end);
            this.#words[this.#used++] = arrow.age;
            this.#words[this.#used++] = arrow.flightTime;
            this.#words[this.#used++] = arrow.arcHeight;
            this.#words[this.#used++] = arrow.isScatter;
            this.#words[this.#used++] = arrow.shot ?? 0;
            this.#words[this.#used++] = arrow.damage;
            this.#words[this.#used++] = arrow.chargeGroup ?? NaN;
            this.#words[this.#used++] = arrow.resonanceBoosted ?? NaN;
            this.#writePose(arrow.group);
            return offset;
        },
        wisp: (wisp) => {
            this.#reserve(WISP_WORDS);
            const offset = this.#used;
            this.#words[this.#used++] = wisp.soul.id;
            this.#writeVector(wisp.group.position);
            this.#writeVector(wisp.vel);
            return offset;
        },
    };

    saveGraph(capture) {
        this.#used = 0;
        this.#slot = 0;
        this.#emergenceKinds = [];
        const checkpoint = capture(this.#format);
        return {
            checkpoint: this.#used ? checkpoint : structuredClone(checkpoint),
            kinds: this.#emergenceKinds,
            values: this.#words.slice(0, this.#used),
            stats: this.#stats.snapshot(),
        };
    }
}

function readArrowRecord(readScalar, readVector, readPose, local, getCursor, out) {
    out.shooterId = readScalar();
    out.start = readVector(out.start);
    out.end = readVector(out.end);
    out.age = readScalar();
    out.flightTime = readScalar();
    out.arcHeight = readScalar();
    out.isScatter = Boolean(readScalar());
    out.shot = readScalar();
    out.damage = readScalar();
    out.chargeGroup = readScalar();
    out.resonanceBoosted = readScalar();
    out.pose = local ? getCursor() : readPose();
    return out;
}
function readWispRecord(readScalar, readVector, out) {
    out.soulId = readScalar();
    out.position = readVector(out.position);
    out.vel = readVector(out.vel);
    return out;
}

export function createRaidWordReader({ values, kinds }, stats, attributes, restorePose) {
    const local = !attributes;
    let cursor;
    const getCursor = () => cursor;
    const readScalar = () => scalar(values[cursor++]);
    function readVector(out = []) {
        out[0] = readScalar();
        out[1] = readScalar();
        out[2] = readScalar();
        return out;
    }
    function readPose() {
        return {
            position: readVector(),
            rotation: readVector(),
            scale: readVector(),
            visible: Boolean(values[cursor++]),
        };
    }
    function bossPose(offset) {
        cursor = offset;
        return readPose();
    }
    function unitHeader(offset, out = {}) {
        cursor = offset;
        out.id = readScalar();
        out.ownerId = readScalar();
        out.isPlayer = Boolean(values[cursor++]);
        out.isUserSoul = Boolean(values[cursor++]);
        return out;
    }
    function unitBody(index, fields, vectors, poses, vector) {
        for (let i = 0; i < STATS.length; i++)
            fields[STATS[i]] = scalar(
                local ? stats.get(index, i) : attributes[index * STATS.length + i],
            );
        for (const field of DYNAMIC_FIELDS) {
            const value = readScalar();
            fields[field] = value === null || !UNIT_FLAGS.has(field) ? value : Boolean(value);
            if (field === 'emergenceKind' && value !== null) fields[field] = kinds[value];
        }
        readUnitVectors(vectors, vector);
        readUnitPoses(poses, vector);
    }

    function readUnitVectors(vectors, vector) {
        for (const field of UNIT_VECTORS) {
            if (!values[cursor++]) vectors[field] = null;
            else if (!vector) vectors[field] = readVector();
            else if (vectors[field]) vectors[field].set(readScalar(), readScalar(), readScalar());
            else vectors[field] = vector(readVector());
        }
    }

    function readUnitPoses(poses, vector) {
        for (const field of UNIT_POSES) {
            if (vector) {
                restorePose(poses[field], cursor, values);
                cursor += POSE_WORDS;
            } else poses[field] = readPose();
        }
    }
    function arrow(offset, out = {}) {
        cursor = offset;
        return readArrowRecord(readScalar, readVector, readPose, local, getCursor, out);
    }
    function wisp(offset, out = {}) {
        cursor = offset;
        return readWispRecord(readScalar, readVector, out);
    }
    return { values, unitHeader, unitBody, arrow, wisp, bossPose };
}
