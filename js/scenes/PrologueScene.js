/**
 * PrologueScene.js
 * The game's opening cinematic — plays once, between the intro prompt
 * and gameplay, and ends by handing control to the player. It's
 * authored as a fixed sequence of "beats", each owning its own slice of
 * update/render and deciding for itself when to hand off to the next:
 *
 *   yearCard  → a stark "EARTH — YEAR 3290" title card types in, then a
 *               quiet second line fades in beneath it before both hold and fade out
 *   briefing  → the sky reveals itself (Starfield fading in) as the
 *               commander's voice cuts in over comms — a typewriter-
 *               revealed briefing, centered in the middle of the screen,
 *               with the same signal-interference flicker the year card
 *               and title beats use (see _renderBriefingText/flickerAlpha)
 *               so it reads as a weak transmission that keeps almost
 *               dropping out, not clean subtitles
 *   fadeOut   → the assembled scene — sky, text, and all — dissolves to black
 *   title     → "3290" — the game's name, deliberately doubling as the
 *               year the story is set in — appears with a PLAY button,
 *               which is the actual gate into gameplay
 *
 * The full cinematic (`yearCard` → `fadeOut`) is deliberately unskippable —
 * no SKIP control exists on any beat — but per core/PrologueProgress.js it
 * only ever plays once per player: `_updateFadeOut` calls `markPrologueSeen`
 * the moment the cinematic finishes, and every later `Game._startPrologue`
 * call reads that flag and boots straight to `title` instead (the same
 * `devSkipToTitle` constructor option "back" navigation from
 * MissionSelectScene already used for a different reason — see its own doc
 * below). So a returning player never sees these beats again at all, rather
 * than seeing them with an escape hatch to tap through.
 *
 * The starfield is the same Starfield entity GameplayScene composes —
 * shared rather than duplicated since both scenes need the identical
 * drifting sky — but it only renders from "briefing" onward: the year
 * card and title beats are deliberately plain void, framed like title
 * cards rather than views into space.
 *
 * `_beat` + `_beatAge` track where the sequence is; beats with a fixed
 * duration call `_advanceBeat` themselves once their time is up, while
 * `title` simply waits for `handleTap` to land on PLAY and fire
 * `onContinue` — the constructor-injected completion callback `Game`
 * uses to swap in GameplayScene, following the same shape IntroScene
 * uses for its own handoff. The `devSkipToTitle` constructor option jumps
 * straight to the title beat, skipping the cinematic entirely — `Game.js`
 * passes it whenever `core/PrologueProgress.js` says this player has
 * already sat through the cinematic once before (see the class doc above),
 * so the full `yearCard` → `fadeOut` sequence plays exactly once per player,
 * ever, rather than replaying on every launch.
 *
 * The prologue's own background music (started by Game the instant the
 * player swipes past the intro prompt) plays continuously through the
 * cinematic, then fades out the moment the title/PLAY card ("the main
 * menu") is reached — `onMainMenuReached` fires right as the `title` beat
 * starts (from `_updateFadeOut`, or immediately in the constructor for a
 * `devSkipToTitle` boot that starts there directly), and `Game` owns the
 * actual fade since it owns the Audio element (see `Game._startPrologue`).
 * The main menu itself plays one short one-shot sting the instant it's
 * reached (`_menuAudio`, Config.prologue.title.menuAudioSrc) and is
 * otherwise silent, all the way through to gameplay's own separate theme.
 */
import { Config } from '../core/Config.js';
import { Starfield } from '../entities/Starfield.js';
import { flickerAlpha } from '../core/animation.js';
import { wrapText, computeWordOffsets } from '../core/textLayout.js';
import { cornerBracketPath, giftPath } from '../core/shapes.js';
import { AudioPool } from '../core/AudioPool.js';
import { playButtonClick } from '../core/UiSound.js';
import { DailyRewardPanel } from '../entities/DailyRewardPanel.js';
import { previewNextReward } from '../core/DailyReward.js';
import { markPrologueSeen } from '../core/PrologueProgress.js';
import { SettingsPanel } from '../entities/SettingsPanel.js';
import { AchievementsPanel } from '../entities/AchievementsPanel.js';

