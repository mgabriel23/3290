/**
 * IntroScene.js
 * The game's opening screen — the very first frame any player (new or
 * returning) sees. Composes the same drifting Starfield the gameplay/
 * prologue scenes use (so it doesn't read as a blank, possibly-broken
 * page) behind a small ship-glyph logo lockup (echoing the favicon mark
 * in index.html, so the browser tab and this first frame read as the
 * same brand) and a pulsing "swipe up to play" label with a bobbing
 * arrow hinting at the gesture.
 *
 * Swiping up dismisses the whole hero cluster together: the label fades
 * with the existing per-letter "typewriter" effect (each letter fading
 * to transparent in sequence, first letter first) while the logo and
 * starfield fade out in lockstep over that same total duration (see
 * `_heroAlpha`) — so by the moment `onContinue` fires, the screen has
 * dissolved back to plain void, preserving the seamless void-to-void
 * handoff into whatever follows (Prologue → Tutorial → Gameplay), which
 * itself opens on the same void backdrop. Only once fully dissolved does
 * `onContinue` fire. Gameplay's own background music is started later, by
 * `Game._startGameplay`, once that chain actually reaches gameplay —
 * still safely inside a (later, fresh) gesture's own activation window.
 *
 * The prologue's music is different: it needs to start playing right as
 * the prologue itself begins, but `onContinue` doesn't fire until
 * `_exitDuration` after the swipe (once the dissolve finishes) — by then
 * we're inside an `update()` tick (a `requestAnimationFrame` callback),
 * not the original synchronous swipe event, which risks missing the
 * browser's user-gesture window for `audio.play()`. The optional
 * `onSwipeDetected` callback exists exactly for this: it fires
 * synchronously from `handleSwipeUp` itself, at the exact moment of the
 * real gesture, so `Game._startPrologueMusic` can safely start playback
 * there instead of waiting for `onContinue`.
 */
import { Config } from '../core/Config.js';
import { Starfield } from '../entities/Starfield.js';

// A simple open chevron "^", authored pointing up in local space and
// centered on the origin — drawn via `strokePaths` as an unclosed path.
const ARROW_CHEVRON = [
  [-10, 6],
  [0, -6],
  [10, 6],
];

// The logo's ship glyph: the same nose/wingtip/center-notch proportions
// as the favicon mark in index.html (`M16 6 L24 24 L16 20 L8 24 Z`,
// re-centered and scaled 3x), authored directly as canvas points instead
// of sharing an SVG so it draws through the same strokePaths/glow
// pipeline as everything else in the game.
const SHIP_GLYPH = [
  [0, -30],
  [24, 24],
  [0, 12],
  [-24, 24],
];
const SHIP_GLYPH_PATHS = [{ points: SHIP_GLYPH }];

export class IntroScene {
  /**
   * @param {import('../core/Renderer.js').Renderer} renderer
   * @param {{ onContinue: () => void, onSwipeDetected?: () => void }} options
   *   `onContinue` fires once the dismiss animation finishes; `onSwipeDetected`
   *   (optional) fires synchronously, right at the real swipe gesture — see class doc.
   */
  constructor(renderer, { onContinue, onSwipeDetected }) {
    this.renderer = renderer;
    this.onContinue = onContinue;
    this._onSwipeDetected = onSwipeDetected;

    this._starfield = new Starfield();

    this._age = 0; // seconds since the scene started — drives idle bob/pulse/fade-in
    this._exiting = false;
    this._exitAge = 0; // seconds since the swipe was detected — drives the whole-screen dissolve
    this._chars = this._layoutLabel();
    this._exitDuration = this._computeExitDuration();
  }

  /** Advance the starfield plus idle bob/pulse, or — once dismissing — the dissolve countdown. */
  update(dt) {
    this._age += dt;
    this._starfield.update(dt);

    if (!this._exiting) return;

    this._exitAge += dt;
    if (this._exitAge >= this._exitDuration) {
      this.onContinue();
    }
  }

  /**
   * Begin the dismiss animation. Fires once per intro. `onSwipeDetected`
   * fires first, synchronously — see class doc for why that timing matters.
   */
  handleSwipeUp() {
    if (this._exiting) return;
    this._exiting = true;
    this._onSwipeDetected?.();
  }

  /** Render one frame: starfield, logo lockup, the label (mid-fade once dismissing), and the arrow hint. */
  render() {
    this.renderer.clear(Config.colors.void);
    this._renderStarfield();
    this._renderLogo();
    this._renderLabel();
    if (!this._exiting) this._renderArrow();
  }

  // --- Whole-screen dissolve --------------------------------------------------

  /**
   * Shared fade multiplier for everything except the label (which has its
   * own per-letter alpha): 1 while idle, easing to 0 over `_exitDuration`
   * once dismissing — the same total time the label's typewriter fade
   * takes, so the starfield/logo and the label finish dissolving together,
   * right as `onContinue` fires.
   */
  _heroAlpha() {
    if (!this._exiting) return 1;
    return Math.max(0, 1 - this._exitAge / this._exitDuration);
  }

