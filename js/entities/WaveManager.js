/**
 * WaveManager.js
 * Orchestrates spawning, separation, and owns all active entities for
 * one level's wave (enemies of any type, their projectiles, explosions).
 *
 * Hull rendering is batched by (type × flash/entry-invulnerable) into at most
 * 11 fillStrokePaths calls per frame — 11 GPU shadow passes regardless of
 * enemy count:
 *   scout-normal | rocketeer-normal | sniper-normal | spitter-normal | replicator-normal | flash (white, shared)
 *   scout-invulnerable | rocketeer-invulnerable | sniper-invulnerable | spitter-invulnerable | replicator-invulnerable
 * The invulnerable variants render a freshly-spawned enemy still on its entry
 * glide (see EnemyCombat.initEntryInvulnerability/Config.enemy.
 * entryInvulnerableDuration) in its normal per-type color but alpha-blinking
 * (Config.enemy.entryInvulnerableBlink*) instead of steady — see
 * _drawHullBatches. Mutually exclusive with flash: a hit during that window
 * never sets `_hitFlash` (applyHit returns before reaching it).
 *
 * Each enemy type routes its onFire callback differently:
 *   scout      → EnemyBullets (straight aimed capsule)
 *   replicator → its own EnemyBullets instance (same straight aimed capsule
 *                as Scout, just constructed with Config.enemy.replicator.
 *                bulletColor instead of Config.enemyBullet.color, so its
 *                bursts read as its own turquoise-cyan attack rather than
 *                Scout's magenta) — see `_buildProjectilePools`
 *   rocketeer  → Rockets (homing, detonates on proximity or timer)
 *   boss (scout1) → its own `_bossBullets`/`_bossRockets` pool instances
 *               (same pattern as replicator's own bullet pool above) —
 *               tinted to the boss's own hull red instead of Scout's magenta/
 *               Rocketeer's amber — see `_buildProjectilePools`
 *   sniper    → SniperBullets (straight shot, slow-start/fast-finish speed curve)
 *   spitter   → SpitterSeedBullets (round glob, aimed once at launch, no
 *               homing) — bursts into SpitterBullets shrapnel after a delay,
 *               same "pool reports WHEN, WaveManager decides WHAT" fan-out
 *               split every boss's own seed→fragment chain already keeps
 *   tetra     → not routed through the generic per-frame onFire dispatch
 *               below at all — TetraEnemy.js owns its own simple move/fire
 *               loop (see that class's doc), updated via its own
 *               `_tetraEnemyContext` bag the same way every boss reads
 *               `_bossContext`. The instant it stops moving it fires ONE
 *               simultaneous 4-direction seed volley (its own
 *               TetraEnemySeedBullets/TetraEnemyBullets pools, separate from
 *               the boss's TetraSeedBullets/TetraBullets, since several
 *               clones can be alive at once sharing this ONE pair of pools
 *               at this type's own weaker tuning) — each seed bursts into
 *               shrapnel after a delay, same as the boss's own.
 *   reflector → fires nothing at all (ReflectorEnemy.js) and can never be
 *               killed — hit() always reports "not fatal." Every hit still
 *               calls its own tryReflect(), throttled by a per-instance
 *               cooldown, to decide whether THAT hit reflects damage back
 *               at the player — handled entirely inside `handleBulletHit`'s
 *               own `reflector` branch rather than any onFire/onPlayerHit
 *               callback. Rendered individually (like Bouncer/Tetra/boss),
 *               not through the batched hull pools above — its round
 *               faceted hull differs from the shared ship-family silhouette.
 *
 * `checkPlayerHit` is the reverse of `handleBulletHit` — every enemy-attack
 * source (enemy bullets, sniper bullets, rocket proximity, drifter orb
 * arrival, bouncer contact) tested against the player once per frame,
 * returning total damage for GameplayScene to apply.
 *
 * Barrier damage is separate from player damage: Bouncer clones chip it on
 * every bounce (persistent threat, never exits on its own — see
 * BouncerEnemy.js), while Diver/Weaver clones (the only Drifter-family
 * variants that dive low enough to reach it) deal a one-shot hit and are
 * destroyed the instant they reach its surface (see DrifterEnemy.update) —
 * both routed through the same `_onBarrierHit(x, damage)` closure below,
 * with each attack source supplying its own damage value. Meteor
 * (MeteorEnemy.js) is a third, structurally different source: it isn't part
 * of any level's scheduled roster at all — `_spawnMeteor`/
 * `_rollMeteorSpawnInterval` spawn it on its own ambient timer, ticked
 * alongside the normal group-spawn logic in `update()` (only while
 * `!this._allSpawned`, so a level can still finish), dealing one heavy
 * one-shot hit via `_onMeteorBarrierHit` and being destroyed on contact —
 * same one-shot contract as Diver/Weaver, just present every level rather
 * than scheduled on specific ones.
 *
 * The Drifter family (drifter/sweeper/diver/weaver — FORMATION_TYPES) also
 * gets its own spawn-side UX: reaching one of these types in the level's
 * schedule doesn't spawn the formation immediately — `_groupWarning` first
 * holds it for `Config.enemy.drifter.groupWarning.duration` while a pinpoint
 * reticle (`_renderGroupWarning`) marks exactly where the WHOLE formation is
 * about to enter (`DrifterEnemy.warningEntryPoint`), one marker per group
 * rather than per clone, before `_spawnFormation` spawns it onto that same
 * pre-built path. See `update()`'s spawn section and `_buildGroupWarning`.
 * A single 'reflector' group gets the same "see it coming" treatment via
 * `_reflectorWarning`/`_buildReflectorWarning`/`_renderReflectorWarning` —
 * a pinpoint reticle for just its one spawn x (rolled up front, same as the
 * formation path above) rather than a whole shared path, since it's one
 * mine, not a multi-clone formation; colored in its own spike-red rather
 * than a hull color, so the telegraph itself already reads as a warning.
 *
 * A flat chance on every real kill also drops a PowerUps pickup (health
 * restore, shield restore, a temporary fire-power/fire-rate boost, or a
 * temporary full damage immunity — see Config.powerUps, PowerUps.js,
 * `_maybeDropPowerUp`, and `checkPowerUpPickup`, the pickup-side mirror of
 * `checkPlayerHit`). A separate, much higher flat chance also drops a gold
 * coin worth that enemy's reward (see Config.gold, GoldPickups.js,
 * `_maybeDropGold`, and `checkGoldPickup`) — gold is no longer credited
 * instantly on kill, it must be collected like any other pickup. Both
 * pools are constructor-injected (owned by GameplayScene, not `new`'d
 * here) specifically so an uncollected pickup survives a level transition
 * instead of vanishing with the WaveManager that spawned it — see the
 * constructor's own doc.
 *
 * `triggerSkillBomb` is the player's special-skill button (see
 * PlayerSkill.js and Config.playerSkill) — instantly kills every enemy
 * currently on screen through the same `handleBulletHit` pipeline a real
 * bullet hit uses, so it's a real kill (reward, explosion, SFX and all),
 * not a separate mechanic.
 *
 * Wave content AND boss scheduling are resolved independently per MODE
 * (constructor's `mode`, `'survival'` or `'mission'`) — Survival Mode reads
 * `Config.waves`/`Config.bossSchedule.survival`, Mission Mode reads
 * `Config.missionWaves`/`Config.bossSchedule.mission` — entirely separate
 * config objects, so either mode's per-level enemy composition or boss
 * cadence can be tuned without touching the other (see `_resolveLevelAndBoss`
 * and Config.mission's own doc for why they're kept apart).
 *
 * Every `everyNLevels`th level (per the active mode's schedule above) is a
 * boss level — the constructor swaps in a synthetic one-group `_waveCfg`
 * (`{ type: 'boss', count: 1 }`) instead of reading the mode's normal
 * `levels` array, so the existing spawn machinery (`_spawnNext`/
 * `_groupForIdx`) builds a single boss instance the same way it builds any
 * other group. WHICH boss is read off the active mode's `roster`, cycling
 * once every boss has had a turn — both modes now share the exact same
 * every-5th-level cadence and roster order (level 5 → roster[0] "scout1", 10
 * → roster[1] "spiral", 15 → roster[2] "bouncerPrimal", 20 → roster[3]
 * "snake", 25 → roster[4] "tetra", 30 → roster[5] "nova", 35 → roster[6]
 * "pulsor", 40 → roster[7] "zigzag", 45 → roster[8] "phoenix", 50 →
 * roster[9] "electron", 55 → roster[0] again, ...) — see
 * Config.bossSchedule's own doc for why Survival's own `levels` content
 * still WRAPS back to level 1 past level 50 (Mission's own campaign just
 * ends there) even though the boss cadence itself needs no such wrap (it's
 * computed off the raw, never-wrapped `level` number). See the
 * constructor's `_bossKey`/`_bossCfg`
 * lookup and the `BOSS_CLASSES` table above for the matching class
 * construction. Every boss class shares one `update(dt, playerX, playerY,
 * ctx)` shape, where `ctx` is a bag of every callback ANY boss might need —
 * fire callbacks for the ship-family bosses (`fireBullet`/`fireRocket`/
 * `fireSniperBullet`/`fireSpiralBullet`/`fireTetraSeed`/`fireNovaSeed`/
 * `fireNovaSeedAngle`/`firePulsorBullet`/`fireZigzagBullet`/
 * `firePhoenixFireball`/`fireElectronBolt`/`fireElectronChain`),
 * `barrierSurfaceY`/`onBarrierHit` for a bouncing boss like Bouncer Primal or
 * Tetra's own phase-1 bounce (see TetraBoss.js), and `fireDrifterProjectile`
 * for Snake's head (`_bossContext`, built once
 * in the constructor) — each class reads only the ones it actually uses
 * (see BossEnemy.js/SpiralBoss.js/BouncerPrimalBoss.js/SnakeBoss.js/
 * TetraBoss.js/NovaBoss.js/PulsorBoss.js/ZigzagBoss.js/PhoenixBoss.js/
 * ElectronBoss.js's own docs for their attack patterns). Every boss renders itself individually
 * like Drifter/Bouncer (see `_renderIndividualEnemies`), and gets its own
 * boss-tier UI treatment — `renderBossHealthBar`, a separate method
 * GameplayScene calls from the fixed UI camera layer (not part of this
 * class's own `render()`, which
 * runs inside the panned/shaking world layer) — driven generically off
 * whichever boss instance is alive (`.name`/`.color`/`.healthFrac`), not
 * hardcoded to one boss type, and skipped outright for a boss that opts out
 * via `.hideHealthBar` (Bouncer Primal draws its own health as a number on
 * its hull instead — see that class's doc for why).
 */
import { Config } from '../core/Config.js';
import { Enemy, SCOUT_HULL_PTS } from './Enemy.js';
import { SniperEnemy } from './SniperEnemy.js';
import { DrifterEnemy, createDrifterPath, createSweeperPath, createDiverPath, createWeaverPath, warningEntryPoint, BODY_PTS as DRIFTER_BODY_PTS, TENTACLE_BASES as DRIFTER_TENTACLE_BASES } from './DrifterEnemy.js';
import { BouncerEnemy } from './BouncerEnemy.js';
import { ReflectorEnemy } from './ReflectorEnemy.js';
import { MeteorEnemy } from './MeteorEnemy.js';
import { BossEnemy } from './BossEnemy.js';
import { SpiralBoss } from './SpiralBoss.js';
import { BouncerPrimalBoss } from './BouncerPrimalBoss.js';
import { SnakeBoss } from './SnakeBoss.js';
import { TetraBoss } from './TetraBoss.js';
import { NovaBoss } from './NovaBoss.js';
import { PulsorBoss } from './PulsorBoss.js';
import { ZigzagBoss } from './ZigzagBoss.js';
import { PhoenixBoss } from './PhoenixBoss.js';
import { ElectronBoss } from './ElectronBoss.js';
import { EnemyBullets } from './EnemyBullet.js';
import { SpitterSeedBullets } from './SpitterSeedBullets.js';
import { SpitterBullets } from './SpitterBullets.js';
import { TetraEnemy } from './TetraEnemy.js';
import { TetraEnemySeedBullets } from './TetraEnemySeedBullets.js';
import { TetraEnemyBullets } from './TetraEnemyBullets.js';
import { Rockets } from './Rockets.js';
import { SniperBullets } from './SniperBullets.js';
import { SpiralBullets } from './SpiralBullets.js';
import { TetraSeedBullets } from './TetraSeedBullets.js';
import { TetraBullets } from './TetraBullets.js';
import { NovaSeedBullets } from './NovaSeedBullets.js';
import { NovaBullets } from './NovaBullets.js';
import { PulsorBullets } from './PulsorBullets.js';
import { ZigzagBullets } from './ZigzagBullets.js';
import { PhoenixFireballs } from './PhoenixFireballs.js';
import { PhoenixEmbers } from './PhoenixEmbers.js';
import { PhoenixSparks } from './PhoenixSparks.js';
import { ElectronBolts } from './ElectronBolts.js';
import { ElectronSeeds } from './ElectronSeeds.js';
import { ElectronShards } from './ElectronShards.js';
import { ElectronArcBolt } from './ElectronArcBolt.js';
import { ElectronChains } from './ElectronChains.js';
import { DrifterProjectiles } from './DrifterProjectiles.js';
import { Particles } from './Particles.js';
import { grantBuff, applyHeal, buffMult } from './EnemyCombat.js';
import { cornerBracketPath } from '../core/shapes.js';
import { AudioPool } from '../core/AudioPool.js';
import { vibrate } from '../core/Settings.js';
import { recordKill, recordSkillBombKills } from '../core/Stats.js';

// Arbitrarily large multiplier on _playerDamage used by triggerSkillBomb to
// guarantee a one-shot kill regardless of level scaling, without needing to
// read any enemy type's own private health field directly. Only applied to
// regular (non-boss) enemies — see _applySkillBombToBoss for the capped,
// never-lethal damage a boss takes from the same button instead.
const SKILL_LETHAL_MULTIPLIER = 9999;

// Which boss CLASS to construct for a given Config.bossSchedule[mode].roster
// key — see the constructor's boss-selection lookup and _spawnNext's 'boss' branch.
const BOSS_CLASSES = { scout1: BossEnemy, spiral: SpiralBoss, bouncerPrimal: BouncerPrimalBoss, snake: SnakeBoss, tetra: TetraBoss, nova: NovaBoss, pulsor: PulsorBoss, zigzag: ZigzagBoss, phoenix: PhoenixBoss, electron: ElectronBoss };

// The "tentacle family" — DrifterEnemy.js's four path variants, spawned as a
// whole formation in one shot (see _spawnFormation). Reaching one of these
// types in the spawn schedule doesn't spawn immediately: it first spends
// `Config.enemy.drifter.groupWarning.duration` on a `_groupWarning` pinpoint
// reticle at WHERE the formation is about to enter (see update()'s spawn
// section and _buildGroupWarning/_renderGroupWarning) — one marker for the
// whole group, not per clone. Every other spawn type is unaffected.
const FORMATION_TYPES = new Set(['drifter', 'sweeper', 'diver', 'weaver']);

// The "standard roster" an Amplifier Bouncer's buff pulse can affect (see
// BouncerEnemy.js's variant 4 doc and _applyRandomBuffPulse below) — every
// type that opts into EnemyCombat.js's shared buff-state helpers
// (initBuffState/tickBuff/buffMult). Deliberately excludes bosses, Tetra,
// Reflector, and snake segments — each has its own one-off mechanics this
// system was never wired into.
const BUFF_ELIGIBLE_TYPES = new Set(['scout', 'rocketeer', 'spitter', 'replicator', 'sniper', 'drifter', 'bouncer']);

// One random buff kind is chosen per pulse (never all four at once) — see
// _applyRandomBuffPulse.
const BUFF_KINDS = ['heal', 'fireRate', 'damage', 'speed'];

// Screen-wide pulse-ring color per buff kind (see BouncerEnemy.render's
// `_pulseColor`) — the color alone tells the player which of the four kinds
// just fired. Purely a UI telegraph convention (not gameplay tuning), so kept
// local here rather than in Config. 'heal' reuses the same soft green
// Config.gameOver.continue/Shop's OWNED state already use for "this is a buff."
const BUFF_KIND_COLORS = { heal: '#4DFF8A', fireRate: '#FFD24D', damage: '#ff3b3b', speed: '#4DEFFF' };

// Pre-allocated world-space hull pools — reused every frame, zero heap allocations.
const MAX_BATCH = 20;
const _PTS      = SCOUT_HULL_PTS.length;
const _mkPool   = () => Array.from({ length: MAX_BATCH }, () =>
  ({ points: Array.from({ length: _PTS }, () => [0, 0]), closed: true }));
const _scoutNormalHulls      = _mkPool();
const _rocketeerNormalHulls  = _mkPool();
const _sniperNormalHulls     = _mkPool();
const _spitterNormalHulls    = _mkPool();
const _replicatorNormalHulls = _mkPool();
const _flashHulls            = _mkPool();
// Entry-invulnerable variants of the five pools above — a freshly-spawned
// enemy still gliding in renders here instead, blinking (see
// Config.enemy.entryInvulnerableBlink*) rather than in its steady normal
// color, so a bullet that lands on it with zero visible effect doesn't read
// as broken. Mutually exclusive with the flash bucket — see applyHit's own
// doc for why a hit during this window never sets `_hitFlash`.
const _scoutInvulnerableHulls      = _mkPool();
const _rocketeerInvulnerableHulls  = _mkPool();
const _sniperInvulnerableHulls     = _mkPool();
const _spitterInvulnerableHulls    = _mkPool();
const _replicatorInvulnerableHulls = _mkPool();