// Mission Mode's button icon: a small reticle/crosshair (a ring, drawn via
// strokeCircle in _renderModeButtons, plus these four short outward ticks)
// — reads as "objectives," pairing with Survival Mode's endless-loop icon
// below so the two buttons are tellable apart at a glance, not just by
// their labels. Authored in local space, centered on the origin.
const MISSION_ICON_TICKS = [
  { points: [[0, -15], [0, -9]], closed: false },
  { points: [[0, 9], [0, 15]], closed: false },
  { points: [[-15, 0], [-9, 0]], closed: false },
  { points: [[9, 0], [15, 0]], closed: false },
];

export class PrologueScene {
  /**
   * @param {import('../core/Renderer.js').Renderer} renderer
   * @param {{ onContinue: (mode: 'mission'|'survival') => void, devSkipToTitle?: boolean, onMainMenuReached?: () => void }} options
   *   `onContinue` fires once a mode button is tapped, passed which one —
   *   see `_renderModeButtons`/handleTap. `devSkipToTitle` starts straight
   *   on the title/mode-button card instead of the cinematic — Game.js
   *   passes it once `core/PrologueProgress.js` says this player has already
   *   seen the cinematic, and also for its own "back" navigation from
   *   MissionSelectScene (see its own doc). `onMainMenuReached` fires the
   *   instant the `title` beat starts — immediately, below, if `devSkipToTitle`
   *   is set, or from `_updateFadeOut` once the cinematic finishes — see the
   *   class doc for why Game.js uses it to fade the prologue music out.
   */
  constructor(renderer, { onContinue, devSkipToTitle = false, onMainMenuReached }) {
    this.renderer = renderer;
    this.onContinue = onContinue;
    this.onMainMenuReached = onMainMenuReached;

    this._beat = devSkipToTitle ? 'title' : 'yearCard';
    this._beatAge = 0;
    this._chosenMode = null; // 'mission' | 'survival' — set on a mode-button tap, read by _updateExitFade

    this._yearRevealedCount = 0; // fractional char count — drives letter-by-letter reveal
    this._yearHoldAge = 0;       // accumulates AFTER the text is fully typed (hold + fade-out)

    this._starfield = new Starfield();

    // Wrapped up front (text and font never change), then split into
    // per-line word lists with each line's starting word-index recorded —
    // the reveal counter walks *words*, not characters, so the typewriter
    // unveils a whole word at a time (see _updateBriefing/_renderBriefingText).
    this._briefingLines = this._wrapBriefing(renderer);
    this._briefingLineWords = this._briefingLines.map((line) => line.split(' '));
    this._briefingLineWordOffsets = computeWordOffsets(this._briefingLineWords);
    this._briefingWordCount = this._briefingLineWords.reduce((sum, words) => sum + words.length, 0);
    this._revealedWordCount = 0;
    this._briefingHoldAge = 0;
    this._blipTimer = 0; // ticks on its own faster clock — see _advanceBlips for why it's decoupled from the word reveal
    this._blipPool = new AudioPool(Config.prologue.briefing.blip.src, 8, Config.prologue.briefing.blip.volume);

    this._initTitleGeometry(); // pre-allocate all title-beat paths and bounds — see _initTitleGeometry

    // Once-a-day reward popup, gated to the 'title' beat below (see
    // update/handleTap/render's 'title' cases) — constructed up front like
    // every other piece of this scene rather than lazily on first reaching
    // that beat, so a devSkipToTitle boot sees it immediately. Its own
    // `isOpen` is false from construction if today's reward is already
    // claimed, so this is a no-op on every visit after the first.
    this._dailyRewardPanel = new DailyRewardPanel(renderer);

    // Settings — see SettingsPanel's own class doc for why it's gated to
    // this 'title' beat only, same as the daily-reward popup above.
    this._settingsPanel = new SettingsPanel();
    // Achievements — same 'title'-beat-only gating and reasoning as
    // Settings above (see Config.achievements' own doc for why it lives
    // here rather than in gameplay's HUD button row).
    this._achievementsPanel = new AchievementsPanel();

    // One-shot sting for arriving at the main menu (title card) — see
    // Config.prologue.title.menuAudioSrc's own doc. Actually fired from
    // `_updateMenuAudio`, gated to the 'title' case in `update` below, once
    // `menuAudioDelay` seconds of `_beatAge` have passed.
    this._menuAudio = new AudioPool(Config.prologue.title.menuAudioSrc, 4, Config.prologue.title.menuAudioVolume);
    this._menuAudioPlayed = false;

    // A devSkipToTitle boot starts life already on the 'title' beat, so it
    // never passes through `_updateFadeOut` below — fire the "reached the
    // main menu" signal here instead, so the prologue music fades out just
    // the same as it would after sitting through the full cinematic.
    if (devSkipToTitle) this.onMainMenuReached?.();
  }

