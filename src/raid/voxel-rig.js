// A detached pose tree drives one opaque instanced draw per animal.
export function createVoxelRig(THREE) {
    const root = new THREE.Group();
    const rig = new THREE.Group();
    const parts = [];
    const color = new THREE.Color();
    const temp = new THREE.Object3D();
    const transform = new THREE.Matrix4();
    function joint(parent, x, y, z) {
        const node = new THREE.Group();
        node.position.set(x, y, z);
        parent.add(node);
        return node;
    }
    function box(node, tint, x, y, z, w, h, d, rx = 0, ry = 0, rz = 0, glow = 0) {
        temp.position.set(x, y, z);
        temp.scale.set(w, h, d);
        temp.rotation.set(rx, ry, rz);
        temp.updateMatrix();
        parts.push({ node, tint: new THREE.Color(tint), local: temp.matrix.clone(), glow });
    }

    function build() {
        const material = new THREE.MeshStandardMaterial({ roughness: 0.86 });
        const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, parts.length);
        mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        mesh.castShadow = mesh.receiveShadow = true;
        mesh.frustumCulled = false;
        root.add(mesh);
        let lastHeat = -1,
            lastArmor = -1;
        function submit(armor, heat) {
            rig.updateMatrixWorld(true);
            let count = 0;
            for (let i = 0; i < parts.length; i++) {
                const { node, tint, local, glow } = parts[i];
                if (armor <= node.userData.threshold) continue;
                transform.multiplyMatrices(node.matrixWorld, local);
                mesh.setMatrixAt(count, transform);
                if (lastArmor !== armor || (glow && lastHeat !== heat)) {
                    mesh.setColorAt(count, color.copy(tint).multiplyScalar(1 + glow * heat));
                }
                count++;
            }
            mesh.count = count;
            mesh.instanceMatrix.needsUpdate = true;
            if (lastArmor !== armor || lastHeat !== heat) mesh.instanceColor.needsUpdate = true;
            lastHeat = heat;
            lastArmor = armor;
        }

        return { material, submit };
    }
    return { root, rig, joint, box, build };
}