// Pre-allocated boss-health-bar rectangles (track + fill), mutated in place
// every frame by renderBossHealthBar instead of building fresh nested arrays
// each call — a boss fight can be a large share of playtime, so this stays
// zero-allocation the same way the hull pools above do. Track's points never
// change (Config.boss.healthBar's x/y/width/height are fixed), only the
// fill rectangle's two right-edge x-coordinates move with boss.healthFrac.
const _bossHealthBarCfg   = Config.boss.healthBar;
const _bhbLeft            = _bossHealthBarCfg.x - _bossHealthBarCfg.width / 2;
const _bhbRight           = _bhbLeft + _bossHealthBarCfg.width;
const _bhbTop             = _bossHealthBarCfg.y;
const _bhbBottom          = _bhbTop + _bossHealthBarCfg.height;
const _bossHealthTrackPath = {
  points: [[_bhbLeft, _bhbTop], [_bhbRight, _bhbTop], [_bhbRight, _bhbBottom], [_bhbLeft, _bhbBottom]],
  closed: true,
};
const _bossHealthFillPath = {
  points: [[_bhbLeft, _bhbTop], [_bhbLeft, _bhbTop], [_bhbLeft, _bhbBottom], [_bhbLeft, _bhbBottom]],
  closed: true,
};
// fillStrokePaths wants an indexable array, not a bare path object — wrap
// each pooled path in its own single-element array ONCE so the render call
// below never allocates one fresh per frame either.
const _bossHealthTrackPathArr = [_bossHealthTrackPath];
const _bossHealthFillPathArr  = [_bossHealthFillPath];

// Drifter bodies use a different vertex count (BODY_PTS) — separate pools,
// same batching trick (≤2 extra fillStrokePaths calls regardless of formation size).
// Sized larger than MAX_BATCH: a sweeper formation alone is 15 clones, and
// successive formations can briefly overlap on screen.
const DRIFTER_MAX_BATCH = 40;
const _DRIFTER_PTS = DRIFTER_BODY_PTS.length;
const _mkDrifterPool = () => Array.from({ length: DRIFTER_MAX_BATCH }, () =>
  ({ points: Array.from({ length: _DRIFTER_PTS }, () => [0, 0]), closed: true }));
const _drifterNormalHulls = _mkDrifterPool();
const _drifterFlashHulls  = _mkDrifterPool();

// Variety #2 ("Sweeper") shares the same body shape but a different
// palette — its own pools so its formation (up to 15) doesn't collide
// with variety #1's (up to 8) in the same MAX_BATCH-sized arrays.
const _sweeperNormalHulls = _mkDrifterPool();
const _sweeperFlashHulls  = _mkDrifterPool();

// Variety #3 ("Diver") — same body shape, its own palette, own pools
// (formation of 5, well within DRIFTER_MAX_BATCH).
const _diverNormalHulls = _mkDrifterPool();
const _diverFlashHulls  = _mkDrifterPool();

// Variety #4 ("Weaver") — same body shape, its own palette (Sniper's
// violet), own pools (formation of 6, well within DRIFTER_MAX_BATCH).
const _weaverNormalHulls = _mkDrifterPool();
const _weaverFlashHulls  = _mkDrifterPool();

// Cross-clone tentacle batching (see DrifterEnemy._updateTentacleGeometry's
// own doc for why the shape math itself can't move here the way the fixed
// BODY_PTS hull could) — same 4-variant × 2-flash-state pool shape as the
// hull pools above, just sized per TENTACLE rather than per clone: each
// clone contributes up to DRIFTER_TENTACLE_BASES.length normal tentacle
// paths (one fewer while actively lashing — that one base is drawn
// separately, unbatched, by _drawIndividualLashTentacles instead, since
// simultaneous lashes are rare/bounded by fire cadence rather than
// formation size, so batching them wouldn't buy much). Points-per-path
// comes from Config.enemy.drifter.tentacleSegs + 1, matching
// DrifterEnemy._tentaclePaths' own shape.
const _TENTACLE_BASE_COUNT = DRIFTER_TENTACLE_BASES.length;
const _TENTACLE_PTS = Config.enemy.drifter.tentacleSegs + 1;
const _mkTentaclePool = () => Array.from({ length: DRIFTER_MAX_BATCH * _TENTACLE_BASE_COUNT }, () =>
  ({ points: Array.from({ length: _TENTACLE_PTS }, () => [0, 0]), closed: false }));
const _drifterNormalTentacles = _mkTentaclePool();
const _drifterFlashTentacles  = _mkTentaclePool();
const _sweeperNormalTentacles = _mkTentaclePool();
const _sweeperFlashTentacles  = _mkTentaclePool();
const _diverNormalTentacles   = _mkTentaclePool();
const _diverFlashTentacles    = _mkTentaclePool();
const _weaverNormalTentacles  = _mkTentaclePool();
const _weaverFlashTentacles   = _mkTentaclePool();

export class WaveManager {
  /**
   * @param {'survival'|'mission'} mode  selects which independent config pair this WaveManager reads for the lifetime of the instance — `Config.waves`/`Config.bossSchedule.survival` for 'survival', `Config.missionWaves`/`Config.bossSchedule.mission` for 'mission'. See `_resolveLevelAndBoss` and Config.mission's own doc for why the two are kept apart.
   * @param {number} level  1-based. Values beyond the mode's config array reuse the last entry.
   * @param {import('./Barrier.js').Barrier} barrier  used by Bouncer clones (repeated bounces) and Diver/Weaver clones (one-shot dive-through impact) to detect/damage the barrier
   * @param {import('./HUD.js').HUD} hud  score is awarded directly onto it on kill; gold is collected via GoldPickups instead — see handleBulletHit/_rewardFor/checkGoldPickup
   * @param {import('../core/ScreenShake.js').ScreenShake} screenShake  triggered on barrier impacts — see the onBarrierHit closure below; kill-triggered shake/hit-stop instead lives in GameplayScene, driven by handleBulletHit's return value
   * @param {import('./PowerUps.js').PowerUps} powerUps  owned by GameplayScene, not this class — a fresh WaveManager is constructed every level, but an uncollected pickup shouldn't vanish with the old one, so the SAME pool instance is handed to each new WaveManager across level transitions. See GoldPickups' own param for why.
   * @param {import('./GoldPickups.js').GoldPickups} goldPickups  same cross-level-survival reasoning as `powerUps` above
   * @param {number} [dropChanceMultiplier]  multiplies both Config.powerUps.dropChance and Config.gold.dropChance for this WaveManager's whole lifetime — see _maybeDropPowerUp/_maybeDropGold. Defaults to 1 (no change); GameplayScene passes a boosted value for a run that claimed a Lucky Drop daily reward (see Config.dailyReward.luckyDrop, core/DailyReward.js's consumeLuckyDrop).
   */
  constructor(mode, level, barrier, hud, screenShake, powerUps, goldPickups, dropChanceMultiplier = 1) {
    this._hud     = hud;
    this._barrier = barrier; // direct reference — needed by checkPowerUpPickup to heal it outside the onBarrierHit closure below
    this._dropChanceMultiplier = dropChanceMultiplier;

    this._resolveLevelAndBoss(mode, level);
    this._buildBarrierCallbacks(barrier, screenShake);

    // Player bullet damage scales with level — see Config.player.damage/damagePerLevel.
    this._playerDamage = Config.player.damage + (level - 1) * Config.player.damagePerLevel;
    // Every enemy attack's damage-to-player scales up the same way, on the
    // enemy side — see Config.enemy.damageGrowthPerLevel's own doc. Applied
    // at the point checkPlayerHit/the rocket+drifter onPlayerHit callbacks
    // below tally damage, not baked into each Config field, so every attack
    // source (including every boss's) gets it for free from one place.
    this._enemyDamageMultiplier = 1 + (level - 1) * Config.enemy.damageGrowthPerLevel;

    this._totalToSpawn = this._waveCfg.enemies.reduce((s, g) => s + g.count, 0);
    this._spawnIdx   = 0;
    this._allSpawned = false;
    // Seeded with a short delay (Config.waves/missionWaves.startDelay) rather
    // than 0 so the player gets a beat to breathe before the level's first
    // enemy group starts spawning — see _resolveLevelAndBoss for `_wavesCfg`.
    this._spawnTimer = this._wavesCfg.startDelay ?? 0;

    // Accumulates damage from sources whose "did it hit the player" check
    // naturally happens inside their own update() (Rockets/DrifterProjectiles
    // detect proximity/arrival there) rather than via an external point-test —
    // checkPlayerHit reads and clears this each frame alongside the sources
    // it tests directly (enemy bullets, sniper bullets, bouncer contact).
    this._pendingPlayerDamage = 0;

    this._age = 0; // seconds since this WaveManager was built — drives the entry-invulnerable hull blink, see _drawHullBatches
    this._enemies = [];
    this._boss    = null; // set by _spawnNext on a boss level — see renderBossHealthBar
    this._groupWarning = null; // pending tentacle-family formation entry marker — see _buildGroupWarning
    this._reflectorWarning = null; // pending single-Reflector spawn marker — see _buildReflectorWarning
    // Meteor's own ambient spawn timer — entirely independent of the
    // group-based `_spawnTimer`/`_spawnIdx` above, since Meteor is never
    // part of `_waveCfg.enemies` (see MeteorEnemy.js's class doc and
    // _spawnMeteor/_rollMeteorSpawnInterval below).
    this._meteorSpawnTimer = this._rollMeteorSpawnInterval();

    this._buildProjectilePools();
    this._buildParticlePools();

    this._powerUps    = powerUps;    // not owned here — see constructor doc
    this._goldPickups = goldPickups; // not owned here — see constructor doc

    // Same audio file across all enemy types; volume set per-play (see
    // _playExplosionSfx) since it varies by which type died.
    this._sfxPool = new AudioPool(Config.enemy.scout.audio.src, Config.enemy.scout.audio.poolSize);

    this._buildFireCallbacks();

    this._waveClear = false;
  }

  /**
   * Resolves which mode-specific wave content applies, and — every
   * `everyNLevels` levels per that mode's OWN boss schedule
   * (Config.bossSchedule.survival or .mission, see class doc) — which boss
   * takes over the wave entirely. Checked against the raw level number
   * rather than read from the mode's `levels` array (which only defines a
   * handful of entries), so boss levels keep recurring past the end of that
   * array too. Sets `_mode`, `_level`, `_wavesCfg`, `_isBossLevel`,
   * `_bossKey`, `_bossCfg`, `_waveCfg`.
   */
  _resolveLevelAndBoss(mode, level) {
    this._mode = mode;
    // Entirely separate config objects per mode — see class doc and
    // Config.mission's own doc for why Mission/Survival content is kept apart.
    this._wavesCfg = mode === 'mission' ? Config.missionWaves : Config.waves;
    const bossSchedule = Config.bossSchedule[mode];
    const levels = this._wavesCfg.levels;
    this._level = level;
    // A boss wave completely replaces the level's normal roster. This
    // synthetic single-group config feeds the exact same spawn machinery
    // every other level already uses (`_totalToSpawn`/`_groupForIdx`/
    // `_spawnNext`) — see `_spawnNext`'s own 'boss' branch for how that
    // group actually gets built.
    this._isBossLevel = level % bossSchedule.everyNLevels === 0;
    // Which boss appears is read off the active mode's roster, cycling once
    // every boss has had a turn (1st boss-level encounter → roster[0], 2nd →
    // roster[1], 3rd → roster[0] again, ...) — see BOSS_CLASSES above for
    // the matching class lookup used in _spawnNext. Boss DESIGNS
    // (Config.boss[key]) are shared across modes — only the schedule
    // deciding WHEN/WHICH differs. `_bossCfg` falls back to scout1 on
    // non-boss levels purely so `_bossParticles` below always has a valid
    // (if never-emitted) color to construct with.
    this._bossKey = null;
    this._bossCfg = Config.boss.scout1;
    if (this._isBossLevel) {
      const bossEncounterNum = level / bossSchedule.everyNLevels; // 1, 2, 3, ...
      this._bossKey = bossSchedule.roster[(bossEncounterNum - 1) % bossSchedule.roster.length];
      this._bossCfg = Config.boss[this._bossKey];
    }
    // Content-index resolution differs by mode once `level` runs past the
    // array: Mission Mode's 50-level campaign just ends (Config.mission.count
    // caps the run before this ever matters, so clamping to the last entry is
    // harmless dead-code headroom); Survival Mode is endless, so it WRAPS
    // back to index 0 (level 1's content) via modulo instead — the same
    // 50-level roster repeats indefinitely, reading as harder each loop
    // purely because `level` itself (used for health/damage scaling and the
    // boss roster's own cycling position below) is never wrapped, only this
    // content lookup is — see the doc comment above Config.waves.levels.
    const levelIdx = mode === 'survival'
      ? (level - 1) % levels.length
      : Math.min(level - 1, levels.length - 1);
    this._waveCfg = this._isBossLevel
      ? { enemies: [{ type: 'boss', count: 1, spawnInterval: 0 }] }
      : levels[levelIdx];
  }

  /** Sets `_barrierSurfaceY`, `_onBarrierHit`, `_onDrifterBarrierHit` — shared by every attack source that can hit the barrier. */
  _buildBarrierCallbacks(barrier, screenShake) {
    this._barrierSurfaceY = (x) => barrier.surfaceY(x);
    // `damage` is explicit per-call, not hardcoded here, since multiple
    // attack sources now share this same callback with their own values —
    // Bouncer's per-bounce chip damage, Diver/Weaver's one-shot impact.
    this._onBarrierHit = (x, damage) => {
      barrier.takeDamage(damage);
      barrier.pulse(x);
      screenShake.trigger(Config.screenShake.barrierTrauma);
    };
    // Diver/Weaver's own barrier-impact callback — layers that same barrier
    // damage/pulse/shake on top of the death explosion + SFX their own kind
    // already gets from a player-bullet kill (see handleBulletHit's
    // `_drifterVarietyAssets` use), since a barrier impact destroys the
    // clone too (unlike Bouncer, which bounces off and stays alive, so it
    // never gets an explosion here). No score/gold reward, on purpose — this
    // is the player FAILING to intercept it, not a kill.
    this._onDrifterBarrierHit = (x, y, damage, variant) => {
      this._onBarrierHit(x, damage);
      const { particles, audio } = this._drifterVarietyAssets(variant);
      particles.emit(x, y);
      this._playExplosionSfx(audio.volume);
    };
    // Meteor's own barrier-impact callback — same shape as
    // `_onDrifterBarrierHit` above (barrier hit + explosion + SFX, no score/
    // gold — the player failed to intercept it, not a kill), just without a
    // variant lookup since Meteor has only one palette.
    this._onMeteorBarrierHit = (x, y, damage) => {
      this._onBarrierHit(x, damage);
      this._meteorParticles.emit(x, y);
      this._playExplosionSfx(Config.enemy.meteor.audio.volume);
    };
  }

