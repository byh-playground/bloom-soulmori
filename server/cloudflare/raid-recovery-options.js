import {
    createMemoryRegionHostAuthority,
    createRegionFailoverRoom,
} from '../../src/vendor/gamekit/game-server.js';
import { createRegionHostSignalingRouter } from '../../src/vendor/gamekit/transport.js';
import { RAID_NETWORK_SETTINGS } from '../../src/raid/network-settings.js';

const LEASE_MS = 550;
const PROGRESS_TIMEOUT_MS = 1200;
const RESERVE_GRACE_MS = 200;
const ROUTE_MAX_AGE_MS = 2500;

// Reports are advisory only. Sender identity and receive time belong to the admitted socket.
export function createRaidRecoveryOptions() {
    const routes = new Map();
    let activeRaid;
    return {
        createAuthority(raidId) {
            activeRaid = raidId;
            routes.clear();
            return createMemoryRegionHostAuthority({
                leaseMs: LEASE_MS,
                progressTimeoutMs: PROGRESS_TIMEOUT_MS,
                reserveGraceMs: RESERVE_GRACE_MS,
                fallbackHostId: 'relay',
                maxPlayers: RAID_NETWORK_SETTINGS.inputLimits.maxPlayers,
                maxPayloadBytes: RAID_NETWORK_SETTINGS.inputLimits.maxPayloadBytes,
            });
        },
        createFailoverRoom: createRegionFailoverRoom,
        createSignalRouter: createRegionHostSignalingRouter,
        readRoutes(raidId) {
            return raidId === activeRaid ? [...routes.values()] : [];
        },
        selectRtcVoters({ group, standbyId, members }) {
            const now = Date.now();
            const connected = [];
            for (const member of members) {
                if (member.status !== 'online' || member.playerId === group.hostId) continue;
                const direct = routes.get(group.hostId + ':' + member.playerId);
                const inverse = routes.get(member.playerId + ':' + group.hostId);
                if (
                    [direct, inverse].every(
                        (route) =>
                            route?.epoch === group.epoch &&
                            route.ready &&
                            now - route.sampledAtMs <= ROUTE_MAX_AGE_MS,
                    )
                )
                    connected.push(member.playerId);
            }
            if (standbyId && connected.includes(standbyId)) {
                connected.splice(connected.indexOf(standbyId), 1);
                connected.unshift(standbyId);
            }
            const required = Math.min(
                3,
                members.filter(({ status }) => status === 'online').length,
            );
            return connected.length + 1 >= required
                ? [group.hostId, ...connected.slice(0, 4)]
                : null;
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