  /** Advance whichever beat is current; each one decides for itself when it's done. */
  update(dt) {
    this._beatAge += dt;
    this._starfield.update(dt); // always scrolling underneath, whether or not the current beat draws it

    switch (this._beat) {
      case 'yearCard': return this._updateYearCard(dt);
      case 'briefing': return this._updateBriefing(dt);
      case 'fadeOut': return this._updateFadeOut();
      // Waits for a tap on PLAY (or the daily-reward CLAIM button, or the
      // Settings ⚙, if either is showing/open) — see handleTap. Both panels
      // only have anything to animate while they're actually open/visible.
      case 'title':
        this._updateMenuAudio();
        this._dailyRewardPanel.update(dt);
        this._settingsPanel.update(dt);
        return this._achievementsPanel.update(dt);
      case 'exitFade': return this._updateExitFade();
    }
  }

  /**
   * Fires the menu sting once `menuAudioDelay` seconds into the 'title'
   * beat (`_beatAge`, reset to 0 by `_advanceBeat`/the devSkipToTitle
   * constructor path covers both ways of arriving here) — a short beat of
   * silence first reads better than the sting landing in the exact same
   * instant as the title card's own fade-in. `_menuAudioPlayed` latches so
   * it never re-fires for the rest of this beat.
   */
  _updateMenuAudio() {
    if (this._menuAudioPlayed) return;
    if (this._beatAge < Config.prologue.title.menuAudioDelay) return;
    this._menuAudioPlayed = true;
    this._menuAudio.play();
  }

  /**
   * The two mode buttons are the only interactive elements once the title
   * beat arrives — EXCEPT while the daily-reward popup is still open, which
   * sits on top of them and must claim the tap itself (same "explicit
   * button only" dismissal Shop.js uses) rather than letting it fall
   * through to a mode button underneath. No beat before `title` has
   * anything tappable — the cinematic is deliberately unskippable (see the
   * class doc above).
   */
  handleTap(x, y) {
    if (this._beat !== 'title') return;
    if (this._dailyRewardPanel.isOpen) { this._dailyRewardPanel.handleTap(x, y); return; }
    // Same shape as GameplayScene routing taps to EnemyCodex/Shop: whichever
    // panel is already open (or is the one whose own button was just
    // tapped) claims the tap outright, and each guards against opening
    // while the other is already up — same "only one full-screen overlay at
    // a time" rule GameplayScene's Codex/Shop pair follows.
    if (this._achievementsPanel.isOpen || this._achievementsPanel.isInsideButton(x, y)) {
      if (!this._settingsPanel.isOpen) this._achievementsPanel.handleTap(x, y);
      return;
    }
    if (this._settingsPanel.isOpen || this._settingsPanel.isInsideButton(x, y)) {
      if (!this._achievementsPanel.isOpen) this._settingsPanel.handleTap(x, y);
      return;
    }
    let mode = null;
    if (this._isInsideMissionButton(x, y)) mode = 'mission';
    else if (this._isInsideSurvivalButton(x, y)) mode = 'survival';
    if (mode) {
      playButtonClick();
      // Save the current beat age so the exit-fade can hold the title frozen
      // at the exact frame the tap landed, rather than restarting its animation.
      this._frozenTitleAge = this._beatAge;
      this._chosenMode = mode;
      this._advanceBeat('exitFade');
    }
  }

  /**
   * Forwarded from Game.js only while a drag is active — used solely by
   * SettingsPanel's two sliders (see its own class doc); no other beat or
   * element in this scene needs drag, only tap.
   */
  handlePointerDown(x, y) {
    if (this._beat !== 'title' || this._dailyRewardPanel.isOpen) return;
    this._settingsPanel.handlePointerDown(x, y);
  }

  handlePointerMove(x, y) {
    if (this._beat !== 'title') return;
    this._settingsPanel.handlePointerMove(x, y);
  }

