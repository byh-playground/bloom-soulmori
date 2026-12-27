import * as T from '../src/vendor/three/three.module.js';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import test from 'node:test';
const digest = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
function sceneSnapshot(scene) {
    const a = [];
    scene.traverse((o) => {
        if (!o.isMesh && !o.isLineSegments) return;
        const n = o.count ?? o.geometry.drawRange.count;
        const bounds = Number.isFinite(n) ? n : 0;
        const at = (x) =>
            x
                ? Array.from(x.array.subarray(0, Math.min(x.array.length, bounds * x.itemSize)))
                : null;
        a.push([
            o.name,
            o.visible,
            n,
            o.position.toArray(),
            o.scale.toArray(),
            o.rotation.toArray(),
            at(o.instanceMatrix),
            at(o.instanceColor),
            at(o.geometry?.getAttribute('actorRasterShift')),
            at(o.geometry?.getAttribute('position')),
            at(o.geometry?.getAttribute('color')),
        ]);
    });
    return digest(a);
}
import { ArrowPresentation, EmbeddedArrowBatch } from '../src/raid/arrow-presentation.js';
import { ArcherPresentation } from '../src/raid/archer-presentation.js';
import { ArcherOutfit } from '../src/raid/archer-looks.js';
import { RaidViewActors } from '../src/raid/actors.js';
function sampleVisuals() {
    const scene = new T.Scene(),
        camera = new T.PerspectiveCamera(45, 1.6, 0.1, 300);
    camera.position.set(5, 6, 14);
    camera.lookAt(0, 0, 0);
    const geom = new T.BoxGeometry(),
        makeBox = (x, y, z, color, opts) => {
            const mesh = new T.Mesh(
                geom,
                new T.MeshStandardMaterial({ color, emissive: opts.emissive || 0 }),
            );
            mesh.scale.set(x, y, z);
            return mesh;
        };
    const opts = {
        scene,
        geometry: geom,
        maxArchers: 6,
        createMaterial: () => new T.MeshStandardMaterial(),
        inferPack: () => 'cloth',
    };
    const atlas = new ArcherPresentation(T, opts);
    const registry = new RaidViewActors(atlas);
    const ra = new ArrowPresentation(T, scene, makeBox);
    const torso = new T.Group();
    scene.add(torso);
    const stuck = new EmbeddedArrowBatch(T, torso, makeBox);
    const list = [],
        arrowList = [],
        results = [];
    for (let j = 0; j < 6; j++) {
        const root = new T.Group(),
            rig = new T.Group();
        root.add(rig);
        scene.add(root);
        const config = {
            THREE: T,
            makePart: atlas.makePart.bind(atlas),
            rig,
            isUserSoul: j >= 3,
            look: ['feather', 'sprout', 'bunny'][j % 3],
            spiritOpts: j >= 3 ? { transparent: true, opacity: 0.75 } : {},
        };
        const theOutfit = new ArcherOutfit(config);
        const body = theOutfit.buildBody(),
            bow = theOutfit.buildBow();
        const actor = { root, rig, ...body, ...bow, isUserSoul: j >= 3, hp: 100 };
        registry.create(actor);
        list.push(actor);
        const group = new T.Group();
        arrowList.push({
            group,
            start: new T.Vector3(j, 0.25, j % 2),
            end: new T.Vector3(-j, 1, 2 - j),
            arcHeight: 1.7,
            age: 0,
            order: j,
            isScatter: !!(j % 2),
            shot: ['normal', 'heavy', 'seed', 'burst', 'resonance', 'normal'][j],
            shooter: {
                isUserSoul: j >= 3,
                isPlayer: j === 0,
                participant: { profile: { look: config.look } },
            },
        });
    }
    const signatures = list.map((a) => atlas.createSignature(a));
    for (let i = 0; i < 50; i++) {
        const frac = i / 49;
        camera.position.x += 0.07;
        camera.updateMatrixWorld();
        for (const [j, a] of list.entries()) {
            a.root.position.set(j * 0.5, i * 0.02, -j * 0.1);
            a.rig.rotation.y = frac + j * 0.12;
            a.body.visible = (i + j) % 5 !== 0;
            arrowList[j].group.position.lerpVectors(arrowList[j].start, arrowList[j].end, frac);
            arrowList[j].age = frac;
            arrowList[j].group.visible = (i + j) % 7 !== 0;
        }
        atlas.render(list, camera, null, i % 11 === 0);
        const changed = list.map((a, k) => atlas.changed(a, signatures[k]));
        ra.render(arrowList, camera, () => frac, null);
        if (i % 3 === 0)
            stuck.attach(
                new T.Vector3(1, 0.5, i * 0.1),
                new T.Euler(0, frac, 1),
                i % 5 === 0,
                i % 7 === 0,
            );
        stuck.advance(0.04);
        if (i === 35) stuck.clear();
        stuck.submit();
        results.push([sceneSnapshot(scene), ...changed, ...signatures.map((s) => digest([...s]))]);
    }
    return results;
}
// Captured before the ownership changes using the original factory implementations.
test('six archer outfits and projectile batches preserve 50 ordered poses, instance/trail lanes and visibility transitions', () => {
    const frames = sampleVisuals();
    assert.equal(frames.length, 50);
    assert.equal(
        digest(frames),
        'ee3845722256dcaa012fdd604a0d981b98f81a4ed2d6b61150cb88b19a6189b3',
    );
});
