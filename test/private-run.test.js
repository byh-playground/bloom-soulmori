import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRaidConnection } from '../src/raid/online-client.js';
import { createRaidSessionActions } from '../src/raid/session-actions.js';
import { loadRaidSession, storeRaidSession, RaidJoinError } from '../src/raid/entry.js';
import { RAID_COMPATIBILITY } from '../src/raid/network-settings.js';
import { ProgressionProfile, ProfileSchema } from '../src/progression/model.js';

const url = 'https://example.test/health';
const channel = 'mesh-private-1-' + crypto.randomUUID();

test('a reloaded private run only resumes its own ticket or explicitly abandons the raid', async (t) => {
    const storage = new Map();
    const backup = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage');
    Object.defineProperty(globalThis, 'sessionStorage', {
        configurable: true,
        value: {
            getItem: (key) => storage.get(key),
            setItem: (key, value) => storage.set(key, value),
            removeItem: (key) => storage.delete(key),
        },
    });
    t.after(() => {
        if (backup) Object.defineProperty(globalThis, 'sessionStorage', backup);
        else delete globalThis.sessionStorage;
    });
    const initial = ProgressionProfile.defaultProfile(40);
    new ProgressionProfile(initial).beginProgressionRun(1, 'online', { privateChannel: channel });
    const data = JSON.parse(JSON.stringify(initial));
    ProfileSchema.validateProfile(data);
    const run = data.run;
    assert.equal(run.privateChannel, channel);
    assert.throws(() => loadRaidSession(run, url), RaidJoinError);
    const credentials = { channel, ticket: 'only-in-this-tab' };
    for (const invalid of [
        { ...credentials, ticket: null },
        { ...credentials, channel: 'mesh-raid-1-0' },
        { ...credentials, channel: 'mesh-private-1-' + crypto.randomUUID() },
    ]) {
        storeRaidSession(run, url, invalid);
        assert.throws(() => loadRaidSession(run, url), RaidJoinError);
    }
    storeRaidSession(run, url, credentials);
    assert.deepEqual(loadRaidSession(run, url), credentials);
    assert.throws(() => loadRaidSession({ ...run, version: 'expired' }, url), RaidJoinError);
    assert.throws(() => loadRaidSession(run, url + '-other'), RaidJoinError);
    assert.equal(JSON.stringify(data).includes(credentials.ticket), false);
    const routes = [];
    const session = createRaidSessionActions({
        activeRun: run,
        current: () => data,
        loadingEl: {},
        routeTo: (path) => routes.push(path),
        updateSave: async (change) => change(data),
    });
    await assert.rejects(session.replaceActiveOnlineRun(), RaidJoinError);
    assert.deepEqual(routes, []);
    assert.deepEqual(data, initial);
    await session.abandonDisconnectedRaid();
    assert.equal(data.run, null);
    assert.equal(data.lastResult.status, 'abandoned');
    assert.deepEqual(routes, ['/']);
    assert.equal(storage.size, 0);
    ProfileSchema.validateProfile(data);
    assert.equal(
        new ProgressionProfile(data).beginProgressionRun(1, 'online').privateChannel,
        undefined,
    );
});

test('private raid rejects a substituted public welcome before hello or fallback', async () => {
    let dials = 0;
    const socket = new EventTarget();
    socket.close = () => {};
    const connection = createRaidConnection({
        tier: 1,
        healthUrl: url,
        meta: {},
        privateChannel: channel,
        openSocket() {
            dials++;
            return socket;
        },
        onWelcome() {
            assert.fail('unexpected public raid');
        },
        onState() {},
        onCheckpoint: () => ({}),
    });
    const ready = connection.connect();
    socket.dispatchEvent(
        new MessageEvent('message', {
            data: JSON.stringify({
                type: 'welcome',
                ...RAID_COMPATIBILITY,
                channel: 'mesh-raid-1-0',
                ticket: 'foreign',
            }),
        }),
    );
    await assert.rejects(ready, /파티 채널/);
    assert.equal(dials, 1);
    assert.equal(connection.ready, false);
    connection.close();
});