  handlePointerUp() {
    this._settingsPanel.handlePointerUp();
  }

  render() {
    switch (this._beat) {
      case 'yearCard': return this._renderYearCard();
      case 'briefing': return this._renderBriefing();
      case 'fadeOut':  return this._renderFadeOut();
      // Mutually exclusive with the title/mode buttons — see
      // DailyRewardPanel's class doc for why this is its own full screen
      // rather than a modal drawn on top of them. Once claimed (this
      // session or a previous one today), the title renders normally plus
      // a small reminder that a fresh reward is waiting tomorrow, and the
      // Settings ⚙ (see SettingsPanel) is always available in its own
      // corner alongside it.
      case 'title':
        if (this._dailyRewardPanel.isOpen) return this._dailyRewardPanel.render(this.renderer);
        this._renderTitle();
        this._settingsPanel.render(this.renderer);
        this._achievementsPanel.render(this.renderer, this._settingsPanel.isOpen);
        // Settings/achievements now paint a fully opaque backdrop (see their
        // own class docs), so this reminder must stay hidden while either is
        // open — otherwise it reads as a stray title-screen element floating
        // on top of the modal instead of behind it.
        if (!this._settingsPanel.isOpen && !this._achievementsPanel.isOpen) this._renderDailyRewardBadge();
        return;
      case 'exitFade': return this._renderExitFade();
    }
  }

  _advanceBeat(next) {
    this._beat = next;
    this._beatAge = 0;
  }

  // --- Beat 1: year card ------------------------------------------------------

  _updateYearCard(dt) {
    const { text, charsPerSecond, holdDuration, fadeOutDuration } = Config.prologue.yearCard;

    // Phase 1 — type letters in one by one; play a blip on each non-space char.
    if (this._yearRevealedCount < text.length) {
      const previous = Math.floor(this._yearRevealedCount);
      this._yearRevealedCount = Math.min(this._yearRevealedCount + charsPerSecond * dt, text.length);
      const current = Math.floor(this._yearRevealedCount);
      for (let i = previous; i < current; i++) {
        if (text[i] !== ' ') this._playBlip();
      }
      return;
    }

    // Phase 2 — hold then fade out; beat ends once both are done.
    this._yearHoldAge += dt;
    if (this._yearHoldAge >= holdDuration + fadeOutDuration) this._advanceBeat('briefing');
  }

  _renderYearCard() {
    const cfg = Config.prologue.yearCard;
    const { text, font, textColor, holdDuration, fadeOutDuration } = cfg;
    const { width: vW, height: vH } = Config.virtual;

    // Fade-out alpha: only kicks in after hold is done, ramps 1 → 0.
    let fadeAlpha = 1;
    const typingDone = this._yearRevealedCount >= text.length;
    if (typingDone) {
      const inFadeOut = Math.max(0, this._yearHoldAge - holdDuration);
      fadeAlpha = Math.max(0, 1 - inFadeOut / fadeOutDuration);
    }

    // Signal-interference flicker layered on top — the whole line gently
    // dims and brightens as if the transmission is weak. Slowed and
    // shallowed from an earlier, much twitchier pass (roughly half the
    // frequency, ~40% less depth) — that version read as a near-strobe
    // over several seconds of reading, uncomfortable rather than moody.
    const alpha = fadeAlpha * flickerAlpha(this._beatAge, [2.2, 3.5, 5.75], [2.0, 0.8], 0.8, 0.5);
    const visible = text.slice(0, Math.floor(this._yearRevealedCount));

    this.renderer.clear(Config.colors.void);
    this.renderer.drawText(visible, vW / 2, vH * 0.46, { font, color: textColor, alpha });

    // A quiet second line, only once the headline has finished typing —
    // reuses the same flicker alpha rather than owning a separate fade, so
    // it reads as part of the same weak transmission, not a new one.
    if (typingDone) {
      this.renderer.drawText(cfg.subtitleText, vW / 2, vH * 0.46 + cfg.subtitleOffsetY, {
        font: cfg.subtitleFont, color: cfg.subtitleColor, alpha,
      });
    }
  }

  // --- Beat 2: briefing ---------------------------------------------------------

