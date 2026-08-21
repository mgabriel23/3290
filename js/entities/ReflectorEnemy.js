/**
 * ReflectorEnemy.js
 * Reflector — a round mirror-mine and the only enemy in the roster that
 * genuinely cannot be killed. Spawns at a random x above the top edge and
 * drifts straight down at a slow, constant speed, spinning steadily; it
 * never tracks the player and never fires anything of its own, and is
 * simply removed once it sinks past the bottom edge — the same "ignore it
 * and it's gone" contract Drifter's own diagonal path already has (see
 * DrifterEnemy.js).
 *
 * `hit()` always reports "not fatal" — there is no health to deplete, so
 * WaveManager.handleBulletHit's kill branch (reward, explosion, SFX) can
 * never fire for this type. Every hit still flashes the shared white
 * hit-flash so a shot visibly registers even though nothing dies, and
 * separately calls `tryReflect()` (not `hit()`'s return value) to decide
 * whether THIS particular hit reflects `Config.enemy.reflector.reflectDamage`
 * back at the player — throttled by `reflectCooldown` so parking in its
 * column under sustained auto-fire costs a steady chip-damage tax instead of
 * detonating the player's health bar one bullet-tick at a time. Its slow
 * `fallSpeed` (not the reflect damage itself) is the real difficulty lever —
 * see Config.enemy.reflector's own doc.
 *
 * Rendered as a small faceted "cut gem" core ringed by sharp radiating
 * spikes in the game's established danger-red — a naval-mine silhouette
 * chosen specifically to read as dangerous at a glance. Two earlier passes
 * are worth knowing about if this shape changes again: a diamond-plus-
 * nested-diamond hull read as an eye, and the smooth-circle "cut gem" that
 * replaced it read as too plain/harmless — this spiked-mine shape is the fix
 * for both.
 */
import { Config } from '../core/Config.js';
import { tickDeathState } from './EnemyCombat.js';

const CFG = Config.enemy.reflector;

/** Local-space vertices of a regular `sides`-gon at `radius` — same technique as BouncerEnemy's `_hexVertexOffsets`. */
function polygonPoints(sides, radius) {
  return Array.from({ length: sides }, (_, i) => {
    const a = (i / sides) * Math.PI * 2;
    return [Math.cos(a) * radius, Math.sin(a) * radius];
  });
}

/** One spike: a thin triangle from two points on the core's rim to a point out at `tipRadius`, centered on `angle`. */
function spikeTriangle(angle, coreRadius, tipRadius, halfAngle) {
  return [
    [Math.cos(angle - halfAngle) * coreRadius, Math.sin(angle - halfAngle) * coreRadius],
    [Math.cos(angle) * tipRadius, Math.sin(angle) * tipRadius],
    [Math.cos(angle + halfAngle) * coreRadius, Math.sin(angle + halfAngle) * coreRadius],
  ];
}

export const REFLECTOR_CORE_PTS = polygonPoints(CFG.coreSides, CFG.coreRadius);
// One spike triangle's local points per index — exported so WaveManager
// could batch these across clones later the same way Drifter/Bouncer
// hulls are, if Reflector counts on screen ever grow large enough to
// justify it (see EnemyCodex/WaveManager's own individual-render doc).
export const REFLECTOR_SPIKE_PTS = Array.from({ length: CFG.spikeCount }, (_, i) =>
  spikeTriangle((i / CFG.spikeCount) * Math.PI * 2, CFG.coreRadius, CFG.spikeTipRadius, CFG.spikeHalfAngle));

export class ReflectorEnemy {
  /** @param {number} spawnX  random x it drifts straight down along */
  constructor(spawnX) {
    this._type = 'reflector';
    this._cfg  = CFG;

    this.x = spawnX;
    this.y = -CFG.entryMargin;
    this._angle = Math.random() * Math.PI * 2;
    this._spin  = CFG.spinSpeed * (Math.random() < 0.5 ? -1 : 1);

    this._hitFlash = 0;
    // Never set true — kept only so the shared tickDeathState (see below)
    // still applies its usual flash-decay shape without a bespoke copy.
    this._dying = false;
    this.alive  = true;

    this._reflectCooldown = 0;

    // Pre-allocated world-space geometry — mutated in place each render,
    // never reallocated. The core is one closed polygon; the spikes are
    // `spikeCount` separate small triangles batched into one fillStrokePaths
    // call (see render()) rather than `spikeCount` individual calls.
    this._core    = { points: Array.from({ length: CFG.coreSides }, () => [0, 0]), closed: true };
    this._coreArr = [this._core];
    this._spikes  = Array.from({ length: CFG.spikeCount }, () => ({
      points: [[0, 0], [0, 0], [0, 0]],
      closed: true,
    }));
  }

