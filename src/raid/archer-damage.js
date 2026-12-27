import { RaidCommandBatch } from './simulation/participant.js';
import { RaidLoadout } from '../progression/model.js';
import { RaidNumbers } from '../ui/numbers.js';

export class ArcherDamage {
    #context;
    #dodge;
    constructor(context) {
        this.#context = context;
        this.#dodge = new DodgeFeedback(context);
    }
    #losePlayerLife(u, direction, deathPos) {
        const context = this.#context;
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
        const hasRevive = u.losePlayerLife(deathPos, readTick());
        deathFx.fall(u, direction, units, soulWisps);
        u.collapseAfterFall(deathPos);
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

    #loseSoul(u, deathPos) {
        const { readPlayer, spawnSoulBurst, cue, spawnSoulWisp } = this.#context;
        const player = readPlayer();
        u.expireSoul();
        spawnSoulBurst(deathPos, u.ownerId === player.id ? '영혼 흩어짐' : null);
        if (u.ownerId === player.id) cue('soulLost');
        spawnSoulWisp(u);
        u.hideSoulBody();
    }
    #applyKnockback(u, dir, force, lift) {
        const { combat, flashMesh } = this.#context;
        u.knockback(combat, dir, force, lift);
        flashMesh(u.body, 0.11);
        flashMesh(u.head, 0.1);
    }
    killArcher(u, direction) {
        const deathPos = u.prepareDeath();
        if (u.isPlayer) this.#losePlayerLife(u, direction, deathPos);
        else this.#loseSoul(u, deathPos);
    }
    // Presentation only. A sustained sweep can intersect a single roll on several ticks.
    hitUnit(u, damage, origin, force, lift, tangent = 0) {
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
        } = this.#context;
        if (
            raid.status !== 'playing' ||
            damage <= 0 ||
            u.hp <= 0 ||
            isSoulEmerging(u) ||
            u.impactProtection > 0
        )
            return false;
        if (u.dashRemaining > 0) {
            this.#dodge.showDodgedHit(u);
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
        const dealt = u.receiveDamage(raw);
        const dir = u.impactDirection(toward, origin, tangent);
        if (u.hp <= 0) {
            this.killArcher(u, dir);
            return true;
        }
        this.#applyKnockback(u, dir, force, lift);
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
}

class DodgeFeedback {
    #ports;
    #lastDodgeCast = -1;
    constructor({ readPlayer, preview, isRestoring, isReplaying, boss, cue, spawnComicText }) {
        this.#ports = { readPlayer, preview, isRestoring, isReplaying, boss, cue, spawnComicText };
    }
    showDodgedHit(u) {
        const { readPlayer, preview, isRestoring, isReplaying, boss, cue, spawnComicText } =
            this.#ports;
        const player = readPlayer();
        if (
            u === player &&
            !preview &&
            !isRestoring() &&
            !isReplaying() &&
            boss.action &&
            this.#lastDodgeCast !== boss.action.id
        ) {
            this.#lastDodgeCast = boss.action.id;
            cue('dodge');
            spawnComicText(u.root.position, '회피!', '#e6fcff', '16px', 'dodge-pop');
        }
    }
}
