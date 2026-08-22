/**
 * Enemy.js
 * The Scout — first enemy type.
 *
 * Behaviour: enters from the top at speed, gliding diagonally to a random
 * resting position, then fires aimed shots at the player on a fixed reload
 * cycle, leading each shot by the player's recent (smoothed) velocity
 * projected `Config.enemy.<type>.leadTime` seconds ahead — 0 for Rocketeer,
 * whose rocket already homes continuously after launch. `_playerVX/VY` is
 * tracked continuously every frame (see `update`'s top), regardless of
 * state, via light exponential smoothing (`Config.enemy.leadVelocitySmoothing`)
 * — deliberately NOT "net displacement since the aim cycle started", which
 * used to anchor the lead to a sample up to a full `aimPause` (plus burst
 * window) stale. A player who reverses direction inside that window would
 * make that stale-anchor formula extrapolate the shot further in the WRONG
 * direction than just aiming at their current position would; tracking
 * velocity continuously means a reversal shows up within a couple of smoothed
 * frames instead. Each cycle can fire a BURST of multiple shots, `burstCount`
 * rounds `burstInterval` seconds apart (both optional — absent/undefined
 * means a single shot, e.g. Rocketeer's one rocket; Scout fires a 3-round
 * burst) — every round re-runs the lead formula fresh against the player's
 * position/velocity at the instant IT fires, not just once for the whole
 * burst, so a fast burst still tracks the player across its short span
 * instead of dumping every round on one now-stale point. `reloadTime` is the
 * cooldown AFTER the whole burst, not between each round of it.
 * After a reload, a `repositionChance` roll may send it gliding to a fresh
 * rest point (`repositioning` state, eased with `core/animation.js`'s
 * `easeOutCubic`) instead of aiming again from the same spot — so it
 * doesn't camp forever.
 * The ship continuously rotates to keep its NOSE pointing AWAY from
 * the player (tail toward player) — giving a "looking upward" silhouette
 * even while tracking — EXCEPT while entry-invulnerable (see below), when
 * `_angle` just holds its constructor default (nose up) instead: swiveling
 * to track the player before the ship has even arrived reads as erratic,
 * especially if they're moving fast. One player bullet kills it (once past
 * its brief entry-invulnerability window — see below); a particle burst from
 * WaveManager provides the death visual.
 *
 * Separation: WaveManager checks pairwise distances each frame and nudges
 * overlapping enemies apart directly (see WaveManager._resolveOverlaps).
 * Repositioning's target also comes from WaveManager (`findRestPoint`,
 * i.e. `_findClearRestPointFor`), which tries to land somewhere already
 * clear of other enemies rather than picking blind — reactive push-apart
 * alone isn't enough here, since 'repositioning' recomputes x/y from the
 * target every frame and would just erase a push next frame otherwise.
 *
 * Hit/death-flash/entry-glide/entry-invulnerability/engine rendering are
 * shared with SniperEnemy (and, partially, DrifterEnemy/BouncerEnemy) via
 * EnemyCombat.js — see that file's header for why those are plain shared
 * functions rather than a base class. Entry invulnerability (`applyHit`'s
 * `_entryInvulnerable` check, Config.enemy.entryInvulnerableDuration) means a
 * freshly-spawned instance can't be damaged until it reaches its first rest
 * point — the player's auto-fire is continuous and aimed straight up
 * (Bullets.js), so without this an entering ship could die before ever
 * settling in or firing a shot.
 *
 * Replicator-only duplication: when `Config.enemy[type].duplicate` is set
 * (currently only 'replicator'), `_updateDuplicate` runs a second, fully
 * independent timer alongside the aim/fire state machine above — every
 * other type's cfg has no `duplicate` key, so `_dupCfg` is null and this is
 * a no-op for them. Left alone for `duplicate.delay` seconds since spawning,
 * it enters a 'telegraph' sub-state that freezes the aim/fire/reposition
 * branch below (so it doesn't fire mid-split) and strobes/shakes in place
 * for `duplicate.telegraphDuration` seconds, then sets `_dupPending` for
 * WaveManager to notice. WaveManager drains that flag via `drainDuplicates`
 * the same frame — same "class exposes drainX(), WaveManager pulls it every
 * frame" shape BouncerPrimalBoss's on-hit summons already use — which
 * consumes this instance (`alive = false`, no kill reward) and returns two
 * brand-new Enemy instances of the same type, each with a fresh
 * `duplicate.delay` timer of its own, so an ignored one keeps dividing
 * indefinitely unless WaveManager's own concurrent-count cap intervenes
 * (see Config.enemy.replicator.duplicate's own doc). A bullet hit is
 * unaffected by any of this — `applyHit`/`tickDeathState` don't read
 * `_dupState`, so killing a mid-telegraph Replicator cancels its split same
 * as it would any other in-progress action.
 */
