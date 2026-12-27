import { installReplayPlayer } from '../vendor/gamekit/replay.js';
import { timeline, simulate, draw } from './raid-replay.js';

installReplayPlayer({
    timeline,
    simulate,
    draw,
    width: 1360,
    height: 820,
    legend: '소울모리 · 5초 간격 전투 상태와 최종 결과 일치',
});
