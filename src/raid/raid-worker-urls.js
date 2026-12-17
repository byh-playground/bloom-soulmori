export { createSimulationHost } from '../vendor/gamekit/simulation-host.js';

// Pages pins these same entries to exact content hashes during its build.
export const RAID_WORKER_URLS = Object.freeze({
    runtimeModuleUrl: new URL('./raid-worker-runtime.js', import.meta.url),
    workerUrl: new URL('../vendor/gamekit/simulation-host-worker.js', import.meta.url),
});
