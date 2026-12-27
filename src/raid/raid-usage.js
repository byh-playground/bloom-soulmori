import { createGameMetrics, GameReplayRecorder } from '../vendor/gamekit/metrics.js';
import { VERSION } from '../version.js';
import { RaidJournal } from './raid-journal.js';

class SoloRaidRecording {
    #journal;
    #world;
    #close;
    constructor(journal, world, close) {
        this.#journal = journal;
        this.#world = world;
        this.#close = close;
    }
    record(commands) {
        if (!this.#journal) return;
        const tick = this.#world.clock.simTick - 1;
        this.#journal.observe(tick, commands, [], this.#world);
        const result = this.#journal.confirm(tick + 1);
        if (result) {
            this.#journal = null;
            void this.#close(result);
        }
    }
}
export class RaidUsage {
    #metrics;
    #recorder;
    static enabled(location, query) {
        return (
            location.origin === 'https://byh-playground.github.io' &&
            location.pathname.startsWith('/bloom-soulmori/') &&
            ![
                'preview',
                'manual',
                'showcaseDemo',
                'guide',
                'debug',
                'showcase',
                'scene',
                'test',
                'qa',
                'rehearsal',
                'demo',
                'replay',
            ].some((key) => query.has(key))
        );
    }

    // 브라우저 설정이 지표 초기화를 막아도 입장과 정산에는 영향이 없다.
    static open(location, query) {
        try {
            if (typeof crypto.randomUUID !== 'function') return null;
            return new RaidUsage({ live: RaidUsage.enabled(location, query) });
        } catch {
            return null;
        }
    }

    constructor({
        live,
        metrics = createGameMetrics({
            game: 'bloom-soulmori',
            version: VERSION,
            locale: 'ko',
            live,
        }),
    }) {
        this.#metrics = metrics;
    }
    #track(reason) {
        try {
            this.#metrics.track('raid', 'recording', reason);
        } catch {
            /* 전투와 보상은 지표 전송과 독립적이다. */
        }
    }
    #begin(info) {
        if (this.#recorder) this.#track('interrupted');
        this.#recorder = null;
        try {
            this.#recorder = this.#metrics.beginMatch(info, GameReplayRecorder);
        } catch {
            this.#track('failed');
        }
    }
    async #close(result) {
        const current = this.#recorder;
        this.#recorder = null;
        if (!current) return;
        if (result.truncated) {
            this.#track('truncated');
            return;
        }
        try {
            await current.prepare(result.payload);
            await this.#metrics.recordMatch(current, result.summary);
        } catch (error) {
            this.#track(error instanceof RangeError ? 'truncated' : 'failed');
        }
    }
    interrupt() {
        if (this.#recorder) this.#track('interrupted');
        this.#recorder = null;
    }
    receive(event) {
        if (event.type === 'record-start') this.#begin(event.meta);
        else if (event.type === 'record-interrupted') this.interrupt();
        else if (event.type === 'record-complete') void this.#close(event.record);
    }
    solo(options, world) {
        const { launchSeed: seed } = options;
        this.#begin({ mode: 'solo', seed });
        if (!this.#recorder) return null;
        const { matchId } = this.#recorder;
        const journal = new RaidJournal({
            ...options,
            mode: 'solo',
            seed,
            matchId,
            freshLoot: options.activeRun.freshLoot,
        });
        const recording = new SoloRaidRecording(journal, world, this.#close.bind(this));
        return recording.record.bind(recording);
    }
}
