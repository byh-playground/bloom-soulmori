import assert from 'node:assert/strict';
import test from 'node:test';
import { RaidOwnerFence } from '../server/raid-owner-fence.js';

function fixture() {
    let now = 0;
    const server = {};
    const browser = {};
    const outsider = {};
    const fence = new RaidOwnerFence({
        server,
        clock: () => now,
        makeToken: () => 'nonce',
        leaseMs: 500,
    });
    return {
        server,
        browser,
        outsider,
        fence,
        elapse(ms) {
            now += ms;
        },
    };
}

test('only the promoted authenticated socket can seal its epoch', () => {
    const { server, browser, outsider, fence, elapse } = fixture();
    const grant = fence.offerInitialBrowser(server, browser);
    assert.ok(fence.allows(server, 0));
    assert.equal(fence.activateBrowser(outsider, grant), null);
    assert.equal(fence.activateBrowser(browser, { ...grant, token: 'wrong' }), null);
    assert.equal(fence.activateBrowser(browser, grant), 500);
    assert.equal(fence.allows(server, 0), false);
    assert.ok(fence.allows(browser, 1));
    assert.equal(fence.renew(outsider, 1), null);
    elapse(400);
    assert.equal(fence.renew(browser, 1), 500);
    elapse(400);
    assert.ok(fence.allows(browser, 1));
    elapse(100);
    assert.equal(fence.renew(browser, 1), null);
    assert.equal(fence.allows(browser, 1), false);
    assert.equal(fence.fallbackBeforeStart(outsider, 1), null);
    assert.equal(fence.fallbackBeforeStart(server, 1), 2);
    assert.ok(fence.allows(server, 2));
    assert.equal(fence.activateBrowser(browser, grant), null);
});

test('a started room cannot silently reset to a competing WebSocket owner', () => {
    const { server, browser, fence } = fixture();
    assert.equal(fence.activateBrowser(browser, fence.offerInitialBrowser(server, browser)), 500);
    assert.ok(fence.markLive(browser, 1));
    assert.ok(fence.fence(browser, 1));
    assert.equal(fence.allows(browser, 1), false);
    assert.equal(fence.fallbackBeforeStart(server, 1), null);
    assert.equal(fence.offerInitialBrowser(server, browser), null);
});

test('an offer cannot take over a room that began under the WebSocket owner', () => {
    const { server, browser, fence } = fixture();
    const first = fence.offerInitialBrowser(server, browser);
    assert.ok(fence.markLive(server, 0));
    assert.equal(fence.activateBrowser(browser, first), null);
    assert.ok(fence.allows(server, 0));
});

test('an unclaimed offer expires without stopping WebSocket room ownership', () => {
    const { server, browser, fence, elapse } = fixture();
    fence.offerInitialBrowser(server, browser);
    elapse(500);
    assert.ok(fence.offerInitialBrowser(server, browser));
    assert.ok(fence.allows(server, 0));
});