import { Config } from '../core/Config.js';
import { easeOutCubic } from '../core/animation.js';
import { applyHit, tickDeathState, setState, stepEntryGlide, renderEngineFlame, renderEngineCore, renderHull, initBuffState, tickBuff, buffMult, initEntryInvulnerability, tickEntryInvulnerability, endEntryInvulnerability } from './EnemyCombat.js';

// Exported so WaveManager can pre-transform hull points to world space for batched rendering.
export const SCOUT_S = 22;
const S = SCOUT_S; // local shorthand used throughout this file

export const SCOUT_HULL_PTS = [
  [ 0,       -S * 0.30],
  [ S * 0.80, -S * 0.50],
  [ S * 0.85,  S * 0.00],
  [ S * 0.40,  S * 0.25],
  [ S * 0.20,  S * 0.55],
  [ 0,          S * 0.70],
  [-S * 0.20,  S * 0.55],
  [-S * 0.40,  S * 0.25],
  [-S * 0.85,  S * 0.00],
  [-S * 0.80, -S * 0.50],
];
export class Enemy {
  /**
   * @param {number} spawnX  entry column (x at top of screen)
   * @param {number} restX   x of the resting position
   * @param {number} restY   y of the resting position
   * @param {string} [type]  key into Config.enemy — 'scout' | 'rocketeer' | 'spitter'
   * @param {number} [healthBonus]  added to `Config.enemy[type].health` — used by WaveManager to scale health by level
   */
  constructor(spawnX, restX, restY, type = 'scout', healthBonus = 0) {
    this.x     = spawnX;
    this.y     = -S;
    this.alive = true;

    this._type  = type;
    this._cfg   = Config.enemy[type]; // cached once — all per-type constants live here

    this._spawnX  = spawnX;
    this._restX   = restX;
    this._restY   = restY;
    this._angle   = 0; // recomputed every frame to track the player
    this._health    = this._cfg.health + healthBonus;
    this._maxHealth = this._health; // heal-buff ceiling — see EnemyCombat.applyHeal
    this._enginePhase = Math.random() * Math.PI * 2;
    this._hitFlash    = 0;     // seconds remaining in hit-white flash
    this._dying       = false; // true once health hits 0; waits for flash to finish
    initBuffState(this); // Amplifier Bouncer pulse buffs — see EnemyCombat.js's own doc

    this._state    = 'entering';
    this._stateAge = 0;
    initEntryInvulnerability(this); // see EnemyCombat.js's own doc

    // Lead-prediction aim: `_playerVX/VY` is a continuously-smoothed estimate
    // of the player's velocity (updated every frame in `update`, in every
    // state — see class doc for why). Every shot (including each round of a
    // burst — see Config.enemy.<type>'s burstCount/burstInterval, both
    // optional/absent = a single shot, e.g. Rocketeer's one rocket) re-runs
    // the lead formula fresh against the CURRENT player position/velocity at
    // the instant it actually fires, rather than reusing one shot's target
    // for the whole burst — otherwise a fast burst reads as freezing the
    // player in place instead of tracking them.
    this._playerVX = 0;
    this._playerVY = 0;
    this._prevPlayerX = 0;
    this._prevPlayerY = 0;
    this._hasPlayerSample = false; // guards the very first tracked frame from producing a bogus velocity spike
    this._burstShotsFired = 0;

    // Mid-fight repositioning target — see the 'repositioning' branch.
    this._repoStartX = restX;
    this._repoStartY = restY;

    // Replicator-only duplication timer — see class doc. `_dupCfg` is null
    // for every other type, so `_updateDuplicate` is simply never invoked
    // for them (see `update`'s guard) and every field below stays unused.
    this._dupCfg      = this._cfg.duplicate ?? null;
    this._dupAge      = 0;
    this._dupState    = 'idle'; // 'idle' | 'telegraph'
    this._dupStateAge = 0;
    this._dupPending  = false;
    this._dupAnchorX  = this.x;
    this._dupAnchorY  = this.y;
  }

