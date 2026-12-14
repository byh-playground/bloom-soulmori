import { MAX_FIELD_DROPS } from './loot.js';

const COLORS = [0xc4d4d5, 0x6befac, 0x7faeff, 0xd5a5ff, 0xffbd60];

function createMarker(THREE, geometry, trim, metal, base) {
    const marker = new THREE.Group();
    marker.name = 'Field Loot Marker';
    marker.rotation.y = Math.PI / 4;
    marker.add(new THREE.Mesh(geometry, base), new THREE.Mesh(trim, metal));
    return marker;
}

class LootMarkers {
    #scene;
    #materials;
    #free;
    #visible = new Map();
    #revision;

    constructor(THREE, scene) {
        this.#scene = scene;
        const geometry = new THREE.BoxGeometry(0.55, 0.4, 0.42);
        const trim = new THREE.BoxGeometry(0.13, 0.42, 0.45);
        const metal = new THREE.MeshBasicMaterial({ color: 0xffe19b, name: 'Field Loot Trim' });
        this.#materials = COLORS.map(
            (color) => new THREE.MeshBasicMaterial({ color, name: 'Field Loot Chest' }),
        );
        this.#free = Array.from({ length: MAX_FIELD_DROPS }, () =>
            createMarker(THREE, geometry, trim, metal, this.#materials[0]),
        );
    }

    sample(draw) {
        const samples = this.#free.slice(0, this.#materials.length);
        for (const [rarity, marker] of samples.entries()) {
            marker.children[0].material = this.#materials[rarity];
            for (const mesh of marker.children) mesh.frustumCulled = false;
            this.#scene.add(marker);
        }
        try {
            return draw();
        } finally {
            for (const marker of samples) {
                marker.removeFromParent();
                for (const mesh of marker.children) mesh.frustumCulled = true;
            }
        }
    }

    draw(loot) {
        if (this.#revision === loot.revision) return;
        this.#revision = loot.revision;
        const present = new Set(loot.drops.map(({ key }) => key));
        for (const [key, marker] of this.#visible) {
            if (present.has(key)) continue;
            marker.removeFromParent();
            this.#free.push(marker);
            this.#visible.delete(key);
        }
        for (const drop of loot.drops) {
            let marker = this.#visible.get(drop.key);
            if (!marker) {
                marker = this.#free.pop();
                if (!marker) throw Error('아이템 드롭 표시 한도를 초과했습니다.');
                this.#visible.set(drop.key, marker);
                this.#scene.add(marker);
            }
            // A reused key may represent a different item after reset or rollback.
            marker.children[0].material = this.#materials[drop.rarity];
            marker.position.set(drop.x, 0.67, drop.z);
        }
    }
}

export function createLootMarkers(THREE, scene, preload) {
    const markers = preload.register('field-loot-markers', new LootMarkers(THREE, scene), {
        sample: (resource, draw) => resource.sample(draw),
    });
    return (loot) => markers.draw(loot);
}
