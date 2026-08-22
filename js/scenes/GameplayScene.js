/**
 * GameplayScene.js
 * The main gameplay screen. Composes the player ship, its bullets, the
 * barrier being defended, the HUD, the drifting starfield backdrop, and
 * (once a level's intro announcement finishes) a `WaveManager` that owns
 * that level's enemies/projectiles/particles — see each entity's own file
 * for its responsibilities. This scene's job is orchestration: level
 * sequencing (`_levelState`: 'intro' → 'active' → next level's 'intro'),
 * routing gestures to the player ship or the enemy codex, and running the
 * player-bullet-vs-enemy collision check once per frame.
 *
 * Entrance: the starfield doesn't snap into view — it eases in from
 * fully transparent over `Config.starfield.fadeInDuration`, so the
 * handoff from the tutorial's dim overlay feels like a soft reveal
 * rather than an abrupt scene swap (the void backdrop is identical in
 * every scene, so only the stars themselves need to fade). This scene
 * is what drives that fade — Starfield itself stays opinion-free about
 * when or how it should appear; it just knows how to draw and scroll.
 *
 * The enemy codex (`EnemyCodex`), the shop (`Shop`, opened by tapping the
 * HUD's GOLD panel — see `HUD.isInsideGoldPanel`), and the pause button
 * (`PlaybackControls`) all freeze everything gameplay-related (`update`
 * returns early) while open, but the starfield keeps drifting and the scene
 * still renders one last normal frame underneath the dimming overlay, so
 * the game reads as "paused", not "gone". They're mutually exclusive
 * full-screen overlays — this scene is what enforces that only one can be
 * open at a time; the mute button (also owned by `PlaybackControls`) never
 * opens an overlay, so it stays tappable regardless of what else is open.
 *
 * Two modes (constructor `mode`, default 'survival' — see Config.mission,
 * MissionSelectScene.js): Survival Mode is the original endless behavior,
 * always starting at level 1 and auto-advancing forever. Mission Mode
 * starts at a specific `level` — the first level of whichever chapter the
 * player picked, or a mid-chapter checkpoint on a post-death restart, see
 * Game.js's `_startMissionChapter`/`_missionCheckpointLevel` — and
 * auto-advances through the REST of that chapter exactly like Survival
 * Mode does (same `_level++`/heal/`_levelState` reset, and it fires
 * `onLevelAdvance` on every such advance so Game.js can update its
 * checkpoint) UNTIL the chapter's own boss level clears — `_isBossLevel()`
 * doubles as "this chapter is done" because `Config.mission.levelsPerChapter`
 * is defined to equal `Config.bossSchedule.mission.everyNLevels`, so a
 * chapter's last level is always its boss level. Only THEN does wave-clear
 * not immediately loop back into a fresh intro — `_missionClearPending`
 * keeps gameplay running (player still steerable, gold/power-ups still
 * magnet-pulling in) so nothing dropped by the last few kills goes to
 * waste, and only once every pickup is gone (collected or expired) does it
 * freeze behind a "MISSION COMPLETE" overlay (`_missionComplete` — see
 * `_triggerMissionComplete`/`_renderMissionComplete`) instead of advancing
 * — the same "freeze, dim, full-screen result, tap to continue" shape
 * `_isGameOver` already uses, and just as mutually exclusive with it (a
 * cleared wave can't also be the fatal hit that ended the run).
 *
 * Impact feedback: this scene owns a `ScreenShake` (see core/ScreenShake.js)
 * and a `_hitStopTimer` — a kill triggers both (see `_checkCollisions`),
 * and a barrier impact triggers shake on its own (see WaveManager's
 * onBarrierHit, which this scene hands its ScreenShake instance into at
 * construction). `render()` applies the shake offset only to the "world"
 * layer, resetting to (0, 0) before the UI layer so HUD/codex/playback
 * buttons never visually drift from their own tap hit-boxes.
 *
 * The world layer (starfield/player/bullets/enemies) also carries a subtle
 * camera-follow pan (`_cameraFollowX`, combined with shake into one
 * `worldOffsetX`) — a small fraction of the player's horizontal distance
 * from center, opposite direction, so the world reads as something being
 * panned through rather than a static backdrop the ship slides around on.
 * The barrier is deliberately NOT part of that panning layer — it renders
 * in its own fixed-camera pass (still ordered behind player/bullets/enemies)
 * so the thing the player is defending reads as a stationary emplacement,
 * not something drifting with the ship.
 *
 * The pan itself is exponentially smoothed (`_updateCameraFollow`, driven
 * off `_cameraX`) rather than snapped straight to its target every frame.
 * Every enemy attack's aim/homing math is pure world-space and entirely
 * unaffected by the camera (enemies, bullets, rockets, and the player are
 * all panned by the exact same offset each frame, so their positions
 * relative to each other never change) — but a bullet, rocket, or the
 * sniper's laser telegraph takes several frames to reach its target, and an
 * unsmoothed pan recomputed fresh every frame from the player's current x
 * jitters with every small wobble of player movement. Riding on top of that
 * jitter, an in-flight attack's straight-line path visually read as bent or
 * misaimed relative to the player — worst while the player kept moving,
 * exactly when the pan was changing the most. Smoothing only the camera
 * (not the player, which stays instant — Player.moveTo still snaps with no
 * easing) removes that visual jitter without adding any lag to the ship's
 * own controls.
 *
 * No border/frame hides the pan's trailing edge — instead `render()` clears
 * the whole canvas at a FIXED (0, 0) transform, before the pan is applied
 * for the rest of the world layer. Renderer.clear's fill rect is sized to
 * the virtual surface and would otherwise pan WITH the world layer if
 * cleared after the offset is set, leaving a stale, unrendered sliver at
 * whichever edge the camera just panned away from (neither Starfield's
 * tiles nor anything else would repaint it, since they're exactly
 * canvas-width). Clearing before the pan guarantees the exposed edge is
 * always void-colored, never leftover pixels from a previous frame.
 *
 * Player damage: `_checkPlayerHit` is `_checkCollisions`' mirror image —
 * every enemy-attack source tested against the player once per frame (see
 * WaveManager.checkPlayerHit) instead of every enemy tested against the
 * player's bullets. Every hit that actually applies also triggers
 * `_damageFlashTimer`, a brief full-screen red wash (`_renderDamageFlash`,
 * Config.damageFlash) layered over the world but under the HUD — the ship's
 * own hit-flash (Player.js) is easy to miss since it's small and the eye is
 * often elsewhere, so this is the harder-to-miss twin of that cue. Reaching 0 health triggers the ship's own death
 * explosion (`_triggerGameOver` — a `Particles` burst plus explosion SFX
 * at the player's last position, same effect language every enemy death
 * already uses, and the ship itself stops rendering) and freezes gameplay
 * behind a "GAME OVER" overlay (`_isGameOver`) — the same mutually-
 * exclusive full-screen-overlay shape the codex/pause buttons already
 * establish, starfield keeps drifting underneath, everything else stops.
 * The barrier reaching 0 health (from Bouncer bounces or a Diver/Weaver
 * impact — see WaveManager's onBarrierHit wiring) triggers the exact same
 * `_triggerGameOver` — Earth's shield failing ends the run just as surely
 * as the ship itself being destroyed.
 * The overlay's own fade-in is deliberately delayed by
 * `Config.gameOver.explosionDelay` (see `_renderGameOver`) so the
 * explosion gets a clear beat to read before "GAME OVER" appears. A tap
 * (once `minRestartDelay` has passed) restarts by calling the optional
 * `onGameOver` constructor callback (same constructor-injected-callback
 * convention every other scene already uses for its own `onContinue`) —
 * Game.js wires this to simply construct a brand-new GameplayScene, so
 * "restart" is just "start over clean" rather than resetting state in place.
 *
 * PowerUp pickups (health/shield restores, a temporary fire-power/fire-rate
 * boost, or temporary full damage immunity, dropped by a fraction of enemy
 * kills — see WaveManager.checkPowerUpPickup) are tested against the player
 * every frame `update()` runs at all, not just during 'active' gameplay —
 * see the collection block right after the PowerUps/GoldPickups update()
 * calls, guarded on `_waveManager` rather than `_levelState`, so a pickup
 * still uncollected when a wave clears stays grabbable (the player can
 * still steer freely too — see handlePointerDown/Move) straight through the
 * "WAVE N" intro instead of only becoming collectible again once the next
 * wave's enemies start spawning. A health pickup's total is
 * applied here via `player.heal()` (mirroring `takeDamage`), a shield
 * pickup heals the barrier directly inside WaveManager itself, a fireBoost
 * pickup (re)starts `_fireBoostTimer`, and an invincible pickup calls
 * `player.activateInvincibility` directly (Player owns that timer and the
 * takeDamage gate itself — see Player.js's own class doc). While
 * `_fireBoostTimer` is running, the derived multiplier
 * (`Config.powerUps.fireBoost.multiplier`) is threaded into both
 * `Bullets.update` (fire rate) and `_checkCollisions`/`handleBulletHit`
 * (per-hit damage) each frame, and into the barrier's PWR readout too, so
 * the number on screen stays truthful about the player's current damage.
 * HUD also draws a right-middle "active" badge (see HUD._renderFireBoostIndicator)
 * fed the same `_fireBoostTimer`, so the buff is never running invisibly.
 * Invincibility gets both a pulsing bubble drawn directly around the ship
 * (see Player._renderInvincibleBubble) AND a matching left-middle countdown
 * badge (see HUD._renderInvincibleIndicator, fed `player.invincibleTimer` —
 * Player owns that timer itself, not this scene) — mirrored onto the
 * opposite edge from fireBoost's badge so the two can never overlap.
 *
 * The player's one special skill (see PlayerSkill.js/Config.playerSkill), a
 * screen-clearing bomb button bottom-right above the barrier, is routed
 * through `handleTap` the same way the mute/pause/codex buttons already
 * are. `_useSkill` calls `WaveManager.triggerSkillBomb` (a real kill per
 * regular enemy — same reward/explosion/SFX pipeline `_checkCollisions`
 * uses — but a capped, non-lethal heavy hit against a boss instead, see
 * that method's own doc) and only actually starts PlayerSkill's 85s
 * cooldown if it did something, so tapping it at an empty screen doesn't
 * waste the recharge for nothing.
 */
