/**
 * EnemyCombat.js
 * Small shared behaviors reused across the "ship" enemy classes (Enemy,
 * SniperEnemy, DrifterEnemy, and — partially — BouncerEnemy): taking a
 * bullet hit, holding position while the death-flash plays out, gliding in
 * from the spawn edge to a resting position, and drawing the shared
 * hull/engine-flame/engine-core look.
 *
 * These are plain functions that take the enemy instance as their first
 * argument rather than a base class: the four enemy classes have different
 * constructor shapes and fields (Drifter has no `_state` machine, Bouncer
 * has no `_cfg`/`_angle` in the same shape), so a shared base class would
 * force them into a common shape they don't actually share. Plain functions
 * let each class opt into only the pieces it needs — the same pattern
 * DrifterEnemy.js already uses for its exported path-sampling functions.
 */
import { Config } from '../core/Config.js';

/**
 * Register one bullet hit. Triggers a white flash regardless of outcome.
 * Returns `true` if this hit was fatal (health reached 0).
 * @param {{ _dying: boolean, _hitFlash: number, _health: number }} enemy
 * @param {number} [damage]  health points removed — scales with player level
 * @param {number} [flashDuration]  seconds the white hit-flash lasts
 * @returns {boolean}
 */
export function applyHit(enemy, damage = 1, flashDuration = Config.enemy.hitFlashDuration) {
  if (enemy._dying) return false; // already in death animation — ignore further hits
  if (enemy._entryInvulnerable) return false; // still on its entry glide — see initEntryInvulnerability
  enemy._hitFlash = flashDuration;
  enemy._health -= damage;
  if (enemy._health <= 0) {
    enemy._dying = true;
    return true; // killed
  }
  return false;
}

/**
 * Ticks the hit-flash timer down and, once an enemy is dying, holds it in
 * place until the flash finishes before marking it `alive = false`.
 * @param {{ _hitFlash: number, _dying: boolean, alive: boolean }} enemy
 * @param {number} dt
 * @returns {boolean} true if the enemy is dying — caller should stop updating it this frame
 */
export function tickDeathState(enemy, dt) {
  if (enemy._hitFlash > 0) enemy._hitFlash -= dt;
  if (enemy._dying) {
    if (enemy._hitFlash <= 0) enemy.alive = false;
    return true;
  }
  return false;
}

/** Move an enemy's state machine to `name`, resetting its age counter. */
export function setState(enemy, name) {
  enemy._state = name;
  enemy._stateAge = 0;
}

/**
 * Buff state granted by an Amplifier Bouncer's periodic pulse (see
 * BouncerEnemy.js's variant 4 doc) — one temporary stat multiplier at a
 * time, keyed by `kind` ('fireRate' | 'damage' | 'speed'). Shared across
 * every "standard roster" enemy class (Enemy, SniperEnemy, DrifterEnemy,
 * BouncerEnemy) the same way the rest of this file's helpers are: plain
 * functions taking the enemy instance first, so each class opts in by
 * calling `initBuffState` once in its constructor and `tickBuff` once per
 * `update()`, then reads `buffMult(this, kind)` wherever that stat is used.
 * A 'heal' pulse doesn't go through this system at all — it's an instant,
 * one-off application, see `applyHeal` below.
 */

/** Call once in a buffable class's constructor. */
export function initBuffState(enemy) {
  enemy._buffKind  = null;
  enemy._buffMult  = 1;
  enemy._buffTimer = 0;
}

/** Grants (or refreshes) a temporary multiplier — a fresh grant of the SAME kind just resets the timer rather than stacking. */
export function grantBuff(enemy, kind, mult, duration) {
  enemy._buffKind  = kind;
  enemy._buffMult  = mult;
  enemy._buffTimer = duration;
}

/** Call once per frame from `update(dt)` — decays and clears an expired buff. */
export function tickBuff(enemy, dt) {
  if (enemy._buffTimer <= 0) return;
  enemy._buffTimer -= dt;
  if (enemy._buffTimer <= 0) {
    enemy._buffTimer = 0;
    enemy._buffKind  = null;
    enemy._buffMult  = 1;
  }
}

/** Current multiplier for `kind` — 1 (no-op) unless that exact kind is the active buff. */
export function buffMult(enemy, kind) {
  return enemy._buffKind === kind ? enemy._buffMult : 1;
}

/** Instant heal, capped at the enemy's own `_maxHealth` (set at construction) — used by the 'heal' pulse kind. */
export function applyHeal(enemy, amount) {
  enemy._health = Math.min(enemy._maxHealth, enemy._health + amount);
}

/**
 * Brief spawn-time damage immunity — see Config.enemy.entryInvulnerableDuration
 * and `applyHit`'s own check. Call once in a class's constructor
 * (Enemy/SniperEnemy/TetraEnemy — the standard-roster types whose auto-fire
 * exposure this protects against), tick it every `update(dt)` via
 * `tickEntryInvulnerability` (a safety cap in case entry runs long), and clear
 * it explicitly via `endEntryInvulnerability` at whatever state transition
 * marks "reached its first destination" (entry glide's arrival, or Tetra's
 * first 'moving' leg).
 */
