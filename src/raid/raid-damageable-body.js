import { deterministicMath as fixedMath } from '../vendor/gamekit/deterministic.js';
import { DUNGEON, time } from './simulation/rules.js';

// A raid archer is a damageable physical body: life transitions and impacts
// operate on the same authoritative own fields used by checkpoint serialization.
export class RaidDamageableBody {
    setPlanar(x, z) {
        this.root.position.x = x;
        this.root.position.z = z;
    }
    translatePlanar(x, z) {
        this.root.position.x += x;
        this.root.position.z += z;
    }
    confine(edge, clamp) {
        const p = this.root.position;
        this.setPlanar(clamp(p.x, -edge, edge), clamp(p.z, -edge, edge));
    }
    heal(amount) {
        this.hp = Math.min(this.maxHp, this.hp + amount);
    }

    retire() {
        this.hp = 0;
    }
    updateDeathPose() {
        if (!this.deathOrigin || !this.root.visible) return;
        this.deathClock = time.advance(this.deathClock);
        if (time.done(this.deathClock)) this.root.visible = false;
    }
    prepareDeath() {
        const deathPos = this.root.position.clone();
        deathPos.y = 0;
        this.emergence = 0;
        this.emergenceKind = null;
        return deathPos;
    }
    losePlayerLife(deathPos, tick) {
        const hasRevive = this.participant.loseLife();
        this.reviveRemaining = hasRevive ? time.start(DUNGEON.reviveMs) : 0;
        this.deathClock = time.start(DUNGEON.reviveMs);
        this.deathOrigin = deathPos;
        this.deathTick = tick;
        return hasRevive;
    }
    collapseAfterFall(deathPos) {
        this.root.position.copy(deathPos);
        this.rig.position.set(0, 0, 0);
        this.rig.scale.setScalar(1);
        this.rig.rotation.set(0, 0, 0);
        this.dashRemaining = 0;
        this.airborne = false;
        this.vel.set(0, 0, 0);
    }
    expireSoul() {
        this.soulRemaining = 0;
    }
    hideSoulBody() {
        this.root.visible = false;
        this.airborne = false;
        this.airVel = 0;
        this.vel.set(0, 0, 0);
    }
    receiveDamage(raw) {
        const absorbed = this.isUserSoul ? 0 : Math.min(this.shieldHp, raw);
        if (!this.isUserSoul) this.shieldHp -= absorbed;
        const dealt = raw - absorbed;
        this.hp = Math.max(0, this.hp - dealt);
        return dealt;
    }
    impactDirection(toward, origin, tangent) {
        const dir = toward(origin, this.root.position);
        if (dir.lengthSq() < 0.001)
            dir.set(fixedMath.cos(this.id * 2.4), 0, fixedMath.sin(this.id * 2.4));
        dir.normalize();
        const tx = -dir.z,
            tz = dir.x;
        dir.x += tx * tangent;
        dir.z += tz * tangent;
        dir.normalize();
        this.root.rotation.y = fixedMath.atan2(dir.x, dir.z);
        return dir;
    }
    knockback(combat, dir, force, lift) {
        this.impactProtection = time.start(combat.impact.protectionMs);
        this.landing = 0;
        this.emergence = 0;
        this.rig.scale.setScalar(1);
        this.root.position.y = Math.max(0.15, this.root.position.y);
        this.vel.copy(dir).multiplyScalar(force);
        this.airborne = true;
        this.airVel = lift;
        this.airTime = 0;
    }
    reviveBody(rescued) {
        if (this.hp > 0 || !this.participant.revive()) return false;
        if (rescued) this.root.position.copy(this.deathOrigin);
        else this.root.position.set(0, 0, 14.5);
        this.hp = this.maxHp;
        this.shieldHp = this.participant.profile.shield;
        this.root.visible = true;
        this.deathOrigin = null;
        return true;
    }
    protectImpact(ms) {
        this.impactProtection = time.start(ms);
    }
}
