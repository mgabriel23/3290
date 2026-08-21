/**
 * MeteorEnemy.js
 * Meteor — a fast, tanky falling rock and the barrier's own dedicated
 * hazard, distinct from every other enemy type in one structural way: it is
 * never placed in `Config.waves.levels`/`Config.missionWaves.levels` at all.
 * Every other type is scheduled group-by-group through WaveManager's normal
 * roster (`_spawnNext`/`_groupForIdx`); Meteor instead rains down on its own
 * independent timer WaveManager ticks alongside that roster (see
 * `_spawnMeteor`/`_rollMeteorSpawnInterval` and the ambient-spawn block in
 * `update()`) — the same "every level, occasionally, regardless of whatever
 * the scheduled composition is doing" hazard on every level rather than a
 * scripted beat on some of them. That timer only runs while the roster is
 * still spawning (`!this._allSpawned`), same as every other spawn path, so a
 * level can still actually finish — see that call site's own comment for why
 * this matters.
 *
 * Spawns at a random x above the top edge (no lateral drift — a straight,
 * fast, constant-speed fall reads as "meteor" more than a wandering path
 * would) and falls until it reaches the barrier's arc, dealing a heavy
 * one-shot `barrierDamage` hit and destroying itself on contact — the same
 * one-shot-impact contract Diver/Weaver already use (DrifterEnemy.js),
 * rather than Bouncer's repeated bounce-and-persist. Unlike Bouncer/Tetra it
 * exposes no `contactDamage` getter, so `WaveManager.checkPlayerHit` never
 * tests it against the player directly — this is purely a shield hazard, not
 * a player-damage source, matching the ask that spawned it: an obstacle FOR
 * the barrier.
 *
 * Deliberately the tankiest thing a fresh, level-1 player can meet — see
 * Config.enemy.meteor's own EffortScore doc — so actually killing one in
 * time is a real commitment, not a given, which is what makes its barrier
 * hit feel earned rather than cheap when it lands.
 *
 * Rendered individually (like Bouncer/Reflector — its geometry varies per
 * instance, so it isn't a candidate for WaveManager's shared hull-pool
 * batching): a wireframe-only (no fill) jagged rock silhouette — the same
 * "outline + neon glow, no fills" vector-HUD language the player ship and
 * Bouncer's own hexagon already use, just in a plain near-white rather than
 * a faction color, so it reads as inert environmental debris rather than
 * another combatant. Both the vertex RADIUS and ANGLE are jittered once per
 * instance (see `_rockVertexOffsets`) — angle jitter is what keeps this
 * reading as a chunky, asteroid-like rock instead of a wobbly circle, since
 * evenly-spaced angles with only radius jitter still average out round. No
 * two meteors look identical. Remaining health is drawn as a number at its
 * center, same convention as Bouncer's own numeric HP readout.
 */
import { Config } from '../core/Config.js';
import { applyHit, tickDeathState } from './EnemyCombat.js';

/**
 * Local (unrotated) [x, y] offsets of a `sides`-gon, jittered per vertex on
 * both radius (within [jitterMin, jitterMax] × `radius`) and angle (within
 * ±`angleJitter` radians of its evenly-spaced base position) — an irregular,
 * angular rock silhouette rather than a jittered-but-still-basically-round
 * polygon. Rolled once per instance (see constructor) so every meteor reads
 * as its own rock.
 */
function _rockVertexOffsets(sides, radius, jitterMin, jitterMax, angleJitter) {
  return Array.from({ length: sides }, (_, i) => {
    const baseAngle = (i / sides) * Math.PI * 2;
    const a = baseAngle + (Math.random() - 0.5) * 2 * angleJitter;
    const r = radius * (jitterMin + Math.random() * (jitterMax - jitterMin));
    return [Math.cos(a) * r, Math.sin(a) * r];
  });
}