  get type() { return this._type; }
  get angle() { return this._angle; }

  /** Collision radius — used by GameplayScene's bullet↔enemy hit test. */
  get hitRadius() { return this._cfg.hitRadius; }

  /**
   * Always reports "not fatal" — this type has no health to deplete (see
   * class doc). Still triggers the shared white hit-flash so a shot
   * visibly registers even though nothing dies. WaveManager reads
   * `tryReflect()`, not this return value, to decide whether to actually
   * reflect damage back at the player.
   * @returns {false}
   */
  hit() {
    this._hitFlash = Config.enemy.hitFlashDuration;
    return false;
  }

  /**
   * Consumes the reflect cooldown if it's ready and reports whether THIS hit
   * should reflect damage back at the player — called once per hit from
   * WaveManager.handleBulletHit, independently of `hit()`. Throttling here
   * (rather than reflecting on every single hit) is what keeps a sustained
   * pass through this thing's column a steady tax instead of a full-auto-
   * fire-rate burst.
   * @returns {boolean}
   */
  tryReflect() {
    if (this._reflectCooldown > 0) return false;
    this._reflectCooldown = this._cfg.reflectCooldown;
    return true;
  }

  /** @param {number} dt */
  update(dt) {
    if (tickDeathState(this, dt)) return; // never true in practice — `_dying` is never set, see class doc

    if (this._reflectCooldown > 0) this._reflectCooldown -= dt;

    this._angle += this._spin * dt;
    this.y += this._cfg.fallSpeed * dt;

    const { height: vH } = Config.virtual;
    if (this.y > vH + this._cfg.offscreenMargin) this.alive = false;
  }

  render(renderer) {
    const cfg   = this._cfg;
    const flash = this._hitFlash > 0;
    const c = Math.cos(this._angle), s = Math.sin(this._angle);

    const corePts = this._core.points;
    for (let i = 0; i < REFLECTOR_CORE_PTS.length; i++) {
      const lx = REFLECTOR_CORE_PTS[i][0], ly = REFLECTOR_CORE_PTS[i][1];
      corePts[i][0] = this.x + c * lx - s * ly;
      corePts[i][1] = this.y + s * lx + c * ly;
    }

    for (let i = 0; i < REFLECTOR_SPIKE_PTS.length; i++) {
      const local = REFLECTOR_SPIKE_PTS[i];
      const world = this._spikes[i].points;
      for (let j = 0; j < 3; j++) {
        const lx = local[j][0], ly = local[j][1];
        world[j][0] = this.x + c * lx - s * ly;
        world[j][1] = this.y + s * lx + c * ly;
      }
    }

    // Spikes drawn first so the core's own glow sits on top at the center,
    // reading as the "mirror" part; a hit flashes BOTH pieces white so the
    // whole mine visibly reacts, not just the core.
    renderer.fillStrokePaths(this._spikes, {
      fillColor:   flash ? '#ffffff' : cfg.spikeColor,
      strokeColor: flash ? '#ffffff' : cfg.spikeColor,
      lineWidth:   cfg.spikeLineWidth,
      glowBlur:    flash ? cfg.hitGlowBlur : cfg.spikeGlowBlur,
      glowColor:   flash ? '#ffffff' : cfg.spikeColor,
    });

    renderer.fillStrokePaths(this._coreArr, {
      fillColor:   flash ? '#ffffff' : cfg.fillColor,
      strokeColor: flash ? '#ffffff' : cfg.color,
      lineWidth:   cfg.lineWidth,
      glowBlur:    flash ? cfg.hitGlowBlur : cfg.glowBlur,
      glowColor:   flash ? '#ffffff' : cfg.color,
    });
  }
}
