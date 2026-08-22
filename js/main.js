/**
 * main.js
 * Composition root. The single place where concrete dependencies are
 * resolved and wired together, then handed to the Game. Nothing else
 * imports the DOM directly.
 */
import { Config } from './core/Config.js';
import { Game } from './core/Game.js';

const canvas = document.getElementById('game-canvas');
const stage = document.getElementById('game-stage');
const srStatus = document.getElementById('sr-status');

// GoatCounter: free, privacy-friendly page-view analytics (no cookies, no
// consent banner needed). Injected here rather than as a static <script> tag
// so it can be skipped when this same index.html is loaded as a packaged
// Chrome extension page — MV3's default CSP forbids remotely-hosted code,
// and the Web Store review flags external <script src> references even
// where the browser would already block them.
if (location.protocol !== 'chrome-extension:') {
  const analytics = document.createElement('script');
  analytics.dataset.goatcounter = 'https://3290.goatcounter.com/count';
  analytics.async = true;
  analytics.src = '//gc.zgo.at/count.js';
  document.head.appendChild(analytics);
}

// The only DOM write Game ever needs for screen-reader support — passed in
// as a plain callback so Game.js itself never touches `document` (see this
// file's own doc: main.js is the only place that does).
function announce(text) {
  srStatus.textContent = text;
}

// IntroScene measures and positions each letter of its label individually
// (for the per-letter fade animation), via canvas `measureText`/`fillText`.
// If Audiowide hasn't finished downloading yet, the browser measures (and
// first paints) with a fallback font, then silently swaps to Audiowide's
// differently-sized glyphs once it arrives — positions computed against one
// font's metrics, painted with another's, reading as overlapping/cramped
// text. Loading the font up front guarantees the metrics are stable and
// correct from the very first frame.
document.fonts.load(Config.intro.font).finally(() => {
  const game = new Game(canvas, stage, { announce });

  // `game.resize()` re-fits the virtual aspect ratio and reallocates the
  // canvas backing store — one of the more expensive DOM operations
  // available, so both listeners below are coalesced into at most one call
  // per animation frame rather than calling it directly per event. Mobile
  // browsers commonly fire a burst of resize-adjacent events for a single
  // visual change (address-bar/toolbar show-hide animation, orientation
  // change), and `window.resize`/`visualViewport.resize` can both fire for
  // that same change — without this, that's two-plus full reallocations for
  // one visual event, exactly when a toolbar animation is already the
  // moment a stutter would be most visible.
  let resizeScheduled = false;
  function scheduleResize() {
    if (resizeScheduled) return;
    resizeScheduled = true;
    requestAnimationFrame(() => {
      resizeScheduled = false;
      game.resize();
    });
  }
  window.addEventListener('resize', scheduleResize);
  // `window.resize` alone isn't reliable on mobile: the address bar/toolbar
  // showing or hiding changes the actual visible viewport (which is exactly
  // what the CSS `dvh` unit tracks live), but doesn't always fire a plain
  // `resize` event to tell the canvas to re-fit — leaving it stale-sized
  // relative to a `.app` box that's already resized itself via CSS.
  // `visualViewport`'s own `resize` event is the modern, purpose-built
  // signal for this exact case; feature-detected since older browsers lack it.
  window.visualViewport?.addEventListener('resize', scheduleResize);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) game.resumeFromBackground();
  });

  game.start();
});
