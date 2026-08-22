/**
 * Rockets.js
 * Homing rocket pool — fired by Rocketeer enemies, and (occasionally) by
 * BossEnemy.js's "Scout Prime" rocket pod through its own separate instance
 * (`_bossRockets`, tinted to the boss's own hull red — see WaveManager's
 * `_buildProjectilePools` and this class's own `color`/`bodyFillColor`
 * constructor params).
 *
 * Each rocket launches toward the player's position at fire time, then
 * continuously steers to track wherever the player moves. Detonation
 * triggers on whichever comes first:
 *   • Proximity — the rocket gets within Config.rocket.proximityRadius vp
 *   • Timer     — the rocket exhausts its fuel (Config.rocket.maxLife seconds)
 *
 * When either condition fires, `onDetonate(x, y)` is called so WaveManager
 * can emit a particle explosion at the impact point. A proximity detonation
 * additionally calls `onPlayerHit(damageMult)` — it actually reached the
 * player, unlike a timeout detonation — which WaveManager.checkPlayerHit
 * reads to apply `Config.rocket.damage * damageMult`.
 *
 * Visual: a small nose-to-fins dart silhouette (see BODY_LOCAL_PTS) is drawn
 * at the rocket's current position, rotated to face its current travel
 * direction — this is what actually reads as "a rocket," rather than the
 * motion-trail polyline alone (still drawn behind it, through the rocket's
 * recent position history — when flying straight the trail is a straight
 * line, when the homing algorithm steers, the trail bends through the real
 * arc taken). Both the trail and every rocket's body are each batched into
 * one draw call per frame regardless of rocket count.
 *
 * `fire`'s optional `sizeMult` scales only the rendered body silhouette
 * (proximity/damage/trail are untouched) — this is what lets BossEnemy.js's
 * occasional rocket pod (Config.boss.scout1.rocketPod.rocketSizeMult) fire a
 * visually smaller rocket, without touching Config.rocket itself and
 * shrinking every regular Rocketeer's rocket too. Same pattern as
 * SniperBullets.js's `speedMult`.
 *
 * `fire`'s optional `swingAngle`/`homingDelay` are deliberately modeled on
 * PlayerMissiles.js's own launch behavior: rather than homing from frame
 * one, the rocket's initial heading is rotated `swingAngle` radians off the
 * target (see core/vectorMath.js's rotateAround) and holds that heading dead
 * straight for `homingDelay` seconds (see the per-rocket `_homingDelay`
 * countdown in `update`) before the existing cross-product homing engages —
 * reads as "swing out, then hook in" rather than beelining immediately. Both
 * default to 0 (no swing, no delay — homing engages on frame one), so a
 * regular Rocketeer's own `fire` call is completely unaffected; only
 * BossEnemy.js's rocket pod passes non-zero values (see its own doc).
 */
import { Config } from '../core/Config.js';
import { directionalVelocity, rotateAround } from '../core/vectorMath.js';

const MAX          = Config.rocket.poolSize;
const TRAIL_HIST   = Config.rocket.trailHistory; // stored history positions per rocket
const TRAIL_PTS    = TRAIL_HIST + 1; // polyline points = history + current tip
const TRAIL_STEP   = Config.rocket.trailStep; // seconds between recorded positions

// Local-space dart silhouette, nose pointing toward +X ("forward") — rotated
// to each rocket's current travel direction in render(). Nose tip, tapered
// shoulders, fins flared out near the tail, then a slight tail notch (engine
// nozzle indent) — reads as a small missile in flight, not a bare capsule.
const { halfLen: ROCKET_LEN, bodyHalfWidth: ROCKET_HW } = Config.rocket;
const BODY_LOCAL_PTS = [
  [ ROCKET_LEN,          0],
  [ ROCKET_LEN * 0.25,   ROCKET_HW * 0.5],
  [-ROCKET_LEN * 0.55,   ROCKET_HW],
  [-ROCKET_LEN * 0.85,   ROCKET_HW * 0.35],
  [-ROCKET_LEN,          0],
  [-ROCKET_LEN * 0.85,  -ROCKET_HW * 0.35],
  [-ROCKET_LEN * 0.55,  -ROCKET_HW],
  [ ROCKET_LEN * 0.25,  -ROCKET_HW * 0.5],
];