  /** Constructs every projectile pool (enemy bullets, sniper/spiral bullets, rockets, drifter lashes) and their fire-and-forget impact callbacks. */
  _buildProjectilePools() {
    this._enemyBullets  = new EnemyBullets();
    // Replicator fires the exact same straight-aimed-capsule bullet as
    // Scout, just tinted to its own turquoise-cyan hull instead of Scout's
    // magenta — a separate pool instance rather than a shared one so each
    // can batch-render in a single strokePaths call at its own color.
    this._replicatorBullets = new EnemyBullets(Config.enemy.replicator.bulletColor);
    // Boss #1 ("Scout Prime")'s own phase-1 aimed bullets — same straight-
    // aimed capsule as Scout, tinted to the boss's own hull red instead of
    // Scout's magenta, same reasoning as Replicator's own pool above.
    this._bossBullets = new EnemyBullets(Config.boss.scout1.color);
    this._sniperBullets = new SniperBullets();
    // Spitter's glob→shrapnel chain — built leaf-first (fragment pool, then
    // the seed pool that fans out into it), same dependency order as every
    // other multi-stage cascade below (Tetra/Nova/Phoenix/Electron). The
    // fan-out formula lives HERE, not in SpitterSeedBullets/SpitterBullets —
    // same "pool reports WHEN/WHERE/heading, WaveManager decides WHAT" split
    // those chains already keep.
    this._spitterBullets = new SpitterBullets();
    this._spitterSeedBullets = new SpitterSeedBullets({
      onScatter: (x, y, angle) => {
        const { fragment } = Config.enemy.spitter;
        const start = angle - fragment.spreadAngle / 2;
        const step  = fragment.count > 1 ? fragment.spreadAngle / (fragment.count - 1) : 0;
        for (let i = 0; i < fragment.count; i++) {
          this._spitterBullets.fire(x, y, start + i * step);
        }
      },
    });
    // The normal Tetra enemy's own seed→fragment scatter (TetraEnemy.js) —
    // separate pools from the boss's own TetraSeedBullets/TetraBullets below,
    // at this type's own (weaker) Config.enemy.tetra tuning, since several
    // clones can be alive at once sharing this ONE pair of pools.
    this._tetraEnemyBullets = new TetraEnemyBullets();
    this._tetraEnemySeedBullets = new TetraEnemySeedBullets({
      onDetonate: (x, y) => {
        const { fragment } = Config.enemy.tetra;
        const startAngle = Math.random() * Math.PI * 2;
        const angleStep = (Math.PI * 2) / fragment.count;
        for (let i = 0; i < fragment.count; i++) {
          this._tetraEnemyBullets.fire(x, y, startAngle + i * angleStep);
        }
      },
    });
    this._spiralBullets = new SpiralBullets();
    this._tetraBullets  = new TetraBullets();
    // A Tetra seed's `onDetonate` fans out into `fragment.count` shrapnel
    // pieces evenly spaced around a full ring — the fan-out formula lives
    // HERE (not in TetraSeedBullets/TetraBoss), same "pool reports WHEN,
    // WaveManager decides WHAT" split Nova's own onDetonate below already
    // keeps, just an even ring instead of Nova's golden-angle spiral.
    this._tetraSeedBullets = new TetraSeedBullets({
      onDetonate: (x, y) => {
        const { fragment } = Config.boss.tetra;
        const startAngle = Math.random() * Math.PI * 2;
        const angleStep = (Math.PI * 2) / fragment.count;
        for (let i = 0; i < fragment.count; i++) {
          this._tetraBullets.fire(x, y, startAngle + i * angleStep);
        }
      },
    });
    this._novaBullets   = new NovaBullets();
    // A Nova seed's `onDetonate` fans out into `fragment.count` spiral
    // fragments — see NovaBoss.js's class doc for the golden-angle/
    // speed-step technique that makes straight-line bullets trace a spiral.
    // This fan-out formula lives HERE (not in NovaSeedBullets/NovaBoss) —
    // same "pool reports WHEN, WaveManager decides WHAT" split Rockets'
    // own onDetonate below already keeps.
    this._novaSeedBullets = new NovaSeedBullets({
      onDetonate: (x, y) => {
        const { fragment } = Config.boss.nova;
        const startAngle = Math.random() * Math.PI * 2;
        for (let i = 0; i < fragment.count; i++) {
          const angle = startAngle + i * fragment.angleStep;
          const speed = fragment.baseSpeed + i * fragment.speedStep;
          this._novaBullets.fire(x, y, angle, speed);
        }
      },
    });
    this._pulsorBullets = new PulsorBullets();
    this._zigzagBullets = new ZigzagBullets();
    // Phoenix's fireball cascades through 3 generations — see
    // PhoenixBoss.js's class doc — built leaf-first (sparks, then embers
    // referencing sparks, then fireballs referencing embers), same
    // dependency order as Nova's own fragment-then-seed construction below.
    // A fireball's `onSpread` fans out into `ember.count` embers across
    // `ember.spreadAngle`, centered on the fireball's own heading at the
    // moment it split; an ember's `onScatter` repeats the same trick one
    // generation further, into `spark.count` sparks across the WIDER
    // `spark.spreadAngle` — both fan-out formulas live HERE (not in any of
    // the three pool files), same "pool reports WHEN/WHERE/heading,
    // WaveManager decides WHAT" split every other boss's own seed→fragment
    // chain already keeps.
    this._phoenixSparks = new PhoenixSparks();
    this._phoenixEmbers = new PhoenixEmbers({
      onScatter: (x, y, angle) => {
        const { spark } = Config.boss.phoenix;
        const start = angle - spark.spreadAngle / 2;
        const step  = spark.count > 1 ? spark.spreadAngle / (spark.count - 1) : 0;
        for (let i = 0; i < spark.count; i++) {
          this._phoenixSparks.fire(x, y, start + i * step);
        }
      },
    });
    this._phoenixFireballs = new PhoenixFireballs({
      onSpread: (x, y, angle) => {
        const { ember } = Config.boss.phoenix;
        const start = angle - ember.spreadAngle / 2;
        const step  = ember.count > 1 ? ember.spreadAngle / (ember.count - 1) : 0;
        for (let i = 0; i < ember.count; i++) {
          this._phoenixEmbers.fire(x, y, start + i * step);
        }
      },
    });
    this._electronBolts = new ElectronBolts();
    // Electron's LEFT/RIGHT-tip seed→shard chain — same leaf-first
    // construction order and "seed reports WHEN, WaveManager decides WHAT"
    // fan-out split as Tetra's own seed→fragment chain above.
    this._electronShards = new ElectronShards();
    this._electronSeeds = new ElectronSeeds({
      onDetonate: (x, y) => {
        const { shard } = Config.boss.electron;
        const startAngle = Math.random() * Math.PI * 2;
        const angleStep = (Math.PI * 2) / shard.count;
        for (let i = 0; i < shard.count; i++) {
          this._electronShards.fire(x, y, startAngle + i * angleStep);
        }
      },
    });
    this._electronArcBolts = new ElectronArcBolt();
    this._electronChains = new ElectronChains();
    this._rockets = new Rockets({
      onDetonate: (x, y) => {
        this._rocketeerParticles.emit(x, y);
        this._playExplosionSfx(Config.enemy.rocketeer.audio.volume);
      },
      onPlayerHit: (dmgMult = 1) => { this._pendingPlayerDamage += Config.rocket.damage * this._enemyDamageMultiplier * dmgMult; },
    });
    // Boss #1's own occasional rocket pod (Config.boss.scout1.rocketPod) —
    // a separate pool instance (like `_bossBullets` above) so its rockets
    // render tinted to the boss's own hull red instead of Rocketeer's amber,
    // while sharing every other tunable (speed, homing, damage) with the
    // regular Rocketeer pool above.
    this._bossRockets = new Rockets({
      onDetonate: (x, y) => {
        this._rocketeerParticles.emit(x, y);
        this._playExplosionSfx(Config.enemy.rocketeer.audio.volume);
      },
      onPlayerHit: (dmgMult = 1) => { this._pendingPlayerDamage += Config.rocket.damage * this._enemyDamageMultiplier * dmgMult; },
      color: Config.boss.scout1.color,
      bodyFillColor: Config.boss.scout1.fillColor,
    });
    this._drifterProjectiles = new DrifterProjectiles({
      onImpact: (x, y, color) => {
        let particles = this._drifterParticles;
        if (color === Config.enemy.drifter.sweeper.color) particles = this._sweeperParticles;
        else if (color === Config.enemy.drifter.diver.color) particles = this._diverParticles;
        else if (color === Config.enemy.drifter.weaver.color) particles = this._weaverParticles;
        particles.emit(x, y);
      },
      onPlayerHit: (dmgMult = 1) => { this._pendingPlayerDamage += Config.enemy.drifter.projectileDamage * this._enemyDamageMultiplier * dmgMult; },
    });
  }

  /** Constructs one Particles pool per enemy/boss variant that can die or emit sparks. Reads `_bossCfg`, so must run after `_resolveLevelAndBoss`. */
  _buildParticlePools() {
    this._particles          = new Particles(Config.enemy.scout.color);
    this._rocketeerParticles = new Particles(Config.enemy.rocketeer.color);
    this._sniperParticles    = new Particles(Config.enemy.sniper.color);
    this._spitterParticles   = new Particles(Config.enemy.spitter.color);
    // Also reused for a split's "consumed, not killed" burst — see the
    // dupReady branch in update() — not just a real kill's death effect.
    this._replicatorParticles = new Particles(Config.enemy.replicator.color);
    this._tetraEnemyParticles = new Particles(Config.enemy.tetra.color, Config.enemy.tetra.sparksPerEmit);
    this._drifterParticles   = new Particles(Config.enemy.drifter.color);
    this._sweeperParticles   = new Particles(Config.enemy.drifter.sweeper.color, Config.enemy.drifter.sweeper.sparksPerEmit);
    this._diverParticles     = new Particles(Config.enemy.drifter.diver.color, Config.enemy.drifter.diver.sparksPerEmit);
    this._weaverParticles    = new Particles(Config.enemy.drifter.weaver.color, Config.enemy.drifter.weaver.sparksPerEmit);
    this._bouncerParticles   = new Particles(Config.enemy.bouncer.color, Config.enemy.bouncer.sparksPerEmit);
    this._reflectorParticles = new Particles(Config.enemy.reflector.color);
    this._meteorParticles    = new Particles(Config.enemy.meteor.color, Config.enemy.meteor.sparksPerEmit);
    this._bossParticles      = new Particles(this._bossCfg.color, this._bossCfg.sparksPerEmit);
    this._snakeSegmentParticles = new Particles(Config.boss.snake.color, Config.boss.snake.segment.sparksPerEmit);
    // Skill-bomb-only pool — see _emitSkillBombBursts. Colored to the skill
    // button itself (Config.playerSkill.color) rather than any enemy palette,
    // so the burst reads as "the bomb did this" regardless of which enemies
    // were on screen.
    this._skillBombParticles = new Particles(Config.playerSkill.color, Config.playerSkill.burstSparksPerEmit);
  }

  /** Pre-binds every fire callback (zero closures per frame) and bundles the boss-facing subset into `_bossContext`. Reads the projectile pools and barrier callbacks, so must run after both are built. */
  _buildFireCallbacks() {
    // `damageMult` is only ever passed by a buffed Scout's own onFire call
    // (see Enemy.js) — a regular shot omits it, so `EnemyBullets.fire`'s own
    // default (1) applies and its damage is unaffected.
    this._fireBullet = (ox, oy, tx, ty, damageMult) => this._enemyBullets.fire(ox, oy, tx, ty, damageMult);
    this._fireReplicatorBullet = (ox, oy, tx, ty, damageMult) => this._replicatorBullets.fire(ox, oy, tx, ty, damageMult);
    // BossEnemy.js's own phase-1 aimed bullets — fires into `_bossBullets`
    // (its own red-tinted pool, see `_buildProjectilePools`) rather than the
    // shared Scout pool above, so its bursts read as the boss's own attack.
    this._fireBossBullet = (ox, oy, tx, ty, damageMult) => this._bossBullets.fire(ox, oy, tx, ty, damageMult);
    // `sizeMult`/`swingAngle`/`homingDelay` are only ever passed by
    // BossEnemy.js's occasional rocket pod (see Config.boss.scout1.
    // rocketPod), which fires into `_bossRockets` (its own red-tinted pool,
    // see `_buildProjectilePools`) rather than the shared Rocketeer pool
    // below — a regular Rocketeer's onFire call never reaches this wrapper.
    this._fireRocket = (ox, oy, tx, ty, sizeMult, swingAngle, homingDelay) =>
      this._bossRockets.fire(ox, oy, tx, ty, sizeMult, swingAngle, homingDelay);
    // A regular Rocketeer's onFire call (see Enemy.js) always passes exactly
    // 5 args (ox, oy, tx, ty, damageMult) — a SEPARATE wrapper from
    // `_fireRocket` above (rather than reusing it) because that shared
    // function's own 5th positional param is `sizeMult` (real boss-rocket-pod
    // usage); routing a damage multiplier through that same slot would
    // silently get read as a size scale instead.
    this._fireRocketeerShot = (ox, oy, tx, ty, damageMult) => this._rockets.fire(ox, oy, tx, ty, 1, 0, 0, damageMult);
    // `speedMult` is only ever passed by BossEnemy.js's sniper phase (see
    // Config.boss.scout1.sniperPhase.bulletSpeedMult) — a regular
    // SniperEnemy's onFire call omits it, so `SniperBullets.fire`'s own
    // default (1) applies and its shot is unaffected.
    this._fireSniperBullet = (ox, oy, tx, ty, speedMult) => this._sniperBullets.fire(ox, oy, tx, ty, speedMult);
    // A regular SniperEnemy's own onFire call (see SniperEnemy.js) always
    // passes (ox, oy, tx, ty, damageMult) — a separate wrapper from
    // `_fireSniperBullet` above for the same reason as `_fireRocketeerShot`:
    // that function's 5th positional param is `speedMult` (real boss
    // sniper-phase usage).
    this._fireSniperShot = (ox, oy, tx, ty, damageMult) => this._sniperBullets.fire(ox, oy, tx, ty, 1, damageMult);
    this._fireSpitterSeed = (ox, oy, tx, ty) => this._spitterSeedBullets.fire(ox, oy, tx, ty);
    this._fireTetraEnemySeed = (ox, oy, angle) => this._tetraEnemySeedBullets.fireAngle(ox, oy, angle);
    this._fireSpiralBullet = (ox, oy, angle) => this._spiralBullets.fire(ox, oy, angle);
    this._fireTetraSeed = (ox, oy, angle) => this._tetraSeedBullets.fireAngle(ox, oy, angle);
    this._fireNovaSeed = (ox, oy, tx, ty) => this._novaSeedBullets.fire(ox, oy, tx, ty);
    // Nova's phase-2 bullet-hell volleys fire the SAME seed pool, just in a
    // fixed direction instead of aimed at the player (NovaSeedBullets'
    // `fireAngle` — see NovaBoss._fireVolley) — every one of those seeds
    // still independently spreads into its own spiral burst later, through
    // this exact same onDetonate wiring above.
    this._fireNovaSeedAngle = (ox, oy, angle) => this._novaSeedBullets.fireAngle(ox, oy, angle);
    this._firePulsorBullet = (ox, oy, angle, speed) => this._pulsorBullets.fire(ox, oy, angle, speed);
    this._fireZigzagBullet = (ox, oy, angle) => this._zigzagBullets.fire(ox, oy, angle);
    this._firePhoenixFireball = (ox, oy, tx, ty) => this._phoenixFireballs.fire(ox, oy, tx, ty);
    this._fireElectronBolt = (ox, oy, tx, ty) => this._electronBolts.fire(ox, oy, tx, ty);
    this._fireElectronSeed = (ox, oy, angle) => this._electronSeeds.fireAngle(ox, oy, angle);
    this._fireElectronArc = (ox, oy, tx, ty) => this._electronArcBolts.fire(ox, oy, tx, ty);
    this._fireElectronChain = (ox, oy, tx, ty) => this._electronChains.fire(ox, oy, tx, ty);
    this._fireDrifterProjectile = (ox, oy, tx, ty, color) => this._drifterProjectiles.fire(ox, oy, tx, ty, color);
    // Passed into Enemy.js's repositioning so it picks a fresh rest point
    // that's already clear of other enemies, instead of a blind random one
    // — see _findClearRestPoint's own doc for why picking clear beats only
    // reactively separating afterward.
    this._findClearRestPoint = (enemy) => this._findClearRestPointFor(enemy);
    // Called by an Amplifier Bouncer (variant 4) each time its own pulse
    // timer elapses — see BouncerEnemy.update's onBuffPulse param and
    // _applyRandomBuffPulse below for what the pulse actually does.
    this._onAmplifierPulse = (source) => this._applyRandomBuffPulse(source);

    // Every callback a boss could possibly need, bundled as one object — see
    // BossEnemy.update's doc for why a bag-of-callbacks beats positional
    // args once more than one boss class (with different subsets of
    // callbacks) shares the same generic update() call site below.
    // barrierSurfaceY/onBarrierHit are the same closures a regular Bouncer
    // gets (see the 'bouncer' branch just below) — Bouncer Primal is the
    // only boss that currently reads them; fireDrifterProjectile is the
    // same closure a regular Drifter's lash gets — only Snake's head reads
    // it. Every boss receives the full bag regardless.
    this._bossContext = {
      fireBullet: this._fireBossBullet,
      fireRocket: this._fireRocket,
      fireSniperBullet: this._fireSniperBullet,
      fireSpiralBullet: this._fireSpiralBullet,
      fireTetraSeed: this._fireTetraSeed,
      fireNovaSeed: this._fireNovaSeed,
      fireNovaSeedAngle: this._fireNovaSeedAngle,
      firePulsorBullet: this._firePulsorBullet,
      fireZigzagBullet: this._fireZigzagBullet,
      firePhoenixFireball: this._firePhoenixFireball,
      fireElectronBolt: this._fireElectronBolt,
      fireElectronSeed: this._fireElectronSeed,
      fireElectronArc: this._fireElectronArc,
      fireElectronChain: this._fireElectronChain,
      fireDrifterProjectile: this._fireDrifterProjectile,
      barrierSurfaceY: this._barrierSurfaceY,
      onBarrierHit: this._onBarrierHit,
    };

    // The normal Tetra enemy's own small context bag — same shape as
    // `_bossContext` above but scoped to only what TetraEnemy.update actually
    // reads (see that class's own doc). No barrier callbacks — this type
    // never touches the barrier, only its own move/fire loop.
    this._tetraEnemyContext = {
      fireTetraEnemySeed: this._fireTetraEnemySeed,
    };
  }

