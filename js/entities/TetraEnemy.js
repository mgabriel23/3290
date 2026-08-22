/**
 * TetraEnemy.js
 * Enemy #12 — "Tetra". A small, placeable-in-any-wave original round hull
 * with four cannons mounted evenly around it, spawnable in normal
 * mission/survival levels alongside the rest of the roster. Shares Boss #5's
 * name/color (Config.boss.tetra, TetraBoss.js) and its seed→fragment scatter
 * attack, but not its silhouette or its bounce/laser state machine — this
 * used to be a scaled-down copy of the boss's own bounce/laser loop; it now
 * has its own simple move/fire loop instead.
 *
 * Behavior is just two states, looping forever:
 *
 *   'moving'  — eases from wherever it is to a freshly-rolled random point
 *               within Config.enemy.tetra's restXMargin/restYMin/restYMax
 *               bounds, over `moveDuration` seconds (core/animation.js's
 *               easeOutCubic). The very first 'moving' glide (from
 *               construction) starts just above the top edge, so entry uses
 *               this exact same state rather than a separate one.
 *   'firing'  — the instant it arrives, fires ONE simultaneous volley: one
 *               slow seed from EACH of the 4 cannons (see `_fireAllCannons`),
 *               launched along that cannon's own current outward direction
 *               (`_angle + k × 2π/cannon.count`) — the same "N shots evenly
 *               spaced around the current rotation" pattern Boss Tetra's own
 *               `_fireDirection` uses (TetraBoss.js), NOT aimed at the
 *               player. Each seed bursts into a ring of shrapnel
 *               (TetraEnemyBullets.js) `seed.scatterDelay` seconds after
 *               launch — WaveManager's own onDetonate fan-out, same as the
 *               boss's. Holds position for `recoverDuration` after firing,
 *               then rolls a new target and returns to 'moving'.
 *
 * The hull continuously spins (`Config.enemy.tetra.spinSpeed`) in EVERY
 * state, moving or firing alike — since the seed volley fires along the
 * cannons' own current facing rather than at the player, the spin is what
 * keeps each stop's volley direction unpredictable rather than always
 * firing the same 4 compass directions.
 *
 * No barrier interaction and no `contactDamage` — unlike Bouncer/Boss
 * Tetra's own bounce phase, this type never touches the barrier or the
 * player's hull directly; the only way it threatens the player is its seed/
 * fragment volley.
 *
 * Hit/death-flash rendering reuse the same shared EnemyCombat.js functions
 * every other boss/enemy class uses — see that file's header for why those
 * are plain functions rather than a base class. Also opts into entry
 * invulnerability (see Enemy.js's own class doc) — undamageable until its
 * FIRST 'moving' leg arrives at a target and `_beginFiring` runs, same as
 * every later relocation, just without needing a separate one-time state.
 */
import { Config } from '../core/Config.js';
import { easeOutCubic } from '../core/animation.js';
import { applyHit, tickDeathState, setState, initEntryInvulnerability, tickEntryInvulnerability, endEntryInvulnerability } from './EnemyCombat.js';

/** Local (unrotated) [x, y] points of the round body — a regular `bodySides`-gon at `radius`, smooth enough at this scale to read as a circle rather than a visible polygon. */
function buildBodyPts() {
  const cfg = Config.enemy.tetra;
  return Array.from({ length: cfg.bodySides }, (_, i) => {
    const a = (i / cfg.bodySides) * Math.PI * 2;
    return [Math.cos(a) * cfg.radius, Math.sin(a) * cfg.radius];
  });
}
export const TETRA_ENEMY_BODY_PTS = buildBodyPts();

/** Local (unrotated) rectangle points for one cannon barrel pointing outward at `angleOffset` from the body's local +X axis — a "pointing +X" template rectangle rotated into place. */
function buildCannonPts(angleOffset) {
  const cfg = Config.enemy.tetra;
  const xNear = cfg.radius, xFar = cfg.radius + cfg.cannon.length, hw = cfg.cannon.halfWidth;
  const local = [[xNear, -hw], [xFar, -hw], [xFar, hw], [xNear, hw]];
  const c = Math.cos(angleOffset), s = Math.sin(angleOffset);
  return local.map(([lx, ly]) => [c * lx - s * ly, s * lx + c * ly]);
}
/** One local point-set per cannon, evenly spaced around the body — see Config.enemy.tetra.cannon.count. */
export const TETRA_ENEMY_CANNON_PTS = Array.from(
  { length: Config.enemy.tetra.cannon.count },
  (_, k) => buildCannonPts(k * (Math.PI * 2 / Config.enemy.tetra.cannon.count)),
);