export class Rockets {
  /**
   * @param {{
   *   onDetonate: (x: number, y: number) => void,
   *   onPlayerHit: (damageMult: number) => void,
   *   color?: string, bodyFillColor?: string,
   * }} callbacks
   *   `onDetonate` fires on every detonation (proximity or timeout) for the
   *   visual explosion; `onPlayerHit` fires only on a proximity detonation
   *   (i.e. it actually reached the player, not just ran out of fuel), with
   *   that rocket's own damage multiplier (1 unless a buffed Rocketeer fired it).
   *   `color`/`bodyFillColor` override `Config.rocket`'s own defaults — lets
   *   a second instance (BossEnemy.js's own rocket pod, see WaveManager)
   *   render tinted to its own hull color while sharing every other tunable
   *   (speed, size, damage) with the default Rocketeer pool, same idiom as
   *   EnemyBullets' own optional `color` param.
   */
  constructor({ onDetonate, onPlayerHit, color, bodyFillColor }) {
    this._onDetonate  = onDetonate;
    this._onPlayerHit = onPlayerHit;

    this._x    = new Float32Array(MAX);
    this._y    = new Float32Array(MAX);
    this._vx   = new Float32Array(MAX);
    this._vy   = new Float32Array(MAX);
    this._age  = new Float32Array(MAX);
    this._sizeMult = new Float32Array(MAX); // per-rocket body-render scale — see fire()'s doc
    this._homingDelay = new Float32Array(MAX); // seconds remaining before homing engages — see fire()'s doc
    this._dmgMult = new Float32Array(MAX); // per-rocket damage multiplier — see fire()'s doc
    this._count = 0;

    // Position history ring buffers — flat layout: rocket i uses [i*TRAIL_HIST .. (i+1)*TRAIL_HIST)
    this._hx    = new Float32Array(MAX * TRAIL_HIST);
    this._hy    = new Float32Array(MAX * TRAIL_HIST);
    this._hHead = new Uint8Array(MAX);   // ring-buffer write head per rocket
    this._hTick = new Float32Array(MAX); // time accumulator until next history sample

    // Pre-allocated trail path pool — TRAIL_PTS points each, mutated in-place
    this._pool = Array.from({ length: MAX }, () => ({
      points: Array.from({ length: TRAIL_PTS }, () => [0, 0]),
      closed: false,
    }));

    // Pre-allocated rocket-body path pool — one dart silhouette per slot,
    // world-space points rewritten (rotated + translated) each frame in render().
    this._bodyPool = Array.from({ length: MAX }, () => ({
      points: BODY_LOCAL_PTS.map(() => [0, 0]),
      closed: true,
    }));

    const { lineWidth, glowBlur } = Config.rocket;
    const rocketColor = color ?? Config.rocket.color;
    const fillColor    = bodyFillColor ?? Config.rocket.bodyFillColor;
    // Mutable style objects — alpha is overwritten each render, no per-frame allocation
    this._style = { color: rocketColor, lineWidth, glowBlur, lineCap: 'round', singleStroke: true, alpha: 1 };
    this._bodyStyle = {
      fillColor, strokeColor: rocketColor, lineWidth, glowColor: rocketColor, glowBlur, singleStroke: true, alpha: 1,
    };
  }