  /**
   * An Amplifier Bouncer's periodic pulse (see BouncerEnemy.js's variant 4
   * doc) — rolls ONE random buff kind ('heal'|'fireRate'|'damage'|'speed',
   * never more than one per pulse) and applies it to every OTHER live enemy
   * of the "standard roster" (BUFF_ELIGIBLE_TYPES) currently in `_enemies`.
   * 'heal' is an instant, uncapped-duration application (EnemyCombat.
   * applyHeal, capped at the target's own `_maxHealth`); the other three
   * grant a temporary multiplier that decays after `buff.duration` seconds
   * (EnemyCombat.grantBuff/tickBuff) — a fresh grant of the same kind before
   * it expires just refreshes the timer rather than stacking. `source`
   * (the Amplifier itself) is excluded — it never buffs itself. Returns the
   * chosen kind's color (BUFF_KIND_COLORS) so BouncerEnemy.update can flash
   * its screen-wide pulse ring in that color — see BouncerEnemy.js's
   * `onBuffPulse` doc.
   * @param {import('./BouncerEnemy.js').BouncerEnemy} source
   * @returns {string}
   */
  _applyRandomBuffPulse(source) {
    const buffCfg = Config.enemy.bouncer.amplifier.buff;
    const kind = BUFF_KINDS[Math.floor(Math.random() * BUFF_KINDS.length)];
    for (let i = 0; i < this._enemies.length; i++) {
      const e = this._enemies[i];
      if (e === source || !e.alive || !BUFF_ELIGIBLE_TYPES.has(e.type)) continue;
      if (kind === 'heal') applyHeal(e, buffCfg.healAmount);
      else grantBuff(e, kind, buffCfg[`${kind}Mult`], buffCfg.duration);
    }
    return BUFF_KIND_COLORS[kind];
  }

  /**
   * @param {number} dt
   * @param {number} playerX
   * @param {number} playerY
   */
  update(dt, playerX, playerY) {
    this._age += dt;
    // All particle/projectile systems drain past _waveClear so effects finish
    // (and keep moving/culling normally instead of freezing mid-flight)
    // before isDone returns true and the level transitions.
    this._particles.update(dt);
    this._rocketeerParticles.update(dt);
    this._sniperParticles.update(dt);
    this._spitterParticles.update(dt);
    this._tetraEnemyParticles.update(dt);
    this._drifterParticles.update(dt);
    this._sweeperParticles.update(dt);
    this._diverParticles.update(dt);
    this._weaverParticles.update(dt);
    this._bouncerParticles.update(dt);
    this._reflectorParticles.update(dt);
    this._meteorParticles.update(dt);
    this._bossParticles.update(dt);
    this._snakeSegmentParticles.update(dt);
    this._skillBombParticles.update(dt);
    this._rockets.update(dt, playerX, playerY);
    this._bossRockets.update(dt, playerX, playerY);
    this._drifterProjectiles.update(dt, playerX, playerY);
    this._enemyBullets.update(dt);
    this._bossBullets.update(dt);
    this._replicatorBullets.update(dt);
    this._sniperBullets.update(dt);
    this._spitterSeedBullets.update(dt);
    this._spitterBullets.update(dt);
    this._tetraEnemySeedBullets.update(dt);
    this._tetraEnemyBullets.update(dt);
    this._spiralBullets.update(dt);
    this._tetraSeedBullets.update(dt);
    this._tetraBullets.update(dt);
    this._novaBullets.update(dt);
    this._novaSeedBullets.update(dt);
    this._pulsorBullets.update(dt);
    this._zigzagBullets.update(dt);
    this._phoenixFireballs.update(dt);
    this._phoenixEmbers.update(dt);
    this._phoenixSparks.update(dt);
    this._electronBolts.update(dt);
    this._electronSeeds.update(dt);
    this._electronShards.update(dt);
    this._electronArcBolts.update(dt);
    this._electronChains.update(dt);

    if (this._waveClear) return;

    // ── Spawn ─────────────────────────────────────────────────────────────────
    // When `simultaneous` is false, a new group can't start spawning until
    // every enemy from the previous group has been cleared from the screen —
    // only one enemy type is ever active at a time.
    //
    // A FORMATION_TYPES group (the tentacle family) doesn't spawn the instant
    // its turn comes up: `_groupWarning` holds it for one warning beat first
    // (see _buildGroupWarning/_renderGroupWarning) so the player sees WHERE
    // the whole formation is about to enter before it does. A 'reflector'
    // group gets the same treatment via `_reflectorWarning` (see
    // _buildReflectorWarning/_renderReflectorWarning) — a pinpoint reticle
    // for just the one spawn point instead of a whole shared path, so the
    // player sees this one coming too rather than it just appearing.
    if (!this._allSpawned) {
      if (this._groupWarning) {
        this._groupWarning.age += dt;
        if (this._groupWarning.age >= this._groupWarning.duration) {
          this._spawnFormation(this._groupWarning.type, this._groupWarning.path);
          this._groupWarning = null;
          const nextGroup = this._groupForIdx(this._spawnIdx);
          this._spawnTimer = nextGroup ? nextGroup.spawnInterval : 1;
        }
      } else if (this._reflectorWarning) {
        this._reflectorWarning.age += dt;
        if (this._reflectorWarning.age >= this._reflectorWarning.duration) {
          this._spawnReflectorAt(this._reflectorWarning.x);
          this._reflectorWarning = null;
          const nextGroup = this._groupForIdx(this._spawnIdx);
          this._spawnTimer = nextGroup ? nextGroup.spawnInterval : 1;
        }
      } else {
        this._spawnTimer -= dt;
        if (this._spawnTimer <= 0 && this._spawnIdx < this._totalToSpawn) {
          const group = this._groupForIdx(this._spawnIdx);
          const groupChanged = this._spawnIdx > 0 && group !== this._groupForIdx(this._spawnIdx - 1);
          const simultaneous = this._waveCfg.simultaneous ?? this._wavesCfg.simultaneous ?? true;
          const blocked = simultaneous === false && groupChanged && this._enemies.length > 0;

          if (!blocked) {
            if (FORMATION_TYPES.has(group?.type)) {
              this._groupWarning = this._buildGroupWarning(group.type);
            } else if (group?.type === 'reflector') {
              this._reflectorWarning = this._buildReflectorWarning();
            } else {
              this._spawnNext();
              const nextGroup = this._groupForIdx(this._spawnIdx);
              this._spawnTimer = nextGroup ? nextGroup.spawnInterval : 1;
            }
          } else {
            this._spawnTimer = 0.25; // recheck shortly until the screen clears
          }
        }
      }

      // Meteor's own ambient hazard timer — entirely independent of the
      // group-warning/spawn-blocking logic above (it's not part of
      // `_waveCfg.enemies`, see MeteorEnemy.js's class doc), but still only
      // ticks while `!this._allSpawned` so a level can still actually finish
      // once its real roster AND every straggling meteor are gone, rather
      // than raining forever.
      this._meteorSpawnTimer -= dt;
      if (this._meteorSpawnTimer <= 0) {
        this._spawnMeteor();
        this._meteorSpawnTimer = this._rollMeteorSpawnInterval();
      }
    }

    // ── Update enemies ────────────────────────────────────────────────────────
    let pendingReplicas = null; // collected below, pushed after the loop — see the dupReady branch
    for (let i = 0; i < this._enemies.length; i++) {
      const e = this._enemies[i];
      if (e.type === 'bouncer') {
        e.update(dt, this._barrierSurfaceY, this._onBarrierHit, this._onAmplifierPulse);
        continue;
      }
      if (e.type === 'meteor') {
        e.update(dt, this._barrierSurfaceY, this._onMeteorBarrierHit);
        continue;
      }
      if (e.type === 'drifter') {
        // Diver/Weaver clones dive straight through where the barrier sits
        // and damage + explode on impact (see DrifterEnemy.update and
        // _onDrifterBarrierHit above) — drifter/sweeper ignore these two
        // extra params entirely, same shape as Bouncer above.
        e.update(dt, playerX, playerY, this._fireDrifterProjectile, this._barrierSurfaceY, this._onDrifterBarrierHit);
        continue;
      }
      if (e.type === 'reflector') {
        e.update(dt);
        continue;
      }
      if (e.type === 'boss') {
        e.update(dt, playerX, playerY, this._bossContext);
        continue;
      }
      if (e.type === 'tetra') {
        e.update(dt, playerX, playerY, this._tetraEnemyContext);
        continue;
      }
      if (e.type === 'snakeSegment') {
        e.update(dt, playerX, playerY, this._fireDrifterProjectile);
        continue;
      }
      let cb;
      if      (e.type === 'rocketeer')  cb = this._fireRocketeerShot;
      else if (e.type === 'sniper')     cb = this._fireSniperShot;
      else if (e.type === 'spitter')    cb = this._fireSpitterSeed;
      else if (e.type === 'replicator') cb = this._fireReplicatorBullet;
      else                              cb = this._fireBullet;
      // Sniper's update() signature simply doesn't read this 5th arg — only
      // Enemy.js (Scout/Rocketeer/Replicator) uses it, for repositioning.
      e.update(dt, playerX, playerY, cb, this._findClearRestPoint);

      // Replicator's split telegraph finished — see Enemy.js's duplication
      // doc. `dupReady` is a real getter on every Enemy instance but only
      // ever true for a Replicator (every other type's cfg has no
      // `duplicate` key), so this check is cheap and harmless for the rest.
      // Collected into `pendingReplicas` rather than pushed straight into
      // `this._enemies` mid-loop — same "drain after the loop" shape the
      // boss-summon drain just below already uses — so a same-frame split
      // doesn't get visited a second time by this same iteration.
      if (e.dupReady) {
        if (this._countType('replicator') < Config.enemy.replicator.duplicate.maxAlive) {
          this._replicatorParticles.emit(e.x, e.y);
          (pendingReplicas ??= []).push(...e.drainDuplicates(this._healthBonus(e._cfg)));
        } else {
          e.cancelDuplicate(); // at the concurrent cap — fizzle, try again after another full delay
        }
      }
    }

    this._resolveOverlaps();

    // Time-based summons (currently only Snake's growth tick — see
    // SnakeBoss.update) drain here every frame, unlike Bouncer Primal's
    // on-hit summons which only ever queue inside handleBulletHit and are
    // drained there. Both share the exact same generic drainSummons()
    // interface, so this is harmless (and simply empty) for any boss whose
    // summons are hit-triggered instead of time-triggered.
    if (this._boss?.drainSummons) {
      for (const summon of this._boss.drainSummons()) this._enemies.push(summon);
    }
    if (pendingReplicas) this._enemies.push(...pendingReplicas);

    // Remove dead enemies (compact in-place, no allocation). A non-finite
    // x/y (which should never happen, but see the warning below if it ever
    // does) is treated as dead too — such an enemy can never again be
    // rendered, hit by a player bullet, or reached by the skill bomb's own
    // bounds check (every comparison against NaN is false, so it would
    // otherwise silently pass that check forever) — left alone it would sit
    // in `_enemies` permanently blocking wave-clear with nothing visibly
    // wrong on screen to explain why.
    let w = 0;
    for (let i = 0; i < this._enemies.length; i++) {
      const e = this._enemies[i];
      if (e.alive && (!Number.isFinite(e.x) || !Number.isFinite(e.y))) {
        console.warn(`WaveManager: dropping stuck enemy (type=${e.type}) with a non-finite position (${e.x}, ${e.y})`);
        e.alive = false;
      }
      if (e.alive) {
        if (w !== i) this._enemies[w] = this._enemies[i];
        w++;
      }
    }
    this._enemies.length = w;

    if (this._allSpawned && this._enemies.length === 0) this._waveClear = true;
  }

  /**
   * PowerUps/GoldPickups are deliberately NOT rendered here — see the
   * constructor doc — GameplayScene draws them itself, unconditionally,
   * so an uncollected pickup stays visible even while this WaveManager
   * doesn't exist yet (the level-intro screen between waves).
   * @param {import('../core/Renderer.js').Renderer} renderer
   */
  render(renderer) {
    this._renderProjectiles(renderer);
    this._renderEngineFlames(renderer);
    this._renderHullBatches(renderer);
    this._renderDrifterTentacles(renderer);
    this._renderEngineCores(renderer);
    this._renderSniperExtras(renderer);
    this._renderIndividualEnemies(renderer);
    this._renderGroupWarning(renderer);
    this._renderReflectorWarning(renderer);
    this._renderExplosions(renderer);
  }

  /** Projectile pools — enemy bullets, sniper bullets, homing rockets, drifter orbs. */
  _renderProjectiles(renderer) {
    this._enemyBullets.render(renderer);
    this._bossBullets.render(renderer);
    this._replicatorBullets.render(renderer);
    this._sniperBullets.render(renderer);
    this._spitterSeedBullets.render(renderer);
    this._spitterBullets.render(renderer);
    this._tetraEnemySeedBullets.render(renderer);
    this._tetraEnemyBullets.render(renderer);
    this._spiralBullets.render(renderer);
    this._tetraSeedBullets.render(renderer);
    this._tetraBullets.render(renderer);
    this._novaBullets.render(renderer);
    this._novaSeedBullets.render(renderer);
    this._pulsorBullets.render(renderer);
    this._zigzagBullets.render(renderer);
    this._phoenixFireballs.render(renderer);
    this._phoenixEmbers.render(renderer);
    this._phoenixSparks.render(renderer);
    this._electronBolts.render(renderer);
    this._electronSeeds.render(renderer);
    this._electronShards.render(renderer);
    this._electronArcBolts.render(renderer);
    this._electronChains.render(renderer);
    this._rockets.render(renderer);
    this._bossRockets.render(renderer);
    this._drifterProjectiles.render(renderer);
  }

  /** Engine exhaust — must render behind hulls (Drifter/Bouncer/Reflector have no engine flame). */
  _renderEngineFlames(renderer) {
    for (let i = 0; i < this._enemies.length; i++) {
      const e = this._enemies[i];
      if (e.type === 'drifter' || e.type === 'bouncer' || e.type === 'boss' || e.type === 'tetra' || e.type === 'snakeSegment' || e.type === 'reflector' || e.type === 'meteor') continue;
      e.renderFlame(renderer);
    }
  }

  /**
   * World-transform every batchable enemy's hull into its (type × flash)
   * pool, then draw each non-empty pool in one fillStrokePaths call — keeps
   * GPU shadow-blur passes flat regardless of enemy count. Drifter/Bouncer
   * hulls vary per-clone and are rendered individually in
   * _renderIndividualEnemies instead. Split into an assign pass (writes
   * world-space points into the pools, returns per-pool counts) and a draw
   * pass (issues the actual fillStrokePaths calls) — two distinguishable
   * jobs glued into one call site below.
   */
  _renderHullBatches(renderer) {
    const counts = this._assignHullBatches();
    this._drawHullBatches(renderer, counts);
  }

  /** Walks live enemies, world-transforms each batchable one's hull into its (type × flash) pool, and returns how many landed in each pool. */
  _assignHullBatches() {
    let scoutNormalCount = 0, rocketeerNormalCount = 0, sniperNormalCount = 0, spitterNormalCount = 0, replicatorNormalCount = 0, flashCount = 0;
    let scoutInvulnerableCount = 0, rocketeerInvulnerableCount = 0, sniperInvulnerableCount = 0, spitterInvulnerableCount = 0, replicatorInvulnerableCount = 0;
    let drifterNormalCount = 0, drifterFlashCount = 0, sweeperNormalCount = 0, sweeperFlashCount = 0,
        diverNormalCount = 0, diverFlashCount = 0, weaverNormalCount = 0, weaverFlashCount = 0;

    for (let i = 0; i < this._enemies.length; i++) {
      const e = this._enemies[i];
      if (e.type === 'bouncer' || e.type === 'boss' || e.type === 'tetra' || e.type === 'snakeSegment' || e.type === 'reflector' || e.type === 'meteor') continue; // rendered individually/batched separately below
      if (e.type === 'drifter') {
        if (!e._visible) continue;
        const isFlash = e._hitFlash > 0;
        let pool, idx;
        if (e._variant === 2) {
          pool = isFlash ? _sweeperFlashHulls : _sweeperNormalHulls;
          idx  = isFlash ? sweeperFlashCount++ : sweeperNormalCount++;
        } else if (e._variant === 3) {
          pool = isFlash ? _diverFlashHulls : _diverNormalHulls;
          idx  = isFlash ? diverFlashCount++ : diverNormalCount++;
        } else if (e._variant === 4) {
          pool = isFlash ? _weaverFlashHulls : _weaverNormalHulls;
          idx  = isFlash ? weaverFlashCount++ : weaverNormalCount++;
        } else {
          pool = isFlash ? _drifterFlashHulls : _drifterNormalHulls;
          idx  = isFlash ? drifterFlashCount++ : drifterNormalCount++;
        }
        if (idx >= pool.length) continue; // pool exhausted — skip drawing this clone's hull
        const c    = e._cosA, s = e._sinA;
        const path = pool[idx];
        for (let j = 0; j < _DRIFTER_PTS; j++) {
          const lx = DRIFTER_BODY_PTS[j][0];
          const ly = DRIFTER_BODY_PTS[j][1];
          path.points[j][0] = e.x + c * lx - s * ly;
          path.points[j][1] = e.y + s * lx + c * ly;
        }
        continue;
      }
      const isFlash = e._hitFlash > 0;
      let pool, idx;
      if (e._entryInvulnerable) {
        if (e.type === 'rocketeer') {
          pool = _rocketeerInvulnerableHulls;  idx = rocketeerInvulnerableCount++;
        } else if (e.type === 'sniper') {
          pool = _sniperInvulnerableHulls;     idx = sniperInvulnerableCount++;
        } else if (e.type === 'spitter') {
          pool = _spitterInvulnerableHulls;    idx = spitterInvulnerableCount++;
        } else if (e.type === 'replicator') {
          pool = _replicatorInvulnerableHulls; idx = replicatorInvulnerableCount++;
        } else {
          pool = _scoutInvulnerableHulls;      idx = scoutInvulnerableCount++;
        }
      } else if (isFlash) {
        pool = _flashHulls;            idx = flashCount++;
      } else if (e.type === 'rocketeer') {
        pool = _rocketeerNormalHulls;  idx = rocketeerNormalCount++;
      } else if (e.type === 'sniper') {
        pool = _sniperNormalHulls;     idx = sniperNormalCount++;
      } else if (e.type === 'spitter') {
        pool = _spitterNormalHulls;    idx = spitterNormalCount++;
      } else if (e.type === 'replicator') {
        pool = _replicatorNormalHulls; idx = replicatorNormalCount++;
      } else {
        pool = _scoutNormalHulls;      idx = scoutNormalCount++;
      }
      // Every one of these pools is sized MAX_BATCH — guards against more
      // concurrent enemies of one (type × flash) bucket being on screen at
      // once than that, the same way the Drifter pools below already do.
      // Replicator is the one type that can actually grow past a level's
      // authored spawn count on its own (see Enemy.js's duplication doc),
      // so this used to be reachable without it ever having been hit before.
      if (idx >= pool.length) continue;
      const c    = Math.cos(e.angle);
      const s    = Math.sin(e.angle);
      const path = pool[idx];
      for (let j = 0; j < _PTS; j++) {
        const lx = SCOUT_HULL_PTS[j][0];
        const ly = SCOUT_HULL_PTS[j][1];
        path.points[j][0] = e.x + c * lx - s * ly;
        path.points[j][1] = e.y + s * lx + c * ly;
      }
    }

    return {
      scoutNormalCount, rocketeerNormalCount, sniperNormalCount, spitterNormalCount, replicatorNormalCount, flashCount,
      scoutInvulnerableCount, rocketeerInvulnerableCount, sniperInvulnerableCount, spitterInvulnerableCount, replicatorInvulnerableCount,
      drifterNormalCount, drifterFlashCount, sweeperNormalCount, sweeperFlashCount,
      diverNormalCount, diverFlashCount, weaverNormalCount, weaverFlashCount,
    };
  }