import { Config } from '../core/Config.js';
import { flickerAlpha } from '../core/animation.js';
import { AudioPool } from '../core/AudioPool.js';
import { playButtonClick } from '../core/UiSound.js';
import { cornerBracketPath, heartbeatPath } from '../core/shapes.js';
import { ScreenShake } from '../core/ScreenShake.js';
import { consumeLuckyDrop, consumeShieldStart } from '../core/DailyReward.js';
import { dangerColor, prefersReducedMotion } from '../core/Settings.js';
import { recordRun, updateLastRunScore, getRunHistory } from '../core/RunHistory.js';
import { recordGoldCollected, recordPowerUpsCollected, recordBestCombo, recordRunEnd } from '../core/Stats.js';
import { shareScore } from '../core/Share.js';
import { AchievementToast } from '../entities/AchievementToast.js';
import { Barrier } from '../entities/Barrier.js';
import { Bullets } from '../entities/Bullets.js';
import { ComboBanner } from '../entities/ComboBanner.js';
import { EnemyCodex } from '../entities/EnemyCodex.js';
import { FloatingText } from '../entities/FloatingText.js';
import { HUD } from '../entities/HUD.js';
import { Particles } from '../entities/Particles.js';
import { Player } from '../entities/Player.js';
import { PlaybackControls } from '../entities/PlaybackControls.js';
import { PlayerMissiles } from '../entities/PlayerMissiles.js';
import { PlayerSkill } from '../entities/PlayerSkill.js';
import { PowerUps } from '../entities/PowerUps.js';
import { GoldPickups } from '../entities/GoldPickups.js';
import { Shop } from '../entities/Shop.js';
import { Starfield } from '../entities/Starfield.js';
import { WaveManager } from '../entities/WaveManager.js';

export class GameplayScene {
  /**
   * @param {import('../core/Renderer.js').Renderer} renderer
   * @param {{ mode?: 'mission'|'survival', level?: number, skillCooldown?: number, onGameOver?: (skillCooldownRemaining: number) => void, onLevelAdvance?: (level: number) => void, onMissionComplete?: (skillCooldownRemaining: number) => void, onMusicDuck?: (multiplier: number) => void, onMusicStop?: () => void, onMusicResume?: () => void }} [options]
   *   `mode` (default 'survival') — 'survival' keeps the original endless
   *   behavior (wave-clear always advances to `level + 1`, forever).
   *   'mission' starts its chapter at `level` and advances through it the
   *   same way, but only up to the chapter's own boss level (`_isBossLevel()`
   *   — see class doc); clearing THAT freezes on a "MISSION COMPLETE"
   *   overlay instead of continuing into the next chapter (see
   *   `_triggerMissionComplete`/Config.mission) rather than an ordinary
   *   game-over restart. `level` (default 1) — which level to start on;
   *   Survival Mode always passes/omits this (always 1), Mission Mode
   *   passes the first level of the chosen chapter on a fresh pick from
   *   MissionSelectScene, or the checkpointed level a prior attempt at that
   *   same chapter reached, on a post-death restart (see Game.js's
   *   `_startMissionChapter`/`_missionCheckpointLevel`). `skillCooldown`
   *   (default 0) —
   *   seconds already remaining on the special-skill bomb's cooldown (see
   *   PlayerSkill.js's own class doc) — Mission Mode only, threaded through
   *   by Game.js so using the bomb near the end of one chapter leaves it
   *   still recharging at the start of the next, rather than resetting to
   *   ready just because a brand-new GameplayScene was constructed; Survival
   *   Mode always passes/omits this (its own GameplayScene instance already
   *   persists across level-ups, so only a real restart resets it, same as
   *   always).
   *   `onGameOver` called once, on the restart tap after the player's health
   *   reaches 0 — see class doc, passed this run's final remaining skill
   *   cooldown (`_playerSkill.cooldownRemaining`) so Game.js can carry it
   *   into the restart. `onLevelAdvance` called once per level-up inside a
   *   chapter — mission mode's checkpointing hook (Game.js updates
   *   `_missionCheckpointLevel` from it so a post-death restart resumes
   *   from the level actually reached instead of the chapter's first level)
   *   — passed the new `_level`; also fires for Survival Mode's own endless
   *   advance, harmlessly unused there since Survival never checkpoints.
   *   `onMissionComplete` called once, mission mode only, on the continue
   *   tap after the chapter's boss level clears — see
   *   `_triggerMissionComplete` — passed the same remaining skill cooldown so
   *   Game.js can carry it into whichever chapter is picked next. `onMusicDuck` called every frame with a
   *   0-1 multiplier for the gameplay bg music's volume — GameplayScene
   *   doesn't own that Audio element (Game.js does, since it persists
   *   across restarts), so ducking it during the level indicator has to be
   *   relayed out through this callback rather than touched directly — see
   *   `_updateMusicDuck`. `onMusicStop` called once, the instant death
   *   triggers (`_triggerGameOver`) OR, mission mode only, the instant a
   *   mission's wave clears (`_triggerMissionComplete`) — same ownership
   *   reasoning, but this one is a hard stop (Game.js pauses the Audio
   *   element outright), not a duck.
   *   `onMusicResume` called once, on a successful paid revive (`_tryRevive`)
   *   — undoes `onMusicStop` in place, same ownership reasoning, without
   *   going through `onGameOver` (which would construct a brand-new
   *   GameplayScene and lose the current run's state).
   */
  constructor(renderer, { mode = 'survival', level = 1, skillCooldown = 0, onGameOver, onLevelAdvance, onMissionComplete, onMusicDuck, onMusicStop, onMusicResume, announce } = {}) {
    this.renderer = renderer;
    this._mode = mode;
    this._announce = announce || (() => {});
    this._onGameOver = onGameOver;
    this._onLevelAdvance = onLevelAdvance;
    this._onMissionComplete = onMissionComplete;
    this._onMusicDuck = onMusicDuck;
    this._onMusicStop = onMusicStop;
    this._onMusicResume = onMusicResume;
    this.starfield = new Starfield();
    this.barrier = new Barrier(level); // starts full at THIS level's max health — Mission Mode can start anywhere, so this has to be explicit rather than assumed (see Barrier's own constructor doc)
    this.player = new Player();
    // Daily-reward one-shot flags, each consumed (cleared) exactly once
    // here — see core/DailyReward.js's own doc. Both are no-ops (false)
    // unless the player claimed that specific reward on today's title
    // card, and clearing on read means a restart via onGameOver (a brand
    // new GameplayScene, same as this one) never re-applies either bonus.
    if (consumeShieldStart()) this.player.activateInvincibility(Config.dailyReward.shieldStart.duration);
    this._dropChanceMultiplier = consumeLuckyDrop() ? Config.dailyReward.luckyDrop.dropChanceMultiplier : 1;
    this.bullets = new Bullets();
    // A Shop-only weapon (see Config.player.missiles) — inert (never fires)
    // until the player buys its first level, same "own its own cooldown"
    // shape Bullets already uses. `onHit` composes the missile's own damage
    // multiplier with the cannon upgrade's, the same way update() below
    // composes fireBoost's multiplier into Bullets/`_checkCollisions`, then
    // shares `_onKillFeedback` with a regular bullet kill.
    this._playerMissiles = new PlayerMissiles({
      onDetonate: (x, y) => this._missileParticles.emit(x, y),
      onHit: (target) => {
        const killed = this._waveManager.handleBulletHit(
          target,
          this.player.missileDamageMultiplier * this.player.damageMultiplier,
          this._comboMultiplier(),
          this._comboDropBonus(),
        );
        this._onKillFeedback(target, killed);
      },
    });
    this.hud = new HUD();
    // Owned here, not by WaveManager, even though only WaveManager spawns
    // into and drains them (see its constructor doc) — a fresh WaveManager
    // is constructed every level, and a pickup still falling when a level
    // ends must not be discarded along with the old one, so the SAME pool
    // instances are handed to each new WaveManager across the transition.
    this._powerUps = new PowerUps();
    this._goldPickups = new GoldPickups();
    this._floatingText = new FloatingText(); // "+N GOLD" popups on pickup — see checkGoldPickup handling in update()
    this._codex = new EnemyCodex();
    this._shop = new Shop(this.hud, this.player);
    this._playback = new PlaybackControls();
    this._playerSkill = new PlayerSkill(mode, skillCooldown);
    this._screenShake = new ScreenShake();
    this._hitStopTimer = 0; // seconds of gameplay-time freeze remaining — see update()'s effectiveDt
    this._damageFlashTimer = 0; // seconds remaining on the full-screen damage flash — see _checkPlayerHit/_renderDamageFlash
    this._cameraX = 0; // smoothed camera-follow pan offset — see _updateCameraFollow
    this._age = 0; // seconds since this scene started — drives the starfield fade-in
    this._pointerDown = false;

    // Temporary fire-power/fire-rate boost from a fireBoost PowerUp pickup
    // (see Config.powerUps.fireBoost) — seconds remaining; 0 = inactive. A
    // repeat pickup refreshes this back to the full duration rather than
    // stacking. Ticks down in update() alongside _age/_levelAge (game time,
    // paused during hit-stop), and its derived multiplier is applied to both
    // Bullets' fire rate and WaveManager's per-hit damage each frame.
    this._fireBoostTimer = 0;

    // Score combo streak — consecutive kills without taking damage, reset
    // to 0 the instant a hit actually lands (see _checkPlayerHit). Drives
    // _comboMultiplier() — see Config.combo and _checkCollisions.
    this._comboCount = 0;
    // Highest tier (see _comboTierIndex) already announced via the banner/
    // sound below, so a tier-up only fires once instead of every kill
    // inside it — reset alongside _comboCount in _checkPlayerHit.
    this._comboAnnouncedTier = 0;
    this._comboBanner = new ComboBanner();
    this._streakAudio = new AudioPool(Config.combo.audioSrc, Config.combo.audioPoolSize, Config.combo.audioVolume);
    // This run's best _comboCount ever reached, independent of _comboCount
    // itself (which resets to 0 on every hit) — persisted once, at the run's
    // real end (see handleTap's onGameOver/onMissionComplete branches), via
    // core/Stats.js's recordBestCombo.
    this._runBestCombo = 0;
    // Achievements: celebratory pop-up on a mid-run tier unlock (see
    // entities/AchievementToast.js) — polled once a frame in update(), same
    // "poll and drain" shape WaveManager's own pickup checks use. The
    // achievements BROWSER (AchievementsPanel) lives on PrologueScene's
    // title card instead, not here — see Config.achievements' own doc.
    this._achievementToast = new AchievementToast();

    // Game-over overlay — see class doc's "Player damage" note.
    this._isGameOver  = false;
    this._gameOverAge = 0; // seconds since death — drives the explosion delay, overlay fade-in, and the restart-tap debounce
    this._continuesUsed = 0; // paid revives used THIS run — drives _continueCost()'s escalating price and the maxRevives cap, see _tryRevive
    // REVIVE button's heartbeat-medallion icon — local-space, centered on
    // the origin, repositioned onto the button at render time via
    // strokePaths' own {x, y} transform (same convention as HUD's
    // _boltPath/_hexIconPath).
    this._reviveIconPath = heartbeatPath(0, 0, Config.gameOver.continue.iconRadius * 0.55);
    this._playerParticles = new Particles(Config.gameOver.explosionColor, Config.gameOver.explosionSparksPerEmit);
    // Missile impact bursts (see `_playerMissiles`'s `onDetonate` above) — a
    // separate, dedicated pool with its own color, same "one Particles
    // instance per distinct source" convention WaveManager already uses for
    // every enemy type's own death explosion.
    this._missileParticles = new Particles(Config.player.missiles.color);
    this._deathExplosionAudio = new AudioPool(Config.gameOver.explosionAudioSrc, 4, Config.gameOver.explosionVolume);
    this._gameOverAudio = new AudioPool(Config.gameOver.audioSrc, 4, Config.gameOver.audioVolume);
    // The "last 5 runs" list (core/RunHistory.js) — set the instant
    // _triggerGameOver first fires this run (see that method), so it's
    // false only for the brief window before this GameplayScene's first
    // death. A paid revive can send this run through _triggerGameOver a
    // SECOND time; that later call corrects the same history row's score
    // in place instead of adding a duplicate — see _triggerGameOver.
    this._historyRecorded = false;
    // SHARE SCORE's brief "SHARED!"/"COPIED!" feedback — see _shareScore/_renderGameOver.
    this._shareStatus = null;
    this._shareStatusAge = 0;

    // Level / wave state -------------------------------------------------------
    // 'intro'  — level indicator is on screen; only enemies (spawning,
    //            movement, attacks) are suppressed. The ship still steers
    //            normally, its cannon still auto-fires (nothing to hit yet,
    //            purely visual continuity), and PowerUps/GoldPickups keep
    //            animating, stay visible, AND stay collectible right through
    //            this state (see their update()/render() calls below,
    //            unconditional on _levelState, unlike enemy/wave logic) — so
    //            a pickup still uncollected when a wave clears isn't
    //            stranded behind the intro
    // 'active' — normal gameplay (enemies, bullets, scoring all live)
    // When enemies exist, 'active' → 'intro' fires once the wave is cleared
    // (Survival Mode only — see the `isDone` handling in update() for how
    // Mission Mode diverges instead of advancing to `level + 1`).
    this._level      = level;
    this._levelState = 'intro';
    this._levelAge   = 0; // seconds spent in the current level state
    // Mission Mode's victory overlay — see _triggerMissionComplete/_renderMissionComplete.
    this._missionComplete    = false;
    this._missionCompleteAge = 0;
    // True from the instant the wave clears until every drop is gone (either
    // collected or expired) — see the isDone handling in update() and
    // _triggerMissionComplete's own doc for why this waits before firing.
    this._missionClearPending = false;
    // Plays once per "WAVE N" indicator — right here for level 1 (the scene
    // always starts in 'intro'), and again at the wave-cleared transition in
    // update() for every level after that. Two separate pools since normal
    // and boss levels use different stingers — see _isBossLevel.
    this._normalLevelAudio = new AudioPool(Config.level.normalAudioSrc, 4, Config.level.audioVolume);
    this._bossLevelAudio   = new AudioPool(Config.level.bossAudioSrc, 4, Config.level.audioVolume);
    this._playLevelAudio();
    // Mission Mode's victory stinger — see _triggerMissionComplete.
    this._missionCompleteAudio = new AudioPool(Config.missionComplete.audioSrc, 4, Config.missionComplete.audioVolume);
    // Mission Mode's victory fireworks — one Particles pool per celebration
    // color, round-robin fired by _updateCelebrationBursts. See
    // Config.missionComplete.celebration's own doc for the timing.
    this._celebrationParticles = Config.missionComplete.celebration.colors.map(
      (color) => new Particles(color, Config.missionComplete.celebration.sparkCount)
    );
    this._celebrationBurstsFired = 0;
    this._musicDuck = 1; // 0-1 bg-music volume multiplier — see _updateMusicDuck

    /** @type {WaveManager|null} created when a level's active phase begins */
    this._waveManager = null;
  }