  /** Greedy word-wrap using real glyph metrics — same technique the typewriter overlay this superseded used. */
  _wrapBriefing(renderer) {
    const { text, font, sideMargin } = Config.prologue.briefing;
    const { width: vW } = Config.virtual;
    const maxWidth = vW - sideMargin * 2;
    return wrapText(text, maxWidth, (candidate) => renderer.measureText(candidate, font));
  }

  _updateBriefing(dt) {
    const { wordsPerSecond, holdDuration } = Config.prologue.briefing;

    if (this._revealedWordCount < this._briefingWordCount) {
      this._revealedWordCount = Math.min(this._revealedWordCount + wordsPerSecond * dt, this._briefingWordCount);
      this._advanceBlips(dt);
      return;
    }

    this._briefingHoldAge += dt;
    if (this._briefingHoldAge >= holdDuration) this._advanceBeat('fadeOut');
  }

  /**
   * Fire blips on their own fixed-rate clock (`blip.perSecond`) rather
   * than once per revealed word — deliberately faster than the word
   * reveal, so the "typing" sounds like a busy teletype clattering
   * underneath the calmer pace the words actually pop up at. A `while`
   * loop (not `if`) covers any frame slow enough to cross more than one
   * tick at once, so the cadence holds steady regardless of frame rate.
   */
  _advanceBlips(dt) {
    const interval = 1 / Config.prologue.briefing.blip.perSecond;
    this._blipTimer += dt;
    while (this._blipTimer >= interval) {
      this._blipTimer -= interval;
      this._playBlip();
    }
  }

  /** The sky fades in as the transmission starts — see Config.prologue.briefing.skyFadeInDuration. */
  _renderBriefing() {
    const skyAlpha = Math.min(this._beatAge / Config.prologue.briefing.skyFadeInDuration, 1);
    this.renderer.clear(Config.colors.void);
    this._starfield.render(this.renderer, skyAlpha);
    this._renderBriefingText(Math.floor(this._revealedWordCount));
  }

  /**
   * Centered in the middle of the screen: the line currently being
   * revealed always sits at `_briefingAnchorY`, with up to
   * `maxVisibleLines - 1` finished lines stacked above it — so a long
   * briefing never grows taller than the window, it just keeps scrolling
   * its newest line into a fixed slot. A signal-interference flicker (the
   * same technique/tuning `_renderYearCard` uses — see
   * core/animation.js's flickerAlpha and that method's own doc on why the
   * rate/depth are deliberately gentle now, not a near-strobe) is layered
   * over every visible line so the whole transmission still reads as a
   * weak signal, not clean, reliable subtitles — the only visual effect
   * left standing in for the portals/creatures this beat used to show.
   */
  _renderBriefingText(revealedWordCount) {
    const { font, textColor, lineHeight, maxVisibleLines } = Config.prologue.briefing;
    const { width: vW } = Config.virtual;
    const anchorY = this._briefingAnchorY();
    const currentLine = this._currentBriefingLine(revealedWordCount);
    const firstVisibleLine = Math.max(0, currentLine - maxVisibleLines + 1);
    const flicker = flickerAlpha(this._beatAge, [2.2, 3.5, 5.75], [2.0, 0.8], 0.8, 0.5);

    for (let i = firstVisibleLine; i <= currentLine; i++) {
      const words = this._briefingLineWords[i];
      const visibleWordCount = Math.max(0, Math.min(words.length, revealedWordCount - this._briefingLineWordOffsets[i]));
      if (visibleWordCount === 0) continue;

      const y = anchorY - (currentLine - i) * lineHeight;
      this.renderer.drawText(words.slice(0, visibleWordCount).join(' '), vW / 2, y, {
        font,
        color: textColor,
        align: 'center',
        alpha: flicker,
      });
    }
  }

  /** The baseline the most-recently-revealed line sits at, offset above the vertical center by half the stacked block's height so the full window of lines reads as centered on screen, not just its newest line. */
  _briefingAnchorY() {
    const { lineHeight, maxVisibleLines } = Config.prologue.briefing;
    return Config.virtual.height * 0.5 + ((maxVisibleLines - 1) / 2) * lineHeight;
  }

  /** Index of the line the reveal is currently inside (or resting on, once finished). `_briefingLineWordOffsets` is ascending, so the last one at or before `revealedWordCount` wins. */
  _currentBriefingLine(revealedWordCount) {
    let index = 0;
    for (let i = 0; i < this._briefingLineWordOffsets.length; i++) {
      if (this._briefingLineWordOffsets[i] <= revealedWordCount) index = i;
    }
    return index;
  }