  /** Issues one fillStrokePaths call per non-empty pool `_assignHullBatches` just filled. */
  _drawHullBatches(renderer, counts) {
    const {
      scoutNormalCount, rocketeerNormalCount, sniperNormalCount, spitterNormalCount, replicatorNormalCount, flashCount,
      scoutInvulnerableCount, rocketeerInvulnerableCount, sniperInvulnerableCount, spitterInvulnerableCount, replicatorInvulnerableCount,
      drifterNormalCount, drifterFlashCount, sweeperNormalCount, sweeperFlashCount,
      diverNormalCount, diverFlashCount, weaverNormalCount, weaverFlashCount,
    } = counts;
    const sCfg  = Config.enemy.scout;
    const rCfg  = Config.enemy.rocketeer;
    const snCfg = Config.enemy.sniper;
    const spCfg = Config.enemy.spitter;
    const rpCfg = Config.enemy.replicator;

    if (scoutNormalCount > 0) renderer.fillStrokePaths(_scoutNormalHulls, {
      fillColor: sCfg.fillColor,  strokeColor: sCfg.color,
      lineWidth:  sCfg.lineWidth, glowBlur:    sCfg.glowBlur,
      glowColor:  sCfg.color,     singleStroke: true,
    }, scoutNormalCount);
    if (rocketeerNormalCount > 0) renderer.fillStrokePaths(_rocketeerNormalHulls, {
      fillColor: rCfg.fillColor,  strokeColor: rCfg.color,
      lineWidth:  rCfg.lineWidth, glowBlur:    rCfg.glowBlur,
      glowColor:  rCfg.color,     singleStroke: true,
    }, rocketeerNormalCount);
    if (sniperNormalCount > 0) renderer.fillStrokePaths(_sniperNormalHulls, {
      fillColor: snCfg.fillColor,  strokeColor: snCfg.color,
      lineWidth:  snCfg.lineWidth, glowBlur:    snCfg.glowBlur,
      glowColor:  snCfg.color,     singleStroke: true,
    }, sniperNormalCount);
    if (spitterNormalCount > 0) renderer.fillStrokePaths(_spitterNormalHulls, {
      fillColor: spCfg.fillColor,  strokeColor: spCfg.color,
      lineWidth:  spCfg.lineWidth, glowBlur:    spCfg.glowBlur,
      glowColor:  spCfg.color,     singleStroke: true,
    }, spitterNormalCount);
    if (replicatorNormalCount > 0) renderer.fillStrokePaths(_replicatorNormalHulls, {
      fillColor: rpCfg.fillColor,  strokeColor: rpCfg.color,
      lineWidth:  rpCfg.lineWidth, glowBlur:    rpCfg.glowBlur,
      glowColor:  rpCfg.color,     singleStroke: true,
    }, replicatorNormalCount);
    if (flashCount > 0) renderer.fillStrokePaths(_flashHulls, {
      fillColor: '#ffffff', strokeColor: '#ffffff',
      lineWidth:  sCfg.lineWidth, glowBlur:   sCfg.hitGlowBlur,
      glowColor: '#ffffff', singleStroke: true,
    }, flashCount);

    // Entry-invulnerable variants — same per-type look as the normal draws
    // above, just alpha-blinking (see Config.enemy.entryInvulnerableBlink*'s
    // own doc) so a bullet landing on one with no effect doesn't read as
    // broken. One shared alpha this frame — the batch can't vary alpha
    // per-instance within a single fillStrokePaths call — computed once here
    // rather than per type.
    const invulnBlinkAlpha = 1 - Config.enemy.entryInvulnerableBlinkDepth
      * (0.5 + 0.5 * Math.sin(this._age * Config.enemy.entryInvulnerableBlinkSpeed));
    const invulnerableGroups = [
      { cfg: sCfg,  pool: _scoutInvulnerableHulls,      count: scoutInvulnerableCount },
      { cfg: rCfg,  pool: _rocketeerInvulnerableHulls,  count: rocketeerInvulnerableCount },
      { cfg: snCfg, pool: _sniperInvulnerableHulls,     count: sniperInvulnerableCount },
      { cfg: spCfg, pool: _spitterInvulnerableHulls,    count: spitterInvulnerableCount },
      { cfg: rpCfg, pool: _replicatorInvulnerableHulls, count: replicatorInvulnerableCount },
    ];
    for (const g of invulnerableGroups) {
      if (g.count === 0) continue;
      renderer.fillStrokePaths(g.pool, {
        fillColor: g.cfg.fillColor, strokeColor: g.cfg.color,
        lineWidth:  g.cfg.lineWidth, glowBlur:   g.cfg.glowBlur,
        glowColor:  g.cfg.color,    singleStroke: true,
        alpha: invulnBlinkAlpha,
      }, g.count);
    }

    // Drifter-family hull draws (drifter/sweeper/diver/weaver × normal/flash)
    // all share the same call shape — loop over a small table instead of 8
    // hand-duplicated blocks. `lineWidth` intentionally always comes from
    // the base drifter config (dCfg), not each variant's own — that's the
    // original behavior, preserved here rather than "fixed".
    const dCfg = Config.enemy.drifter;
    const drifterHullGroups = [
      { cfg: dCfg,         normalPool: _drifterNormalHulls, normalCount: drifterNormalCount, flashPool: _drifterFlashHulls, flashCount: drifterFlashCount },
      { cfg: dCfg.sweeper, normalPool: _sweeperNormalHulls, normalCount: sweeperNormalCount, flashPool: _sweeperFlashHulls, flashCount: sweeperFlashCount },
      { cfg: dCfg.diver,   normalPool: _diverNormalHulls,   normalCount: diverNormalCount,   flashPool: _diverFlashHulls,   flashCount: diverFlashCount },
      { cfg: dCfg.weaver,  normalPool: _weaverNormalHulls,  normalCount: weaverNormalCount,  flashPool: _weaverFlashHulls,  flashCount: weaverFlashCount },
    ];
    for (const g of drifterHullGroups) {
      // Clamp to pool capacity — guards against more clones being on screen
      // at once than DRIFTER_MAX_BATCH (the loop above already skips
      // drawing hulls beyond capacity, so this just keeps the draw call in sync).
      const normalCount = Math.min(g.normalCount, g.normalPool.length);
      const flashDrawCount = Math.min(g.flashCount, g.flashPool.length);
      if (normalCount > 0) renderer.fillStrokePaths(g.normalPool, {
        fillColor: g.cfg.fillColor, strokeColor: g.cfg.color,
        lineWidth:  dCfg.lineWidth, glowBlur:    g.cfg.glowBlur,
        glowColor:  g.cfg.color,    singleStroke: true,
      }, normalCount);
      if (flashDrawCount > 0) renderer.fillStrokePaths(g.flashPool, {
        fillColor: '#ffffff', strokeColor: '#ffffff',
        lineWidth:  dCfg.lineWidth, glowBlur:   g.cfg.hitGlowBlur,
        glowColor: '#ffffff', singleStroke: true,
      }, flashDrawCount);
    }
  }

  /**
   * Draws every visible Drifter clone's tentacles in as few shadow-blur
   * passes as the hull batching above gets away with — a formation (up to
   * 15 clones for a Sweeper wave) previously cost one `strokePaths` call
   * PER CLONE (each with its own glow pass) since tentacle geometry is
   * dynamic and can't just be transformed like the fixed BODY_PTS hull can.
   * Split the same "assign then draw" way as _renderHullBatches: world-
   * transform every clone's tentacle points into shared (variant × flash)
   * pools, then issue one strokePaths call per non-empty pool.
   */
  _renderDrifterTentacles(renderer) {
    const counts = this._assignTentacleBatches();
    this._drawTentacleBatches(renderer, counts);
    this._drawIndividualLashTentacles(renderer);
  }

  /**
   * Walks live Drifter clones, recomputes each one's tentacle geometry
   * (DrifterEnemy._updateTentacleGeometry — the wave animation has to
   * actually run every frame, unlike the hull's static shape), and
   * world-transforms its NORMAL tentacle paths into the matching (variant ×
   * flash) pool. Mirrors _assignHullBatches' bucket selection exactly, just
   * with an inner per-tentacle loop instead of one point-set per clone.
   */
  _assignTentacleBatches() {
    let drifterNormalCount = 0, drifterFlashCount = 0, sweeperNormalCount = 0, sweeperFlashCount = 0,
        diverNormalCount = 0, diverFlashCount = 0, weaverNormalCount = 0, weaverFlashCount = 0;

    for (let i = 0; i < this._enemies.length; i++) {
      const e = this._enemies[i];
      if (e.type !== 'drifter' || !e._visible) continue;
      e._updateTentacleGeometry();

      const isFlash = e._hitFlash > 0;
      let pool, count;
      if (e._variant === 2) { pool = isFlash ? _sweeperFlashTentacles : _sweeperNormalTentacles; count = isFlash ? sweeperFlashCount : sweeperNormalCount; }
      else if (e._variant === 3) { pool = isFlash ? _diverFlashTentacles : _diverNormalTentacles; count = isFlash ? diverFlashCount : diverNormalCount; }
      else if (e._variant === 4) { pool = isFlash ? _weaverFlashTentacles : _weaverNormalTentacles; count = isFlash ? weaverFlashCount : weaverNormalCount; }
      else { pool = isFlash ? _drifterFlashTentacles : _drifterNormalTentacles; count = isFlash ? drifterFlashCount : drifterNormalCount; }

      const c = e._cosA, s = e._sinA;
      for (let t = 0; t < e._normalTentacleCount && count < pool.length; t++) {
        const localPts = e._normalTentacleBatch[t].points;
        const worldPts = pool[count].points;
        for (let k = 0; k < localPts.length; k++) {
          const lx = localPts[k][0], ly = localPts[k][1];
          worldPts[k][0] = e.x + c * lx - s * ly;
          worldPts[k][1] = e.y + s * lx + c * ly;
        }
        count++;
      }

      if (e._variant === 2) { if (isFlash) sweeperFlashCount = count; else sweeperNormalCount = count; }
      else if (e._variant === 3) { if (isFlash) diverFlashCount = count; else diverNormalCount = count; }
      else if (e._variant === 4) { if (isFlash) weaverFlashCount = count; else weaverNormalCount = count; }
      else { if (isFlash) drifterFlashCount = count; else drifterNormalCount = count; }
    }

    return {
      drifterNormalCount, drifterFlashCount, sweeperNormalCount, sweeperFlashCount,
      diverNormalCount, diverFlashCount, weaverNormalCount, weaverFlashCount,
    };
  }

  /** Issues one strokePaths call per non-empty pool _assignTentacleBatches just filled — same table-driven shape as _drawHullBatches' drifterHullGroups. */
  _drawTentacleBatches(renderer, counts) {
    const {
      drifterNormalCount, drifterFlashCount, sweeperNormalCount, sweeperFlashCount,
      diverNormalCount, diverFlashCount, weaverNormalCount, weaverFlashCount,
    } = counts;
    const dCfg = Config.enemy.drifter;
    const tentacleGroups = [
      { cfg: dCfg,         normalPool: _drifterNormalTentacles, normalCount: drifterNormalCount, flashPool: _drifterFlashTentacles, flashCount: drifterFlashCount },
      { cfg: dCfg.sweeper, normalPool: _sweeperNormalTentacles, normalCount: sweeperNormalCount, flashPool: _sweeperFlashTentacles, flashCount: sweeperFlashCount },
      { cfg: dCfg.diver,   normalPool: _diverNormalTentacles,   normalCount: diverNormalCount,   flashPool: _diverFlashTentacles,   flashCount: diverFlashCount },
      { cfg: dCfg.weaver,  normalPool: _weaverNormalTentacles,  normalCount: weaverNormalCount,  flashPool: _weaverFlashTentacles,  flashCount: weaverFlashCount },
    ];
    // color/glowColor share one value (bodyColor in the old per-clone code)
    // and glowBlur is always tentacleGlowBlur regardless of flash state —
    // flash only swaps the color to white, matching DrifterEnemy.render's
    // original per-clone behavior exactly (unlike hull flashes, tentacles
    // never had a distinct hit-glow value of their own).
    for (const g of tentacleGroups) {
      if (g.normalCount > 0) renderer.strokePaths(g.normalPool, {
        color: g.cfg.color, lineWidth: 2.2, lineCap: 'round',
        glowBlur: g.cfg.tentacleGlowBlur, glowColor: g.cfg.color, alpha: 0.85,
        singleStroke: true,
      }, g.normalCount);
      if (g.flashCount > 0) renderer.strokePaths(g.flashPool, {
        color: '#ffffff', lineWidth: 2.2, lineCap: 'round',
        glowBlur: g.cfg.tentacleGlowBlur, glowColor: '#ffffff', alpha: 0.85,
        singleStroke: true,
      }, g.flashCount);
    }
  }

  /**
   * Actively-lashing tentacles, one strokePaths call each — rare enough
   * (bounded by how many clones can be simultaneously mid-lash, not
   * formation size) that batching them the way normal tentacles are above
   * wouldn't meaningfully cut shadow-blur passes, so this just issues the
   * same per-clone call DrifterEnemy.render() always did, from here instead.
   * Relies on _assignTentacleBatches having already run this frame (called
   * right before this in _renderDrifterTentacles) so `_lashTentaclePath` is
   * fresh.
   */
  _drawIndividualLashTentacles(renderer) {
    for (let i = 0; i < this._enemies.length; i++) {
      const e = this._enemies[i];
      if (e.type !== 'drifter' || !e._visible || !e._lashTentaclePath) continue;
      const bodyColor = e._hitFlash > 0 ? '#ffffff' : e._palette.color;
      renderer.strokePaths([e._lashTentaclePath], {
        x: e.x, y: e.y, rotation: e._angle,
        color: bodyColor, lineWidth: 3, lineCap: 'round',
        glowBlur: e._palette.lashGlowBlur, glowColor: bodyColor, alpha: 0.85,
      }, 1);
    }
  }

  /** Engine core orbs — rendered on top of hulls (Drifter/Bouncer/Reflector have none). */
  _renderEngineCores(renderer) {
    for (let i = 0; i < this._enemies.length; i++) {
      const e = this._enemies[i];
      if (e.type === 'drifter' || e.type === 'bouncer' || e.type === 'boss' || e.type === 'tetra' || e.type === 'snakeSegment' || e.type === 'reflector' || e.type === 'meteor') continue;
      e.renderCore(renderer);
    }
  }

  /** Sniper's "!" warning markers — a no-op for every other type. */
  _renderSniperExtras(renderer) {
    for (let i = 0; i < this._enemies.length; i++) {
      this._enemies[i].renderExtras?.(renderer);
    }
  }

  /**
   * Bouncer/boss/tetra/reflector — variable/per-clone geometry (or, for
   * Reflector, a distinct hull shape) can't be batched into the shared hull
   * pools above. Drifter's hull/tentacles are already handled by
   * _renderHullBatches/_renderDrifterTentacles above; only its eyes (cheap —
   * no glow pass, so there's no batching win to chase) are still drawn
   * individually, here.
   */
  _renderIndividualEnemies(renderer) {
    for (let i = 0; i < this._enemies.length; i++) {
      const e = this._enemies[i];
      if (e.type === 'drifter' && e._visible) e.renderEyes(renderer);
      else if (e.type === 'bouncer' || e.type === 'boss' || e.type === 'tetra' || e.type === 'reflector' || e.type === 'meteor') e.render(renderer);
    }
  }