  /**
   * Advance the backdrop and the player by `dt` seconds.
   *
   * Hit-stop: on a kill, `_checkCollisions` sets `_hitStopTimer` — while
   * it's counting down, `effectiveDt` is 0 for every gameplay sub-system
   * (barrier/player/bullets/wave), producing a brief freeze-frame without
   * either of them needing to know hit-stop exists. The timer itself, and
   * screen shake's own decay, always use the real `dt` so the freeze
   * actually expires and a shake still tails off even mid-freeze.
   */
  update(dt) {
    this._codex.update(dt);
    this._shop.update(dt);
    this._playback.update(dt);
    this.starfield.update(dt); // keeps drifting even while paused/codex/shop/game-over is showing — purely cosmetic, not gameplay
    this._damageFlashTimer = Math.max(0, this._damageFlashTimer - dt); // decays unconditionally, same reasoning as starfield above
    if (this._isGameOver) {
      this._gameOverAge += dt;
      this._playerParticles.update(dt); // let the death burst finish animating while everything else is frozen
      if (this._shareStatus) {
        this._shareStatusAge += dt;
        if (this._shareStatusAge >= Config.gameOver.shareButton.feedbackDuration) this._shareStatus = null;
      }
      return; // frozen for good — only a restart tap moves things forward
    }
    if (this._missionComplete) {
      this._missionCompleteAge += dt;
      this._updateCelebrationBursts();
      for (const p of this._celebrationParticles) p.update(dt); // let the fireworks finish animating while everything else is frozen
      return; // frozen for good — only a continue tap moves things forward, see _renderMissionComplete
    }
    if (this._codex.isOpen || this._shop.isOpen || this._playback.isPaused) return; // frozen — nothing gameplay-related advances

    this._screenShake.update(dt);
    this._updateCameraFollow(dt);
    this._hitStopTimer = Math.max(0, this._hitStopTimer - dt);
    const effectiveDt = this._hitStopTimer > 0 ? 0 : dt;

    this._age    += effectiveDt;
    this._levelAge += effectiveDt;
    this._fireBoostTimer = Math.max(0, this._fireBoostTimer - effectiveDt);

    // Transition from intro → active once the indicator animation is done
    if (this._levelState === 'intro' && this._levelAge >= Config.level.introDuration) {
      this._levelState  = 'active';
      this._waveManager = new WaveManager(this._mode, this._level, this.barrier, this.hud, this._screenShake, this._powerUps, this._goldPickups, this._dropChanceMultiplier);
      this._announce(`Wave ${this._displayWave(this._mode, this._level)}.`);
    }

    this.barrier.update(effectiveDt);
    this.player.update(effectiveDt);
    // Updated unconditionally (not gated on _levelState/_waveManager like the
    // rest of wave gameplay below) so a pickup still falling when a level
    // ends keeps animating/magnet-pulling straight through the "WAVE N"
    // intro instead of freezing mid-air — see also the matching render()
    // calls, and _waveManager's own doc for why these pools outlive it.
    this._powerUps.update(effectiveDt, this.player.x, this.player.y, this.player.magnetRadius, this.player.magnetPullAccel);
    this._goldPickups.update(effectiveDt, this.player.x, this.player.y, this.player.magnetRadius, this.player.magnetPullAccel);
    // Collected unconditionally too (not gated on 'active'), so a pickup
    // still uncollected when the wave cleared can be scooped up during the
    // "WAVE N" intro instead of sitting there untouchable — guarded on
    // `_waveManager` rather than `_levelState` since it's only ever null
    // during the very first level-1 intro at the start of a run, before
    // anything could possibly have dropped a pickup yet (every survival
    // wave-clear after that deliberately leaves the just-finished
    // WaveManager in place through the intro instead of nulling it out —
    // see the wave-clear branch below).
    if (this._waveManager) {
      const pickup = this._waveManager.checkPowerUpPickup(this.player);
      if (pickup.playerHeal > 0) this.player.heal(pickup.playerHeal);
      if (pickup.fireBoost) this._fireBoostTimer = Config.powerUps.fireBoost.duration;
      if (pickup.invincible) this.player.activateInvincibility(Config.powerUps.invincible.duration);
      recordPowerUpsCollected(pickup.count);
      const goldCollected = this._waveManager.checkGoldPickup(this.player);
      if (goldCollected > 0) {
        this.hud.gold += goldCollected;
        this._floatingText.spawn(this.player.x, this.player.y - 30, `+${goldCollected} GOLD`, Config.gold.color);
        recordGoldCollected(goldCollected);
      }
      // Lifetime-stats-derived achievement tiers only ever change from a
      // kill (WaveManager.handleBulletHit) or a pickup (just above) — both
      // already happened this frame by this point, so checking once here
      // catches everything without re-deriving progress per event.
      const achievementReward = this._achievementToast.checkForUnlocks();
      if (achievementReward > 0) {
        this.hud.gold += achievementReward;
        this._floatingText.spawn(this.player.x, this.player.y - 30, `+${achievementReward} GOLD`, Config.gold.color);
      }
    }
    this.hud.update(effectiveDt); // drives the health bar's low-health pulse clock only
    this._floatingText.update(effectiveDt);
    this._comboBanner.update(effectiveDt);
    // Tells the toast whether it needs to make room for itself below the
    // combo banner this frame — see AchievementToast's class doc.
    this._achievementToast.update(effectiveDt, this._comboBanner.isActive());
    this._playerSkill.update(effectiveDt);
    this._updateMusicDuck(effectiveDt);

    // The auto-fire cannon keeps firing through the "WAVE N" intro too, same
    // as the ship staying freely steerable there (see handlePointerDown/Move)
    // — pausing bullets while the player can still fly around read as broken.
    // There's nothing for them to hit yet regardless, since enemies stay
    // suppressed until 'active' below, so this is purely visual continuity.
    // Same for missiles' own cooldown — see PlayerMissiles.update's own doc.
    const fireBoostMultiplier = this._fireBoostTimer > 0 ? Config.powerUps.fireBoost.multiplier : 1;
    this.bullets.update(effectiveDt, this.player, fireBoostMultiplier * this.player.fireRateMultiplier);
    this._playerMissiles.update(effectiveDt, this.player, this._waveManager);
    this._missileParticles.update(effectiveDt);

    // Enemies (spawning, movement, attacks) are still suppressed during the
    // level intro — see above for why bullets/pickups no longer are.
    if (this._levelState === 'active') {
      this._waveManager.update(effectiveDt, this.player.x, this.player.y);
      this._checkCollisions(fireBoostMultiplier * this.player.damageMultiplier);
      this._checkPlayerHit();
      if (!this._isGameOver && this.barrier.health <= 0) this._triggerGameOver();

      // Wave cleared AND all death effects finished → both modes begin the
      // next level intro the same way, EXCEPT Mission Mode's chapter finale
      // (the chapter's own boss level — _isBossLevel() doubles as "this
      // chapter is done", see class doc), which ends here instead.
      if (this._waveManager.isDone) {
        if (this._mode === 'mission' && this._isBossLevel()) {
          // Don't freeze the run yet — flag it and keep looping so the
          // player can still fly around and magnet-pull any gold/power-ups
          // still falling from the last few kills instead of losing them.
          // See the pending check below, which is what actually fires
          // _triggerMissionComplete once nothing but the player is left.
          this._missionClearPending = true;
        } else {
          this.barrier.heal(Config.barrier.healPerWaveClear);
          this._level++;
          this.barrier.setLevel(this._level); // raises maxHealth's ceiling for the level just entered — see Barrier.setLevel
          this._levelState  = 'intro';
          this._levelAge    = 0;
          // Deliberately NOT nulled out here (unlike before) — this
          // just-finished WaveManager is fully drained (isDone was just
          // true) so its own update()/render() are no-ops, but it's kept
          // around through the intro purely so the pickup-collection block
          // above still has a `_waveManager` to call into. Overwritten with
          // a fresh instance below once 'active' begins again.
          this._playLevelAudio();
          // Mission Mode only, in practice (Survival Mode passes no handler
          // — see constructor doc) — Game.js's mid-chapter checkpoint, so a
          // post-death restart resumes from here rather than the chapter's
          // first level.
          this._onLevelAdvance?.(this._level);
        }
      }

      // Holds Mission Mode's victory overlay/stinger back until every
      // dropped pickup is gone — collected via the magnet-pull above, or
      // naturally expired/off-screen (PowerUps.maxLife/GoldPickups.maxLife
      // both bound this to a few seconds, so this can never hang the run)
      // — AND until the combo banner and any queued achievement toast(s)
      // have finished, so the victory overlay never slams over a still-
      // playing "hype" popup. Both are short, self-terminating animations
      // (a few seconds each, achievements draining their own queue), so
      // this can never hang the run either.
      if (this._missionClearPending && !this._powerUps.active && !this._goldPickups.active
        && !this._comboBanner.isActive() && !this._achievementToast.active) {
        this._missionClearPending = false;
        this._triggerMissionComplete();
      }
    }
  }

