import { RaidPresentationFeed, RaidOnlineFrames } from './raid-online-frames.js';

// The session owns admission/transport. It only sees the simulation and rendered-view contracts.
export async function runRaidOnline({ admission, simulation, presentation, publishConnection }) {
    const { corrections, readRoomKey, actors } = presentation;
    const feed = new RaidPresentationFeed(actors, corrections, readRoomKey);
    let online;
    online = admission.open({
        onTick: simulation.tick.bind(simulation),
        onStart(message) {
            simulation.prime(message, corrections);
            feed.reset(online);
        },
        onRestore(snapshot) {
            simulation.restore(snapshot, corrections, (soul) => presentation.retireSoul(soul));
        },
        onCorrection(event) {
            presentation.correct(event);
            feed.correct(event.type);
        },
    });
    publishConnection(online);
    const frames = presentation.frames();
    await admission.prepareLobby(online);
    const connected = online.connect();
    new RaidOnlineFrames(online, feed, frames).start();
    await connected;
}
