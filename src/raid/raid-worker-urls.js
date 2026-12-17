export { createSimulationHost } from '../vendor/gamekit/simulation-host.js';

// Pages pins these same entries to exact content hashes during its build.
export const runtimeModuleUrl = new URL('./raid-worker-runtime.js', import.meta.url);
export const workerUrl = new URL('../vendor/gamekit/simulation-host-worker.js', import.meta.url);
