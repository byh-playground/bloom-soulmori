export class RaidBossProjection {
    static vector(node) {
        return node ? [node.x, node.y, node.z] : null;
    }
    static shots(volley) {
        return volley?.map(({ start, point, launch, impact, radius }) => ({
            start: RaidBossProjection.vector(start),
            point: RaidBossProjection.vector(point),
            launch,
            impact,
            radius,
        }));
    }
    static projectRaidBossView(world) {
        if (world.dungeon.dungeon.active) return null;
        const { boss, motion, telegraph } = world.encounter;
        const tick = world.clock.simTick;
        const pose = motion.get(tick);
        const action = boss.action;
        return {
            tick,
            pose: pose && {
                id: pose.id,
                kind: pose.kind,
                phase: pose.phase,
                pattern: pose.pattern,
                volley: RaidBossProjection.shots(pose.volley),
                seconds: pose.seconds,
                windupMs: pose.windupMs,
                activeMs: pose.activeMs,
                recoveryMs: pose.recoveryMs,
                t: pose.t,
                stride: pose.stride,
                down: pose.down,
                downAmount: pose.downAmount,
                dead: pose.dead,
                deadAmount: pose.deadAmount,
                phase2: pose.phase2,
                phase2Amount: pose.phase2Amount,
                armor: pose.armor,
                twin: RaidBossProjection.vector(pose.twin),
                twinYaw: pose.twinYaw,
            },
            action: action && {
                id: action.id,
                kind: action.kind,
                phase: action.phase,
                clock: action.clock,
                yaw: action.yaw,
                radius: action.radius,
                roll: action.roll,
                pattern: action.pattern,
                point: RaidBossProjection.vector(action.point),
                origin: RaidBossProjection.vector(action.origin),
                volley: RaidBossProjection.shots(action.volley),
            },
            telegraph: {
                visible: telegraph.visible,
                location: RaidBossProjection.vector(telegraph.position),
                scale: RaidBossProjection.vector(telegraph.scale),
            },
            sweep: world.readProjectedSweep(),
        };
    }
}
