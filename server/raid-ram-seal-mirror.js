import { createValueCodec } from '../src/vendor/gamekit/deterministic.js';
import {
    createRegionBatchJournal,
    REGION_SYNC_VERSION,
} from '../src/vendor/gamekit/multiplayer.js';
import { RAID_CHANNELS } from '../src/raid/network-settings.js';

const codec = createValueCodec({ maxBytes: 32_000 });
const MAX_BATCHES = 12;

/** A bounded mirror of the admitted owner's exact committed bytes, not an authority. */
export class RaidRamSealMirror {
    #group;
    #journal;
    #closed = false;

    #read(batch) {
        if (typeof batch !== 'string' || batch.length < 1 || batch.length > 44_000)
            throw new Error('Invalid browser mirror bytes');
        const bytes = Uint8Array.from(atob(batch), (ch) => ch.charCodeAt(0));
        const frame = codec.decode(bytes);
        if (
            !Array.isArray(frame) ||
            frame.length !== 6 ||
            frame[0] !== REGION_SYNC_VERSION ||
            frame[1] !== this.#group.id ||
            frame[2] !== this.#group.epoch ||
            !Array.isArray(frame[5]) ||
            !Number.isSafeInteger(frame[3]) ||
            !Number.isSafeInteger(frame[4]) ||
            frame[4] !== frame[3] + 1
        )
            throw new Error('Invalid browser mirror seal');
        return {
            packet: { groupId: frame[1], epoch: frame[2], fromTick: frame[3], toTick: frame[4] },
            bytes,
        };
    }

    constructor(group) {
        this.#group = { ...group };
        this.#journal = createRegionBatchJournal({
            group,
            maxTicks: RAID_CHANNELS.journalTicks,
            maxPackets: RAID_CHANNELS.journalTicks,
            maxBytes: RAID_CHANNELS.snapshotBytes,
        });
    }

    append(message) {
        if (
            this.#closed ||
            message?.epoch !== this.#group.epoch ||
            !Array.isArray(message.batches) ||
            !message.batches.length ||
            message.batches.length > MAX_BATCHES
        )
            return false;
        try {
            const rows = message.batches.map((batch) => this.#read(batch));
            let expected = this.#journal.throughTick ?? 0;
            for (const { packet } of rows) {
                if (packet.fromTick !== expected) return false;
                expected = packet.toTick;
            }
            for (const { packet, bytes } of rows) this.#journal.append(packet, bytes);
            return true;
        } catch {
            return false;
        }
    }

    matchesTerminal({ epoch, through, lastSeal }) {
        if (this.#closed || this.#group.epoch !== epoch || this.#journal.throughTick !== through)
            return false;
        try {
            const { packet, bytes } = this.#read(lastSeal);
            const latest = this.#journal.readFrom(through - 1)?.[0];
            return (
                packet.toTick === through &&
                latest?.length === bytes.length &&
                latest.every((byte, i) => byte === bytes[i])
            );
        } catch {
            return false;
        }
    }

    freeze() {
        this.#closed = true;
        return this.#journal.throughTick;
    }

    // Only a caller that has separately proved the recovery boundary may use these bytes.
    readProvenPrefix(from, through) {
        if (
            !this.#closed ||
            this.#journal.throughTick === null ||
            this.#journal.throughTick !== through
        )
            return null;
        return this.#journal.readFrom(from);
    }
}
