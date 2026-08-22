/**
 * DrifterProjectiles.js
 * Pool of slow orbs spat by Drifter clones toward a locked target position.
 * Each orb travels in a straight line at a fixed speed; on arrival it calls
 * `onImpact(x, y)` (WaveManager wires this to a particle burst) and is
 * removed. If the player is still within range of that (launch-time-locked)
 * point at the moment of arrival, `onPlayerHit()` also fires — moving away
 * after the lash's wind-up correctly avoids it. Shared across every Drifter
 * clone, same pooled-array shape as EnemyBullets/Rockets — zero per-frame
 * heap allocation.
 */
import { Config } from '../core/Config.js';
import { directionalVelocity } from '../core/vectorMath.js';

const MAX = Config.enemy.drifter.projectilePoolSize;

export class DrifterProjectiles {
  /**
   * @param {{ onImpact: (x: number, y: number) => void, onPlayerHit: (damageMult: number) => void }} callbacks
   *   `onImpact` fires on every arrival (for the particle burst); `onPlayerHit`
   *   fires only if the player is still within range of the impact point at
   *   that moment — the target was locked at launch, so a player who moved
   *   away in the meantime correctly avoids it — with that orb's own damage
   *   multiplier (1 unless a buffed Drifter clone launched it).
   */
  constructor({ onImpact, onPlayerHit }) {
    this._onImpact    = onImpact;
    this._onPlayerHit = onPlayerHit;

    this._x  = new Float32Array(MAX);
    this._y  = new Float32Array(MAX);
    this._vx = new Float32Array(MAX);
    this._vy = new Float32Array(MAX);
    this._tx = new Float32Array(MAX);
    this._ty = new Float32Array(MAX);
    this._dmgMult = new Float32Array(MAX); // per-orb damage multiplier — see fire()'s doc
    this._count = 0;

    // Per-orb stroke style — varies by the firing clone's palette (one
    // color per Drifter-family variety: drifter/sweeper/diver/weaver).
    // Cached by color so repeated fires from the same variant reuse the
    // same style object (no per-shot allocation).
    this._glowBlur = Config.enemy.drifter.glowBlur;
    this._styleCache = new Map();
    this._color = new Array(MAX);

    // Render-time buckets, one per distinct color seen so far — every
    // Drifter-family orb shares the SAME projectileRadius (only its color
    // varies by variety), so all same-color orbs in a frame can be stroked
    // in a single Renderer.strokeCircles call (one shadow-blur GPU pass per
    // color instead of one per orb — see render()). Lazily created per
    // color the first time it's seen (a handful of varieties, not per-orb),
    // same one-time-allocation convention `_styleCache` above already uses.
    this._buckets = new Map();
  }

  _styleFor(color) {
    let style = this._styleCache.get(color);
    if (!style) {
      style = { color, lineWidth: 2.5, glowBlur: this._glowBlur, glowColor: color };
      this._styleCache.set(color, style);
    }
    return style;
  }

  _bucketFor(color) {
    let bucket = this._buckets.get(color);
    if (!bucket) {
      bucket = { centers: Array.from({ length: MAX }, () => [0, 0]), count: 0 };
      this._buckets.set(color, bucket);
    }
    return bucket;
  }

  /**
   * Launch one orb from `(ox, oy)` toward the locked target `(tx, ty)`,
   * stroked in `color` (the firing clone's palette color).
   * @param {number} [damageMult]  scales this orb's damage — only ever
   *   passed by a buffed Drifter clone's own onFire call (see DrifterEnemy.js/
   *   WaveManager._fireDrifterProjectile); a regular lash omits it, so the
   *   default (1) applies. Snake boss's head reuses this same pool without
   *   ever passing it, also defaulting to 1.
   */
  fire(ox, oy, tx, ty, color, damageMult = 1) {
    if (this._count >= MAX) return;
    const { projectileSpeed } = Config.enemy.drifter;
    const [vx, vy] = directionalVelocity(ox, oy, tx, ty, projectileSpeed);
    const i = this._count++;
    this._x[i]  = ox;
    this._y[i]  = oy;
    this._vx[i] = vx;
    this._vy[i] = vy;
    this._tx[i] = tx;
    this._ty[i] = ty;
    this._color[i] = color;
    this._dmgMult[i] = damageMult;
  }

  /**
   * @param {number} dt
   * @param {number} playerX  current player position — checked against the
   *   (launch-time-locked) impact point on arrival, so a player who has
   *   since moved away is correctly missed.
   * @param {number} playerY
   */
  update(dt, playerX, playerY) {
    const hitR = Config.enemy.drifter.projectileRadius + Config.player.hitRadius;
    const hitR2 = hitR * hitR;

    let w = 0;
    for (let i = 0; i < this._count; i++) {
      const px = this._x[i], py = this._y[i];
      const nx = px + this._vx[i] * dt;
      const ny = py + this._vy[i] * dt;

      // Arrived if this step crosses the target (compare signed offset before/after).
      const dxOld = this._tx[i] - px,  dyOld = this._ty[i] - py;
      const dxNew = this._tx[i] - nx,  dyNew = this._ty[i] - ny;
      const arrived = (dxOld * this._vx[i] + dyOld * this._vy[i]) <= 0
                   || (dxNew * this._vx[i] + dyNew * this._vy[i]) <= 0;

      if (arrived) {
        this._onImpact(this._tx[i], this._ty[i], this._color[i]);
        const pdx = playerX - this._tx[i], pdy = playerY - this._ty[i];
        if (pdx * pdx + pdy * pdy <= hitR2) this._onPlayerHit(this._dmgMult[i]);
        continue;
      }

      this._x[i] = nx;
      this._y[i] = ny;

      if (w !== i) {
        this._x[w]  = this._x[i];  this._y[w]  = this._y[i];
        this._vx[w] = this._vx[i]; this._vy[w] = this._vy[i];
        this._tx[w] = this._tx[i]; this._ty[w] = this._ty[i];
        this._color[w] = this._color[i]; this._dmgMult[w] = this._dmgMult[i];
      }
      w++;
    }
    this._count = w;
  }

  /** @param {import('../core/Renderer.js').Renderer} renderer */
  render(renderer) {
    if (this._count === 0) return;
    const { projectileRadius } = Config.enemy.drifter;

    // Bucket every active orb by color (see _bucketFor's doc), then issue
    // one batched strokeCircles call per color — one shadow-blur GPU pass
    // per Drifter-family variety on screen this frame, not one per orb.
    for (const bucket of this._buckets.values()) bucket.count = 0;
    for (let i = 0; i < this._count; i++) {
      const bucket = this._bucketFor(this._color[i]);
      const c = bucket.centers[bucket.count++];
      c[0] = this._x[i];
      c[1] = this._y[i];
    }
    for (const [color, bucket] of this._buckets) {
      if (bucket.count === 0) continue;
      renderer.strokeCircles(bucket.centers, projectileRadius, this._styleFor(color), bucket.count);
    }
  }

  /** True while any orb is still in flight — used by WaveManager.isDone. */
  get active() { return this._count > 0; }

  /** Instantly discards every in-flight orb — used by the player's skill bomb (WaveManager.triggerSkillBomb). */
  clear() { this._count = 0; }
}
