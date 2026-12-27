import { TRAP_TILE_SIZE, TRAP_TILE_COUNT, TrapPattern } from './simulation/trap-floor.js';

const TELL = 0xffb755;
const LIVE = 0xff5340;

export function createTrapFloorArt(THREE, world) {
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
    let tiles = null;
    let live = false;
    return (frame) => {
        stripes.visible = Boolean(frame);
        if (!frame) {
            tiles = null;
            return;
        }
        if (tiles !== frame.tiles) {
            tiles = frame.tiles;
            stripes.count = frame.tiles.length;
            for (const [i, index] of frame.tiles.entries()) {
                const { x, z } = TrapPattern.trapTileCenter(index);
                stripes.setMatrixAt(i, pose.makeTranslation(x, 0.291, z));
            }
            stripes.instanceMatrix.needsUpdate = true;
        }
        if (live !== frame.live) {
            live = frame.live;
            material.color.setHex(live ? LIVE : TELL);
            material.opacity = live ? 0.68 : 0.42;
        }
    };
}