  /** Ease the starfield in from transparent, same technique GameplayScene uses for its own entrance. */
  _renderStarfield() {
    const { fadeInDuration } = Config.starfield;
    const fadeIn = Math.min(this._age / fadeInDuration, 1);
    this._starfield.render(this.renderer, fadeIn * this._heroAlpha());
  }

  // --- Logo lockup: ship glyph + pulsing ring + wordmark + tagline -----------

  _renderLogo() {
    const cfg = Config.intro.logo;
    const { width: vW, height: vH } = Config.virtual;

    const fadeIn = Math.min(this._age / cfg.fadeInDuration, 1);
    const alpha = fadeIn * this._heroAlpha();
    if (alpha <= 0) return;

    const cx = vW / 2;
    const baseY = vH * cfg.shipYRatio;
    const shipY = baseY + Math.sin(this._age * cfg.bobSpeed) * cfg.bobAmplitude;

    const ringPulse = cfg.ringAlphaBase + cfg.ringAlphaDepth * (0.5 + 0.5 * Math.sin(this._age * cfg.ringPulseSpeed));
    this.renderer.strokeCircle(cx, shipY, cfg.ringRadius, {
      color: cfg.ringColor,
      lineWidth: cfg.ringLineWidth,
      glowBlur: cfg.ringGlowBlur,
      alpha: alpha * ringPulse,
    });

    this.renderer.strokePaths(SHIP_GLYPH_PATHS, {
      x: cx,
      y: shipY,
      color: cfg.shipColor,
      lineWidth: cfg.shipLineWidth,
      glowBlur: cfg.shipGlowBlur,
      alpha,
    });

    const titleY = baseY + cfg.titleOffsetY;
    this.renderer.drawText(cfg.titleText, cx, titleY, {
      font: cfg.titleFont,
      color: cfg.titleColor,
      alpha,
      glowBlur: cfg.titleGlowBlur,
    });

    const taglineY = titleY + cfg.taglineOffsetY;
    this.renderer.drawText(cfg.taglineText, cx, taglineY, {
      font: cfg.taglineFont,
      color: cfg.taglineColor,
      alpha: alpha * 0.8,
    });
  }

  // --- Label layout & typewriter fade-out -----------------------------------

  /**
   * Measure and position each character of the label once up front, so
   * `render` can draw them individually (each with its own fade alpha)
   * while the line as a whole still reads as centered — `Renderer.drawText`
   * has no notion of per-character styling, so the scene lays it out itself.
   */
  _layoutLabel() {
    const { text, font } = Config.intro;
    const { width: vW } = Config.virtual;

    const chars = text.split('');
    let totalWidth = 0;
    const widths = chars.map((char) => {
      const w = this.renderer.measureText(char, font).width;
      totalWidth += w;
      return w;
    });

    let x = vW / 2 - totalWidth / 2;
    return chars.map((char, i) => {
      const entry = { char, x };
      x += widths[i];
      return entry;
    });
  }

  /** Total time for the last letter to finish fading — that's when `onContinue` fires. */
  _computeExitDuration() {
    const { staggerDelay, fadeDuration } = Config.intro.exit;
    return (this._chars.length - 1) * staggerDelay + fadeDuration;
  }

  /**
   * Letter `index`'s current opacity: while idle, every letter shares the
   * same slow "breathing" pulse (see Config.intro.pulse) so the whole
   * label reads as alive/actionable rather than static; once dismissing,
   * each letter holds at its last alpha until its turn, then eases to 0
   * over `fadeDuration` — letters earlier in the string start (and finish)
   * fading first, producing the letter-by-letter "typewriter" dismissal.
   */
  _charAlpha(index) {
    if (!this._exiting) {
      const { speed, depth, min } = Config.intro.pulse;
      return Math.max(min, 1 - depth * (0.5 + 0.5 * Math.sin(this._age * speed)));
    }

    const { staggerDelay, fadeDuration } = Config.intro.exit;
    const t = (this._exitAge - index * staggerDelay) / fadeDuration;
    return 1 - Math.min(Math.max(t, 0), 1);
  }

  _renderLabel() {
    const { font, textColor, glowBlur, bottomMargin } = Config.intro;
    const y = Config.virtual.height - bottomMargin;

    for (let i = 0; i < this._chars.length; i++) {
      const alpha = this._charAlpha(i);
      if (alpha <= 0) continue;

      const { char, x } = this._chars[i];
      this.renderer.drawText(char, x, y, { font, color: textColor, align: 'left', alpha, glowBlur });
    }
  }

  // --- "Swipe up" arrow hint -------------------------------------------------

  /** A small neon chevron above the label, bobbing gently to suggest the swipe direction. */
  _renderArrow() {
    const { color, lineWidth, glowBlur, offsetAboveText, bobAmplitude, bobSpeed } = Config.intro.arrow;
    const { width: vW, height: vH } = Config.virtual;
    const { bottomMargin } = Config.intro;

    const baseY = vH - bottomMargin - offsetAboveText;
    const y = baseY + Math.sin(this._age * bobSpeed) * bobAmplitude;

    this.renderer.strokePaths([{ points: ARROW_CHEVRON, closed: false }], {
      x: vW / 2,
      y,
      color,
      lineWidth,
      glowBlur,
    });
  }
}
