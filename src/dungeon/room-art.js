import { ROOM_EDGE, SIDES } from './simulation/route.js';

export class DungeonRoomArt {
    #doors;
    static buildTiledFloor(THREE, world, makeBox) {
        const palette = [0x5f7668, 0x6d7a67, 0x54695e, 0x637365];
        const floor = makeBox(ROOM_EDGE * 2, 0.26, ROOM_EDGE * 2, 0x52685d, { castShadow: false });
        floor.position.y = 0.08;
        world.add(floor);
        const slabGeom = new THREE.BoxGeometry(3.54, 0.09, 3.54);
        const tiles = new THREE.InstancedMesh(
            slabGeom,
            new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94 }),
            100,
        );
        const transform = new THREE.Matrix4(),
            color = new THREE.Color();
        let count = 0;
        for (let z = 0; z < 10; z++)
            for (let x = 0; x < 10; x++) {
                transform.makeTranslation(-16.2 + x * 3.6, 0.233, -16.2 + z * 3.6);
                tiles.setMatrixAt(count, transform);
                tiles.setColorAt(count++, color.setHex(palette[(x * 31 + z * 37 + x * z) % 4]));
            }
        tiles.receiveShadow = true;
        world.add(tiles);
    }

    static buildDoors(THREE, world, makeBox) {
        const doors = [];
        function box(parent, x, y, z, a, b, c, shade, options) {
            const mesh = makeBox(a, b, c, shade, options);
            mesh.position.set(x, y, z);
            parent.add(mesh);
            return mesh;
        }
        for (const [x, z] of SIDES) {
            const side = new THREE.Group();
            side.position.set(x * ROOM_EDGE, 0, z * ROOM_EDGE);
            side.rotation.y = Math.atan2(x, z);
            world.add(side);
            for (const sign of [-1, 1]) {
                box(side, sign * 10.32, 0.64, 0, 15.3, 1.2, 0.83, 0x586c64);
                box(side, sign * 10.32, 1.29, 0, 15.3, 0.22, 1.0, 0x8b9781);
                for (let i = 0; i < 4; i++)
                    box(side, sign * (5.4 + i * 3.4), 1.37, 0, 0.93, 0.39, 1.06, 0x718572);
            }
            for (const sign of [-1, 1]) {
                box(side, sign * 2.56, 1.95, 0, 1.05, 3.8, 1.06, 0x6b8072);
                box(side, sign * 2.5, 3.6, 0, 1.23, 0.38, 1.15, 0x91a18a);
            }
            box(side, 0, 3.8, 0, 5.45, 0.68, 1, 0x758a7a);
            const slab = box(side, 0, 1.76, 0, 4.05, 3.1, 0.43, 0x40544c);
            const threshold = box(side, 0, 0.28, -0.23, 4.1, 0.27, 1.53, 0x647969, {
                castShadow: false,
            });
            const rune = box(side, 0, 3.86, 0.62, 0.59, 0.48, 0.16, 0x9ca588, {
                emissive: 0x9ca588,
                emissiveIntensity: 0.25,
                castShadow: false,
            });
            const marker = box(side, 0, 0.298, -1.17, 1.2, 0.026, 0.72, 0xb1dbc0, {
                emissive: 0x87b898,
                emissiveIntensity: 0.7,
                castShadow: false,
            });
            doors.push({ slab, threshold, rune, marker });
        }

        return doors;
    }

    static createDungeonRoomArt(THREE, scene, makeBox) {
        const world = new THREE.Group();
        world.name = 'Dungeon Expedition';
        scene.add(world);
        DungeonRoomArt.buildTiledFloor(THREE, world, makeBox);
        const doors = DungeonRoomArt.buildDoors(THREE, world, makeBox);
        return { world, doors };
    }
    constructor(THREE, scene, makeBox) {
        const { world, doors } = DungeonRoomArt.createDungeonRoomArt(THREE, scene, makeBox);
        this.world = world;
        this.#doors = doors;
    }
    updateDoors(entry, remaining) {
        for (const [side, d] of this.#doors.entries()) {
            const open = side !== entry && remaining === 0;
            d.slab.visible = !open;
            d.marker.visible = open;
            d.threshold.material.color.setHex(open ? 0x92c5a4 : 0x647969);
            d.rune.material.emissiveIntensity = open ? 1.4 : 0.25;
        }
    }
}
