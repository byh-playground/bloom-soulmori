import { createGameMetrics, GameReplayRecorder } from '../vendor/gamekit/metrics.js';
import { VERSION } from '../version.js';
import { createRaidJournal } from './raid-journal.js';

export function raidMetricsEnabled(location, query) {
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
export function openRaidUsage(location, query) {
    try {
        if (typeof crypto.randomUUID !== 'function') return null;
        return createRaidUsage({ live: raidMetricsEnabled(location, query) });
    } catch {
        return null;
    }
}

export function createRaidUsage({
    live,
    metrics = createGameMetrics({ game: 'bloom-soulmori', version: VERSION, locale: 'ko', live }),
}) {
    let recorder;
    function track(reason) {
        try {
            metrics.track('raid', 'recording', reason);
        } catch {
            /* 전투와 보상은 지표 전송과 독립적이다. */
        }
    }
    function begin(info) {
        if (recorder) track('interrupted');
        recorder = null;
        try {
            recorder = metrics.beginMatch(info, GameReplayRecorder);
        } catch {
            track('failed');
        }
    }
    async function close(result) {
        const current = recorder;
        recorder = null;
        if (!current) return;
        if (result.truncated) {
            track('truncated');
            return;
        }
        try {
            await current.prepare(result.payload);
            await metrics.recordMatch(current, result.summary);
        } catch (error) {
            track(error instanceof RangeError ? 'truncated' : 'failed');
        }
    }
    function interrupt() {
        if (recorder) track('interrupted');
        recorder = null;
    }
    return {
        receive(event) {
            if (event.type === 'record-start') begin(event.meta);
            else if (event.type === 'record-interrupted') interrupt();
            else if (event.type === 'record-complete') void close(event.record);
        },
        interrupt,
        solo(options, world) {
            const { launchSeed: seed } = options;
            begin({ mode: 'solo', seed });
            if (!recorder) return null;
            const { matchId } = recorder;
            let journal = createRaidJournal({
                ...options,
                mode: 'solo',
                seed,
                matchId,
                freshLoot: options.activeRun.freshLoot,
            });
            return (commands) => {
                if (!journal) return;
                const tick = world.clock.simTick - 1;
                journal.observe(tick, commands, [], world);
                const result = journal.confirm(tick + 1);
                if (result) {
                    journal = null;
                    void close(result);
                }
            };
        },
    };
}
