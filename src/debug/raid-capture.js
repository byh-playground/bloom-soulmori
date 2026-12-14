function createRaidSnapshot({
    clock,
    raid,
    boss,
    dungeon,
    fieldLoot,
    readPlayer,
    units,
    players,
    artControls,
    artPost,
}) {
    return () => {
        const player = readPlayer();
        return {
            tick: clock.simTick,
            status: raid.status,
            bossHp: boss.hp,
            dungeon: dungeon && {
                depth: dungeon.depth,
                active: dungeon.active,
                entry: dungeon.entry,
                remaining: dungeon.remaining,
                activeMobs: dungeon.activeMobs,
                reserves: dungeon.reserves,
                fieldDrops: fieldLoot.drops.length,
                roster: dungeon.roster,
            },
            playerHp: player.hp,
            position: player.root.position.toArray(),
            souls: units.filter((u) => u.isUserSoul).length,
            participants: [...players].map(([id, body]) => ({
                id,
                unitId: body.id,
                phase: body.participant.phase,
                revives: body.participant.revivesRemaining,
                hp: body.hp,
                maxHp: body.maxHp,
                power: body.participant.profile.power,
                dashing: body.dashRemaining > 0,
                position: body.root.position.toArray(),
                ownedSouls: units
                    .filter((u) => u.isUserSoul && u.ownerId === body.id)
                    .map((u) => u.id),
            })),
            post: artControls.enabled,
            aa: artPost.aaLabel,
        };
    };
}

export function installRaidCapture(options) {
    const {
        stats,
        renderFlyingArrows,
        camera,
        raidWorldPresentation,
        clock,
        makeCheckpoint,
        loadCheckpoint,
        joinPlayer,
        launchProfile,
        players,
        hitUnit,
        boss,
        advanceRaidTick,
        advanceSimulation,
    } = options;
    const snapshot = createRaidSnapshot(options);
    const draw = () => {
        stats.begin();
        renderFlyingArrows(camera);
        raidWorldPresentation.draw(camera, clock.simTimeMs);
        stats.end();
    };
    window.__soulmoriCapture = {
        snapshot,
        checkpoint: makeCheckpoint,
        restore(data) {
            loadCheckpoint(data);
            draw();
            return snapshot();
        },
        join(id, profile = launchProfile, x = 4, z = 12) {
            joinPlayer(id, profile, x, z);
            draw();
            return snapshot();
        },
        hitPlayer(id, damage) {
            const body = players.get(id);
            if (!body || !Number.isFinite(damage) || damage <= 0)
                throw Error('invalid hit fixture');
            hitUnit(body, damage, boss.root.position, 0, 0);
            draw();
            return snapshot();
        },
        stepCommands(n, commands = []) {
            if (!Number.isInteger(n) || n < 1 || n > 1800) throw RangeError('invalid tick count');
            const packet = commands.map(({ playerId, payload }) => ({
                playerId,
                payload: Uint8Array.from(payload),
            }));
            advanceRaidTick(packet);
            for (let i = 1; i < n; i++) advanceRaidTick([]);
            draw();
            return snapshot();
        },
        step(n, input = [128, 128, 0]) {
            if (!Number.isInteger(n) || n < 0 || n > 1800) throw RangeError('invalid tick count');
            const packet = Uint8Array.from(input);
            for (let i = 0; i < n; i++) advanceSimulation(packet);
            draw();
            return snapshot();
        },
    };
    draw();
}
