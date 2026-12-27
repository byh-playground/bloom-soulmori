import { TRAP_TILE_SIZE, TRAP_TILE_COUNT, TrapPattern } from './simulation/trap-floor.js';

const TELL = 0xffb755;
const LIVE = 0xff5340;

export class TrapFloorArt {
    #resources;
    #tiles = null;
    #live = false;
    static createTrapFloorArt(THREE, world) {
        const geometry = new THREE.PlaneGeometry(TRAP_TILE_SIZE, TRAP_TILE_SIZE);
        geometry.rotateX(-Math.PI / 2);
        const material = new THREE.MeshBasicMaterial({
            color: TELL,
            transparent: true,
            depthWrite: false,
            opacity: 0.42,
            toneMapped: false,
        });
        const stripes = new THREE.InstancedMesh(geometry, material, TRAP_TILE_COUNT);
        const pose = new THREE.Matrix4();
        stripes.name = 'Dungeon trap tiles';
        stripes.frustumCulled = false;
        stripes.visible = false;
        world.add(stripes);
        return { stripes, material, pose };
    }
    constructor(THREE, world) {
        this.#resources = TrapFloorArt.createTrapFloorArt(THREE, world);
    }
    draw(frame) {
        const { stripes, material, pose } = this.#resources;
        stripes.visible = Boolean(frame);
        if (!frame) {
            this.#tiles = null;
            return;
        }
        if (this.#tiles !== frame.tiles) {
            this.#tiles = frame.tiles;
            stripes.count = frame.tiles.length;
            for (const [i, index] of frame.tiles.entries()) {
                const { x, z } = TrapPattern.trapTileCenter(index);
                stripes.setMatrixAt(i, pose.makeTranslation(x, 0.291, z));
            }
            stripes.instanceMatrix.needsUpdate = true;
        }
        if (this.#live !== frame.live) {
            this.#live = frame.live;
            material.color.setHex(this.#live ? LIVE : TELL);
            material.opacity = this.#live ? 0.68 : 0.42;
        }
    }
}