  /**
   * Explosion particle pools — one per enemy family/variant palette. Each
   * call is guarded by that pool's own `active` flag (same flag `isDone`
   * above already checks) — most of these ~15 pools sit empty most frames
   * (only the family actually dying right now has anything in it), so
   * skipping the call entirely there avoids paying even the empty-loop/
   * function-call overhead for every idle pool, every frame.
   */
  _renderExplosions(renderer) {
    if (this._particles.active) this._particles.render(renderer);
    if (this._rocketeerParticles.active) this._rocketeerParticles.render(renderer);
    if (this._sniperParticles.active) this._sniperParticles.render(renderer);
    if (this._spitterParticles.active) this._spitterParticles.render(renderer);
    if (this._tetraEnemyParticles.active) this._tetraEnemyParticles.render(renderer);
    if (this._drifterParticles.active) this._drifterParticles.render(renderer);
    if (this._sweeperParticles.active) this._sweeperParticles.render(renderer);
    if (this._diverParticles.active) this._diverParticles.render(renderer);
    if (this._bouncerParticles.active) this._bouncerParticles.render(renderer);
    if (this._reflectorParticles.active) this._reflectorParticles.render(renderer);
    if (this._meteorParticles.active) this._meteorParticles.render(renderer);
    if (this._weaverParticles.active) this._weaverParticles.render(renderer);
    if (this._bossParticles.active) this._bossParticles.render(renderer);
    if (this._snakeSegmentParticles.active) this._snakeSegmentParticles.render(renderer);
    if (this._skillBombParticles.active) this._skillBombParticles.render(renderer);
  }

  /**
   * Boss health bar — top-center, wider than the player's own health bar,
   * shown only while a boss is alive. A SEPARATE method, not part of
   * `render()` above: `render()` is called by GameplayScene from inside the
   * panned/shaking "world" camera offset, but this is UI chrome that should
   * stay fixed like the HUD — GameplayScene calls this only after resetting
   * the camera to (0, 0), the same fixed-layer treatment HUD/PlayerSkill get.
   * @param {import('../core/Renderer.js').Renderer} renderer
   */
  renderBossHealthBar(renderer) {
    if (!this._boss || !this._boss.alive || this._boss.hideHealthBar) return;
    const cfg  = _bossHealthBarCfg;
    const boss = this._boss;

    renderer.drawText(boss.name, cfg.x, cfg.y - 14, {
      font: cfg.nameFont, color: boss.color, glowBlur: cfg.nameGlowBlur, glowColor: boss.color,
    });

    renderer.fillStrokePaths(_bossHealthTrackPathArr, { fillColor: cfg.trackColor, strokeColor: cfg.trackColor, lineWidth: 1 });

    const frac = boss.healthFrac;
    if (frac > 0) {
      const fillRight = _bhbLeft + cfg.width * frac;
      const fp = _bossHealthFillPath.points;
      fp[1][0] = fillRight;
      fp[2][0] = fillRight;
      renderer.fillStrokePaths(_bossHealthFillPathArr, { fillColor: boss.color, strokeColor: boss.color, lineWidth: 1 });
    }

    // Generic phase2/invulnerability indicator — see Config.boss.healthBar's
    // own doc. Duck-typed on `boss.invulnerable` so this isn't Snake-specific
    // code; any future boss with the same kind of mechanic gets it for free.
    if (boss.invulnerable) {
      const pulse = cfg.invulnerablePulseMin + (1 - cfg.invulnerablePulseMin)
        * (0.5 + 0.5 * Math.sin(boss.age * cfg.invulnerablePulseSpeed));
      renderer.strokePaths(_bossHealthTrackPathArr, {
        color: cfg.invulnerableOutlineColor, lineWidth: cfg.invulnerableOutlineWidth,
        glowBlur: cfg.invulnerableOutlineGlowBlur, glowColor: cfg.invulnerableOutlineColor,
        alpha: pulse,
      });
      renderer.drawText(cfg.invulnerableText, cfg.x, _bhbBottom + cfg.invulnerableOffsetY, {
        font: cfg.invulnerableFont, color: cfg.invulnerableColor,
        glowBlur: cfg.invulnerableGlowBlur, glowColor: cfg.invulnerableColor,
        alpha: pulse,
      });
    }
  }

  /**
   * Called by GameplayScene when a player bullet hits an enemy.
   * @param {number} [damageMultiplier]  applied on top of `_playerDamage` —
   *   GameplayScene passes >1 while a fireBoost PowerUp is active (see
   *   Config.powerUps.fireBoost), 1 otherwise.
   * @param {number} [scoreMultiplier]  applied to this kill's POINTS only
   *   (never gold) — GameplayScene passes its current combo streak
   *   multiplier here (see Config.combo, GameplayScene._checkCollisions), 1
   *   otherwise (e.g. triggerSkillBomb's kills, which deliberately don't
   *   feed or benefit from the combo — see that method's own doc).
   * @param {number} [dropChanceBonus]  multiplies both the gold and PowerUp
   *   drop rolls below — GameplayScene passes its current combo streak's
   *   drop bonus here (see Config.combo.dropBonusPerTier,
   *   GameplayScene._comboDropBonus), 1 otherwise (no bonus).
   * @returns {boolean} true if this hit was fatal — GameplayScene uses this to trigger kill-feedback (screen shake, hit-stop)
   */
  handleBulletHit(enemy, damageMultiplier = 1, scoreMultiplier = 1, dropChanceBonus = 1) {
    const killed = enemy.hit(this._playerDamage * damageMultiplier);

    // Reflector can never be killed — hit() above always reports `false`
    // for it (see ReflectorEnemy.js's own doc), so the `killed` branch
    // below can never fire for this type. Checked here instead, on EVERY
    // hit rather than only a fatal one, and gated by the enemy's own
    // tryReflect() cooldown (not hit()'s return value) so a sustained pass
    // through its column can't reflect once per bullet at full fire rate.
    // Fires on ANY hit source that reaches this method — bullet, missile,
    // or a skill-bomb detonation alike, same "no exceptions" rule — fed
    // through the same `_pendingPlayerDamage` accumulator Rocket/Drifter
    // proximity hits use, so GameplayScene applies it via the usual
    // checkPlayerHit/takeDamage path this same frame.
    if (enemy.type === 'reflector' && enemy.tryReflect()) {
      this._reflectorParticles.emit(enemy.x, enemy.y);
      this._playExplosionSfx(Config.enemy.reflector.audio.volume);
      this._pendingPlayerDamage += Config.enemy.reflector.reflectDamage * this._enemyDamageMultiplier;
    }

    // Bouncer Primal (and any future boss with its own summon-on-hit
    // mechanic) queues newly-summoned enemies inside its own hit() —
    // drained here regardless of whether THIS particular hit was fatal,
    // since the summon already happened the instant the hit landed. Every
    // other enemy type simply has no `drainSummons` method, so this is a no-op for them.
    if (enemy.drainSummons) {
      for (const summon of enemy.drainSummons()) this._enemies.push(summon);
    }

    // Same on-hit (not just on-kill) shape as the summon drain above — a
    // boss with its own higher on-hit PowerUp chance (currently only
    // Bouncer Primal) queues drops inside its own hit(), drained here every
    // hit regardless of whether it was fatal.
    if (enemy.drainPowerUpDrops) {
      const dropCount = enemy.drainPowerUpDrops();
      for (let i = 0; i < dropCount; i++) this._spawnRandomPowerUp(enemy.x, enemy.y);
    }

    if (killed) {
      vibrate(Config.settings.haptics.killPatternMs);
      recordKill(enemy.type); // lifetime stat, independent of score — see core/Stats.js
      const reward = this._rewardFor(enemy);
      this._hud.score += Math.round(reward.points * scoreMultiplier);

      if (enemy.type === 'rocketeer') {
        this._rocketeerParticles.emit(enemy.x, enemy.y);
        this._playExplosionSfx(Config.enemy.rocketeer.audio.volume);
      } else if (enemy.type === 'sniper') {
        this._sniperParticles.emit(enemy.x, enemy.y);
        this._playExplosionSfx(Config.enemy.sniper.audio.volume);
      } else if (enemy.type === 'spitter') {
        this._spitterParticles.emit(enemy.x, enemy.y);
        this._playExplosionSfx(Config.enemy.spitter.audio.volume);
      } else if (enemy.type === 'meteor') {
        this._meteorParticles.emit(enemy.x, enemy.y);
        this._playExplosionSfx(Config.enemy.meteor.audio.volume);
      } else if (enemy.type === 'tetra') {
        this._tetraEnemyParticles.emit(enemy.x, enemy.y);
        this._playExplosionSfx(Config.enemy.tetra.audio.volume);
      } else if (enemy.type === 'drifter') {
        const { particles, audio } = this._drifterVarietyAssets(enemy._variant);
        particles.emit(enemy.x, enemy.y);
        this._playExplosionSfx(audio.volume);
      } else if (enemy.type === 'bouncer') {
        this._bouncerParticles.emit(enemy.x, enemy.y);
        this._playExplosionSfx(Config.enemy.bouncer.audio.volume);
        if (enemy._variant === 2) {
          const fragmentHealthBonus = this._healthBonus({ healthPerLevel: Config.enemy.bouncer.splitter.fragmentHealthPerLevel });
          for (const fragment of enemy.spawnFragments(fragmentHealthBonus)) this._enemies.push(fragment);
        }
      } else if (enemy.type === 'boss') {
        this._bossParticles.emit(enemy.x, enemy.y);
        this._playExplosionSfx(this._bossCfg.audio.volume);
        this._boss = null; // health bar disappears immediately rather than lingering through the death-flash
      } else if (enemy.type === 'snakeSegment') {
        this._snakeSegmentParticles.emit(enemy.x, enemy.y);
        this._playExplosionSfx(Config.boss.snake.segment.audio.volume);
      } else if (enemy.type === 'replicator') {
        this._replicatorParticles.emit(enemy.x, enemy.y);
        this._playExplosionSfx(Config.enemy.replicator.audio.volume);
      } else {
        this._particles.emit(enemy.x, enemy.y);
        this._playExplosionSfx(Config.enemy.scout.audio.volume);
      }
      // Snake segment kills fold in their own extra drop-chance multipliers
      // on top of the combo bonus — see Config.boss.snake.segment.
      // powerUpDropChanceMult/goldDropChanceMult's own doc for why (up to
      // maxSegments individually-rollable kills in one fight).
      const isSnakeSegment = enemy.type === 'snakeSegment';
      const powerUpDropChanceBonus = isSnakeSegment
        ? dropChanceBonus * Config.boss.snake.segment.powerUpDropChanceMult
        : dropChanceBonus;
      const goldDropChanceBonus = isSnakeSegment
        ? dropChanceBonus * Config.boss.snake.segment.goldDropChanceMult
        : dropChanceBonus;
      this._maybeDropPowerUp(enemy.x, enemy.y, powerUpDropChanceBonus);
      this._maybeDropGold(enemy.x, enemy.y, reward.gold, goldDropChanceBonus);
    }
    return killed;
  }

  /**
   * Flat-chance PowerUp drop on a real kill — see Config.powerUps. Only
   * called from handleBulletHit's `killed` branch, so a Diver/Weaver clone
   * destroyed by reaching the barrier (routed through _onDrifterBarrierHit
   * instead, which never calls this) can't drop one — that's the player
   * failing to intercept it, not a kill worth rewarding.
   * @param {number} [dropChanceBonus]  see handleBulletHit's own doc
   */
  _maybeDropPowerUp(x, y, dropChanceBonus = 1) {
    if (Math.random() >= Config.powerUps.dropChance * this._dropChanceMultiplier * dropChanceBonus) return;
    this._spawnRandomPowerUp(x, y);
  }

  /**
   * Flat-chance gold-coin drop on a real kill — a separate roll from
   * _maybeDropPowerUp/Config.powerUps on purpose, see Config.gold's class
   * doc (gold used to be guaranteed on every kill, so it needs a much
   * higher rate than the rare PowerUps pool). Same "only real kills"
   * restriction as _maybeDropPowerUp applies here too.
   * @param {number} x @param {number} y @param {number} value  gold amount from _rewardFor
   * @param {number} [dropChanceBonus]  see handleBulletHit's own doc
   */
  _maybeDropGold(x, y, value, dropChanceBonus = 1) {
    if (Math.random() >= Config.gold.dropChance * this._dropChanceMultiplier * dropChanceBonus) return;
    this._goldPickups.spawn(x, y, value);
  }

  /**
   * Picks a random PowerUp type and spawns it — the un-gated half of
   * `_maybeDropPowerUp` (its own outer `dropChance` roll happens before
   * this), pulled out so it can also be reused by a boss's own on-hit drop
   * chance (currently only Bouncer Primal's, higher than the flat kill-time
   * `dropChance` — see BouncerPrimalBoss.hit and handleBulletHit's
   * `drainPowerUpDrops` check).
   *
   * Type is a cumulative-threshold roll across the four kinds — shield,
   * then fireBoost, then invincible, health taking whatever's left — not
   * four independent rolls, so the weights always sum to a clean 100%
   * regardless of their individual values.
   */
  _spawnRandomPowerUp(x, y) {
    const { shieldDropWeight, fireBoostDropWeight, invincibleDropWeight } = Config.powerUps;
    const roll = Math.random();
    const type = roll < shieldDropWeight ? 'shield'
      : roll < shieldDropWeight + fireBoostDropWeight ? 'fireBoost'
      : roll < shieldDropWeight + fireBoostDropWeight + invincibleDropWeight ? 'invincible'
      : 'health';
    this._powerUps.spawn(x, y, type);
  }

  /**
   * Score/gold reward for a just-killed enemy. Drifter clones already cache
   * their resolved per-variant Config object as `_palette` (e.g.
   * `Config.enemy.drifter.sweeper`), so their reward is just a field read —
   * Bouncer has no such cached palette (only radius/health vary by variant,
   * not color), so it gets an explicit branch here instead.
   */
  _rewardFor(enemy) {
    if (enemy.type === 'boss') {
      return { points: this._bossCfg.points, gold: this._bossCfg.gold };
    }
    if (enemy.type === 'snakeSegment') {
      return { points: Config.boss.snake.segment.points, gold: Config.boss.snake.segment.gold };
    }
    if (enemy.type === 'drifter') {
      return { points: enemy._palette.points, gold: enemy._palette.gold };
    }
    if (enemy.type === 'bouncer') {
      const cfg = Config.enemy.bouncer;
      if (enemy._variant === 2) return { points: cfg.splitter.points, gold: cfg.splitter.gold };
      if (enemy._variant === 3) return { points: cfg.shielded.points, gold: cfg.shielded.gold };
      if (enemy._variant === 'fragment') return { points: cfg.splitter.fragmentPoints, gold: cfg.splitter.fragmentGold };
      return { points: cfg.points, gold: cfg.gold };
    }
    const cfg = Config.enemy[enemy.type]; // scout, rocketeer, sniper, spitter, replicator, tetra, reflector
    return { points: cfg.points, gold: cfg.gold };
  }

  /**
   * Per-variant particle pool + explosion SFX volume for a Drifter clone —
   * shared by handleBulletHit and the projectile onImpact callback so each
   * variant's explosions/audio match its own palette/tuning.
   */
  _drifterVarietyAssets(variant) {
    if (variant === 2) return { particles: this._sweeperParticles, audio: Config.enemy.drifter.sweeper.audio };
    if (variant === 3) return { particles: this._diverParticles,   audio: Config.enemy.drifter.diver.audio };
    if (variant === 4) return { particles: this._weaverParticles,  audio: Config.enemy.drifter.weaver.audio };
    return { particles: this._drifterParticles, audio: Config.enemy.drifter.audio };
  }