  /** Enemy variant — used by WaveManager to route rendering and projectile creation. */
  get type() { return this._type; }

  /**
   * @param {number} dt
   * @param {number} playerX
   * @param {number} playerY
   * @param {(ox:number, oy:number, tx:number, ty:number) => void} onFire
   * @param {(enemy: Enemy) => {x:number, y:number}} findRestPoint  supplies
   *   a rest point clear of other enemies (or a best-effort one) when
   *   repositioning — see WaveManager._findClearRestPointFor.
   */
  update(dt, playerX, playerY, onFire, findRestPoint) {
    const cfg = this._cfg;
    this._stateAge    += dt;
    this._enginePhase += dt * 9;
    if (tickDeathState(this, dt)) return;
    tickBuff(this, dt);
    tickEntryInvulnerability(this, dt);
    // Fire-rate buff: divides every aim/burst/reload duration threshold
    // below rather than scaling `_stateAge` itself, so it speeds up the
    // whole aim→fire→reload cycle without touching entry-glide/repositioning
    // timing (which use the same `_stateAge` counter for unrelated tweens).
    const fr = buffMult(this, 'fireRate');
    if (this._dupCfg) this._updateDuplicate(dt);

    // Track the player's recent velocity continuously, every frame in every
    // state — see class doc for why this replaced the old "displacement
    // since aim started" formula. `dt` can be exactly 0 during a gameplay
    // hit-stop freeze (GameplayScene's effectiveDt), which would otherwise
    // divide by zero.
    if (dt > 0) {
      if (!this._hasPlayerSample) {
        this._hasPlayerSample = true;
      } else {
        const instVX = (playerX - this._prevPlayerX) / dt;
        const instVY = (playerY - this._prevPlayerY) / dt;
        const k = 1 - Math.exp(-Config.enemy.leadVelocitySmoothing * dt);
        this._playerVX += (instVX - this._playerVX) * k;
        this._playerVY += (instVY - this._playerVY) * k;
      }
      this._prevPlayerX = playerX;
      this._prevPlayerY = playerY;
    }

    // Angle: local -y (nose) points AWAY from player; local +y (tail) faces player.
    // Formula: atan2(-dx, dy) makes tail face (dx, dy). Verified:
    //   player below (dx=0, dy>0) → angle=0 → nose points UP ✓
    //   player right  (dx>0, dy=0) → angle=-π/2 → tail points right ✓
    // Skipped while entry-invulnerable (still gliding in, or a Replicator clone
    // fresh out of a split) — swiveling to track the player mid-glide, ESPECIALLY
    // if they're moving fast, read as erratic for a ship that hasn't even
    // arrived yet. `_angle` simply holds its constructor default (0, nose up)
    // for the whole window, then starts tracking the instant invulnerability ends.
    if (!this._entryInvulnerable) {
      const dx = playerX - this.x;
      const dy = playerY - this.y;
      this._angle = Math.atan2(-dx, dy);
    }

    if (this._dupState === 'telegraph') {
      // Frozen mid-charge — see class doc. WaveManager notices `_dupPending`
      // (set once the telegraph finishes, inside `_updateDuplicate`) and
      // calls `drainDuplicates` this same frame, which marks this instance
      // dead — so there's nothing to resume into once this branch stops
      // being taken.
    } else if (this._state === 'entering') {
      stepEntryGlide(this, cfg, dt, 'aiming');
      if (this._state !== 'entering') endEntryInvulnerability(this); // reached its first rest point

    } else if (this._state === 'aiming') {
      if (this._stateAge >= cfg.aimPause / fr) {
        // Lead prediction: project the player's current smoothed velocity
        // `leadTime` seconds ahead. leadTime 0 (Rocketeer) reduces this to
        // plain current-position aim — the rocket's own continuous homing
        // makes leading the initial heading redundant.
        const leadX = playerX + this._playerVX * cfg.leadTime;
        const leadY = playerY + this._playerVY * cfg.leadTime;
        // The first round fires immediately, right here — same instant as
        // before burst fire existed (byte-identical timing for anything
        // with burstCount 1, e.g. Rocketeer). Additional rounds (if any)
        // fire later from the 'firing' branch below, each re-aiming fresh
        // rather than reusing this target — see this class's constructor doc.
        // Trailing arg is this shot's damage-buff multiplier (1 if unbuffed) —
        // see EnemyBullets.fire/Rockets.fire's own `damageMult` param doc.
        onFire(this.x, this.y, leadX, leadY, buffMult(this, 'damage'));
        this._burstShotsFired = 1;
        setState(this, 'firing');
      }

    } else if (this._state === 'firing') {
      // Burst fire: `burstCount` shots (default 1 — e.g. Rocketeer's single
      // rocket, already fired above), each `burstInterval` seconds apart.
      // The reload countdown is measured from the moment 'firing' began
      // (stateAge==0 right as the transition above ran) and only ends once
      // the whole burst is done, so `reloadTime` still means "cooldown
      // after this attack", not "cooldown after the first round of it".
      const shotCount      = cfg.burstCount ?? 1;
      const burstInterval  = (cfg.burstInterval ?? 0) / fr;
      if (this._burstShotsFired < shotCount && this._stateAge >= this._burstShotsFired * burstInterval) {
        // Re-aim fresh against the player's CURRENT position/velocity for
        // each round — reusing round 1's target for the whole burst would
        // make a fast burst read as freezing the player in place instead of
        // actually tracking them.
        const leadX = playerX + this._playerVX * cfg.leadTime;
        const leadY = playerY + this._playerVY * cfg.leadTime;
        onFire(this.x, this.y, leadX, leadY, buffMult(this, 'damage'));
        this._burstShotsFired++;
      }
      const totalFiringDuration = (shotCount - 1) * burstInterval + cfg.reloadTime / fr;
      if (this._stateAge >= totalFiringDuration) {
        if (Math.random() < cfg.repositionChance) {
          this._repoStartX = this.x;
          this._repoStartY = this.y;
          const target = findRestPoint(this);
          this._restX = target.x;
          this._restY = target.y;
          setState(this, 'repositioning');
        } else {
          setState(this, 'aiming');
        }
      }

    } else if (this._state === 'repositioning') {
      // Same ease-out-cubic Player.js's own entry animation uses — not
      // stepEntryGlide, which is hard-coded to "enter from the top edge"
      // and doesn't fit a mid-fight reposition between two arbitrary points.
      const t = Math.min(this._stateAge / cfg.repositionDuration, 1);
      const eased = easeOutCubic(t);
      this.x = this._repoStartX + (this._restX - this._repoStartX) * eased;
      this.y = this._repoStartY + (this._restY - this._repoStartY) * eased;
      if (t >= 1) setState(this, 'aiming');
    }
  }

