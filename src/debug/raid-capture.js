class RaidSnapshotReader {
    #ports;
    constructor({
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
        this.#ports = {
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
        };
    }
    read() {
        const {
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
        } = this.#ports;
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
    }
}

export class RaidCapture {
    #ports;
    #reader;
    constructor(options) {
        this.#ports = options;
        this.#reader = new RaidSnapshotReader(options);
    }
    #draw() {
        const { stats, renderFlyingArrows, camera, raidWorldPresentation, clock } = this.#ports;
        stats.begin();
        renderFlyingArrows(camera);
        raidWorldPresentation.draw(camera, clock.simTimeMs);
        stats.end();
    }
    snapshot() {
        return this.#reader.read();
    }
    checkpoint() {
        const { makeCheckpoint } = this.#ports;
        return makeCheckpoint();
    }
    restore(data) {
        const { loadCheckpoint } = this.#ports;
        loadCheckpoint(data);
        this.#draw();
        return this.snapshot();
    }
    join(id, profile = this.#ports.launchProfile, x = 4, z = 12) {
        const { joinPlayer } = this.#ports;
        joinPlayer(id, profile, x, z);
        this.#draw();
        return this.snapshot();
    }
    hitPlayer(id, damage) {
        const { players, hitUnit, boss } = this.#ports;
        const body = players.get(id);
        if (!body || !Number.isFinite(damage) || damage <= 0) throw Error('invalid hit fixture');
        hitUnit(body, damage, boss.root.position, 0, 0);
        this.#draw();
        return this.snapshot();
    }
    stepCommands(n, commands = []) {
        const { advanceRaidTick } = this.#ports;
        if (!Number.isInteger(n) || n < 1 || n > 1800) throw RangeError('invalid tick count');
        const packet = commands.map(({ playerId, payload }) => ({
            playerId,
            payload: Uint8Array.from(payload),
        }));
        advanceRaidTick(packet);
        for (let i = 1; i < n; i++) advanceRaidTick([]);
        this.#draw();
        return this.snapshot();
    }
    step(n, input = [128, 128, 0]) {
        const { advanceSimulation } = this.#ports;
        if (!Number.isInteger(n) || n < 0 || n > 1800) throw RangeError('invalid tick count');
        const packet = Uint8Array.from(input);
        for (let i = 0; i < n; i++) advanceSimulation(packet);
        this.#draw();
        return this.snapshot();
    }
    install() {
        window.__soulmoriCapture = Object.fromEntries(
            ['snapshot', 'checkpoint', 'restore', 'join', 'hitPlayer', 'stepCommands', 'step'].map(
                (name) => [name, this[name].bind(this)],
            ),
        );
        this.#draw();
    }
}

export function installRaidCapture(options) {
    new RaidCapture(options).install();
}