  /**
   * Called once per frame by GameplayScene — the mirror image of
   * handleBulletHit's direction. Tests every live enemy-attack source
   * against `player` and returns the total damage this frame (0 if none);
   * GameplayScene applies it via `player.takeDamage()`. Doesn't itself
   * check invulnerability — Player.takeDamage already no-ops while
   * invulnerable, so a hit source here just gets consumed (bullet removed,
   * etc.) even during that window, same as a real impact would be. The one
   * exception is a `checkLaserHit` (currently Boss Tetra's and Spiral's own
   * phase-2 beams) — nothing to consume, it's
   * a live geometry test re-run every frame the beam is up, same as
   * Bouncer's circle-based `contactDamage`.
   * @param {{ x: number, y: number, hitRadius: number }} player
   * @returns {number}
   */
  checkPlayerHit(player) {
    let damage = this._pendingPlayerDamage;
    this._pendingPlayerDamage = 0;

    const { x, y, hitRadius } = player;
    const mult = this._enemyDamageMultiplier;

    // These three pools' checkHit returns the hit bullet's own damage
    // multiplier (>0, falsy 0 on no hit) rather than a plain boolean — see
    // EnemyBullets.checkHit/SniperBullets.checkHit's own docs — so a buffed
    // Scout/Replicator/Sniper's shot actually hits harder, not just faster.
    const ebHit = this._enemyBullets.checkHit(x, y, hitRadius);
    if (ebHit) damage += Config.enemyBullet.damage * mult * ebHit;
    const bbHit = this._bossBullets.checkHit(x, y, hitRadius);
    if (bbHit) damage += Config.enemyBullet.damage * mult * bbHit;
    const rbHit = this._replicatorBullets.checkHit(x, y, hitRadius);
    if (rbHit) damage += Config.enemyBullet.damage * mult * rbHit;
    const sbHit = this._sniperBullets.checkHit(x, y, hitRadius);
    if (sbHit) damage += Config.enemy.sniper.bullet.damage * mult * sbHit;
    if (this._spitterSeedBullets.checkHit(x, y, hitRadius)) damage += Config.enemy.spitter.bullet.damage * mult;
    if (this._spitterBullets.checkHit(x, y, hitRadius)) damage += Config.enemy.spitter.fragment.damage * mult;
    if (this._tetraEnemySeedBullets.checkHit(x, y, hitRadius)) damage += Config.enemy.tetra.seed.damage * mult;
    if (this._tetraEnemyBullets.checkHit(x, y, hitRadius)) damage += Config.enemy.tetra.fragment.damage * mult;
    if (this._spiralBullets.checkHit(x, y, hitRadius)) damage += Config.boss.spiral.bullet.damage * mult;
    if (this._tetraSeedBullets.checkHit(x, y, hitRadius)) damage += Config.boss.tetra.seed.damage * mult;
    if (this._tetraBullets.checkHit(x, y, hitRadius)) damage += Config.boss.tetra.fragment.damage * mult;
    if (this._novaBullets.checkHit(x, y, hitRadius)) damage += Config.boss.nova.fragment.damage * mult;
    if (this._novaSeedBullets.checkHit(x, y, hitRadius)) damage += Config.boss.nova.seed.damage * mult;
    if (this._pulsorBullets.checkHit(x, y, hitRadius)) damage += Config.boss.pulsor.pulseDamage * mult;
    if (this._zigzagBullets.checkHit(x, y, hitRadius)) damage += Config.boss.zigzag.bullet.damage * mult;
    if (this._phoenixFireballs.checkHit(x, y, hitRadius)) damage += Config.boss.phoenix.fireball.damage * mult;
    if (this._phoenixEmbers.checkHit(x, y, hitRadius)) damage += Config.boss.phoenix.ember.damage * mult;
    if (this._phoenixSparks.checkHit(x, y, hitRadius)) damage += Config.boss.phoenix.spark.damage * mult;
    if (this._electronBolts.checkHit(x, y, hitRadius)) damage += Config.boss.electron.bolt.damage * mult;
    if (this._electronSeeds.checkHit(x, y, hitRadius)) damage += Config.boss.electron.seed.damage * mult;
    if (this._electronShards.checkHit(x, y, hitRadius)) damage += Config.boss.electron.shard.damage * mult;
    if (this._electronArcBolts.checkHit(x, y, hitRadius)) damage += Config.boss.electron.arc.damage * mult;
    if (this._electronChains.checkHit(x, y, hitRadius)) damage += Config.boss.electron.chain.damage * mult;

    for (let i = 0; i < this._enemies.length; i++) {
      const e = this._enemies[i];
      // A regular Bouncer always deals contact damage (via its own
      // `.contactDamage` getter — see BouncerEnemy.js, which also folds in
      // any active damage buff); anything else opts in by exposing its own
      // `.contactDamage` (currently Bouncer Primal/Boss Tetra's own bounce
      // phase/Phoenix's charge/Electron's surge — see each class's doc)
      // rather than every other type needing a no-op getter just to be
      // excluded here. The normal Tetra enemy has no contact damage at all
      // (it never touches the barrier or the player, only its own aimed
      // bullets do — see TetraEnemy.js's class doc). The circle radius
      // defaults to the enemy's own `hitRadius` (the hull player bullets
      // also test against) but a boss can override it via an optional
      // `.contactRadius` (currently only Electron's surge, whose AOE reaches
      // well past its hull) without inflating the hitbox real bullets collide against.
      if (e.type === 'bouncer' || e.contactDamage > 0) {
        const dx = e.x - x, dy = e.y - y;
        const r  = (e.contactRadius ?? e.hitRadius) + hitRadius;
        if (dx * dx + dy * dy <= r * r) {
          damage += e.contactDamage * mult;
        }
      }
      // Anything with a continuous beam attack (currently Boss Tetra's and
      // Spiral's own phase-2 lasers) opts in by exposing `.checkLaserHit`, a
      // live point-to-segment test rather than a circle — see
      // TetraBoss.checkLaserHit/SpiralBoss.checkLaserHit's own docs.
      if (e.checkLaserHit) damage += e.checkLaserHit(x, y, hitRadius) * mult;
    }

    return damage;
  }

  /**
   * Called once per frame by GameplayScene — every active PowerUps pickup
   * tested against `player`'s circle (see PowerUps.checkPickup). A shield
   * pickup heals the barrier directly (WaveManager already holds a
   * `_barrier` reference for onBarrierHit). A health, fireBoost, or
   * invincible pickup can't be applied the same way — WaveManager never
   * holds a `player` instance (only its x/y each frame), and the
   * fire-rate/damage-multiplier timer spans both Bullets and this class
   * (see GameplayScene's `_fireBoostTimer`) — so all three are reported
   * back in the returned object for GameplayScene to apply, the same shape
   * checkPlayerHit already uses for damage/`player.takeDamage()`. Loops so
   * several pickups collected in the same frame are all applied, not just
   * the first.
   * @param {{ x: number, y: number, hitRadius: number }} player
   * @returns {{ playerHeal: number, fireBoost: boolean, invincible: boolean, count: number }}
   *   playerHeal — total player health to restore this frame (0 if none);
   *   fireBoost/invincible — true if at least one of that kind was
   *   collected this frame; count — how many PowerUps were collected this
   *   frame, any kind (see core/Stats.js's recordPowerUpsCollected)
   */
  checkPowerUpPickup(player) {
    let playerHeal = 0;
    let fireBoost = false;
    let invincible = false;
    let count = 0;
    let type;
    while ((type = this._powerUps.checkPickup(player.x, player.y, player.hitRadius))) {
      count++;
      if (type === 'shield') this._barrier.heal(Config.powerUps.shield.healAmount);
      else if (type === 'fireBoost') fireBoost = true;
      else if (type === 'invincible') invincible = true;
      else playerHeal += Config.powerUps.health.healAmount;
    }
    return { playerHeal, fireBoost, invincible, count };
  }

  /**
   * Collects every gold coin currently overlapping the player, same
   * loop-until-empty shape as checkPowerUpPickup — several coins picked up
   * in the same frame are all summed rather than just the first. GoldPickups
   * returns 0 (falsy) once nothing overlaps, ending the loop.
   * @param {{ x: number, y: number, hitRadius: number }} player
   * @returns {number} total gold collected this frame (0 if none)
   */
  checkGoldPickup(player) {
    let total = 0;
    let value;
    while ((value = this._goldPickups.checkPickup(player.x, player.y, player.hitRadius))) {
      total += value;
    }
    return total;
  }

  /**
   * The player's special skill: instantly kills every regular enemy
   * currently on screen, reusing the exact same kill pipeline a bullet hit
   * uses (handleBulletHit — reward, explosion, SFX, Splitter fragments,
   * PowerUp drop roll, all included for free). A boss (`type === 'boss'`)
   * is a deliberate exception — seeing it vanish in one tap would trivialize
   * the fight, so it takes a heavy-but-capped hit instead (see
   * `_applySkillBombToBoss`) and lives to keep fighting. "On screen" is a
   * plain bounds check against Config.virtual — an enemy still off-screen
   * (mid entry-glide, or a Drifter clone that hasn't reached the play area
   * yet, see DrifterEnemy's own `_visible`) is untouched.
   *
   * Every already-fired enemy projectile (bullets, rockets, drifter orbs,
   * every boss's own bullet pool) is also wiped via `_clearEnemyProjectiles`
   * — same "screen-clearing bomb" read as the enemy wipe, and it's what
   * actually saves the player from an unavoidable wall of bullets left
   * behind by enemies that just died. Paired with `_emitSkillBombBursts`,
   * which scatters extra explosion bursts at random points across the whole
   * screen at the same moment, so that wipe doesn't read as bullets just
   * silently disappearing. Both are gated behind the same "did the bomb
   * actually do something" check as the cooldown/shake below, so tapping it
   * at a genuinely empty screen can't be used to free-clear bullets without
   * spending the cooldown.
   *
   * `damage` is an arbitrarily large multiplier on `_playerDamage` rather
   * than reading each enemy's own health field directly — every enemy type
   * already exposes a uniform `.hit(damage)` (handleBulletHit calls it the
   * same way for all four families), so this needs no per-type knowledge of
   * private health-field names to guarantee a one-shot kill regardless of
   * level scaling.
   *
   * The enemy list length is snapshotted before the loop — a killed
   * Splitter pushes 3 fresh fragments onto `_enemies` mid-loop (see
   * handleBulletHit), and those are deliberately left for the player to
   * mop up afterward rather than recursively bombed in the same pass.
   * @returns {{ killCount: number, hitBoss: boolean }} how many regular
   *   enemies died and whether a boss was damaged, so GameplayScene can
   *   skip the cooldown/shake entirely if the button did nothing at all
   */
  triggerSkillBomb() {
    const { width: vW, height: vH } = Config.virtual;
    const n = this._enemies.length;
    let killCount = 0;
    let hitBoss = false;
    for (let i = 0; i < n; i++) {
      const e = this._enemies[i];
      if (!e.alive) continue;
      if (e.x < 0 || e.x > vW || e.y < 0 || e.y > vH) continue; // only what's actually on screen
      if (e.type === 'boss') {
        if (this._applySkillBombToBoss(e)) hitBoss = true;
        continue;
      }
      if (this.handleBulletHit(e, SKILL_LETHAL_MULTIPLIER)) killCount++;
    }
    if (killCount > 0 || hitBoss) {
      this._clearEnemyProjectiles();
      this._emitSkillBombBursts();
    }
    recordSkillBombKills(killCount); // lifetime stat for Achievements.js's skillBombKills track — see core/Stats.js
    return { killCount, hitBoss };
  }

  /**
   * Wipes every enemy projectile pool at once — every enemy bullet/rocket/
   * orb type in the game, including each boss's own bullet pool — by
   * dropping its pool's `_count` to 0 via `clear()` (see each pool class,
   * e.g. Rockets.js/EnemyBullet.js). Bullets simply vanish rather than each
   * detonating individually in place (no per-projectile `onDetonate`/
   * particle burst at its own position) — a screen-clearing bomb reads as
   * "the threat is gone", not another wave of small explosions layered on
   * top of the boss/enemy-kill feedback that already just fired. Paired
   * with `_emitSkillBombBursts` (see `triggerSkillBomb`) for screen-wide
   * feedback instead, so the vanish doesn't read as nothing happening. Only
   * called from `triggerSkillBomb`.
   */
  _clearEnemyProjectiles() {
    this._enemyBullets.clear();
    this._bossBullets.clear();
    this._replicatorBullets.clear();
    this._sniperBullets.clear();
    this._spitterSeedBullets.clear(); // was missing entirely, like phoenixFireballs below — a pre-existing gap, fixed alongside adding this type's own pools
    this._spitterBullets.clear();
    this._tetraEnemySeedBullets.clear();
    this._tetraEnemyBullets.clear();
    this._spiralBullets.clear();
    this._tetraSeedBullets.clear();
    this._tetraBullets.clear();
    this._novaBullets.clear();
    this._novaSeedBullets.clear();
    this._pulsorBullets.clear();
    this._zigzagBullets.clear();
    this._phoenixFireballs.clear(); // was missing entirely — a pre-existing gap in this list, fixed alongside adding Electron's own pools below
    this._phoenixEmbers.clear();
    this._phoenixSparks.clear();
    this._electronBolts.clear();
    this._electronSeeds.clear();
    this._electronShards.clear();
    this._electronArcBolts.clear();
    this._electronChains.clear();
    this._rockets.clear();
    this._bossRockets.clear();
    this._drifterProjectiles.clear();
  }

  /**
   * Scatters `Config.playerSkill.burstCount` extra explosion bursts at
   * random points across the whole screen — not tied to any enemy or
   * projectile position, unlike every other `Particles.emit` call in this
   * class. Only called from `triggerSkillBomb`, right alongside
   * `_clearEnemyProjectiles`, so the moment every enemy bullet on screen
   * silently vanishes is also the moment the screen visibly lights up —
   * making the skill bomb unmistakably the cause, distinct from (and on top
   * of) the real per-enemy kill explosions `handleBulletHit` already fires
   * at each kill's own position.
   */
  _emitSkillBombBursts() {
    const { width: vW, height: vH } = Config.virtual;
    const { burstCount } = Config.playerSkill;
    for (let i = 0; i < burstCount; i++) {
      this._skillBombParticles.emit(Math.random() * vW, Math.random() * vH);
    }
  }

  /**
   * Deals Config.boss.skillBombDamageFrac of the boss's own max health,
   * capped so it can never be the killing blow — reuses handleBulletHit
   * (so a boss's own on-hit mechanics, e.g. Bouncer Primal's summon roll,
   * still fire normally) by expressing the capped raw damage as an
   * equivalent `_playerDamage` multiplier. Since handleBulletHit only emits
   * its explosion/SFX feedback on an actually-fatal hit (see its `killed`
   * branch) and this hit is deliberately never fatal, that feedback is
   * reproduced here by hand — same `_bossParticles` shockwave-rings-plus-
   * sparks burst and explosion SFX a real kill gets, at the boss's current
   * position — so a quarter of its health vanishing reads as a real,
   * violent impact rather than the bar silently dropping.
   * @returns {boolean} true if any damage was actually dealt (false only
   *   if the boss was already down to 1 health, an edge case the normal
   *   bullet-kill path will finish off next hit)
   */
  _applySkillBombToBoss(boss) {
    const maxHealth = boss.maxHealth;
    const currentHealth = boss.healthFrac * maxHealth;
    const damage = Math.min(Config.boss.skillBombDamageFrac * maxHealth, currentHealth - 1);
    if (damage <= 0) return false;
    this.handleBulletHit(boss, damage / this._playerDamage);
    this._bossParticles.emit(boss.x, boss.y);
    this._playExplosionSfx(this._bossCfg.audio.volume);
    return true;
  }

  /** Direct reference — GameplayScene runs the bullet↔enemy collision loop. */
  get enemies() { return this._enemies; }

  /**
   * Closest living enemy to (x, y), or `null` if none — used by
   * PlayerMissiles to pick a homing target each time it's ready to launch
   * (see GameplayScene's construction of PlayerMissiles/Config.player.
   * missiles). A plain O(n) scan, same cost class as this file's other
   * per-frame enemy loops; called at most once per missile-fire interval
   * (seconds apart), never per-frame. Skips Reflectors outright — they
   * can't be killed, so a homing missile locking onto one would just
   * reflect damage back at the player with no way for them to have
   * prevented it, undercutting the whole "this is a dodge check" premise
   * (see Config.enemy.reflector's own doc).
   * @param {number} x @param {number} y
   * @returns {object|null}
   */
  nearestEnemy(x, y) {
    let best = null, bestDistSq = Infinity;
    for (let i = 0; i < this._enemies.length; i++) {
      const e = this._enemies[i];
      if (!e.alive || e.type === 'reflector') continue;
      const dx = e.x - x, dy = e.y - y;
      const distSq = dx * dx + dy * dy;
      if (distSq < bestDistSq) { bestDistSq = distSq; best = e; }
    }
    return best;
  }

  /**
   * True once all enemies are dead AND every effect has finished animating.
   */
  get isDone() {
    return this._waveClear
      && !this._particles.active
      && !this._rocketeerParticles.active
      && !this._sniperParticles.active
      && !this._spitterParticles.active
      && !this._tetraEnemyParticles.active
      && !this._drifterParticles.active
      && !this._sweeperParticles.active
      && !this._diverParticles.active
      && !this._weaverParticles.active
      && !this._bouncerParticles.active
      && !this._reflectorParticles.active
      && !this._meteorParticles.active
      && !this._bossParticles.active
      && !this._snakeSegmentParticles.active
      && !this._skillBombParticles.active
      && !this._rockets.active
      && !this._bossRockets.active
      && !this._drifterProjectiles.active
      && !this._enemyBullets.active
      && !this._bossBullets.active
      && !this._replicatorBullets.active
      && !this._sniperBullets.active
      && !this._spitterSeedBullets.active
      && !this._spitterBullets.active
      && !this._tetraEnemySeedBullets.active
      && !this._tetraEnemyBullets.active
      && !this._spiralBullets.active
      && !this._tetraSeedBullets.active
      && !this._tetraBullets.active
      && !this._novaBullets.active
      && !this._novaSeedBullets.active
      && !this._pulsorBullets.active
      && !this._zigzagBullets.active
      && !this._phoenixFireballs.active
      && !this._phoenixEmbers.active
      && !this._phoenixSparks.active
      && !this._electronBolts.active
      && !this._electronSeeds.active
      && !this._electronShards.active
      && !this._electronArcBolts.active
      && !this._electronChains.active;
  }

  // ---------------------------------------------------------------------------