  /**
   * Blips fire at up to ~12/sec (year card) or ~7/sec (briefing) — AudioPool
   * cycles a fixed pool of 8 Audio elements rather than cloning a new one
   * per blip, which would create hundreds of short-lived DOM objects during
   * the prologue. 8 covers the maximum number of clips that can overlap at
   * once (blip clip length × rate) with headroom, so rewinding a slot never
   * audibly cuts off a still-playing instance.
   */
  _playBlip() {
    this._blipPool.play();
  }

  // --- Beat 3: fade to black -----------------------------------------------------

  _updateFadeOut() {
    if (this._beatAge >= Config.prologue.fadeOutDuration) {
      // The cinematic has now played in full — record it so every future
      // Game._startPrologue call boots straight to `title` instead (see the
      // class doc above and core/PrologueProgress.js).
      markPrologueSeen();
      this._advanceBeat('title');
      // The main menu has just been reached — see the class doc for why
      // Game.js uses this to start fading the prologue music out.
      this.onMainMenuReached?.();
    }
  }

  /** Redraw the briefing's final frame — sky and text — then lay an ever-darkening overlay on top — see Renderer.clear's alpha. */
  _renderFadeOut() {
    this.renderer.clear(Config.colors.void);
    this._starfield.render(this.renderer);
    this._renderBriefingText(this._briefingWordCount);

    const overlayAlpha = Math.min(this._beatAge / Config.prologue.fadeOutDuration, 1);
    this.renderer.clear(Config.colors.void, overlayAlpha);
  }

  // --- Beat 4: title + PLAY --------------------------------------------------------

  /**
   * Pre-bake all title-beat geometry into flat path arrays. All positions are
   * pure constants (config values + virtual dimensions) so they never change
   * after construction — baking here gives zero per-frame allocations and lets
   * the entire chrome layer render as a single `strokePaths` call.
   *
   * Geometry produced:
   *   _missionButtonPaths / _survivalButtonPaths — 4 L-bracket corner paths each
   *   _missionButtonBounds / _survivalButtonBounds — hit-test rects (used by
   *                      _isInsideMissionButton/_isInsideSurvivalButton)
   *   _buttonCX        — shared button center X (both are centered)
   *   _missionButtonCY / _survivalButtonCY — each button's center Y
   *   _missionIconX / _survivalIconX — each button's icon center (shares its button's CY)
   *   _buttonTextX     — shared left edge for every button's label/description
   *   _badgeBgPath / _badgeFramePaths — the daily-reward reminder chip's
   *                      background rect + corner-bracket frame (see
   *                      _renderDailyRewardBadge)
   *   _badgeIconX/Y / _badgeTextX — the chip's icon center and text left-edge
   */
  _initTitleGeometry() {
    const { width: vW } = Config.virtual;
    const cx = vW / 2;

    const btn = Config.prologue.title.modeButtons;
    const bl = btn.cornerSize;
    this._buttonCX = cx;
    this._missionIconX = cx + btn.iconOffsetX;
    this._survivalIconX = cx + btn.iconOffsetX;
    this._buttonTextX = cx + btn.labelOffsetX;

    const headingY = this._headingY();
    this._missionButtonCY = headingY + btn.firstOffsetBelowHeading;
    this._survivalButtonCY = this._missionButtonCY + btn.height + btn.gap;

    const btnL = cx - btn.width / 2, btnR = cx + btn.width / 2;
    const halfH = btn.height / 2;

    const missionT = this._missionButtonCY - halfH, missionB = this._missionButtonCY + halfH;
    this._missionButtonPaths = [
      cornerBracketPath(btnL, missionT, 1, 1, bl),
      cornerBracketPath(btnR, missionT, -1, 1, bl),
      cornerBracketPath(btnL, missionB, 1, -1, bl),
      cornerBracketPath(btnR, missionB, -1, -1, bl),
    ];
    this._missionButtonBounds = { left: btnL, top: missionT, right: btnR, bottom: missionB };

    const survivalT = this._survivalButtonCY - halfH, survivalB = this._survivalButtonCY + halfH;
    this._survivalButtonPaths = [
      cornerBracketPath(btnL, survivalT, 1, 1, bl),
      cornerBracketPath(btnR, survivalT, -1, 1, bl),
      cornerBracketPath(btnL, survivalB, 1, -1, bl),
      cornerBracketPath(btnR, survivalB, -1, -1, bl),
    ];
    this._survivalButtonBounds = { left: btnL, top: survivalT, right: btnR, bottom: survivalB };

    const badge = Config.dailyReward.claimedBadge;
    const bTop = badge.centerY - badge.height / 2, bBottom = badge.centerY + badge.height / 2;
    const bLeft = cx - badge.width / 2, bRight = cx + badge.width / 2;
    this._badgeBgPath = [{ points: [[bLeft, bTop], [bRight, bTop], [bRight, bBottom], [bLeft, bBottom]], closed: true }];
    this._badgeFramePaths = [
      cornerBracketPath(bLeft, bTop, 1, 1, badge.legSize),
      cornerBracketPath(bRight, bTop, -1, 1, badge.legSize),
      cornerBracketPath(bLeft, bBottom, 1, -1, badge.legSize),
      cornerBracketPath(bRight, bBottom, -1, -1, badge.legSize),
    ];
    this._badgeIconX = cx + badge.iconOffsetX;
    this._badgeIconY = badge.centerY;
    this._badgeTextX = cx + badge.textOffsetX;
  }