  /**
   * Launch one rocket from `(ox, oy)` initially aimed at `(tx, ty)`.
   * @param {number} ox @param {number} oy  origin (rocketeer centre)
   * @param {number} tx @param {number} ty  initial target (player centre at fire time)
   * @param {number} [sizeMult]  scales this rocket's rendered body silhouette — see class doc
   * @param {number} [swingAngle]  radians to rotate the initial launch heading off `(tx,ty)` — see class doc
   * @param {number} [homingDelay]  seconds the rocket flies that swung heading dead straight before homing engages — see class doc
   * @param {number} [damageMult]  scales this rocket's proximity-detonation
   *   damage — only ever passed by a buffed Rocketeer's own onFire call (see
   *   WaveManager._fireRocketeerShot, a separate wrapper from `fireRocket`
   *   above specifically so this doesn't collide with `sizeMult`, the boss
   *   rocket pod's own 5th-arg use); a regular rocket omits it, so the
   *   default (1) applies.
   */
  fire(ox, oy, tx, ty, sizeMult = 1, swingAngle = 0, homingDelay = 0, damageMult = 1) {
    if (this._count >= MAX) return;
    const { speed } = Config.rocket;
    const [aimX, aimY] = swingAngle === 0 ? [tx, ty] : rotateAround(ox, oy, tx, ty, swingAngle);
    const [vx, vy] = directionalVelocity(ox, oy, aimX, aimY, speed);
    const i = this._count++;

    this._x[i]    = ox;
    this._y[i]    = oy;
    this._vx[i]   = vx;
    this._vy[i]   = vy;
    this._age[i]  = 0;
    this._sizeMult[i] = sizeMult;
    this._homingDelay[i] = homingDelay;
    this._dmgMult[i] = damageMult;
    this._hHead[i] = 0;
    this._hTick[i] = 0;

    // Pre-fill all history at spawn point so the trail builds naturally from there
    const base = i * TRAIL_HIST;
    for (let k = 0; k < TRAIL_HIST; k++) {
      this._hx[base + k] = ox;
      this._hy[base + k] = oy;
    }
  }

  /**
   * @param {number} dt
   * @param {number} playerX
   * @param {number} playerY
   */
  update(dt, playerX, playerY) {
    const { speed, turnRate, maxLife, proximityRadius } = Config.rocket;
    const prox2 = proximityRadius * proximityRadius;

    let w = 0;
    for (let i = 0; i < this._count; i++) {
      this._age[i]  += dt;
      this._hTick[i] += dt;

      // ── Homing: vector cross-product steering — no atan2/cos/sin ──────────
      // Held off for the first `_homingDelay` seconds of flight (see fire())
      // so a swung-off launch heading actually flies straight for a beat
      // instead of starting to correct the instant it leaves the barrel —
      // same PlayerMissiles.js behavior this was built to match. vx/vy
      // always has magnitude ≈ speed (enforced by the renorm below), so
      // dividing by speed gives the unit current direction directly.
      if (this._homingDelay[i] > 0) {
        this._homingDelay[i] -= dt;
      } else {
        const ux   = this._vx[i] / speed;
        const uy   = this._vy[i] / speed;

        const ddx  = playerX - this._x[i];
        const ddy  = playerY - this._y[i];
        const dlen = Math.sqrt(ddx * ddx + ddy * ddy) || 1;
        const tx   = ddx / dlen;   // unit target direction
        const ty   = ddy / dlen;

        // Cross product = sin(angle from current to target) — sign tells which way to turn.
        // For |turn| ≤ 0.037 rad (turnRate=2.2 at 60fps), sin ≈ angle to < 0.1% error.
        const cross = ux * ty - uy * tx;
        const maxT  = turnRate * dt;
        const turn  = cross >= 0 ? Math.min(cross, maxT) : Math.max(cross, -maxT);

        // Rotate by `turn` radians — small-angle linear approximation (exact for |turn|≤0.04)
        const nux  = ux - turn * uy;
        const nuy  = uy + turn * ux;
        // Renormalize to prevent float-point drift accumulating over seconds
        const nlen = Math.sqrt(nux * nux + nuy * nuy) || 1;
        this._vx[i] = (nux / nlen) * speed;
        this._vy[i] = (nuy / nlen) * speed;
      }

      // ── Move ────────────────────────────────────────────────────────────────
      this._x[i] += this._vx[i] * dt;
      this._y[i] += this._vy[i] * dt;

      // ── Record position history ─────────────────────────────────────────────
      if (this._hTick[i] >= TRAIL_STEP) {
        this._hTick[i] -= TRAIL_STEP;
        const head = (this._hHead[i] + 1) % TRAIL_HIST;
        this._hHead[i] = head;
        const base = i * TRAIL_HIST;
        this._hx[base + head] = this._x[i];
        this._hy[base + head] = this._y[i];
      }

      // ── Detonation check ────────────────────────────────────────────────────
      const dx2 = playerX - this._x[i];
      const dy2 = playerY - this._y[i];
      const proximityHit = dx2 * dx2 + dy2 * dy2 <= prox2;
      if (proximityHit || this._age[i] >= maxLife) {
        this._onDetonate(this._x[i], this._y[i]);
        if (proximityHit) this._onPlayerHit(this._dmgMult[i]);
        continue;
      }

      // Keep alive — compact in place
      if (w !== i) {
        this._x[w]    = this._x[i];    this._y[w]    = this._y[i];
        this._vx[w]   = this._vx[i];   this._vy[w]   = this._vy[i];
        this._age[w]  = this._age[i];  this._sizeMult[w] = this._sizeMult[i];
        this._homingDelay[w] = this._homingDelay[i];
        this._dmgMult[w] = this._dmgMult[i];
        this._hHead[w] = this._hHead[i];
        this._hTick[w] = this._hTick[i];
        this._hx.copyWithin(w * TRAIL_HIST, i * TRAIL_HIST, (i + 1) * TRAIL_HIST);
        this._hy.copyWithin(w * TRAIL_HIST, i * TRAIL_HIST, (i + 1) * TRAIL_HIST);
      }
      w++;
    }
    this._count = w;
  }