  _resolveOverlaps() {
    const { restXMargin, restYMin, restYMax } = Config.enemy.scout;
    const { width: vW, height: vH } = Config.virtual;
    const xLo = restXMargin,   xHi = vW - restXMargin;
    const yLo = vH * restYMin, yHi = vH * restYMax;

    for (let i = 0; i < this._enemies.length; i++) {
      const a = this._enemies[i];
      if (a._state === 'entering' || a._type === 'drifter' || a._type === 'bouncer' || a._type === 'boss' || a._type === 'tetra' || a._type === 'snakeSegment' || a._type === 'reflector' || a._type === 'meteor') continue;

      for (let j = i + 1; j < this._enemies.length; j++) {
        const b = this._enemies[j];
        if (b._state === 'entering' || b._type === 'drifter' || b._type === 'bouncer' || b._type === 'boss' || b._type === 'tetra' || b._type === 'snakeSegment' || b._type === 'reflector' || b._type === 'meteor') continue;

        const minSep = Math.max(a._cfg.minSeparation, b._cfg.minSeparation);
        const ddx    = b.x - a.x;
        const ddy    = b.y - a.y;
        const dist2  = ddx * ddx + ddy * ddy;
        if (dist2 >= minSep * minSep || dist2 < 0.01) continue;

        const dist = Math.sqrt(dist2);
        const push = (minSep - dist) * 0.55;
        const nx   = ddx / dist;
        const ny   = ddy / dist;

        a.x = Math.max(xLo, Math.min(xHi, a.x - nx * push));
        a.y = Math.max(yLo, Math.min(yHi, a.y - ny * push));
        b.x = Math.max(xLo, Math.min(xHi, b.x + nx * push));
        b.y = Math.max(yLo, Math.min(yHi, b.y + ny * push));

        // A repositioning enemy recomputes x/y from _restX/_restY every
        // frame (see Enemy.js's 'repositioning' branch) — without also
        // nudging the target itself, this push would just get overwritten
        // again next frame and the two could keep drifting back together.
        if (a._state === 'repositioning') {
          a._restX = Math.max(xLo, Math.min(xHi, a._restX - nx * push));
          a._restY = Math.max(yLo, Math.min(yHi, a._restY - ny * push));
        }
        if (b._state === 'repositioning') {
          b._restX = Math.max(xLo, Math.min(xHi, b._restX + nx * push));
          b._restY = Math.max(yLo, Math.min(yHi, b._restY + ny * push));
        }
      }
    }
  }

  /**
   * A clear (or best-effort) rest point for `enemy` to reposition to —
   * called from Enemy.js's repositioning trigger instead of it picking a
   * blind random point, so an enemy doesn't visibly glide toward wherever
   * another one already is. Retries a handful of times against every other
   * non-entering, non-drifter, non-bouncer enemy's CURRENT position (the
   * same population _resolveOverlaps itself considers); if nothing fully
   * clear turns up in that budget, the last candidate is used anyway — the
   * ordinary push-apart in _resolveOverlaps still catches whatever this
   * doesn't, exactly as it already does for spawn-time placement.
   */
  _findClearRestPointFor(enemy) {
    const { restXMargin, restYMin, restYMax, minSeparation } = enemy._cfg;
    const { width: vW, height: vH } = Config.virtual;
    const xLo = restXMargin,        xHi = vW - restXMargin;
    const yLo = vH * restYMin,      yHi = vH * restYMax;

    for (let attempt = 0; attempt < 8; attempt++) {
      const x = xLo + Math.random() * (xHi - xLo);
      const y = yLo + Math.random() * (yHi - yLo);

      let clear = true;
      for (let i = 0; i < this._enemies.length; i++) {
        const other = this._enemies[i];
        if (other === enemy || other._state === 'entering' || other._type === 'drifter' || other._type === 'bouncer' || other._type === 'boss' || other._type === 'tetra' || other._type === 'snakeSegment' || other._type === 'reflector' || other._type === 'meteor') continue;
        const sep = Math.max(minSeparation, other._cfg.minSeparation);
        const dx  = other.x - x, dy = other.y - y;
        if (dx * dx + dy * dy < sep * sep) { clear = false; break; }
      }
      if (clear) return { x, y };
      if (attempt === 7) return { x, y }; // budget spent — best effort, _resolveOverlaps backstops the rest
    }
  }

  _spawnNext() {
    const group = this._groupForIdx(this._spawnIdx);
    const type  = group?.type ?? 'scout';

    if (type === 'boss') {
      const BossClass = BOSS_CLASSES[this._bossKey];
      // `this._level` is only read by SnakeBoss, to derive its segments' own
      // per-level health bonus (Config.boss.snake.segment.healthPerLevel) —
      // every other boss class's constructor simply ignores the extra arg.
      const boss = new BossClass(this._healthBonus(this._bossCfg), this._level);
      this._enemies.push(boss);
      this._boss = boss;
      // Snake's initial chain (everything behind the head) is queued via
      // the exact same drainSummons() interface its later growth ticks use
      // — draining once right here collects that starting formation the
      // same way. A no-op for every other boss class, which doesn't define drainSummons.
      if (boss.drainSummons) {
        for (const summon of boss.drainSummons()) this._enemies.push(summon);
      }
      this._advanceSpawnIndex();
      return;
    }

    if (type === 'bouncer' || type === 'splitter' || type === 'shielded' || type === 'amplifier') {
      // 'splitter'/'shielded'/'amplifier' force variant 2/3/4 — this is the
      // real spawn path for every one of these, not just isolated testing:
      // Config.waves.levels/Config.missionWaves place each variant directly
      // as its own group `type`.
      let variant = 1;
      let healthCfg = Config.enemy.bouncer;
      if (type === 'splitter') { variant = 2; healthCfg = Config.enemy.bouncer.splitter; }
      else if (type === 'shielded') { variant = 3; healthCfg = Config.enemy.bouncer.shielded; }
      else if (type === 'amplifier') { variant = 4; healthCfg = Config.enemy.bouncer.amplifier; }
      // Splitter/Shielded read their OWN healthPerLevel (see the comment on
      // each), not the base Bouncer's — without this, `Config.enemy.bouncer`
      // was always passed regardless of variant, silently discarding their
      // elevated per-level scaling and letting their long-run tankiness
      // decay toward a plain Bouncer's over many levels.
      this._enemies.push(new BouncerEnemy({ variant, healthBonus: this._healthBonus(healthCfg) }));
      this._advanceSpawnIndex();
      return;
    }

    if (type === 'tetra') {
      this._enemies.push(new TetraEnemy(this._healthBonus(Config.enemy.tetra)));
      this._advanceSpawnIndex();
      return;
    }

    if (type === 'reflector') {
      // Real gameplay never reaches this branch — WaveManager.update always
      // routes a reflector group through a `_reflectorWarning` first (see
      // its own doc), which spawns via _spawnReflectorAt using the SAME x
      // the warning pointed at. Kept here as a direct fallback so
      // _spawnNext stays correct on its own for any other caller.
      const cfg = Config.enemy.reflector;
      const { width: vW } = Config.virtual;
      const spawnX = cfg.entryMargin + Math.random() * (vW - cfg.entryMargin * 2);
      this._spawnReflectorAt(spawnX);
      return;
    }

    if (FORMATION_TYPES.has(type)) {
      // Real gameplay never reaches this branch — WaveManager.update always
      // routes a FORMATION_TYPES group through a _groupWarning first (see its
      // own doc), which spawns via _spawnFormation directly using the SAME
      // path the warning pointed at. Kept here as a direct fallback so
      // _spawnNext stays correct on its own for any other caller.
      this._spawnFormation(type, this._createFormationPath(type));
      return;
    }

    const { width: vW, height: vH } = Config.virtual;
    const eCfg   = Config.enemy[type];
    const spawnX = eCfg.restXMargin + Math.random() * (vW - eCfg.restXMargin * 2);
    const restX  = eCfg.restXMargin + Math.random() * (vW - eCfg.restXMargin * 2);
    const restY  = vH * (eCfg.restYMin + Math.random() * (eCfg.restYMax - eCfg.restYMin));

    const healthBonus = this._healthBonus(eCfg);
    const enemy = type === 'sniper'
      ? new SniperEnemy(spawnX, restX, restY, healthBonus)
      : new Enemy(spawnX, restX, restY, type, healthBonus);
    this._enemies.push(enemy);
    this._advanceSpawnIndex();
  }

  /**
   * Spawns one Reflector at the given x. Split out from `_spawnNext` so
   * `_buildReflectorWarning` can roll the x — and therefore know exactly
   * where it will enter — a full `spawnWarning.duration` before the
   * instance actually exists, and this method spawns onto that SAME x
   * once the warning elapses (see update()'s spawn section).
   * @param {number} x
   */
  _spawnReflectorAt(x) {
    this._enemies.push(new ReflectorEnemy(x));
    this._advanceSpawnIndex();
  }

  /**
   * Spawns one Meteor at a random x, health-scaled for the current level —
   * called from `update()`'s own ambient meteor timer, NOT from
   * `_spawnNext`/`_advanceSpawnIndex` — Meteor is never part of
   * `_waveCfg.enemies`, so it has no spawn-count slot to advance (see
   * MeteorEnemy.js's class doc).
   */
  _spawnMeteor() {
    const cfg = Config.enemy.meteor;
    const { width: vW } = Config.virtual;
    const x = cfg.spawnMargin + Math.random() * (vW - cfg.spawnMargin * 2);
    this._enemies.push(new MeteorEnemy(x, this._healthBonus(cfg)));
  }

  /** A fresh random interval until the next ambient meteor spawn — see Config.enemy.meteor.spawnIntervalMin/Max. */
  _rollMeteorSpawnInterval() {
    const { spawnIntervalMin, spawnIntervalMax } = Config.enemy.meteor;
    return spawnIntervalMin + Math.random() * (spawnIntervalMax - spawnIntervalMin);
  }

  /** 'drifter' = variety #1 (loop path), 'sweeper' = #2 (rows), 'diver' = #3 (wedge), 'weaver' = #4 (sine descent) — see DrifterEnemy.js's own create*Path docs. */
  _createFormationPath(type) {
    if (type === 'sweeper') return createSweeperPath();
    if (type === 'diver')   return createDiverPath();
    if (type === 'weaver')  return createWeaverPath();
    return createDrifterPath();
  }

  /**
   * Spawns every clone of one tentacle-family formation along the given
   * (already-built) shared `path`. Split out from `_spawnNext` so
   * `_buildGroupWarning` can build the path — and therefore know exactly
   * where the formation will enter — a full `groupWarning.duration` before
   * any clone actually exists, and this method spawns onto that SAME path
   * once the warning elapses (see update()'s spawn section).
   */
  _spawnFormation(type, path) {
    const cfg = Config.enemy.drifter;
    const formationSize = type === 'sweeper' ? cfg.sweeper.formationSize
                         : type === 'diver'   ? cfg.diver.formationSize
                         : type === 'weaver'  ? cfg.weaver.formationSize
                         : cfg.formationSize;
    const healthBonus = this._healthBonus(cfg);
    for (let lane = 0; lane < formationSize; lane++) {
      this._enemies.push(new DrifterEnemy(path, lane, healthBonus));
    }
    this._advanceSpawnIndex();
  }

  /**
   * Builds the shared path for a tentacle-family group UP FRONT (before any
   * clone exists) so the warning reticle and the formation it precedes point
   * at and then appear at the exact same place — plus the on-screen pinpoint
   * (DrifterEnemy.warningEntryPoint) and this variety's own hull color (so
   * the reticle itself hints which of the four is inbound) for
   * `_renderGroupWarning`.
   */
  _buildGroupWarning(type) {
    const cfg  = Config.enemy.drifter;
    const path = this._createFormationPath(type);
    const { x, y } = warningEntryPoint(path);
    const color = type === 'sweeper' ? cfg.sweeper.color
                : type === 'diver'   ? cfg.diver.color
                : type === 'weaver'  ? cfg.weaver.color
                : cfg.color;
    return { type, path, x, y, color, age: 0, duration: cfg.groupWarning.duration };
  }

  /**
   * `_groupWarning`'s reticle — four corner brackets (the same
   * `cornerBracketPath` motif TutorialScene's hint highlight uses to point
   * at a UI element) growing then shrinking back fully closed
   * `groupWarning.pulseCount` times (each peak a little tighter than the
   * last — the `envelope` term) before the formation actually spawns, so the
   * marker reads as a deliberate, repeating "locking on" telegraph instead
   * of a single quick flash. One reticle for the whole formation, never per
   * clone. A fast alpha flicker (`flickerSpeed`/`flickerDepth`) is layered on
   * top, independent of this slower size pulsing.
   */
  _renderGroupWarning(renderer) {
    const w = this._groupWarning;
    if (!w) return;
    const cfg      = Config.enemy.drifter.groupWarning;
    const t        = Math.min(1, w.age / w.duration);
    const fadeIn   = Math.min(1, w.age * cfg.fadeInSpeed);
    const flicker  = 1 - cfg.flickerDepth * (0.5 + 0.5 * Math.sin(w.age * cfg.flickerSpeed));
    const envelope  = 1 - t; // shrinks each pulse's peak over time, reaching 0 (fully closed) exactly as the formation spawns
    const oscillate = 0.5 + 0.5 * Math.cos(t * cfg.pulseCount * Math.PI * 2); // 1 (big) at the start of each pulse, 0 (small) at its trough
    const spread   = cfg.spread * envelope * oscillate;
    const half     = cfg.size + spread;

    renderer.strokePaths([
      cornerBracketPath(w.x - half, w.y - half,  1,  1, cfg.legSize),
      cornerBracketPath(w.x + half, w.y - half, -1,  1, cfg.legSize),
      cornerBracketPath(w.x + half, w.y + half, -1, -1, cfg.legSize),
      cornerBracketPath(w.x - half, w.y + half,  1, -1, cfg.legSize),
    ], {
      color: w.color, lineWidth: cfg.lineWidth, glowBlur: cfg.glowBlur, glowColor: w.color,
      alpha: fadeIn * flicker, singleStroke: true,
    });
  }

  /**
   * Rolls a Reflector's spawn x UP FRONT (before the instance exists) so the
   * warning reticle and the mine it precedes appear at the exact same
   * place — the single-point equivalent of `_buildGroupWarning` building a
   * whole shared path ahead of a tentacle-family formation.
   */
  _buildReflectorWarning() {
    const cfg = Config.enemy.reflector;
    const { width: vW } = Config.virtual;
    const x = cfg.entryMargin + Math.random() * (vW - cfg.entryMargin * 2);
    return { x, y: cfg.spawnWarning.edgeMargin, age: 0, duration: cfg.spawnWarning.duration };
  }

  /**
   * `_reflectorWarning`'s reticle — identical grow-then-shrink-back corner-
   * bracket math as `_renderGroupWarning` (see that method's own doc for why
   * it pulses `pulseCount` times before spawning rather than just flashing
   * once), just for a single point instead of a whole formation's path, and
   * colored in the mine's own spike-red rather than a hull color — the
   * telegraph itself already reads as a warning before the mine appears.
   */
  _renderReflectorWarning(renderer) {
    const w = this._reflectorWarning;
    if (!w) return;
    const cfg      = Config.enemy.reflector.spawnWarning;
    const color    = Config.enemy.reflector.spikeColor;
    const t        = Math.min(1, w.age / w.duration);
    const fadeIn   = Math.min(1, w.age * cfg.fadeInSpeed);
    const flicker  = 1 - cfg.flickerDepth * (0.5 + 0.5 * Math.sin(w.age * cfg.flickerSpeed));
    const envelope  = 1 - t; // shrinks each pulse's peak over time, reaching 0 (fully closed) exactly as it spawns
    const oscillate = 0.5 + 0.5 * Math.cos(t * cfg.pulseCount * Math.PI * 2); // 1 (big) at the start of each pulse, 0 (small) at its trough
    const spread   = cfg.spread * envelope * oscillate;
    const half     = cfg.size + spread;

    renderer.strokePaths([
      cornerBracketPath(w.x - half, w.y - half,  1,  1, cfg.legSize),
      cornerBracketPath(w.x + half, w.y - half, -1,  1, cfg.legSize),
      cornerBracketPath(w.x + half, w.y + half, -1, -1, cfg.legSize),
      cornerBracketPath(w.x - half, w.y + half,  1, -1, cfg.legSize),
    ], {
      color, lineWidth: cfg.lineWidth, glowBlur: cfg.glowBlur, glowColor: color,
      alpha: fadeIn * flicker, singleStroke: true,
    });
  }

  /** Bump the spawn cursor and flip `_allSpawned` once every group has been spawned. */
  _advanceSpawnIndex() {
    this._spawnIdx++;
    if (this._spawnIdx >= this._totalToSpawn) this._allSpawned = true;
  }

  _groupForIdx(idx) {
    let offset = 0;
    for (const group of this._waveCfg.enemies) {
      offset += group.count;
      if (idx < offset) return group;
    }
    return null;
  }

  /** Extra health added on top of `cfg.health` for the current level — see `cfg.healthPerLevel`. */
  _healthBonus(cfg) {
    return (this._level - 1) * (cfg.healthPerLevel ?? 0);
  }

  /** Live count of enemies whose `.type` matches — a fresh O(n) scan, so used sparingly (currently only Replicator's own concurrent-cap check, which only runs the instant a split telegraph finishes). */
  _countType(type) {
    let n = 0;
    for (let i = 0; i < this._enemies.length; i++) if (this._enemies[i].type === type) n++;
    return n;
  }

  _playExplosionSfx(volume) {
    this._sfxPool.play(volume);
  }
}