  _renderTitle() {
    const alpha = Math.min(this._beatAge / Config.prologue.title.fadeInDuration, 1);
    this.renderer.clear(Config.colors.void);
    this._renderModeHeading(alpha);
    this._renderModeButtons(alpha);
  }

  /** "SELECT YOUR MODE"'s baseline — everything else (both buttons) positions itself from this. */
  _headingY() {
    return 340;
  }

  /** The small functional label above the buttons — see Config.prologue.title.modeHeading's own doc. */
  _renderModeHeading(alpha) {
    const { text, font, color, alpha: baseAlpha } = Config.prologue.title.modeHeading;
    const { width: vW } = Config.virtual;
    this.renderer.drawText(text, vW / 2, this._headingY(), { font, color, alpha: alpha * baseAlpha });
  }

  _isInsideMissionButton(x, y) {
    const { left, top, right, bottom } = this._missionButtonBounds;
    return x >= left && x <= right && y >= top && y <= bottom;
  }

  _isInsideSurvivalButton(x, y) {
    const { left, top, right, bottom } = this._survivalButtonBounds;
    return x >= left && x <= right && y >= top && y <= bottom;
  }

  /**
   * Each button now carries a small icon (left) plus a stacked label +
   * one-line description (right) instead of just a centered label — with
   * the old title/subtitle removed entirely, these two buttons are the
   * screen's only content, so they carry the context (what each mode
   * actually is) that text used to. The icons are also how the two modes
   * are tellable apart at a glance: Mission's reticle (structured
   * objectives) vs Survival's endless loop (no end point) — see
   * MISSION_ICON_TICKS and the two overlapping circles below.
   */
  _renderModeButtons(alpha) {
    const cfg = Config.prologue.title.modeButtons;
    const { font, color, lineWidth, glowBlur, pulseSpeed, pulseDepth, missionLabel, survivalLabel, missionDesc, survivalDesc } = cfg;
    const pulse = 1 - pulseDepth * (0.5 + 0.5 * Math.sin(this._beatAge * pulseSpeed));
    const btnAlpha = alpha * pulse;

    this.renderer.strokePaths(this._missionButtonPaths, { color, lineWidth, glowBlur, alpha: btnAlpha });
    this._renderModeIcon(this._missionIconX, this._missionButtonCY, 'mission', color, btnAlpha);
    this._renderButtonText(missionLabel, missionDesc, this._missionButtonCY, cfg, color, btnAlpha);

    this.renderer.strokePaths(this._survivalButtonPaths, { color, lineWidth, glowBlur, alpha: btnAlpha });
    this._renderModeIcon(this._survivalIconX, this._survivalButtonCY, 'survival', color, btnAlpha);
    this._renderButtonText(survivalLabel, survivalDesc, this._survivalButtonCY, cfg, color, btnAlpha);
  }