  /**
   * Render one frame. The whole canvas is cleared first at a FIXED (0, 0)
   * transform (see class doc for why — it's what lets the pan's trailing
   * edge stay void-colored without a dedicated border/frame entity). The
   * "world" layer (starfield/player/bullets/enemies) is then drawn under a
   * combined offset — screen-shake plus a subtle camera-follow pan (see
   * `_cameraFollowX`) — so the world reads as something the player is
   * actually moving through, not a static backdrop. The barrier renders in
   * between, in its own fixed-camera pass (camera reset to (0, 0)) so it
   * stays visually stationary while still drawing behind player/bullets/
   * enemies. The UI layer (HUD, level intro, codex, playback controls) is
   * drawn last, also fixed, so buttons never visually drift away from
   * their own tap hit-boxes.
   */
  render() {
    const shake = this._screenShake.getOffset();
    const followX = this._cameraFollowX();
    const worldOffsetX = shake.x + followX;

    this.renderer.setCameraOffset(0, 0);
    this.renderer.clear(Config.colors.void);

    this.renderer.setCameraOffset(worldOffsetX, shake.y);
    this._renderStarfield();

    this.renderer.setCameraOffset(0, 0);
    const fireBoostMultiplier = this._fireBoostTimer > 0 ? Config.powerUps.fireBoost.multiplier : 1;
    const playerDamage = (Config.player.damage + (this._level - 1) * Config.player.damagePerLevel) * this.player.damageMultiplier * fireBoostMultiplier;
    this.barrier.render(this.renderer, playerDamage, this._level);

    this.renderer.setCameraOffset(worldOffsetX, shake.y);
    if (!this._isGameOver) this.player.render(this.renderer); // the ship is destroyed — see _triggerGameOver's explosion
    this._playerParticles.render(this.renderer); // no-op when inactive — cheap to always call, same as WaveManager's own pools
    this.bullets.render(this.renderer);
    this._playerMissiles.render(this.renderer);
    this._missileParticles.render(this.renderer); // no-op when inactive — same convention as _playerParticles above
    this._waveManager?.render(this.renderer);
    // Rendered unconditionally, not just while a WaveManager exists — an
    // uncollected pickup must stay visible through the "WAVE N" intro too,
    // see the matching update() calls above.
    this._powerUps.render(this.renderer);
    this._goldPickups.render(this.renderer);
    this._floatingText.render(this.renderer); // no-op when inactive — cheap to always call, same as _playerParticles above

    this.renderer.setCameraOffset(0, 0);
    this._renderDamageFlash();
    this.hud.render(this.renderer, this.player.health, this.player.maxHealth, this._fireBoostTimer, this.player.invincibleTimer, this.player.shieldHealth, this._comboMultiplier());
    this._waveManager?.renderBossHealthBar(this.renderer);
    this._playerSkill.render(this.renderer);
    this._comboBanner.render(this.renderer); // no-op when inactive — cheap to always call, same as _floatingText above
    this._achievementToast.render(this.renderer); // no-op when inactive — same convention
    // Level intro overlays everything — rendered last so it always reads clearly
    if (this._levelState === 'intro') this._renderLevelIntro();
    // Codex, then shop, then playback controls — all three must sit on top
    // of everything else, including the level intro. Playback renders last
    // so its mute/pause buttons stay visible and tappable even while the
    // codex card or the shop is open.
    this._codex.render(this.renderer);
    this._shop.render(this.renderer);
    this._playback.render(this.renderer);
    // Game over / mission complete sit on top of literally everything — the
    // final word on the frame. Mutually exclusive by construction (only one
    // of `_isGameOver`/`_missionComplete` can ever be true at once — a
    // cleared wave can't also be the fatal hit that ended the run).
    if (this._isGameOver) this._renderGameOver();
    if (this._missionComplete) this._renderMissionComplete();
  }

  /**
   * Full-screen red wash while `_damageFlashTimer` counts down — see class
   * doc and Config.damageFlash. Linear fade from `peakAlpha` to 0 over
   * `duration`; a no-op once the timer hits 0, so it's cheap to call every
   * frame regardless of whether a hit just landed (same convention as
   * `_playerParticles.render`/`_floatingText.render` above).
   */
  _renderDamageFlash() {
    if (this._damageFlashTimer <= 0) return;
    const { color, peakAlpha, duration, reducedMotionScale } = Config.damageFlash;
    const scale = prefersReducedMotion() ? reducedMotionScale : 1;
    const alpha = peakAlpha * scale * (this._damageFlashTimer / duration);
    this.renderer.clear(color, alpha);
  }

  /** The current smoothed camera-follow pan — see class doc and `_updateCameraFollow`. */
  _cameraFollowX() {
    return this._cameraX;
  }

  /**
   * Ease `_cameraX` toward a small, direct fraction of the player's
   * horizontal offset from center, in the opposite direction — panning the
   * camera toward where the player is makes the world slide the other way,
   * the same as turning your head right makes a room appear to slide left.
   * `1 - exp(-rate*dt)` is the standard frame-rate-independent convergence
   * factor (same visual smoothing at 30fps or 144fps, unlike a fixed
   * per-frame lerp fraction) — see class doc for why this needs to be
   * damped rather than recomputed fresh every frame.
   *
   * `Config.camera.enabled` is a kill-switch — see that config's own doc —
   * pinning the camera to (0, 0) outright rather than easing toward a zero
   * target, so flipping it off takes effect the same frame, not over a fade.
   */
  _updateCameraFollow(dt) {
    if (!Config.camera.enabled) { this._cameraX = 0; return; }
    const { width: vW } = Config.virtual;
    const target = -(this.player.x - vW / 2) * Config.camera.followFactor;
    const rate = Config.camera.followSmoothing;
    this._cameraX += (target - this._cameraX) * (1 - Math.exp(-rate * dt));
  }

