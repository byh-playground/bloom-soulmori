import { createCloudflareRegionHostAuthority } from '../../src/vendor/gamekit/game-server-cloudflare.js';
import { createRegionFailoverRoom } from '../../src/vendor/gamekit/game-server.js';
import { createRegionHostSignalingRouter } from '../../src/vendor/gamekit/transport.js';
import { RAID_NETWORK_SETTINGS } from '../../src/raid/network-settings.js';

const LEASE_MS = 550;
const PROGRESS_TIMEOUT_MS = 1200;
const RESERVE_GRACE_MS = 200;
const ROUTE_MAX_AGE_MS = 2500;

// Reports are advisory only. Sender identity and receive time belong to the admitted socket.
export function createRaidRecoveryOptions(storage, diagnosticMode) {
    const diagnostic = ['sqlite', 'memory'].includes(diagnosticMode);
    const routes = new Map();
    let activeRaid;
    return {
        createAuthority(raidId) {
            activeRaid = raidId;
            routes.clear();
            return createCloudflareRegionHostAuthority(
                diagnostic ? diagnosticStore(storage, diagnosticMode) : storage,
                {
                    storageNamespace: raidId,
                    leaseMs: LEASE_MS,
                    progressTimeoutMs: PROGRESS_TIMEOUT_MS,
                    reserveGraceMs: RESERVE_GRACE_MS,
                    fallbackHostId: 'relay',
                    maxPlayers: RAID_NETWORK_SETTINGS.inputLimits.maxPlayers,
                    maxPayloadBytes: RAID_NETWORK_SETTINGS.inputLimits.maxPayloadBytes,
                },
            );
        },
        startupFailure: diagnostic
            ? (error) => error?.raidDiagnostic ?? 'startup:other'
            : undefined,
        createFailoverRoom: createRegionFailoverRoom,
        createSignalRouter: createRegionHostSignalingRouter,
        readRoutes(raidId) {
            return raidId === activeRaid ? [...routes.values()] : [];
        },
        isWarm(playerId, group, eligiblePeers) {
            const now = Date.now();
            return eligiblePeers.every((id) => {
                if (id === playerId || id === group.hostId) return true;
                const route = routes.get(playerId + ':' + id);
                const inverse = routes.get(id + ':' + playerId);
                return [route, inverse].every(
                    (link) =>
                        link?.epoch === group.epoch &&
                        link.ready &&
                        now - link.sampledAtMs <= ROUTE_MAX_AGE_MS,
                );
            });
        },
        submitLinkQuality(raidId, from, report, assignment) {
            const to = report?.to;
            if (
                raidId !== activeRaid ||
                !assignment ||
                report?.epoch !== assignment.group.epoch ||
                typeof to !== 'string' ||
                to === from ||
                !assignment.members?.some(
                    ({ playerId, status }) => playerId === to && status === 'online',
                ) ||
                ![assignment.group.hostId, assignment.standbyId].some(
                    (id) => id === from || id === to,
                )
            ) {
                return;
            }
            const sampledAtMs = Date.now();
            for (const [key, value] of routes) {
                if (sampledAtMs - value.sampledAtMs > ROUTE_MAX_AGE_MS) routes.delete(key);
            }
            const valid = (value) => Number.isFinite(value) && value >= 0 && value <= 60000;
            const ready = report.ready === true && valid(report.rttMs) && valid(report.jitterMs);
            routes.set(from + ':' + to, {
                from,
                to,
                ready,
                sampledAtMs,
                epoch: assignment.group.epoch,
                rttMs: ready ? report.rttMs : null,
                jitterMs: ready ? report.jitterMs : null,
            });
        },
        inputOptions: RAID_NETWORK_SETTINGS.inputLimits,
    };
}

// This probe runs only in isolated QA Previews; it never exposes exception text.
function diagnosticKind(error) {
    const message = typeof error?.message === 'string' ? error.message : '';
    if (
        /quota|limit exceeded|exceeded.{0,80}limit|free tier|daily limit|spending cap/i.test(
            message,
        )
    )
        return 'limit';
    if (error?.overloaded === true || /overload|too many/i.test(message)) return 'overloaded';
    if (/timeout|timed out/i.test(message)) return 'timeout';
    if (/reset|disconnected/i.test(message)) return 'reset';
    if (error?.name === 'TypeError') return 'type';
    if (/sqlite|storage/i.test(message)) return 'storage';
    return 'other';
}

function diagnosticStore(storage, mode) {
    if (mode === 'memory') {
        const rows = new Map();
        return {
            transaction: (operation) =>
                operation({
                    get: (key) => rows.get(key),
                    put: (key, value) => rows.set(key, value),
                    delete: (key) => rows.delete(key),
                }),
        };
    }
    return {
        async transaction(operation) {
            let phase = 'transaction-enter';
            try {
                return await storage.transaction(async (txn) => {
                    const proxy = Object.fromEntries(
                        ['get', 'put', 'delete'].map((key) => [
                            key,
                            async (...args) => {
                                phase = key;
                                const result = await txn[key](...args);
                                phase = 'after-' + key;
                                return result;
                            },
                        ]),
                    );
                    const result = await operation(proxy);
                    phase = 'transaction-finish';
                    return result;
                });
            } catch (cause) {
                const raidDiagnostic = phase + ':' + diagnosticKind(cause);
                const wrapped = new Error('Diagnosed storage startup failure', { cause });
                wrapped.raidDiagnostic = raidDiagnostic;
                throw wrapped;
            }
        },
    };
}
