import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { RaidCommandBatch } from './simulation/participant.js';
import { DUNGEON, time } from './simulation/rules.js';
import { RaidLoadout } from '../progression/model.js';
import { RaidNumbers } from '../ui/numbers.js';

function losePlayerLife(context, u, direction, deathPos) {
    const {
        readPlayer,
        readTick,
        deathFx,
        units,
        soulWisps,
        isReplaying,
        screenEffects,
        triggerShake,
        spawnDebris,
        cue,
        spawnUserSoulAtPlayer,
        removeOwnedUnits,
        raid,
        players,
        finishRaid,
    } = context;
    const player = readPlayer();
    const hasRevive = u.participant.loseLife();
    u.reviveRemaining = hasRevive ? time.start(DUNGEON.reviveMs) : 0;
    u.deathClock = time.start(DUNGEON.reviveMs);
    u.deathOrigin = deathPos;
    u.deathTick = readTick();
    deathFx.fall(u, direction, units, soulWisps);
    u.root.position.copy(deathPos);
    u.rig.position.set(0, 0, 0);
    u.rig.scale.setScalar(1);
    u.rig.rotation.set(0, 0, 0);
    u.dashRemaining = 0;
    u.airborne = false;
    u.vel.set(0, 0, 0);
    if (u === player && !isReplaying()) {
        screenEffects.hurtFlash = 0.85;
        triggerShake(0.55);
    }
    spawnDebris(deathPos, 0xfde047, 12, 7);
    if (u === player) {
        cue('tumble');
        cue(hasRevive ? 'soulBorn' : 'soulReturn');
    }
    if (hasRevive) {
        spawnUserSoulAtPlayer(u, deathPos, direction);
        return;
    }
    // The main soul belongs to the fallen body. No ordinary soul
    // from this life cycle survives into spectating or rescue.
    removeOwnedUnits(u);
    if (raid.lootUntil === null && RaidCommandBatch.exhausted(players))
        finishRaid('failed', 'eliminated');
}

function loseSoul({ readPlayer, spawnSoulBurst, cue, spawnSoulWisp }, u, deathPos) {
    const player = readPlayer();
    u.soulRemaining = 0;
    spawnSoulBurst(deathPos, u.ownerId === player.id ? '영혼 흩어짐' : null);
    if (u.ownerId === player.id) cue('soulLost');
    spawnSoulWisp(u);
    u.root.visible = false;
    u.airborne = false;
    u.airVel = 0;
    u.vel.set(0, 0, 0);
}

function impactDirection(toward, origin, u, tangent) {
    const dir = toward(origin, u.root.position);
    if (dir.lengthSq() < 0.001) dir.set(fixedMath.cos(u.id * 2.4), 0, fixedMath.sin(u.id * 2.4));
    dir.normalize();
    const tx = -dir.z,
        tz = dir.x;
    dir.x += tx * tangent;
    dir.z += tz * tangent;
    dir.normalize();
    u.root.rotation.y = fixedMath.atan2(dir.x, dir.z);
    return dir;
}

function applyKnockback({ combat, flashMesh }, u, dir, force, lift) {
    u.impactProtection = time.start(combat.impact.protectionMs);
    u.landing = 0;
    u.emergence = 0;
    u.rig.scale.setScalar(1);
    u.root.position.y = Math.max(0.15, u.root.position.y);
    u.vel.copy(dir).multiplyScalar(force);
    u.airborne = true;
    u.airVel = lift;
    u.airTime = 0;
    flashMesh(u.body, 0.11);
    flashMesh(u.head, 0.1);
}

function createDodgeFeedback({
    readPlayer,
    preview,
    isRestoring,
    isReplaying,
    boss,
    cue,
    spawnComicText,
}) {
    let lastDodgeCast = -1;
    return function showDodgedHit(u) {
        const player = readPlayer();
        if (
            u === player &&
            !preview &&
            !isRestoring() &&
            !isReplaying() &&
            boss.action &&
            lastDodgeCast !== boss.action.id
        ) {
            lastDodgeCast = boss.action.id;
            cue('dodge');
            spawnComicText(u.root.position, '회피!', '#e6fcff', '16px', 'dodge-pop');
        }
    };
}

export function createArcherDamage(context) {
    const {
        raid,
        readPlayer,
        isSoulEmerging,
        preview,
        isReplaying,
        cue,
        spawnComicText,
        tierCombat,
        toward,
        screenEffects,
        triggerShake,
    } = context;
    function killArcher(u, direction) {
        const deathPos = u.root.position.clone();
        deathPos.y = 0;
        u.emergence = 0;
        u.emergenceKind = null;
        if (u.isPlayer) losePlayerLife(context, u, direction, deathPos);
        else loseSoul(context, u, deathPos);
    }

    const showDodgedHit = createDodgeFeedback(context);
    // Presentation only. A sustained sweep can intersect a single roll on several ticks.
    function hitUnit(u, damage, origin, force, lift, tangent = 0) {
        if (
            raid.status !== 'playing' ||
            damage <= 0 ||
            u.hp <= 0 ||
            isSoulEmerging(u) ||
            u.impactProtection > 0
        )
            return false;
        if (u.dashRemaining > 0) {
            showDodgedHit(u);
            return false;
        }
        const player = readPlayer();
        if (u === player) cue('hurt');
        const raw = u.isUserSoul
            ? u.hp
            : RaidLoadout.mitigatedDamage(
                  Math.round(damage * tierCombat.scale),
                  u.participant.profile.armor,
                  u.participant.profile.reduction,
              );
        const absorbed = u.isUserSoul ? 0 : Math.min(u.shieldHp, raw);
        if (!u.isUserSoul) u.shieldHp -= absorbed;
        const dealt = raw - absorbed;
        u.hp = Math.max(0, u.hp - dealt);
        const dir = impactDirection(toward, origin, u, tangent);
        if (u.hp <= 0) {
            killArcher(u, dir);
            return true;
        }
        applyKnockback(context, u, dir, force, lift);
        if (u.isPlayer) {
            if (u === player && !isReplaying()) {
                screenEffects.hurtFlash = 0.78;
                triggerShake(0.6);
            }
            spawnComicText(
                u.root.position,
                RaidNumbers.integerText(-dealt, { small: true }),
                '#fca5a5',
                '21px',
                preview || u === player ? '' : 'ally-hit-pop',
            );
        }
        return true;
    }

    return { hitUnit, killArcher };
}