  /**
   * Ease `_musicDuck` (a 0-1 bg-music volume multiplier) toward
   * `Config.level.duckFactor` while the level indicator is on screen, or
   * back to 1 once it isn't — same frame-rate-independent exponential
   * convergence as `_updateCameraFollow`, but with a much faster release
   * rate (`duckOutRate` > `duckInRate`) so the music snaps back close to
   * instantly the moment the indicator hides rather than fading back up
   * slowly. Relayed out through `onMusicDuck` every frame since Game.js —
   * not this scene — owns the actual bg-music Audio element (see
   * constructor doc).
   */
  _updateMusicDuck(dt) {
    const { duckFactor, duckInRate, duckOutRate } = Config.level;
    const target = this._levelState === 'intro' ? duckFactor : 1;
    const rate = target < this._musicDuck ? duckInRate : duckOutRate;
    this._musicDuck += (target - this._musicDuck) * (1 - Math.exp(-rate * dt));
    this._onMusicDuck?.(this._musicDuck);
  }

  handlePointerDown(x, y) {
    if (this._isGameOver || this._missionComplete) return; // nothing left to drag around — the run is over, one way or the other
    // Both TapInput and DragInput fire on the same physical tap (pointerdown
    // fires before the tap is recognized) — without these guards, the tap
    // that opens an overlay, toggles mute, or fires the skill would first
    // snap the ship to that button's position.
    if (this._codex.isOpen || this._codex.isInsideButton(x, y)) return;
    if (this._shop.isOpen || this.hud.isInsideGoldPanel(x, y)) return;
    if (this._playback.isPaused
      || this._playback.isInsideMuteButton(x, y)
      || this._playback.isInsidePauseButton(x, y)) return;
    if (this._levelState === 'active' && this._playerSkill.isInsideButton(x, y)) return;
    this._pointerDown = true;
    this.player.moveTo(x, y);
  }

  handlePointerMove(x, y) {
    if (this._isGameOver || this._missionComplete) return;
    if (!this._pointerDown || this._codex.isOpen || this._shop.isOpen || this._playback.isPaused) return;
    this.player.moveTo(x, y);
  }

  handlePointerUp() {
    this._pointerDown = false;
  }

  /**
   * Game over and mission-complete both win first — once either is showing,
   * nothing else is interactible (mirrors why mute/pause/codex/shop are all
   * mutually exclusive below, just one level higher; the two can't both be
   * true at once — see `render`'s own doc). `minRestartDelay`/
   * `minContinueDelay` both guard against the residual tap that triggered
   * the wave-clear/fatal-hit being immediately reinterpreted as input —
   * mission-complete's own guard doubles as the wait for its overlay to
   * actually finish appearing (see `_renderMissionComplete`'s `revealDelay`).
   * Once past that delay, game-over's REVIVE button (see `_tryRevive`) wins
   * if tapped — resuming THIS run in place — a near-miss just outside it
   * (`_isNearReviveButton`'s padding, see Config.gameOver.continue.deadZonePadding)
   * is swallowed rather than read as "restart," so a fat-fingered tap at the
   * CTA can't accidentally end the run; any OTHER tap restarts, same as
   * before. Mission-complete has no such button, any tap (once past its own
   * delay) just continues (`onMissionComplete`). Otherwise: mute always wins
   * next — it never opens an overlay, so it's always safe to toggle. Pause,
   * the Codex, and the Shop are mutually exclusive full-screen overlays:
   * opening any one of them is ignored while another is already open, so
   * their dimming layers can never stack. If the Shop or Codex is open its
   * own tap handling takes over entirely; otherwise, if paused, nothing
   * further below responds (a paused game shouldn't fire the skill). Last:
   * the skill button, but only during 'active' state — see `_useSkill`.
   */
  handleTap(x, y) {
    if (this._isGameOver) {
      if (this._gameOverAge < Config.gameOver.minRestartDelay) return;
      if (this._isInsideReviveButton(x, y)) { this._tryRevive(); return; }
      if (this._isNearReviveButton(x, y)) return; // near-miss on the CTA — absorbed, not read as "restart"
      if (this._isInsideShareButton(x, y)) { playButtonClick(); this._shareScore(); return; }
      this._commitLifetimeStats();
      this._onGameOver?.(this._playerSkill.cooldownRemaining);
      return;
    }
    if (this._missionComplete) {
      if (this._missionCompleteAge < Config.missionComplete.minContinueDelay) return;
      this._commitLifetimeStats();
      this._onMissionComplete?.(this._playerSkill.cooldownRemaining);
      return;
    }
    if (this._playback.isInsideMuteButton(x, y)) {
      playButtonClick();
      this._playback.toggleMute();
      return;
    }
    if (this._playback.isInsidePauseButton(x, y)) {
      if (!this._codex.isOpen && !this._shop.isOpen) { playButtonClick(); this._playback.togglePause(); }
      return;
    }
    if (this._codex.isInsideButton(x, y)) {
      if (!this._playback.isPaused && !this._shop.isOpen) this._codex.handleTap(x, y);
      return;
    }
    // Checked before the GOLD-panel open-trigger below: the shop's own close
    // button overlaps that panel's screen region, so once open, every tap
    // (including one landing there) must route into the shop's own handling
    // rather than being reinterpreted as "open" again.
    if (this._shop.isOpen) { this._shop.handleTap(x, y); return; }
    if (this.hud.isInsideGoldPanel(x, y)) {
      if (!this._playback.isPaused && !this._codex.isOpen) { playButtonClick(); this._shop.open(); }
      return;
    }
    if (this._codex.isOpen) { this._codex.handleTap(x, y); return; }
    if (this._playback.isPaused) return;
    if (this._levelState === 'active' && this._playerSkill.isInsideButton(x, y)) {
      this._useSkill();
    }
  }

  /**
   * Fire the special-skill bomb (see PlayerSkill.js/Config.playerSkill and
   * WaveManager.triggerSkillBomb) — only actually starts the cooldown and
   * triggers feedback if it killed at least one regular enemy OR landed a
   * hit on a boss, so tapping it at a genuinely empty screen doesn't waste
   * the full 85s recharge for nothing.
   */
  _useSkill() {
    if (!this._playerSkill.ready) return;
    const { killCount, hitBoss } = this._waveManager.triggerSkillBomb();
    if (killCount === 0 && !hitBoss) return;
    playButtonClick();
    this._playerSkill.use();
    this._screenShake.trigger(Config.playerSkill.useTrauma);
    this._hitStopTimer = Math.max(this._hitStopTimer, Config.hitStop.killDuration);
  }