export class TetraEnemy {
  /**
   * @param {number} [healthBonus]  added to Config.enemy.tetra.health —
   *   WaveManager scales this by level, same convention as every other enemy
   */
  constructor(healthBonus = 0) {
    const { width: vW } = Config.virtual;
    this._cfg = Config.enemy.tetra;
    const cfg = this._cfg;

    this._type = 'tetra';
    this.alive = true;

    this._health   = cfg.health + healthBonus;
    this._hitFlash = 0;
    this._dying    = false;

    this._angle = Math.random() * Math.PI * 2; // starting spin phase, randomized per instance

    // Enters just above the top edge and glides down into its first rolled
    // target point using the exact same 'moving' state every later
    // relocation uses (see class doc) — no separate entry state needed.
    this._moveFromX = cfg.radius + Math.random() * (vW - cfg.radius * 2);
    this._moveFromY = -cfg.radius;
    this.x = this._moveFromX;
    this.y = this._moveFromY;
    this._rollTarget();

    this._state    = 'moving';
    this._stateAge = 0;
    this._recoverTimer = 0;
    initEntryInvulnerability(this); // see EnemyCombat.js's own doc

    // Pre-allocated world-space geometry — body polygon + `cannon.count`
    // barrels, all mutated in place each render and drawn together in ONE
    // fillStrokePaths call (see render()) so a hit flash lights up the
    // whole silhouette in a single pass.
    this._bodyPath    = { points: Array.from({ length: cfg.bodySides }, () => [0, 0]), closed: true };
    this._cannonPaths = Array.from({ length: cfg.cannon.count }, () => ({
      points: [[0, 0], [0, 0], [0, 0], [0, 0]], closed: true,
    }));
    this._hullArr = [this._bodyPath, ...this._cannonPaths];
  }

  get type()      { return this._type; }
  get angle()     { return this._angle; }
  get hitRadius() { return this._cfg.hitRadius; }

  /**
   * @param {number} dt
   * @param {number} playerX @param {number} playerY  unused — the seed
   *   volley fires along the cannons' own facing, not aimed at the player,
   *   see class doc. Kept for signature parity with every other enemy
   *   type's `update(dt, playerX, playerY, ctx)` shape.
   * @param {{ fireTetraEnemySeed: (ox:number,oy:number,angle:number)=>void }} ctx
   */
  update(dt, playerX, playerY, ctx) {
    const cfg = this._cfg;
    this._stateAge += dt;
    if (tickDeathState(this, dt)) return;
    tickEntryInvulnerability(this, dt);

    this._angle += cfg.spinSpeed * dt; // continuous tumble — every state, see class doc

    if (this._state === 'moving') {
      const t = Math.min(this._stateAge / cfg.moveDuration, 1);
      const eased = easeOutCubic(t);
      this.x = this._moveFromX + (this._targetX - this._moveFromX) * eased;
      this.y = this._moveFromY + (this._targetY - this._moveFromY) * eased;
      if (t >= 1) this._beginFiring(ctx.fireTetraEnemySeed);
    } else {
      this._recoverTimer -= dt;
      if (this._recoverTimer <= 0) this._beginMoving();
    }
  }

  /** Rolls a fresh random relocation target within the configured bounds. */
  _rollTarget() {
    const { width: vW, height: vH } = Config.virtual;
    const cfg = this._cfg;
    const xLo = cfg.restXMargin, xHi = vW - cfg.restXMargin;
    this._targetX = xLo + Math.random() * (xHi - xLo);
    this._targetY = vH * (cfg.restYMin + Math.random() * (cfg.restYMax - cfg.restYMin));
  }

