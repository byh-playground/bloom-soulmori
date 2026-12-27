import test from 'node:test';
import assert from 'node:assert/strict';
import { ProductSaveSession, ProductRaidSession } from '../src/ui/product-session.js';
import { GearMenuSelection } from '../src/ui/gear-menu-selection.js';

test('profile transactions preserve external conflict and release after rejected updates', async () => {
    const data = { n: 0 },
        wait = Promise.withResolvers();
    let onChange,
        loads = 0;
    const store = {
        data,
        async load() {
            loads++;
        },
        onExternalChange(fn) {
            onChange = fn;
        },
        async update(cb) {
            await wait.promise;
            return cb(data);
        },
    };
    const session = new ProductSaveSession(() => store);
    let notified = false;
    await session.load(
        () => 17,
        null,
        () => {
            notified = true;
        },
    );
    const first = session.mutate((d) => ++d.n);
    await assert.rejects(session.mutate(() => 3));
    wait.resolve();
    assert.equal(await first, 1);
    await assert.rejects(
        session.mutate(() => {
            throw Error('mutation');
        }),
    );
    assert.equal(session.busy, false);
    onChange();
    assert.equal(notified, true);
    assert.equal(session.conflicted, true);
    await assert.rejects(session.mutate(() => 3));
    await session.reloadAfterConflict();
    assert.equal(loads, 2);
    assert.equal(session.conflicted, false);
    assert.equal(session.data, data);
});
test('product raid clones local tickets, keeps negotiated party ticket shared, and menu transitions clear the right state', () => {
    const ticket = { id: 1, tier: 3, meta: { p: 1 } },
        session = new ProductRaidSession();
    session.resume(ticket);
    assert.equal(session.mode, 'raid');
    assert.notEqual(session.run.meta, ticket.meta);
    assert.equal(session.tier, 3);
    session.enter(ticket, true);
    assert.equal(session.run, ticket);
    session.enter(ticket, false);
    assert.notEqual(session.run, ticket);
    const menu = new GearMenuSelection();
    menu.selectMain(4);
    menu.toggleDonor(6);
    menu.viewDonorPage(2);
    menu.finishForge([1]);
    assert.deepEqual([menu.donor, menu.donorPage, menu.forgeResult], [null, 0, [1]]);
    menu.changeSlot('armor', 12);
    assert.deepEqual([menu.slot, menu.main, menu.item, menu.forgeResult], ['armor', 12, 12, null]);
});
