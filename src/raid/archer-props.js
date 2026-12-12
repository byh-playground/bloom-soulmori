const sleeves = { feather: 0x274ba2, sprout: 0x6db1ff, bunny: 0x243970 };
export function addArcherProps({ THREE, makePart, rig, look, isUserSoul, spiritOpts }) {
    const tunicColor = isUserSoul ? 0xa78bfa : sleeves[look];
    const bowPivot = new THREE.Group();
    bowPivot.position.set(-0.47, 0.84, 0.52);

    const bowWood = isUserSoul ? 0xfde047 : 0x995526;
    const grip = makePart(0.14, 0.46, 0.16, bowWood, spiritOpts);
    const limbTop = makePart(0.12, 0.52, 0.14, bowWood, spiritOpts);
    limbTop.position.set(0, 0.42, -0.14);
    limbTop.rotation.x = -0.48;
    const limbBot = makePart(0.12, 0.52, 0.14, bowWood, spiritOpts);
    limbBot.position.set(0, -0.42, -0.14);
    limbBot.rotation.x = 0.48;

    const bowString = makePart(0.04, 1.32, 0.04, 0xe0f2fe, {
        emissive: 0x7dd3fc,
        emissiveIntensity: 0.9,
        ...spiritOpts,
    });
    bowString.position.set(0, 0, -0.28);

    const nockedArrow = makePart(0.08, 0.08, 0.95, 0xfef08a, {
        emissive: 0xfde047,
        emissiveIntensity: 0.8,
        ...spiritOpts,
    });
    nockedArrow.position.set(0, 0, 0.15);

    bowPivot.add(grip, limbTop, limbBot, bowString, nockedArrow);

    const armL = makePart(0.24, 0.48, 0.28, tunicColor, spiritOpts);
    armL.position.set(-0.46, 0.82, 0.22);
    armL.rotation.x = -0.6;
    const armR = makePart(0.24, 0.48, 0.28, tunicColor, spiritOpts);
    armR.position.set(0.46, 0.82, 0.1);

    rig.add(armL, armR, bowPivot);
    return { armL, armR, bowPivot, bowString, nockedArrow };
}