export class MeteorEnemy {
  /**
   * @param {number} x  spawn x, rolled by WaveManager._spawnMeteor before construction (same "caller rolls the spawn point" convention ReflectorEnemy's constructor uses)
   * @param {number} [healthBonus]  added to `cfg.health` for the current level — see WaveManager._healthBonus
   */
  constructor(x, healthBonus = 0) {
    const cfg = Config.enemy.meteor;
    this._type = 'meteor';

    this.x = x;
    this.y = -cfg.radius;
    this._angle = Math.random() * Math.PI * 2;
    this._spin = (cfg.spinSpeedMin + Math.random() * (cfg.spinSpeedMax - cfg.spinSpeedMin)) * (Math.random() < 0.5 ? -1 : 1);

    this._health = cfg.health + healthBonus;
    this._maxHealth = this._health; // ceiling for EnemyCombat's shared applyHit/heal helpers, same convention as every other enemy type
    this._hitFlash = 0;
    this._dying = false;
    this.alive = true;

    // Jagged rock hull, jittered once here (not shared module-level geometry
    // like ReflectorEnemy's REFLECTOR_CORE_PTS) — every meteor gets its own
    // irregular silhouette instead of all of them being identical stamps.
    this._localVerts = _rockVertexOffsets(cfg.sides, cfg.radius, cfg.jitterMin, cfg.jitterMax, cfg.angleJitter);
    this._hull = { points: Array.from({ length: cfg.sides }, () => [0, 0]), closed: true };
    this._hullArr = [this._hull];
  }

  get type() { return this._type; }
  get hitRadius() { return Config.enemy.meteor.radius; }

  /**
   * Register one bullet hit. Returns true if the hit was fatal.
   * @param {number} [damage]
   * @returns {boolean}
   */
  hit(damage = 1) {
    return applyHit(this, damage, Config.enemy.meteor.flashDuration);
  }

  /**
   * @param {number} dt
   * @param {(x: number) => number} barrierSurfaceY  y of the barrier's arc surface at this meteor's x
   * @param {(x: number, y: number, damage: number) => void} onBarrierHit  called once if this meteor reaches the barrier, with the impact point and damage to deal
   */
  update(dt, barrierSurfaceY, onBarrierHit) {
    if (tickDeathState(this, dt)) return;

    this._angle += this._spin * dt;
    this.y += Config.enemy.meteor.speed * dt;

    const surfaceY = barrierSurfaceY(this.x);
    if (this.y + this.hitRadius >= surfaceY) {
      onBarrierHit(this.x, this.y, Config.enemy.meteor.barrierDamage);
      this.alive = false;
    }
  }

  render(renderer) {
    const cfg = Config.enemy.meteor;
    const flash = this._hitFlash > 0;

    const pts = this._hull.points;
    const c = Math.cos(this._angle), s = Math.sin(this._angle);
    for (let i = 0; i < cfg.sides; i++) {
      const lx = this._localVerts[i][0], ly = this._localVerts[i][1];
      pts[i][0] = this.x + c * lx - s * ly;
      pts[i][1] = this.y + s * lx + c * ly;
    }
    // Wireframe only, no fill — same "outline + glow" convention as
    // BouncerEnemy's own hexagon (see class doc). The base color is already
    // near-white, so — same trick ReflectorEnemy's own near-white core
    // uses — a hit still reads clearly via the glow radius jumping from
    // `glowBlur` to the much wider `hitGlowBlur`, not a color swap.
    renderer.strokePaths(this._hullArr, {
      color:    flash ? '#ffffff' : cfg.color,
      lineWidth: cfg.lineWidth,
      glowBlur:  flash ? cfg.hitGlowBlur : cfg.glowBlur,
      glowColor: flash ? '#ffffff' : cfg.color,
    });

    if (flash) return;
    renderer.drawText(String(Math.max(0, Math.ceil(this._health))), this.x, this.y, {
      font: cfg.healthFont, color: cfg.healthColor,
    });
  }
}