export function initEntryInvulnerability(enemy) {
  enemy._entryInvulnerable = true;
  enemy._entryInvulnerableTimer = Config.enemy.entryInvulnerableDuration;
}

/** Call once per frame from `update(dt)` — expires the safety-cap timer. */
export function tickEntryInvulnerability(enemy, dt) {
  if (!enemy._entryInvulnerable) return;
  enemy._entryInvulnerableTimer -= dt;
  if (enemy._entryInvulnerableTimer <= 0) enemy._entryInvulnerable = false;
}

/** Ends entry invulnerability immediately, regardless of the timer. */
export function endEntryInvulnerability(enemy) {
  enemy._entryInvulnerable = false;
}

/**
 * Diagonal entry glide: lerp x from the spawn column toward the rest column
 * while y advances at `cfg.entrySpeed`, snapping to the exact rest position
 * and transitioning to `nextState` once it arrives.
 * @param {{ x: number, y: number, _spawnX: number, _restX: number, _restY: number }} enemy
 * @param {{ entrySpeed: number }} cfg
 * @param {number} dt
 * @param {string} nextState
 */
export function stepEntryGlide(enemy, cfg, dt, nextState) {
  enemy.y += cfg.entrySpeed * dt;
  const t = Math.max(0, Math.min(1, enemy.y / enemy._restY));
  enemy.x = enemy._spawnX + (enemy._restX - enemy._spawnX) * t;
  if (enemy.y >= enemy._restY) {
    enemy.x = enemy._restX;
    enemy.y = enemy._restY;
    setState(enemy, nextState);
  }
}

/**
 * Fill+stroke an enemy's hull polygon at its current position/angle,
 * flashing white while hit-flashing. WaveManager doesn't call this for real
 * gameplay — it pre-transforms `hullPts` into its own pooled arrays instead,
 * so many enemies' hulls can be batched into one shadow-blur pass. This is
 * the standalone equivalent, for contexts that only ever render one enemy
 * at a time (currently: EnemyCodex's preview cards).
 * @param {import('../core/Renderer.js').Renderer} renderer
 * @param {{ x: number, y: number, _angle: number, _cfg: object, _hitFlash: number }} enemy
 * @param {Array<[number, number]>} hullPts
 * @param {number} [alpha]  optional entrance-fade multiplier — see Renderer's
 *   `drawImage`/`Starfield.render` convention; real gameplay never passes
 *   this (defaults to 1), only cinematic previews (EnemyCodex, PrologueScene)
 *   that need to fade a single instance in do.
 */
export function renderHull(renderer, enemy, hullPts, alpha = 1) {
  const cfg   = enemy._cfg;
  const flash = enemy._hitFlash > 0;
  // Cache the wrapper array + path object on the enemy instance — `hullPts`
  // is a fixed per-type constant, so every boss class calling this every
  // frame (BossEnemy, SpiralBoss, TetraBoss, NovaBoss, ZigzagBoss) reuses
  // the same objects instead of reallocating them each call.
  if (!enemy._hullPathArr || enemy._hullPathArr[0].points !== hullPts) {
    enemy._hullPathArr = [{ points: hullPts, closed: true }];
  }
  renderer.fillStrokePaths(enemy._hullPathArr, {
    x: enemy.x, y: enemy.y, rotation: enemy._angle, alpha,
    fillColor:   flash ? '#ffffff' : cfg.fillColor,
    strokeColor: flash ? '#ffffff' : cfg.color,
    lineWidth:   cfg.lineWidth,
    glowBlur:    flash ? cfg.hitGlowBlur : cfg.glowBlur,
    glowColor:   flash ? '#ffffff' : cfg.color,
  });
}

/**
 * Engine exhaust triangle, anchored at local `(noseX, noseY)` — must be
 * drawn BEFORE the hull so it appears behind it.
 * @param {import('../core/Renderer.js').Renderer} renderer
 * @param {{ x: number, y: number, _angle: number, _cfg: object, _enginePhase: number }} enemy
 * @param {number} [alpha]  see renderHull's alpha doc
 */
export function renderEngineFlame(renderer, enemy, noseX, noseY, baseLength, alpha = 1) {
  const cfg = enemy._cfg;
  renderer.drawFlame(noseX, noseY, baseLength + Math.sin(enemy._enginePhase) * 2, {
    x: enemy.x, y: enemy.y, rotation: enemy._angle, alpha,
    halfWidth: cfg.flameHalfWidth,
    color:     cfg.flameColor,
  });
}

/**
 * Engine core orb, anchored at local `(localX, localY)` — must be drawn
 * AFTER the hull so it sits on top of it. Flashes white while hit-flashing.
 * @param {import('../core/Renderer.js').Renderer} renderer
 * @param {{ x: number, y: number, _angle: number, _cfg: object, _hitFlash: number }} enemy
 * @param {number} [alpha]  see renderHull's alpha doc
 */
export function renderEngineCore(renderer, enemy, localX, localY, rx, ry, alpha = 1) {
  const cfg = enemy._cfg;
  renderer.fillEllipse(localX, localY, rx, ry, {
    x: enemy.x, y: enemy.y, rotation: enemy._angle, alpha,
    fillColor: enemy._hitFlash > 0 ? cfg.color : cfg.engineCoreColor,
  });
}