  /** Mission's reticle (a ring + 4 outward ticks) or Survival's endless loop (two overlapping rings) — see _renderModeButtons' own doc. */
  _renderModeIcon(x, y, kind, color, alpha) {
    if (kind === 'mission') {
      this.renderer.strokeCircle(x, y, 9, { color, lineWidth: 1.5, alpha });
      this.renderer.strokePaths(MISSION_ICON_TICKS, { x, y, color, lineWidth: 1.5, alpha });
    } else {
      this.renderer.strokeCircle(x - 5, y, 7, { color, lineWidth: 1.5, alpha });
      this.renderer.strokeCircle(x + 5, y, 7, { color, lineWidth: 1.5, alpha });
    }
  }

  /** A button's label (bright) + one-line description (dim) stacked and left-aligned, to the right of its icon. */
  _renderButtonText(label, desc, cy, cfg, color, alpha) {
    this.renderer.drawText(label, this._buttonTextX, cy + cfg.labelOffsetY, {
      font: cfg.font, color, alpha, align: 'left',
    });
    this.renderer.drawText(desc, this._buttonTextX, cy + cfg.descOffsetY, {
      font: cfg.descFont, color: cfg.descColor, alpha: alpha * cfg.descAlpha, align: 'left',
    });
  }

  /**
   * A corner-bracket-framed reminder CHIP that today's reward is already
   * claimed — without this, a returning player who claimed earlier today
   * would have no on-screen sign the daily-reward system exists at all
   * until tomorrow's popup happens to catch them. Unlike the plain dim
   * footnote text this used to be, it's now a real card (faint fill +
   * pulsing corner brackets + a gift icon) specifically so it reads as a
   * noticeable, discrete piece of UI rather than something easy to miss
   * against the void — see Config.dailyReward.claimedBadge's own doc.
   *
   * The icon and the second text line are both tinted with TOMORROW's
   * reward color (DailyReward.js's previewNextReward(), which resolves
   * through the streak calendar) — the actual "come back" hook, not just a
   * confirmation that today is done.
   */
  _renderDailyRewardBadge() {
    const cfg = Config.dailyReward.claimedBadge;
    const pulse = 1 - cfg.pulseDepth * (0.5 + 0.5 * Math.sin(this._beatAge * cfg.pulseSpeed));

    this.renderer.fillStrokePaths(this._badgeBgPath, {
      fillColor: cfg.chromeColor, strokeColor: cfg.chromeColor, lineWidth: 1, alpha: cfg.fillAlpha,
    });
    this.renderer.strokePaths(this._badgeFramePaths, {
      color: cfg.chromeColor, lineWidth: cfg.chromeLineWidth, glowBlur: 6, glowColor: cfg.chromeColor, alpha: cfg.chromeAlpha * pulse,
    });

    const next = previewNextReward();
    this.renderer.strokePaths(giftPath(this._badgeIconX, this._badgeIconY, cfg.iconSize), {
      color: next.color, lineWidth: 1.5, glowBlur: 8, glowColor: next.color, alpha: 0.9,
    });

    this.renderer.drawText(cfg.text, this._badgeTextX, cfg.centerY + cfg.lineOffsetY, {
      font: cfg.font, color: cfg.color, alpha: cfg.alpha, align: 'left',
    });
    this.renderer.drawText(`${cfg.nextPrefix}${next.name}`, this._badgeTextX, cfg.centerY + cfg.nextLineOffsetY, {
      font: cfg.nextFont, color: next.color, alpha: cfg.nextAlpha, align: 'left', glowBlur: 6,
    });
  }

  // --- Beat 5: exit fade (a mode button tapped → black → onContinue) -----------------

  _updateExitFade() {
    if (this._beatAge >= Config.prologue.title.exitFadeDuration) this.onContinue(this._chosenMode);
  }

  /**
   * Hold the title frozen at the moment PLAY was tapped, then raise a
   * black veil over it. Temporarily swapping `_beatAge` back to the saved
   * value lets `_renderTitle` reuse its own alpha and pulse math without
   * any duplication here — the swap is invisible to callers since it's
   * restored before this method returns.
   */
  _renderExitFade() {
    const { exitFadeDuration } = Config.prologue.title;
    const overlayAlpha = Math.min(this._beatAge / exitFadeDuration, 1);

    const liveAge = this._beatAge;
    this._beatAge = this._frozenTitleAge;
    this._renderTitle();
    this._beatAge = liveAge;

    this.renderer.clear(Config.colors.void, overlayAlpha);
  }
}
