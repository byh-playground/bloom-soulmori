// A detached pose tree drives one opaque instanced draw per animal.
class VoxelBatch {
    #rig;
    #parts;
    #mesh;
    #color;
    #transform;
    #lastHeat = -1;
    #lastArmor = -1;
    constructor(THREE, rig, parts, mesh, material) {
        this.#rig = rig;
        this.#parts = parts;
        this.#color = new THREE.Color();
        this.#transform = new THREE.Matrix4();
        this.#mesh = mesh;
        this.material = material;
    }
    submit(armor, heat) {
        this.#rig.updateMatrixWorld(true);
        let count = 0;
        for (let i = 0; i < this.#parts.length; i++) {
            const { node, tint, local, glow } = this.#parts[i];
            if (armor <= node.userData.threshold) continue;
            this.#transform.multiplyMatrices(node.matrixWorld, local);
            this.#mesh.setMatrixAt(count, this.#transform);
            if (this.#lastArmor !== armor || (glow && this.#lastHeat !== heat)) {
                this.#mesh.setColorAt(
                    count,
                    this.#color.copy(tint).multiplyScalar(1 + glow * heat),
                );
            }
            count++;
        }
        this.#mesh.count = count;
        this.#mesh.instanceMatrix.needsUpdate = true;
        if (this.#lastArmor !== armor || this.#lastHeat !== heat)
            this.#mesh.instanceColor.needsUpdate = true;
        this.#lastHeat = heat;
        this.#lastArmor = armor;
    }
}
export class VoxelRig {
    #T;
    #temp;
    #parts = [];
    constructor(T) {
        this.#T = T;
        this.root = new T.Group();
        this.rig = new T.Group();
        this.#temp = new T.Object3D();
    }
    joint = (parent, x, y, z) => {
        const node = new this.#T.Group();
        node.position.set(x, y, z);
        parent.add(node);
        return node;
    };
    box = (node, tint, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0, glow = 0) => {
        const temp = this.#temp;
        temp.position.set(x, y, z);
        temp.scale.set(w, h, d);
        temp.rotation.set(rx, ry, rz);
        temp.updateMatrix();
        this.#parts.push({ node, tint: new this.#T.Color(tint), local: temp.matrix.clone(), glow });
    };
    build() {
        const THREE = this.#T,
            parts = this.#parts;
        const material = new THREE.MeshStandardMaterial({ roughness: 0.86 });
        const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, parts.length);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        this.root.add(mesh);
        return new VoxelBatch(THREE, this.rig, parts, mesh, material);
    }
}
