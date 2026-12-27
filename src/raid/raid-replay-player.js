import { installReplayPlayer } from '../vendor/gamekit/replay.js';
import { RecordedRaid, ReplayFrame } from './raid-replay.js';

const replay = new RecordedRaid();
installReplayPlayer({
    timeline: (record) => replay.timeline(record),
    simulate: (record) => replay.simulate(record),
    draw: ReplayFrame.draw,
    width: 1360,
    height: 820,
    legend: '소울모리 · 5초 간격 전투 상태와 최종 결과 일치',
});