  /**
   * Replicator-only: advances the duplication timer/telegraph — see class
   * doc. Only ever called when `_dupCfg` is set (guarded in `update`).
   * @param {number} dt
   */
  _updateDuplicate(dt) {
    const dupCfg = this._dupCfg;
    this._dupAge += dt;
    if (this._dupState === 'idle') {
      if (this._dupAge >= dupCfg.delay) {
        this._dupState    = 'telegraph';
        this._dupStateAge = 0;
        this._dupAnchorX  = this.x;
        this._dupAnchorY  = this.y;
      }
      return;
    }
    // 'telegraph': strobe the shared white hit-flash on/off at
    // flickerInterval and jitter around the anchor point captured above,
    // until telegraphDuration elapses and `drainDuplicates` takes over.
    this._dupStateAge += dt;
    const prevPhase = Math.floor((this._dupStateAge - dt) / dupCfg.flickerInterval);
    const phase     = Math.floor(this._dupStateAge / dupCfg.flickerInterval);
    if (phase !== prevPhase) this._hitFlash = dupCfg.flickerFlashDuration;
    this.x = this._dupAnchorX + (Math.random() - 0.5) * dupCfg.shakeAmount;
    this.y = this._dupAnchorY + (Math.random() - 0.5) * dupCfg.shakeAmount;
    if (this._dupStateAge >= dupCfg.telegraphDuration) this._dupPending = true;
  }