  /**
   * Test every active enemy against the player bullet pool. Each hit consumes
   * one bullet and calls `enemy.hit()` — enemies handle their own health and
   * death-flash logic. Called once per frame during 'active' state. A kill's
   * combo/shake/hit-stop feedback lives in `_onKillFeedback` (shared with
   * `_playerMissiles`'s own `onHit` callback, set up in the constructor, so
   * a missile kill feels/scores exactly like a bullet kill) —
   * `Math.max` (not `+=`) on the hit-stop timer there means several kills in
   * the same frame extend the freeze to the configured duration rather than
   * stacking it into a longer one.
   *
   * Each kill here also feeds the score combo streak (`_comboCount`,
   * `_comboMultiplier()`) — this kill scores at whatever multiplier the
   * PREVIOUS streak had already earned, then the streak advances for the
   * next one. `triggerSkillBomb`'s kills deliberately go through
   * `handleBulletHit` directly instead of this method, so they neither
   * benefit from nor build the combo — otherwise one skill tap could both
   * cash in and inflate a streak the player didn't earn by shooting.
   *
   * Crossing into a new combo tier additionally fires the big "hype"
   * banner + streak sting + an extra screen-shake jolt (`_comboAnnouncedTier`
   * tracks the highest tier already announced, so this fires once per tier
   * rather than on every kill inside it) — see Config.combo.banner and
   * ComboBanner.js. Every kill's gold/PowerUp drop rolls also get a slight
   * boost from the streak (`_comboDropBonus()`), same "earned by not getting
   * hit" spirit as the score multiplier.
   * @param {number} [damageMultiplier]  see update()'s fireBoostMultiplier/Player.damageMultiplier composition
   */
  _checkCollisions(damageMultiplier = 1) {
    const enemies = this._waveManager.enemies;
    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (this.bullets.checkHit(e.x, e.y, e.hitRadius)) {
        const killed = this._waveManager.handleBulletHit(e, damageMultiplier, this._comboMultiplier(), this._comboDropBonus());
        this._onKillFeedback(e, killed);
      }
    }
  }

  /**
   * Combo/shake/hit-stop tail shared by every way an enemy can die from a
   * player-sourced hit — a regular bullet (`_checkCollisions`) or a missile
   * (`_playerMissiles`'s `onHit` callback, set up in the constructor). Not
   * used by `triggerSkillBomb`'s kills, which deliberately bypass the combo
   * streak — see that method's own doc.
   * @param {object} enemy
   * @param {boolean} killed
   */
  _onKillFeedback(enemy, killed) {
    if (!killed) return;
    this._comboCount++;
    if (this._comboCount > this._runBestCombo) this._runBestCombo = this._comboCount;
    // Boss kills get a bigger shake than an ordinary kill — matches
    // Config.gameOver.deathTrauma, the only other moment this strong.
    const trauma = enemy.type === 'boss' ? Config.boss.killTrauma : Config.screenShake.killTrauma;
    this._screenShake.trigger(trauma);
    this._hitStopTimer = Math.max(this._hitStopTimer, Config.hitStop.killDuration);

    const tier = this._comboTierIndex(this._comboCount);
    if (tier > this._comboAnnouncedTier) {
      this._comboAnnouncedTier = tier;
      this._comboBanner.trigger(tier, this._comboMultiplier());
      this._streakAudio.play();
      this._screenShake.trigger(Config.screenShake.comboTierTrauma);
    }
  }

  /**
   * Which combo tier (1-based; 0 = none yet) `count` kills-without-damage
   * has reached, per `Config.combo.step` — the same tiering `_comboMultiplier()`
   * derives the score multiplier from, just as an integer index rather than
   * the multiplier value itself, used both for indexing `Config.combo.banner.labels`
   * (clamped separately in ComboBanner.trigger once the streak outgrows the
   * array) and for scaling `_comboDropBonus()`. Uncapped — `Config.combo.maxMultiplier`
   * is `Infinity`, so this climbs for as long as the streak does.
   * @param {number} count
   */
  _comboTierIndex(count) {
    const { step, incrementPerStep, maxMultiplier } = Config.combo;
    const maxTier = Math.round((maxMultiplier - 1) / incrementPerStep);
    return Math.min(maxTier, Math.floor(count / step));
  }

  /**
   * Current score-combo multiplier, derived from `_comboCount` — tiered in
   * steps of `Config.combo.step` kills, each worth `+incrementPerStep`, with
   * no ceiling (`Config.combo.maxMultiplier` is `Infinity` by design — see
   * its own doc). Applied to kill POINTS only (see WaveManager.handleBulletHit's
   * `scoreMultiplier` param); read here for both scoring (`_checkCollisions`)
   * and the HUD's "COMBO ×N" readout (`render`).
   */
  _comboMultiplier() {
    const { step, incrementPerStep, maxMultiplier } = Config.combo;
    return Math.min(maxMultiplier, 1 + Math.floor(this._comboCount / step) * incrementPerStep);
  }

  /**
   * Extra gold/PowerUp drop-chance multiplier earned by the current combo
   * streak — passed into WaveManager.handleBulletHit alongside the score
   * multiplier so a long streak also means better drop luck, not just more
   * points. Grows with the same tier index as the banner/score (see
   * `_comboTierIndex`), scaled by `Config.combo.dropBonusPerTier` and capped
   * by `maxDropBonus` so an extreme streak still can't approach a
   * guaranteed drop.
   */
  _comboDropBonus() {
    const { dropBonusPerTier, maxDropBonus } = Config.combo;
    return 1 + Math.min(maxDropBonus, this._comboTierIndex(this._comboCount) * dropBonusPerTier);
  }

  /**
   * Test every live enemy-attack source against the player once per frame
   * — `_checkCollisions`' mirror image, in the other direction (see
   * WaveManager.checkPlayerHit). A hit that actually applies (not absorbed
   * by the player's post-hit invulnerability window) triggers shake/
   * hit-stop, ends the run once health reaches 0, and resets the score
   * combo streak (see Config.combo/`_comboMultiplier`) — the whole point
   * of the streak is "how long can you go without getting hit."
   */
  _checkPlayerHit() {
    const damage = this._waveManager.checkPlayerHit(this.player);
    if (damage <= 0) return;
    if (!this.player.takeDamage(damage)) return; // invulnerable — hit source still consumed, no further effect
    this._comboCount = 0;
    this._comboAnnouncedTier = 0;
    this._damageFlashTimer = Config.damageFlash.duration;

    if (this.player.health <= 0) {
      this._triggerGameOver();
      return;
    }
    this._screenShake.trigger(Config.screenShake.playerHitTrauma);
    this._hitStopTimer = Math.max(this._hitStopTimer, Config.hitStop.playerHitDuration);
  }

  /**
   * Blow up the ship (particle burst + explosion SFX at its last position,
   * the player.render() call this frees up its `!this._isGameOver` guard
   * skips from now on), freeze gameplay for good, and start the countdown
   * to the "GAME OVER" overlay's fade-in — see class doc and
   * `_renderGameOver`'s `explosionDelay` for why the overlay itself waits.
   * Also plays the separate game-over stinger and stops the gameplay bg
   * music outright (via `onMusicStop` — see constructor doc for why this
   * scene can't just pause it directly). Called both when the player's own
   * health reaches 0 (`_checkPlayerHit`) and when the barrier's does (see
   * the `update()` call site) — always explodes at the player's position
   * either way, rather than needing a second visual for "the barrier failed
   * instead."
   */
  /**
   * Commits this run's lifetime-stats tally (core/Stats.js) — called exactly
   * once, from `handleTap`'s `onGameOver`/`onMissionComplete` branches, the
   * two points a GameplayScene instance is torn down for good (Game.js
   * constructs a brand-new one right after). Deliberately NOT called from
   * `_triggerGameOver` itself — a paid revive (`_tryRevive`) can send THIS
   * SAME instance through `_triggerGameOver` more than once while the run
   * continues, and runsPlayed/playtime/bestCombo should only ever count once
   * per run, not once per death within it. Kill/gold/PowerUp counts don't
   * need this guard — they're recorded live, per event, as they happen.
   */
  _commitLifetimeStats() {
    recordRunEnd(this._age);
    recordBestCombo(this._runBestCombo);
  }

  _triggerGameOver() {
    this._isGameOver  = true;
    this._gameOverAge = 0;
    this._announce(`Game over. Score: ${this.hud.score}.`);
    this._playerParticles.emit(this.player.x, this.player.y);
    this._deathExplosionAudio.play();
    this._gameOverAudio.play();
    this._onMusicStop?.();
    this._screenShake.trigger(Config.gameOver.deathTrauma);
    this._hitStopTimer = Math.max(this._hitStopTimer, Config.hitStop.playerHitDuration);

    // "Last 5 runs" (core/RunHistory.js) — first death this run adds a new
    // row (visible immediately on this same overlay); a later death after a
    // paid revive corrects that same row's score instead of adding another
    // — see the constructor's `_historyRecorded` doc.
    if (!this._historyRecorded) {
      recordRun({ score: this.hud.score, mode: this._mode, level: this._level });
      this._historyRecorded = true;
    } else {
      updateLastRunScore(this.hud.score);
    }
  }

  /**
   * Mission Mode only (see `_mode`, class doc) — called from update()'s
   * `_missionClearPending` check once every dropped pickup is gone, not
   * directly from the wave-clear itself (see there for why), and only for
   * the chapter's FINAL wave-clear (its boss level — every other level's
   * wave-clear instead loops back into a fresh 'intro' exactly like
   * Survival Mode, see the `isDone` handling above). Freezes gameplay
   * behind a "MISSION COMPLETE" overlay (see `_renderMissionComplete`)
   * until the player taps to continue, at which point `onMissionComplete`
   * (Game.js: persists chapter completion, returns to MissionSelectScene)
   * fires — see `handleTap`. No screen shake — this is a calm result
   * screen, not an impact. Plays its own stinger (`_missionCompleteAudio`,
   * Config.missionComplete.audioSrc) rather than reusing the level-up
   * chime (`_playLevelAudio`) — that's the exact sound `_levelState`'s
   * 'intro' → 'active' transition uses to announce a NEW wave incoming, so
   * playing it here read as "another wave is coming" right when nothing
   * was, which is backwards for a screen that means the opposite. Also
   * stops the gameplay bg music via `onMusicStop` (same call
   * `_triggerGameOver` makes) — without it, the just-finished chapter's
   * theme track kept playing straight through this overlay AND
   * MissionSelectScene (which is meant to sit in silence — see that scene's
   * own class doc), still going when the next chapter started instead of
   * getting its own clean fade-in. The overlay itself doesn't appear right
   * away either — see `_renderMissionComplete`'s `revealDelay`.
   */
  _triggerMissionComplete() {
    this._missionComplete    = true;
    this._missionCompleteAge = 0;
    this._celebrationBurstsFired = 0;
    this._announce(`Mission complete. Score: ${this.hud.score}.`);
    this._onMusicStop?.();
    this._missionCompleteAudio.play();
    this._updateCelebrationBursts(); // fire burst #1 immediately — see Config.missionComplete.celebration's doc
  }

  /**
   * Fires Config.missionComplete.celebration's fireworks bursts one at a
   * time as `_missionCompleteAge` crosses each `burstInterval` — called from
   * both `_triggerMissionComplete` (burst #1, instantly) and every frame
   * update() spends frozen in the mission-complete state thereafter. Each
   * due burst lands at a random point in the configured band and cycles
   * round-robin through `_celebrationParticles`, one Particles pool per
   * celebration color, so consecutive pops alternate hue.
   */
  _updateCelebrationBursts() {
    const cfg = Config.missionComplete.celebration;
    const due = Math.min(cfg.burstCount, Math.floor(this._missionCompleteAge / cfg.burstInterval) + 1);
    const { width: vW } = Config.virtual;
    while (this._celebrationBurstsFired < due) {
      const pool = this._celebrationParticles[this._celebrationBurstsFired % this._celebrationParticles.length];
      const x = vW / 2 + (Math.random() * 2 - 1) * cfg.spreadX;
      const y = cfg.minY + Math.random() * (cfg.maxY - cfg.minY);
      pool.emit(x, y);
      this._celebrationBurstsFired++;
    }
  }

  /** Gold cost of the NEXT revive this run — doubles with each one already used, up to `maxRevives`. See Config.gameOver.continue. */
  _continueCost() {
    const { baseCost, costMultiplier } = Config.gameOver.continue;
    return Math.round(baseCost * costMultiplier ** this._continuesUsed);
  }

  /** @returns {boolean} true if (x, y) is inside the GAME OVER overlay's REVIVE button. */
  _isInsideReviveButton(x, y) {
    const { width: vW, height: vH } = Config.virtual;
    const cfg = Config.gameOver.continue;
    const cy = vH / 2 + cfg.offsetY;
    return Math.abs(x - vW / 2) <= cfg.width / 2 && Math.abs(y - cy) <= cfg.height / 2;
  }

  /**
   * @returns {boolean} true if (x, y) is within `deadZonePadding` of the
   * REVIVE button — a wider net than `_isInsideReviveButton` itself, used
   * only by `handleTap` to swallow a near-miss tap instead of letting it
   * fall through to "restart." See Config.gameOver.continue's own doc.
   */
  _isNearReviveButton(x, y) {
    const { width: vW, height: vH } = Config.virtual;
    const cfg = Config.gameOver.continue;
    const cy = vH / 2 + cfg.offsetY;
    return Math.abs(x - vW / 2) <= cfg.width / 2 + cfg.deadZonePadding
        && Math.abs(y - cy) <= cfg.height / 2 + cfg.deadZonePadding;
  }

  /**
   * Spend gold to resume THIS run in place instead of restarting from level
   * 1 — classic arcade "continue?" pacing (see Config.gameOver.continue's
   * own doc). Silently does nothing if unaffordable OR if `maxRevives` paid
   * revives have already been used this run, same convention as Shop's own
   * disabled buy buttons. Full health/barrier restore (a paid second chance
   * should feel like one, not a half-measure that immediately fails again)
   * plus a brief immunity window so the swarm that just killed the player
   * can't instantly re-kill them.
   */
  _tryRevive() {
    if (this._continuesUsed >= Config.gameOver.continue.maxRevives) return;
    const cost = this._continueCost();
    if (this.hud.gold < cost) return;
    playButtonClick();
    this.hud.gold -= cost;
    this._continuesUsed++;

    this._isGameOver = false;
    this.player.health = this.player.maxHealth;
    this.player.activateInvincibility(Config.gameOver.continue.invincibleDuration);
    this.barrier.heal(this.barrier.maxHealth);
    this._onMusicResume?.();
  }

  /** True when the current `_level` is a boss level for this scene's mode — see Config.bossSchedule. */
  _isBossLevel() {
    return this._level % Config.bossSchedule[this._mode].everyNLevels === 0;
  }

  /**
   * Player-facing wave number. Mission Mode's `level` runs 1-50 straight
   * across the whole campaign (see Config.mission's doc), but the player
   * never sees a chapter as anything but 5 fresh waves — so this wraps it
   * back to 1 at each chapter boundary (`Config.mission.levelsPerChapter`)
   * instead of showing the raw campaign-wide number. Survival Mode has no
   * chapters, so its `level` already IS the wave number. Takes `mode`/
   * `level` as params rather than reading `this._mode`/`this._level`
   * directly so `_renderRunHistory` can reuse it for a past run's stored
   * values too.
   */
  _displayWave(mode, level) {
    return mode === 'mission' ? ((level - 1) % Config.mission.levelsPerChapter) + 1 : level;
  }

  /** Plays the normal or boss level-indicator stinger, whichever fits the current `_level` — see `_isBossLevel`. Each repeats a different number of times (Config.level.normalRepeatCount/bossRepeatCount). */
  _playLevelAudio() {
    if (this._isBossLevel()) {
      this._bossLevelAudio.play(undefined, Config.level.bossRepeatCount);
    } else {
      this._normalLevelAudio.play(undefined, Config.level.normalRepeatCount);
    }
  }

  /**
   * Full-screen "WAVE N" announcement at the start of each wave.
   *
   * Three phases driven by a single `_levelAge` timer:
   *   fade-in  — clean linear rise so the text materialises crisply
   *   hold     — unstable flicker (summed incommensurate sines, same
   *              technique as the year-card beat) gives the impression of
   *              a threatening signal barely holding together
   *   fade-out — clean linear fall before gameplay is unblocked
   *
   * A micro y-tremor (±1.5 vp, very fast sine) runs throughout the hold
   * to add a physical instability on top of the alpha flicker.
   *
   * `_playLevelAudio` plays once per indicator, not from here — it fires the
   * instant `_levelState` becomes 'intro' (constructor for level 1, the
   * wave-cleared transition in `update()` for every level after), not on
   * every render() call this method makes while the indicator is on screen.
   * The gameplay bg music also ducks under that same window — see
   * `_updateMusicDuck` — so the level sound reads clearly over it.
   */
  _renderLevelIntro() {
    const { introDuration, fadeInDuration, fadeOutDuration, font, color, glowBlur } = Config.level;
    const { width: vW, height: vH } = Config.virtual;

    const t        = this._levelAge;
    const holdEnd  = introDuration - fadeOutDuration;
    let   alpha;

    if (t < fadeInDuration) {
      alpha = t / fadeInDuration;                          // clean rise
    } else if (t < holdEnd) {
      alpha = flickerAlpha(t, [6.7, 15.3, 24.9], [1.1, 0.6], 0.82, 0.76); // unstable hold
    } else {
      alpha = Math.max(0, 1 - (t - holdEnd) / fadeOutDuration); // clean fall
    }
    if (alpha < 0.02) return; // skip shadow computation when invisible

    // Micro-tremor only during the hold phase — tiny but adds to the instability
    const jitter = (t >= fadeInDuration && t < holdEnd)
      ? Math.sin(t * 71.3) * 1.5
      : 0;

    this.renderer.drawText(`WAVE ${this._displayWave(this._mode, this._level)}`, vW / 2, vH / 2 + jitter, {
      font, color, alpha, glowBlur,
    });

    if (this._isBossLevel()) {
      const b = Config.boss.intro;
      this.renderer.drawText(b.text, vW / 2, vH / 2 + jitter + b.offsetY, {
        font: b.font, color: dangerColor(b.color), alpha, glowBlur: b.glowBlur,
      });
    }
  }

  /** Ease the whole starfield in from transparent over `Config.starfield.fadeInDuration` — see class doc's "Entrance" note. */
  _renderStarfield() {
    const { fadeInDuration } = Config.starfield;
    const alpha = Math.min(this._age / fadeInDuration, 1);
    this.starfield.render(this.renderer, alpha);
  }

  /**
   * "GAME OVER" overlay — a dimming layer over the last live frame (same
   * idea as EnemyCodex's own dimAlpha), plus a clean fade-in title, a
   * REVIVE button (see `_tryRevive`/`_isInsideReviveButton`), and a restart
   * prompt. No flicker, unlike the level intro — this is somber, not an
   * alarm. Held back entirely for `explosionDelay` seconds so the ship's
   * death explosion (see `_triggerGameOver`) gets a clear beat against the
   * still-normal (undimmed) screen before this appears. Called with the
   * camera already reset to (0,0) (the UI layer's state at the point
   * render() calls this), so the dim rect is always full-screen and fixed
   * regardless of the world's current pan.
   *
   * The restart prompt deliberately lags the REVIVE button's own reveal
   * (`promptRevealDelay`) and stays dimmer (`promptDimAlpha`) for as long
   * as a revive is still on the table (`revivesLeft > 0`) — see
   * Config.gameOver.continue's own doc for why: the CTA should read first.
   * Once revives are exhausted there's nothing left to protect it from, so
   * the prompt reverts to full prominence/timing.
   */
  _renderGameOver() {
    const { width: vW, height: vH } = Config.virtual;
    const cfg = Config.gameOver;
    const revealAge = Math.max(0, this._gameOverAge - cfg.explosionDelay);
    const alpha = Math.min(revealAge / cfg.fadeInDuration, 1);
    if (alpha <= 0) return; // still inside explosionDelay — let the explosion read clearly first

    this.renderer.clear(Config.colors.void, cfg.dimAlpha * alpha);
    this.renderer.drawText(cfg.titleText, vW / 2, vH / 2 + cfg.titleOffsetY, {
      font: cfg.titleFont, color: dangerColor(cfg.titleColor), alpha, glowBlur: cfg.titleGlowBlur,
    });
    this._renderReviveButton(alpha);

    const revivesLeft   = Config.gameOver.continue.maxRevives - this._continuesUsed;
    const promptDelay   = revivesLeft > 0 ? cfg.promptRevealDelay : 0;
    const promptRevealAge = Math.max(0, revealAge - promptDelay);
    const promptAlpha   = Math.min(promptRevealAge / cfg.fadeInDuration, 1) * alpha
      * (revivesLeft > 0 ? cfg.promptDimAlpha : 1);
    this.renderer.drawText(cfg.promptText, vW / 2, vH / 2 + cfg.promptOffsetY, {
      font: cfg.promptFont, color: cfg.promptColor, alpha: promptAlpha,
    });

    this._renderRunHistory(alpha);
    this._renderShareButton(alpha);
  }

  /**
   * "LAST 5 RUNS" — core/RunHistory.js's local comparison point (see that
   * module's doc for why bestScore alone wasn't one). Row 0 (this run,
   * already recorded by `_triggerGameOver` by the time this can render —
   * explosionDelay/fadeInDuration both already elapsed) is drawn in
   * `currentColor` so it visibly stands out as "the run you just played."
   */
  _renderRunHistory(alpha) {
    const cfg = Config.gameOver.history;
    const { width: vW } = Config.virtual;
    const history = getRunHistory();
    if (history.length === 0) return;

    this.renderer.drawText(cfg.titleText, vW / 2, cfg.titleY, {
      font: cfg.titleFont, color: cfg.titleColor, alpha: alpha * 0.8,
    });

    history.forEach((run, i) => {
      const modeLabel = run.mode === 'mission' ? `MISSION W${this._displayWave(run.mode, run.level)}` : 'SURVIVAL';
      this.renderer.drawText(`${run.score} PTS  ·  ${modeLabel}`, vW / 2, cfg.startY + i * cfg.lineHeight, {
        font: cfg.entryFont, color: i === 0 ? cfg.currentColor : cfg.entryColor, alpha: alpha * (i === 0 ? 1 : 0.75),
      });
    });
  }

  /**
   * SHARE SCORE — see core/Share.js/`_shareScore`. Label swaps briefly to
   * whatever the share resolved to (`_shareStatus`, cleared by update()
   * after `feedbackDuration`) so the tap has visible feedback even on
   * desktop browsers where nothing else on screen changes.
   */
  _renderShareButton(alpha) {
    const cfg = Config.gameOver.shareButton;
    const { width: vW, height: vH } = Config.virtual;
    const cy = vH / 2 + cfg.offsetY;
    const label = this._shareStatus === 'shared' ? cfg.sharedLabel
      : this._shareStatus === 'copied' ? cfg.copiedLabel
      : cfg.label;

    this.renderer.strokePaths(this._shareButtonPaths(), {
      x: vW / 2, y: cy, color: cfg.color, lineWidth: cfg.lineWidth, glowBlur: cfg.glowBlur, alpha,
    });
    this.renderer.drawText(label, vW / 2, cy, { font: cfg.font, color: cfg.color, alpha });
  }

  /** Corner-bracket frame for the SHARE SCORE button — same shape every other bracketed button in this game uses, built fresh each call since (unlike REVIVE's) this button's geometry never changes and isn't worth caching. */
  _shareButtonPaths() {
    const cfg = Config.gameOver.shareButton;
    const halfW = cfg.width / 2, halfH = cfg.height / 2;
    return [
      cornerBracketPath(-halfW, -halfH, 1, 1, cfg.legSize),
      cornerBracketPath(halfW, -halfH, -1, 1, cfg.legSize),
      cornerBracketPath(-halfW, halfH, 1, -1, cfg.legSize),
      cornerBracketPath(halfW, halfH, -1, -1, cfg.legSize),
    ];
  }

  /** @returns {boolean} true if (x, y) is inside the GAME OVER overlay's SHARE SCORE button. */
  _isInsideShareButton(x, y) {
    const { width: vW, height: vH } = Config.virtual;
    const cfg = Config.gameOver.shareButton;
    const cy = vH / 2 + cfg.offsetY;
    return Math.abs(x - vW / 2) <= cfg.width / 2 && Math.abs(y - cy) <= cfg.height / 2;
  }

  /**
   * Shares (or, lacking Web Share support, copies) this run's final score as
   * plain text — no URL, this game has no public deployed address to attach
   * one to. Fired directly from the SHARE SCORE tap (still inside that same
   * user-gesture call chain `shareScore` needs for `navigator.share`), same
   * "gesture-synchronous" requirement Config.audio's own doc already
   * documents for audio.play().
   */
  async _shareScore() {
    const status = await shareScore(`I scored ${this.hud.score} points in 3290! Can you beat it?`);
    this._shareStatus = status === 'failed' ? null : status;
    this._shareStatusAge = 0;
  }

  /**
   * "MISSION COMPLETE" overlay (Mission Mode only — see
   * `_triggerMissionComplete`) — same dim-and-fade-in shape as
   * `_renderGameOver`, no revive button (there's nothing to revive from),
   * just a title and a tap-to-continue prompt. Held back for `revealDelay`
   * seconds first, same `Math.max(0, age - delay)` fade-clock idiom
   * `_renderGameOver` uses for its own `explosionDelay` — see
   * Config.missionComplete's own doc for why. `handleTap`'s own
   * `minContinueDelay` guard keeps a tap from firing `onMissionComplete`
   * before the overlay has even finished appearing.
   */
  _renderMissionComplete() {
    const { width: vW, height: vH } = Config.virtual;
    const cfg = Config.missionComplete;

    // Fireworks render first, and unconditionally — they start popping the
    // instant the mission clears (see _triggerMissionComplete), well before
    // the dim overlay/title below even begin their own revealDelay-gated
    // fade-in, so the celebration reads against the just-cleared, undimmed
    // screen rather than waiting on it.
    for (const p of this._celebrationParticles) p.render(this.renderer);

    const revealAge = Math.max(0, this._missionCompleteAge - cfg.revealDelay);
    const alpha = Math.min(revealAge / cfg.fadeInDuration, 1);
    if (alpha <= 0) return; // still inside revealDelay — let the cleared screen read clearly first

    this.renderer.clear(Config.colors.void, cfg.dimAlpha * alpha);
    this.renderer.drawText(cfg.titleText, vW / 2, vH / 2, {
      font: cfg.titleFont, color: cfg.titleColor, alpha, glowBlur: cfg.titleGlowBlur,
    });
    this.renderer.drawText(cfg.promptText, vW / 2, vH / 2 + cfg.promptOffsetY, {
      font: cfg.promptFont, color: cfg.promptColor, alpha,
    });
  }

  /**
   * REVIVE button — always drawn once the overlay is visible, dimmed
   * (rather than hidden) when unaffordable or exhausted so the option (and
   * its rising cost, or the fact it's gone) is never a surprise. Same
   * corner-bracket framing as Shop's own item cards, plus a heartbeat-icon
   * medallion floating clear above the box (same "medallion over a
   * bracket-framed card" language as DailyRewardPanel's own reward icon,
   * just with a real gap instead of straddling the edge — see
   * Config.gameOver.continue's `iconGap` — so it never collides with
   * `label` underneath it) and a slow pulsing glow (mirrors
   * DailyRewardPanel's CLAIM button) — both only while a revive is
   * actually buyable, so the pulse reads as "tap this" only when that's
   * true, not while it's merely unaffordable or gone. Every internal row
   * (icon / label / cost / pips) is positioned off the box's own `top`
   * edge at a fixed offset (Config's `row1OffsetY`/`row2OffsetY`/
   * `pipsOffsetY`) rather than off font metrics, so nothing can ever drift
   * into overlapping as those numbers get tuned.
   */
  _renderReviveButton(alpha) {
    const { width: vW, height: vH } = Config.virtual;
    const cfg = Config.gameOver.continue;
    const revivesLeft = cfg.maxRevives - this._continuesUsed;
    const cost = this._continueCost();
    const affordable = revivesLeft > 0 && this.hud.gold >= cost;
    const color = affordable ? cfg.affordableColor : cfg.unaffordableColor;

    const cy = vH / 2 + cfg.offsetY;
    const left = vW / 2 - cfg.width / 2, right = vW / 2 + cfg.width / 2;
    const top  = cy - cfg.height / 2,   bottom = cy + cfg.height / 2;

    const pulse = affordable
      ? 1 - cfg.pulseDepth * (0.5 + 0.5 * Math.sin(this._gameOverAge * cfg.pulseSpeed))
      : 1;
    const glowBlur = affordable ? 10 * pulse : 4;

    this.renderer.strokePaths([
      cornerBracketPath(left,  top,    1,  1, cfg.legSize),
      cornerBracketPath(right, top,   -1,  1, cfg.legSize),
      cornerBracketPath(left,  bottom, 1, -1, cfg.legSize),
      cornerBracketPath(right, bottom,-1, -1, cfg.legSize),
    ], { color, lineWidth: affordable ? 2 : 1.5, glowBlur, alpha: alpha * pulse });

    // Heartbeat medallion, floating clear above the box — see class doc.
    const iconY = top - cfg.iconRadius - cfg.iconGap;
    this.renderer.fillEllipse(0, 0, cfg.iconRadius, cfg.iconRadius, {
      x: vW / 2, y: iconY, fillColor: color, alpha: alpha * 0.18,
    });
    this.renderer.strokeCircle(vW / 2, iconY, cfg.iconRadius, {
      color, lineWidth: 1.5, glowBlur: glowBlur * 0.5, alpha: alpha * pulse,
    });
    this.renderer.strokePaths([this._reviveIconPath], {
      x: vW / 2, y: iconY, color, lineWidth: 1.5, alpha, lineCap: 'round',
    });

    this._renderRevivePips(top + cfg.pipsOffsetY, revivesLeft, color, alpha);

    if (revivesLeft <= 0) {
      this.renderer.drawText(cfg.lockedLabel, vW / 2, top + cfg.row1OffsetY, { font: cfg.font, color, alpha });
      return;
    }

    this.renderer.drawText(cfg.label, vW / 2, top + cfg.row1OffsetY, { font: cfg.font, color, alpha });
    this.renderer.drawText(`${cost} GOLD`, vW / 2, top + cfg.row2OffsetY, { font: cfg.costFont, color, alpha });
  }

  /**
   * One pip per `Config.gameOver.continue.maxRevives`, left-to-right in the
   * order they get spent — bright+filled while still available (same
   * `color` as the button/icon at that moment, so it dims along with
   * everything else once revives run out), dim+hollow once spent this run.
   * Always drawn (even in the locked state, where every pip reads hollow)
   * so "how many uses do I have left" is a glance rather than mental math
   * off the cost number — see `_renderReviveButton`.
   */
  _renderRevivePips(y, revivesLeft, color, alpha) {
    const { width: vW } = Config.virtual;
    const { maxRevives, pipRadius, pipSpacing, unaffordableColor } = Config.gameOver.continue;
    const usedCount = maxRevives - revivesLeft;
    const startX = vW / 2 - ((maxRevives - 1) * pipSpacing) / 2;

    for (let i = 0; i < maxRevives; i++) {
      const x = startX + i * pipSpacing;
      if (i < usedCount) {
        // No extra alpha dimming beyond the shared fade-in `alpha` — the
        // previous `alpha * 0.6` combined with the old unaffordableColor
        // composited to ~2.3:1, under WCAG's 3:1 floor for UI components;
        // `unaffordableColor` itself is now the already-legible #8894b8, so
        // the color alone reads as "spent" (hollow stroke, no fill) without
        // needing to fight contrast too.
        this.renderer.strokeCircle(x, y, pipRadius, { color: unaffordableColor, lineWidth: 1.5, alpha });
      } else {
        this.renderer.fillEllipse(0, 0, pipRadius, pipRadius, { x, y, fillColor: color, alpha });
        this.renderer.strokeCircle(x, y, pipRadius, { color, lineWidth: 1.5, alpha });
      }
    }
  }
}