  /** End of a 'moving' glide — snap onto the target, fire the volley immediately, then hold `recoverDuration` before relocating again. */
  _beginFiring(fireSeed) {
    this.x = this._targetX;
    this.y = this._targetY;
    endEntryInvulnerability(this); // reached its first destination — no-op on every later arrival, already cleared by then
    this._fireAllCannons(fireSeed);
    this._recoverTimer = this._cfg.recoverDuration;
    setState(this, 'firing');
  }

  /** Rolls a fresh target and resumes gliding — called once `recoverDuration` elapses after firing. */
  _beginMoving() {
    this._moveFromX = this.x;
    this._moveFromY = this.y;
    this._rollTarget();
    setState(this, 'moving');
  }

  /** One seed from EACH cannon's current world muzzle tip, launched along that cannon's own outward direction — see class doc. */
  _fireAllCannons(fireSeed) {
    const cfg = this._cfg;
    const muzzleX = cfg.radius + cfg.cannon.length;
    const count = cfg.cannon.count;
    for (let k = 0; k < count; k++) {
      const a  = this._angle + k * (Math.PI * 2 / count);
      const ox = this.x + Math.cos(a) * muzzleX;
      const oy = this.y + Math.sin(a) * muzzleX;
      fireSeed(ox, oy, a);
    }
  }

  /**
   * Register one bullet hit. Returns true if the hit was fatal.
   * @param {number} [damage]  health points removed — scales with player level
   * @returns {boolean}
   */
  hit(damage = 1) {
    return applyHit(this, damage);
  }

  /** Body + cannons, then the center core glow. WaveManager calls this directly (see `_renderIndividualEnemies`) since rotation/position vary per-clone. */
  render(renderer) {
    const cfg   = this._cfg;
    const flash = this._hitFlash > 0;
    const c = Math.cos(this._angle), s = Math.sin(this._angle);

    this._transformPath(this._bodyPath, TETRA_ENEMY_BODY_PTS, c, s);
    for (let k = 0; k < this._cannonPaths.length; k++) {
      this._transformPath(this._cannonPaths[k], TETRA_ENEMY_CANNON_PTS[k], c, s);
    }

    // Entry invulnerability (see EnemyCombat.initEntryInvulnerability/Enemy.js's
    // class doc) blinks the hull instead of rendering it steady, so a
    // bullet that lands with no effect doesn't read as broken — same
    // breathing-alpha formula as the batched ship types' own blink
    // (Config.enemy.entryInvulnerableBlink*), just driven by this instance's
    // own `_stateAge` rather than a shared clock, since Tetra renders
    // itself individually rather than through WaveManager's hull batching.
    const alpha = this._entryInvulnerable
      ? 1 - Config.enemy.entryInvulnerableBlinkDepth * (0.5 + 0.5 * Math.sin(this._stateAge * Config.enemy.entryInvulnerableBlinkSpeed))
      : 1;

    renderer.fillStrokePaths(this._hullArr, {
      fillColor:   flash ? '#ffffff' : cfg.fillColor,
      strokeColor: flash ? '#ffffff' : cfg.color,
      lineWidth:   cfg.lineWidth,
      glowBlur:    flash ? cfg.hitGlowBlur : cfg.glowBlur,
      glowColor:   flash ? '#ffffff' : cfg.color,
      singleStroke: true,
      alpha,
    });

    this._renderCore(renderer);
  }

  /** World-transforms `localPts` by the current position/rotation into `path.points` in place — shared by the body and every cannon in render(). */
  _transformPath(path, localPts, c, s) {
    const pts = path.points;
    for (let i = 0; i < localPts.length; i++) {
      const lx = localPts[i][0], ly = localPts[i][1];
      pts[i][0] = this.x + c * lx - s * ly;
      pts[i][1] = this.y + s * lx + c * ly;
    }
  }

  /** Idle pulsing core-ring glow at the center — stands in for an engine flame, same reasoning as TetraBoss's own core glow. */
  _renderCore(renderer) {
    const cfg   = this._cfg;
    const pulse = 0.6 + 0.4 * Math.abs(Math.sin(this._stateAge * cfg.coreGlowPulseSpeed));
    renderer.strokeCircle(this.x, this.y, cfg.coreRadius, {
      color: cfg.color, lineWidth: cfg.coreGlowLineWidth, glowBlur: cfg.coreGlowBlur, glowColor: cfg.color, alpha: pulse,
    });
  }
}
