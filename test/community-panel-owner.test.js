import test from 'node:test';
import assert from 'node:assert/strict';
import {
    CommunityPanelSession,
    CommunityEquipmentController,
} from '../src/community/panel-session.js';
import { ProgressionProfile } from '../src/progression/model.js';

class Node {
    dataset = {};
    listeners = {};
    children = new Map();
    hidden = true;
    scrollTop = 0;
    html = '';
    get innerHTML() {
        return this.html;
    }
    set innerHTML(value) {
        this.html = value;
        this.children.delete('.gear-bag-scroll');
    }
    addEventListener(type, handler) {
        this.listeners[type] = handler;
    }
    querySelector(selector) {
        if (selector === '[aria-pressed="true"]' || selector === '.forge-list') return null;
        if (selector === '.gear-bag-scroll' && !this.html.includes('gear-bag-scroll')) return null;
        if (!this.children.has(selector)) {
            const node = new Node();
            if (selector === '.gear-bag-scroll') {
                const slot = /data-gear-slot="([^"]+)"/.exec(this.html)?.[1];
                node.closest = () => ({ dataset: { gearSlot: slot } });
            }
            this.children.set(selector, node);
        }
        return this.children.get(selector);
    }
    focus() {}
    blur() {}
    close() {}
    replaceChildren() {
        this.html = '';
    }
}
function fixture() {
    const nodes = new Map();
    const storage = new Map();
    const location = { hash: '', pathname: '/', search: '' };
    const body = new Node();
    body.classList = new Set();
    body.classList.remove = (...args) => args.forEach((value) => body.classList.delete(value));
    const controller = new AbortController();
    const community = {
        signal: controller.signal,
        action: 'equipment',
        onClose(fn) {
            this.close = fn;
        },
        onDeactivate(fn) {
            this.deactivate = fn;
        },
        ready() {
            this.isReady = true;
        },
        async requestReturn() {
            this.returned = true;
        },
    };
    const save = {
        data: ProgressionProfile.defaultProfile(19),
        async load() {},
        onExternalChange(fn) {
            this.external = fn;
        },
        dispose() {
            this.disposed = true;
        },
    };
    const originals = new Map(
        Object.entries({
            document: {
                body,
                getElementById(id) {
                    if (!nodes.has(id)) nodes.set(id, new Node());
                    return nodes.get(id);
                },
                querySelectorAll: () => [],
            },
            location,
            history: {
                replaceState(_state, _title, url) {
                    location.hash = url.startsWith('#') ? url : '';
                },
            },
            localStorage: {
                getItem: (key) => storage.get(key) ?? null,
                setItem: (key, value) => storage.set(key, value),
            },
        }).map(([key, value]) => {
            const original = Object.getOwnPropertyDescriptor(globalThis, key);
            Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
            return [key, original];
        }),
    );
    return {
        community,
        save,
        nodes,
        controller,
        cleanup() {
            for (const [key, original] of originals) {
                if (original) Object.defineProperty(globalThis, key, original);
                else delete globalThis[key];
            }
        },
    };
}
test('equipment panel opens with the shared selection owner, renders clicked slot and disposes', async () => {
    const f = fixture();
    try {
        await new CommunityPanelSession(f.community, { createStore: () => f.save }).openPanel();
        assert.equal(f.community.isReady, true);
        assert.equal(location.hash, '#/equipment');
        const content = f.nodes.get('app-content');
        assert.match(content.innerHTML, /data-gear-slot="weapon"/);
        const button = {
            dataset: { slot: 'armor' },
            hasAttribute: () => false,
        };
        await content.listeners.click({ target: { closest: () => button } });
        assert.match(content.innerHTML, /data-gear-slot="armor"/);
        f.save.external();
        assert.equal(f.nodes.get('app-status').hidden, false);
        f.controller.abort();
        f.community.deactivate();
        assert.equal(content.innerHTML, '');
        assert.equal(f.nodes.get('app-shell').hidden, true);
        assert.equal(f.save.disposed, true);
        assert.equal(location.hash, '');
    } finally {
        f.cleanup();
    }
});
test('community panel waits for pending transaction and rejects competing writes', async () => {
    const f = fixture();
    try {
        location.hash = '#/equipment';
        let finish;
        f.save.update = (fn) => {
            fn(f.save.data);
            return new Promise((resolve) => {
                finish = resolve;
            });
        };
        const owner = new CommunityEquipmentController(
            f.community,
            f.save,
            document.getElementById('app-content'),
            () => {},
        );
        const write = owner.mutate((p) => {
            p.nextRun += 1;
            return p.nextRun;
        });
        await assert.rejects(owner.mutate(() => {}));
        const close = f.community.close();
        assert.equal(f.community.returned, undefined);
        finish();
        assert.equal(await write, 2);
        await close;
        assert.equal(f.community.returned, true);
        f.save.external();
        await assert.rejects(owner.mutate(() => {}));
    } finally {
        f.cleanup();
    }
});