  /** @param {import('../core/Renderer.js').Renderer} renderer */
  render(renderer) {
    if (this._count === 0) return;

    const cfg   = Config.rocket;
    const fadeT = cfg.fadeStart / cfg.maxLife;
    let batchAlpha = 1;

    for (let i = 0; i < this._count; i++) {
      const base = i * TRAIL_HIST;
      const head = this._hHead[i];
      const p    = this._pool[i];

      // Build polyline oldest → newest: history positions then current tip.
      // Ring-buffer read: slot (head+1) is the oldest, slot (head) is the most recent stored.
      for (let j = 0; j < TRAIL_HIST; j++) {
        const k = (head + 1 + j) % TRAIL_HIST; // oldest first
        p.points[j][0] = this._hx[base + k];
        p.points[j][1] = this._hy[base + k];
      }
      // Current position as the tip — always exactly where the rocket is now
      p.points[TRAIL_HIST][0] = this._x[i];
      p.points[TRAIL_HIST][1] = this._y[i];

      const lt = this._age[i] / cfg.maxLife;
      if (lt > fadeT) {
        const a = 1 - (lt - fadeT) / (1 - fadeT);
        if (a < batchAlpha) batchAlpha = a;
      }
    }

    this._style.alpha = batchAlpha;
    renderer.strokePaths(this._pool, this._style, this._count);

    // Body silhouette on top of the trail — rotated to face each rocket's
    // current travel direction. `(cos, sin)` derived straight from the
    // (already-normalized-speed) velocity vector, same no-atan2 trick
    // update()'s own homing math uses, rather than an extra trig call.
    for (let i = 0; i < this._count; i++) {
      const vx = this._vx[i], vy = this._vy[i];
      const spd = Math.sqrt(vx * vx + vy * vy) || 1;
      const cos = vx / spd, sin = vy / spd;
      const m   = this._sizeMult[i];
      const bp  = this._bodyPool[i].points;
      for (let j = 0; j < BODY_LOCAL_PTS.length; j++) {
        const lx = BODY_LOCAL_PTS[j][0] * m, ly = BODY_LOCAL_PTS[j][1] * m;
        bp[j][0] = this._x[i] + lx * cos - ly * sin;
        bp[j][1] = this._y[i] + lx * sin + ly * cos;
      }
    }
    this._bodyStyle.alpha = batchAlpha; // same end-of-life fade as the trail
    renderer.fillStrokePaths(this._bodyPool, this._bodyStyle, this._count);
  }

  /** True while any rocket is still in flight — used by WaveManager.isDone. */
  get active() { return this._count > 0; }

  /** Instantly discards every in-flight rocket — used by the player's skill bomb (WaveManager.triggerSkillBomb). */
  clear() { this._count = 0; }
}
