import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from '../src/vendor/three/three.module.js';
import { MainSoulMarkers, RescueBeacon } from '../src/ui/main-souls.js';

class MarkerNode {
    children = [];
    dataset = {};
    style = {
        setProperty(name, value) {
            this[name] = value;
        },
    };
    classList = {
        toggle: (name, yes) => {
            this[name] = yes;
        },
    };
    nodes = { b: {}, small: {}, i: { style: {} } };
    firstElementChild = { style: {} };
    lastElementChild = { style: {} };
    setAttribute() {}
    append(node) {
        this.children.push(node);
    }
    querySelector(selector) {
        return this.nodes[selector];
    }
}

test('rescue-marker owners reuse visible nodes and independently track directional hints', (t) => {
    const previousWindow = globalThis.window;
    const previousDocument = globalThis.document;
    globalThis.window = { innerWidth: 390, innerHeight: 844 };
    globalThis.document = { createElement: () => new MarkerNode() };
    t.after(() => {
        if (previousWindow === undefined) delete globalThis.window;
        else globalThis.window = previousWindow;
        if (previousDocument === undefined) delete globalThis.document;
        else globalThis.document = previousDocument;
    });
    const prewarm = new MarkerNode();
    RescueBeacon.prepareRescueMarker(prewarm);
    assert.equal(prewarm.children.length, 1);
    const layer = new MarkerNode();
    const returning = new Set();
    const presenter = new MainSoulMarkers(layer, new THREE.Vector3(), returning);
    const camera = new THREE.OrthographicCamera(-8, 8, 10, -10, 0.01, 200);
    camera.position.set(0, 35, 35);
    camera.lookAt(0, 0, 0);
    camera.updateMatrixWorld(true);
    const player = {
        id: 1,
        participant: { phase: 'alive' },
        root: { position: new THREE.Vector3() },
    };
    const other = {
        id: 2,
        participant: { phase: 'eliminated', rescueProgress: 0.1 },
        deathOrigin: new THREE.Vector3(),
    };
    const players = new Map([
        [1, player],
        [2, other],
    ]);
    presenter.draw(players, player, camera, true);
    const first = layer.children[0];
    assert.equal(first.hidden, false);
    returning.add(other.id);
    other.participant.rescueProgress = 0.6;
    presenter.draw(players, player, camera, true);
    assert.equal(first.returning, true);
    assert.equal(first.nodes.i.style.transform, 'scaleX(0.6)');
    other.deathOrigin.set(45, 0, 0);
    presenter.draw(players, player, camera, true);
    assert.equal(first.hidden, true);
    const edge = layer.children[1];
    assert.equal(edge.hidden, false);
    presenter.draw(players, player, camera, false);
    assert.equal(edge.hidden, true);
    other.deathOrigin.set(0, 0, 0);
    presenter.draw(players, player, camera, true);
    assert.equal(layer.children.length, 2);
    assert.equal(layer.children[0], first);
    assert.equal(first.hidden, false);
    assert.equal(edge.hidden, true);
});