  /** True once a Replicator's telegraph has finished and it's waiting for WaveManager to drain the split — see `drainDuplicates`. Always false for every other type. */
  get dupReady() { return this._dupPending; }

  /**
   * Consumes this instance (`alive = false`, no kill reward — WaveManager
   * only calls this once, right after checking `dupReady`) and returns two
   * brand-new same-type Enemy instances positioned just off to either side
   * of where it was, each starting straight in the 'aiming' state (no entry
   * glide — they're appearing mid-air, not entering from the top) with
   * their own fresh duplication timer. WaveManager's `_resolveOverlaps`
   * finishes separating the pair from each other (and from anything else
   * nearby) over the following frames, the same way it settles any other
   * spawn-time overlap.
   * @param {number} [healthBonus]  same per-level bonus WaveManager passes to a fresh spawn — see WaveManager._healthBonus
   * @returns {Enemy[]}
   */
  drainDuplicates(healthBonus = 0) {
    if (!this._dupPending) return [];
    this._dupPending = false;
    this.alive = false;
    const offset = this._dupCfg.spawnOffset;
    const clones = [];
    for (let i = 0; i < 2; i++) {
      const cx = this.x + (i === 0 ? -offset : offset);
      const clone = new Enemy(cx, cx, this.y, this._type, healthBonus);
      clone.x = cx;
      clone.y = this.y;
      setState(clone, 'aiming');
      clones.push(clone);
    }
    return clones;
  }

  /** Cancels a finished telegraph (WaveManager's concurrent-Replicator cap was reached) — resets the timer to try again after another full `duplicate.delay` rather than staying stuck mid-telegraph forever. */
  cancelDuplicate() {
    this._dupPending  = false;
    this._dupState    = 'idle';
    this._dupAge      = 0;
    this.x = this._dupAnchorX;
    this.y = this._dupAnchorY;
  }

  /**
   * Register one bullet hit. Triggers a white flash regardless of outcome.
   * Returns `true` if this hit was fatal (health reached 0) so the caller
   * (WaveManager) knows when to emit the particle burst.
   * @param {number} [damage]  health points removed — scales with player level
   * @returns {boolean}
   */
  hit(damage = 1) {
    return applyHit(this, damage);
  }

  /** Public angle so WaveManager can read it for world-space hull transforms. */
  get angle() { return this._angle; }

  /** Collision radius — used by GameplayScene's bullet↔enemy hit test. */
  get hitRadius() { return this._cfg.hitRadius; }

  /**
   * Engine exhaust triangle — must be drawn BEFORE the hull so it appears
   * behind it. `alpha` is an optional entrance-fade multiplier (default 1,
   * so WaveManager's real per-frame calls are unaffected) — see
   * EnemyCombat.renderHull's doc.
   */
  renderFlame(renderer, alpha = 1) {
    renderEngineFlame(renderer, this, 0, -S * 0.30, S * 0.45, alpha);
  }

  /** Engine core orb — must be drawn AFTER the hull so it sits on top of it. */
  renderCore(renderer, alpha = 1) {
    renderEngineCore(renderer, this, 0, S * 0.05, S * 0.14, S * 0.10, alpha);
  }

  /**
   * Standalone single-entity render — flame → hull → core. WaveManager
   * never calls this for real gameplay (it batches hulls across every
   * on-screen enemy for performance — see EnemyCombat.renderHull); this is
   * for contexts that render exactly one enemy at a time, e.g. EnemyCodex's
   * preview cards or PrologueScene's portal creatures (which pass `alpha`
   * to fade themselves in on spawn).
   */
  render(renderer, alpha = 1) {
    this.renderFlame(renderer, alpha);
    renderHull(renderer, this, SCOUT_HULL_PTS, alpha);
    this.renderCore(renderer, alpha);
  }
}
