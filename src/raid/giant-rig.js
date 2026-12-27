import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { createGiantGait } from './giant-gait.js';

// The checkpoint rig is built for every tier. Only the storm giant uses it
// for display, and the caller restores the simulation transforms after drawing.

const goldTrim = 0xf59e0b;
const skyRune = 0x38bdf8;

export class GiantRig {
    #boss;
    #form;
    #pose = {};
    #gait;
    constructor(THREE, boss, bossPresentation, form) {
        const marbleDark = form === 'storm' ? 0x312e81 : 0x334155;
        const marbleLight = form === 'storm' ? 0x818cf8 : 0x64748b;

        GiantRig.#buildGiantLegs(THREE, boss, bossPresentation, marbleDark, marbleLight);
        const chestMain = GiantRig.#buildGiantTorso(
            boss,
            bossPresentation,
            marbleDark,
            marbleLight,
            form,
        );
        const lKnuckle = GiantRig.#buildGiantArms(boss, bossPresentation, marbleDark, marbleLight);
        const probes = {
            body: boss.torso,
            head: boss.head,
            armL: lKnuckle,
            armR: boss.drillBit.children.at(-1),
            legL: boss.leftLeg.children.at(-1),
            legR: boss.rightLeg.children.at(-1),
        };

        this.chestMain = chestMain;
        this.probes = probes;
        this.#boss = boss;
        this.#form = form;
        this.#gait = form === 'storm' ? createGiantGait(boss) : null;
        this.animate = this.animate.bind(this);
    }

    static #ease(value) {
        const t = Math.max(0, Math.min(1, value));
        return t * t * (3 - 2 * t);
    }
    // The long drill travels farther than the wrist. A constant-speed middle
    // section keeps the tip readable between short acceleration and braking ramps.
    static #swing(value) {
        const t = Math.max(0, Math.min(1, value));
        const ramp = 0.14;
        if (t < ramp) return (t * t) / (2 * ramp * (1 - ramp));
        if (t > 1 - ramp) return 1 - (1 - t) ** 2 / (2 * ramp * (1 - ramp));
        return (t - ramp / 2) / (1 - ramp);
    }
    static #buildGiantLegs(THREE, boss, bossPresentation, marbleDark, marbleLight) {
        function buildColossusLeg(xOffset) {
            const leg = new THREE.Group();
            leg.position.set(xOffset, 2.2, 0);
            const thigh = bossPresentation.makePart(1.35, 1.4, 1.35, marbleDark);
            thigh.position.y = -0.5;
            const knee = bossPresentation.makePart(1.45, 0.5, 1.45, goldTrim);
            knee.position.y = -1.2;
            const boot = bossPresentation.makePart(1.65, 1.1, 2.0, marbleLight);
            boot.position.set(0, -1.75, 0.2);
            const shin = bossPresentation.makePart(1.04, 1.24, 1.04, marbleDark);
            shin.position.y = -1.45;
            leg.add(thigh, shin, knee, boot);
            return leg;
        }
        boss.leftLeg = buildColossusLeg(-1.35);
        boss.rightLeg = buildColossusLeg(1.35);
        boss.root.add(boss.leftLeg, boss.rightLeg);
    }
    static #buildGiantArmor(boss, bossPresentation, marbleLight, goldTrim) {
        const armorSpecs = [
            { w: 1.6, h: 1.5, d: 0.7, x: -0.95, y: 0.15, z: 1.35, c: marbleLight },
            { w: 1.6, h: 1.5, d: 0.7, x: 0.95, y: 0.15, z: 1.35, c: marbleLight },
            { w: 1.8, h: 1.5, d: 2.8, x: -2.4, y: 1.1, z: 0, c: goldTrim },
            { w: 1.8, h: 1.5, d: 2.8, x: 2.4, y: 1.1, z: 0, c: goldTrim },
            { w: 2.8, h: 1.2, d: 0.8, x: 0, y: 0.3, z: -1.4, c: marbleLight },
        ];
        armorSpecs.forEach((s) => {
            const plate = bossPresentation.makePart(s.w, s.h, s.d, s.c);
            plate.position.set(s.x, s.y, s.z);
            boss.torso.add(plate);
            boss.armorChunks.push(plate);
        });
    }
    static #buildGiantTorso(boss, bossPresentation, marbleDark, marbleLight, form) {
        boss.torso.position.y = 3.6;
        const chestMain = bossPresentation.makePart(3.8, 2.8, 2.6, marbleDark);
        const runeBand = bossPresentation.makePart(3.9, 0.35, 2.7, skyRune, {
            emissive: 0x0284c7,
            emissiveIntensity: 1.2,
        });
        runeBand.position.y = 0.4;

        boss.coreMesh = bossPresentation.makePart(1.35, 1.35, 1.35, 0x38bdf8, {
            emissive: 0x0284c7,
            emissiveIntensity: 1.8,
        });
        boss.coreMesh.position.set(0, 0.1, 0.95);

        GiantRig.#buildGiantArmor(boss, bossPresentation, marbleLight, goldTrim);
        for (let i = -1; i <= 1; i++) {
            const spike = bossPresentation.makePart(0.7, 1.8, 0.7, 0x7dd3fc, {
                emissive: 0x0284c7,
                emissiveIntensity: 0.7,
            });
            spike.position.set(i * 1.1, 1.7, -0.8);
            spike.rotation.x = -0.35;
            boss.torso.add(spike);
        }

        boss.head.position.set(0, 2.0, 0.35);
        if (form === 'storm') {
            // A little lantern face recessed in the storm armour.
            const helm = bossPresentation.makePart(2.6, 2.03, 2.12, marbleLight);
            const crown = bossPresentation.makePart(2.68, 0.26, 2.2, goldTrim);
            crown.position.y = 0.93;
            const visor = bossPresentation.makePart(2.4, 1.56, 0.35, 0x171731);
            visor.position.z = 1;
            boss.head.rotation.x = -0.23;
            boss.head.position.y = 2.25;
            boss.head.add(helm, crown, visor);
            const glow = { emissive: 0x53daff, emissiveIntensity: 1.2 };
            for (const side of [-1, 1]) {
                const eye = bossPresentation.makePart(0.26, 0.27, 0.1, 0xa7efff, glow);
                eye.position.set(side * 0.61, 0.14, 1.2);
                boss.head.add(eye);
            }
            const mouth = bossPresentation.makePart(0.57, 0.22, 0.14, 0x93e6ff, glow);
            mouth.position.set(0, -0.29, 1.23);
            boss.head.add(mouth);
        }
        boss.torso.add(chestMain, runeBand, boss.coreMesh, boss.head);

        boss.rightArmPivot.position.set(-2.7, 0.8, 0.2);
        return chestMain;
    }
    static #buildGiantArms(boss, bossPresentation, marbleDark, marbleLight) {
        const rUpperArm = bossPresentation.makePart(1.3, 1.6, 1.3, marbleDark);
        rUpperArm.position.y = -0.7;
        const pillarCollar = bossPresentation.makePart(1.8, 0.7, 1.8, goldTrim);
        pillarCollar.position.y = -1.6;
        boss.drillBit.position.y = -2.0;
        [
            { w: 1.65, h: 0.75, y: -0.35, c: 0x64748b },
            { w: 1.35, h: 0.75, y: -1.05, c: 0x94a3b8 },
            { w: 1.0, h: 0.75, y: -1.75, c: 0x64748b },
            { w: 0.65, h: 0.75, y: -2.45, c: 0xcbd5e1 },
            { w: 0.32, h: 0.7, y: -3.1, c: 0xfbbf24 },
        ].forEach((t, idx) => {
            const seg = bossPresentation.makePart(t.w, t.h, t.w, t.c, {
                metalness: 0.4,
                roughness: 0.35,
            });
            seg.position.y = t.y;
            seg.rotation.y = idx * 0.4;
            boss.drillBit.add(seg);
        });
        boss.rightArmPivot.add(rUpperArm, pillarCollar, boss.drillBit);
        boss.rightArmPivot.rotation.x = -0.35;
        boss.rightArmPivot.rotation.z = -0.15;

        boss.leftArmPivot.position.set(2.7, 0.8, 0.2);
        const lUpperArm = bossPresentation.makePart(1.25, 1.6, 1.25, marbleDark);
        lUpperArm.position.y = -0.7;
        const lFist = bossPresentation.makePart(1.65, 1.65, 1.65, marbleLight);
        lFist.position.y = -2.1;
        const lKnuckle = bossPresentation.makePart(1.75, 0.45, 0.5, goldTrim);
        lKnuckle.position.set(0, -2.3, 0.7);
        boss.leftArmPivot.add(lUpperArm, lFist, lKnuckle);
        boss.leftArmPivot.rotation.z = 0.22;

        boss.torso.add(boss.rightArmPivot, boss.leftArmPivot);
        boss.root.add(boss.torso);

        return lKnuckle;
    }
    #deriveStormContact(pose, kind, t, wind, active, weight, awake, windupMs, activeMs) {
        const slam = kind === 'SLAM';
        const apex = 0.51;
        const lead = windupMs * (1 - apex);
        const elapsed = wind ? (t - apex) * windupMs : lead + (active ? t : 1) * activeMs;
        const stroke = slam ? GiantRig.#swing(elapsed / (lead + 0.38 * activeMs)) : 0;
        const lift = slam ? (wind ? GiantRig.#swing(t / apex) : 1) * (1 - stroke) * awake : 0;
        const contact = stroke * (wind ? awake : weight);
        pose.lift = lift;
        pose.contact = contact;
    }
    #poseGiantTorso(
        boss,
        { breath, contact, crouch, slump, lift, flight, cast, release, walk, deadAmount },
    ) {
        boss.torso.position.set(
            0,
            3.6 + 0.075 * breath - 0.42 * contact - 0.55 * crouch - 1.45 * slump,
            0.48 * contact,
        );
        boss.torso.rotation.set(
            0.27 * contact -
                0.11 * lift +
                0.17 * crouch -
                0.1 * flight +
                cast * (0.32 * release - 0.16) +
                0.91 * slump,
            0.15 * lift - 0.2 * cast * (1 - release),
            0.045 * walk - 0.045 * lift - 0.03 * deadAmount,
        );
    }
    #poseGiantLimbs(
        boss,
        { walk, lift, cast, contact, flight, crouch, wave, slump, sweep, release, leap, seconds },
    ) {
        boss.rightArmPivot.rotation.set(
            -0.74 -
                0.14 * walk -
                1.05 * lift -
                0.12 * cast -
                0.25 * contact -
                0.6 * flight -
                0.12 * crouch -
                0.46 * wave -
                0.82 * slump,
            0,
            -0.26 - 1.27 * sweep - 0.95 * wave + 0.65 * contact - 0.3 * crouch - 0.75 * slump,
        );
        boss.leftArmPivot.rotation.set(
            -0.13 +
                0.29 * walk -
                0.65 * lift +
                0.44 * contact -
                cast * (2.13 - 1.03 * release) -
                flight -
                0.55 * wave -
                0.78 * slump,
            0,
            0.22 +
                1.27 * sweep +
                1.04 * wave +
                0.29 * cast +
                0.44 * leap +
                0.45 * contact +
                0.61 * slump,
        );
        boss.drillBit.rotation.y = 7 * seconds + 2.6 * lift + 1.2 * wave;
    }
    animate({
        seconds = 0,
        kind,
        phase,
        t = 0,
        windupMs = 310,
        activeMs = 90,
        stride = 0,
        down = false,
        dead = false,
        phase2 = false,
        downAmount = Number(down),
        deadAmount = Number(dead),
        phase2Amount = Number(phase2),
    } = {}) {
        if (this.#form !== 'storm') return;
        const boss = this.#boss;
        const pose = this.#pose;
        const wind = phase === 'WINDUP',
            active = phase === 'ACTIVE',
            recovering = phase === 'RECOVER';
        const alive = 1 - deadAmount;
        const awake = alive * (1 - downAmount);
        const slump = deadAmount + alive * downAmount * 0.68;
        const weight =
            (wind ? GiantRig.#ease(t) : active ? 1 : recovering ? 1 - GiantRig.#ease(t) : 0) *
            awake;
        const walk = stride * (awake - weight);
        const breath = fixedMath.sin(seconds * 2.8) * (1 + 0.2 * phase2Amount) * (awake - weight);

        // The shortest slam only has 27 ms between activation and impact.
        // Start the downswing during the warning and plant the drill at 38%.
        this.#deriveStormContact(pose, kind, t, wind, active, weight, awake, windupMs, activeMs);
        const sweep = kind === 'SWEEP' ? weight : 0;
        const wave = kind === 'SPIN' ? weight : 0;
        const cast = kind === 'BOLT' ? weight : 0;
        const release = wind ? 0 : active ? GiantRig.#ease(t / 0.56) : 1;
        const leap = kind === 'LEAP' ? weight : 0;
        const flight = active ? leap * (4 * t * (1 - t)) ** 2 : 0;
        const crouch = leap - flight;

        pose.breath = breath;
        pose.crouch = crouch;
        pose.slump = slump;
        pose.flight = flight;
        pose.cast = cast;
        pose.release = release;
        pose.walk = walk;
        pose.deadAmount = deadAmount;
        pose.wave = wave;
        pose.sweep = sweep;
        pose.leap = leap;
        pose.seconds = seconds;
        this.#poseGiantTorso(boss, pose);
        this.#poseGiantLimbs(boss, pose);
        this.#gait(pose);
    }
}

