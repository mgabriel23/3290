/**
 * shapes.js
 * Pure point-geometry helpers for small decorative shapes reused across
 * this game's sci-fi chrome (HUD panels, title screen, barrier emblem) —
 * same spirit as an exported hull-point array (e.g. Enemy.js's
 * SCOUT_HULL_PTS), just parameterized instead of static since these shapes
 * get placed at different positions/sizes per caller.
 */

/**
 * A single L-bracket "corner accent" tick: two line segments meeting at
 * (x, y), each `legSize` virtual px long. `dx`/`dy` are ±1 and say which
 * quadrant the bracket opens toward — e.g. dx=1,dy=1 for a top-left corner,
 * whose legs extend right and down into the framed area.
 * @returns {{points: number[][], closed: false}}
 */
export function cornerBracketPath(x, y, dx, dy, legSize) {
  return { points: [[x + dx * legSize, y], [x, y], [x, y + dy * legSize]], closed: false };
}

/** A small diamond emblem centered at (cx, cy) with half-size `d`. */
export function diamondPath(cx, cy, d) {
  return { points: [[cx, cy - d], [cx + d, cy], [cx, cy + d], [cx - d, cy]] };
}

/**
 * A filled "+" cross badge centered at (cx, cy), spanning ±d — the
 * universal health-restore glyph. Used by PowerUps.js's health pickup.
 */
export function crossPath(cx, cy, d) {
  const t = d * 0.35; // half-thickness of each arm
  return {
    points: [
      [cx - t, cy - d], [cx + t, cy - d], [cx + t, cy - t],
      [cx + d, cy - t], [cx + d, cy + t], [cx + t, cy + t],
      [cx + t, cy + d], [cx - t, cy + d], [cx - t, cy + t],
      [cx - d, cy + t], [cx - d, cy - t], [cx - t, cy - t],
    ],
  };
}

/**
 * A filled lightning-bolt badge centered at (cx, cy), spanning roughly ±d,
 * top to bottom. Used by PowerUps.js's fireBoost pickup.
 */
export function boltPath(cx, cy, d) {
  return {
    points: [
      [cx + d * 0.15, cy - d], [cx - d * 0.55, cy + d * 0.05], [cx - d * 0.05, cy + d * 0.05],
      [cx - d * 0.15, cy + d], [cx + d * 0.55, cy - d * 0.05], [cx + d * 0.05, cy - d * 0.05],
    ],
  };
}

/**
 * A small hexagon ring centered at (cx, cy) with radius `d` — six points
 * evenly spaced around the center. Used by PowerUps.js's invincible pickup.
 */
export function hexPath(cx, cy, d) {
  const points = [];
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i - Math.PI / 2;
    points.push([cx + Math.cos(a) * d, cy + Math.sin(a) * d]);
  }
  return { points, closed: true };
}

/**
 * A five-pointed star centered at (cx, cy), alternating `outerR`/`innerR`
 * radii per vertex — a stamped-emblem glyph that reads as "valuable" at a
 * glance. Used as the gold coin's engraved face (see GoldPickups.render).
 */
export function starPath(cx, cy, outerR, innerR) {
  const points = [];
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (Math.PI / 5) * i - Math.PI / 2;
    points.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return { points };
}

/**
 * An 8-spike jagged burst centered at (cx, cy), alternating `outerR`/`innerR`
 * radii per vertex — same alternating-radius construction as `starPath` but
 * with more spikes and deeper valleys for a denser, more explosive
 * silhouette that reads as "blast" rather than "star." Used by PlayerSkill's
 * bomb button in its ready state, replacing the old "💥" text glyph (a
 * full-color platform emoji that can't be recolored or glowed, same problem
 * as every other emoji glyph this file's helpers have replaced — see
 * `trophyPath`'s own doc).
 */
export function burstPath(cx, cy, outerR, innerR) {
  const spikes = 8;
  const points = [];
  for (let i = 0; i < spikes * 2; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = (Math.PI / spikes) * i - Math.PI / 2;
    points.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]);
  }
  return { points, closed: true };
}

/**
 * A small heartbeat/ECG pulse trace centered at (cx, cy), spanning roughly
 * ±d — reads as "life restored," distinct from every other HUD/PowerUps
 * icon glyph. Used by GameplayScene's REVIVE button medallion.
 */
export function heartbeatPath(cx, cy, d) {
  return {
    points: [
      [cx - d, cy],
      [cx - d * 0.45, cy],
      [cx - d * 0.2, cy - d * 0.85],
      [cx + d * 0.05, cy + d * 0.85],
      [cx + d * 0.3, cy - d * 0.35],
      [cx + d, cy],
    ],
    closed: false,
  };
}

/**
 * A gear/cog silhouette centered at (cx, cy) — flat-topped teeth (unlike
 * `starPath`'s pointed spikes) alternating between `innerR` and `outerR`
 * around the circle, `teeth` times. Stroked as a single closed path, same
 * as every other icon glyph here, so it picks up this game's neon
 * color/glow styling instead of rendering as a platform emoji (which
 * ignores `fillStyle`/`shadowColor` entirely). Used by SettingsPanel's ⚙
 * button in place of the old "⚙" glyph.
 */
export function gearPath(cx, cy, outerR, innerR, teeth = 8) {
  const points = [];
  const step = (Math.PI * 2) / teeth;
  const toothWidth = step * 0.5; // fraction of each step spent on the tooth's flat top vs. the valley between teeth
  for (let i = 0; i < teeth; i++) {
    const a0 = i * step;
    const a1 = a0 + toothWidth * 0.3;
    const a2 = a0 + toothWidth * 0.7;
    const a3 = a0 + toothWidth;
    points.push([cx + Math.cos(a0) * innerR, cy + Math.sin(a0) * innerR]);
    points.push([cx + Math.cos(a1) * outerR, cy + Math.sin(a1) * outerR]);
    points.push([cx + Math.cos(a2) * outerR, cy + Math.sin(a2) * outerR]);
    points.push([cx + Math.cos(a3) * innerR, cy + Math.sin(a3) * innerR]);
  }
  return { points, closed: true };
}

/**
 * A trophy cup silhouette centered at (cx, cy), spanning roughly ±d — a
 * bowl, two side handles, a stem, and a base, each its own path since the
 * handles don't connect to the bowl outline. Returns an ARRAY of paths
 * (unlike this file's single-shape helpers) for exactly that reason — pass
 * it straight through to `strokePaths`. Used by AchievementsPanel's 🏆
 * button in place of the old "🏆" glyph (a full-color platform emoji that
 * clashed with every other stroke-only wireframe icon in the game).
 */
export function trophyPath(cx, cy, d) {
  const bowl = {
    points: [
      [cx - d * 0.55, cy - d * 0.85],
      [cx + d * 0.55, cy - d * 0.85],
      [cx + d * 0.4, cy - d * 0.15],
      [cx + d * 0.16, cy + d * 0.05],
      [cx + d * 0.16, cy + d * 0.25],
      [cx - d * 0.16, cy + d * 0.25],
      [cx - d * 0.16, cy + d * 0.05],
      [cx - d * 0.4, cy - d * 0.15],
    ],
    closed: true,
  };
  const stem = { points: [[cx, cy + d * 0.25], [cx, cy + d * 0.42]], closed: false };
  const base = { points: [[cx - d * 0.3, cy + d * 0.42], [cx + d * 0.3, cy + d * 0.42]], closed: false };
  const leftHandle = { points: [[cx - d * 0.4, cy - d * 0.55], [cx - d * 0.62, cy - d * 0.35], [cx - d * 0.4, cy - d * 0.1]], closed: false };
  const rightHandle = { points: [[cx + d * 0.4, cy - d * 0.55], [cx + d * 0.62, cy - d * 0.35], [cx + d * 0.4, cy - d * 0.1]], closed: false };
  return [bowl, stem, base, leftHandle, rightHandle];
}

/**
 * A small gift-box glyph centered at (cx, cy), spanning roughly ±d — box,
 * lid, ribbon, and a two-diamond bow (reusing `diamondPath` rather than
 * hand-authoring a bow shape). Returns an array of paths, same reasoning
 * as `trophyPath`. Used by the title screen's "reward waiting" reminder
 * chip (see PrologueScene._renderDailyRewardBadge) — a generic "there's a
 * reward" icon, distinct from DailyRewardPanel's own per-reward-type icons
 * (gold coin / shield / spark) shown inside the actual claim popup.
 */
export function giftPath(cx, cy, d) {
  const boxTop = cy - d * 0.1, boxBottom = cy + d * 0.8;
  const boxLeft = cx - d * 0.75, boxRight = cx + d * 0.75;
  const lidTop = cy - d * 0.35, lidBottom = cy - d * 0.1;
  const lidLeft = cx - d * 0.85, lidRight = cx + d * 0.85;

  const box = { points: [[boxLeft, boxTop], [boxRight, boxTop], [boxRight, boxBottom], [boxLeft, boxBottom]], closed: true };
  const lid = { points: [[lidLeft, lidTop], [lidRight, lidTop], [lidRight, lidBottom], [lidLeft, lidBottom]], closed: true };
  const ribbon = { points: [[cx, lidTop], [cx, boxBottom]], closed: false };
  const bowLeft = diamondPath(cx - d * 0.35, lidTop, d * 0.22);
  const bowRight = diamondPath(cx + d * 0.35, lidTop, d * 0.22);
  return [box, lid, ribbon, bowLeft, bowRight];
}

/**
 * A simple "X" close mark centered at (cx, cy), spanning ±d — two crossing
 * line paths. Used by SettingsPanel/AchievementsPanel's toggle buttons in
 * their open state, replacing the old "✕" text glyph so the close icon
 * renders through the same stroke/glow pipeline as the gear/trophy it
 * replaces, at a consistent visual weight. Also used by EnemyCodex's own
 * toggle button (open state) and Shop's close button, for the same reason.
 */
export function xMarkPath(cx, cy, d) {
  return [
    { points: [[cx - d, cy - d], [cx + d, cy + d]], closed: false },
    { points: [[cx - d, cy + d], [cx + d, cy - d]], closed: false },
  ];
}

/**
 * A left-pointing chevron ("<") centered at (cx, cy), spanning ±d — the
 * "go back" glyph, same stroke-only vector-icon language as `xMarkPath`
 * above. Used by MissionSelectScene's back button so it renders through the
 * same circular icon-button chrome (strokeCircle + one glyph) every other
 * dismiss/back control in the game already uses, instead of a plain text
 * link.
 */
export function chevronLeftPath(cx, cy, d) {
  return { points: [[cx + d * 0.5, cy - d], [cx - d * 0.5, cy], [cx + d * 0.5, cy + d]], closed: false };
}

/**
 * A speaker glyph (box + horn, one closed hexagon path) plus two open
 * "waves" arcing off its mouth, centered at (cx, cy) spanning roughly ±1.05d
 * horizontally / ±0.85d vertically — the universal "sound is on" icon.
 * Replaces PlaybackControls' old "🔊" text glyph (a full-color platform
 * emoji, same problem as the old "⚙"/"🏆" glyphs `gearPath`/`trophyPath`
 * replaced — see their own docs) so mute/unmute renders through the same
 * stroke-only neon pipeline as every other button icon in the game. Waves
 * are straight-line 3-point polylines (this renderer has no arc-stroke
 * primitive for arbitrary paths — see Renderer.strokePaths) rather than true
 * curves, same "polyline approximates a curve" approach as `heartbeatPath`.
 * See `speakerMutedPath` for the muted counterpart sharing the same body.
 */
export function speakerPath(cx, cy, d) {
  const body = {
    points: [
      [cx - d, cy - d * 0.28],
      [cx - d * 0.32, cy - d * 0.28],
      [cx + d * 0.32, cy - d * 0.85],
      [cx + d * 0.32, cy + d * 0.85],
      [cx - d * 0.32, cy + d * 0.28],
      [cx - d, cy + d * 0.28],
    ],
    closed: true,
  };
  const waveNear = {
    points: [[cx + d * 0.55, cy - d * 0.35], [cx + d * 0.72, cy], [cx + d * 0.55, cy + d * 0.35]],
    closed: false,
  };
  const waveFar = {
    points: [[cx + d * 0.78, cy - d * 0.62], [cx + d * 1.05, cy], [cx + d * 0.78, cy + d * 0.62]],
    closed: false,
  };
  return [body, waveNear, waveFar];
}

/**
 * Same speaker body as `speakerPath`, with the sound waves swapped for a
 * small "X" over the horn's mouth — the muted counterpart, replacing
 * PlaybackControls' old "🔇" text glyph. Deliberately reuses the exact body
 * shape so toggling mute reads as "the waves became an X," not two
 * unrelated icons.
 */
export function speakerMutedPath(cx, cy, d) {
  const body = {
    points: [
      [cx - d, cy - d * 0.28],
      [cx - d * 0.32, cy - d * 0.28],
      [cx + d * 0.32, cy - d * 0.85],
      [cx + d * 0.32, cy + d * 0.85],
      [cx - d * 0.32, cy + d * 0.28],
      [cx - d, cy + d * 0.28],
    ],
    closed: true,
  };
  const x1 = { points: [[cx + d * 0.5, cy - d * 0.32], [cx + d * 0.95, cy + d * 0.32]], closed: false };
  const x2 = { points: [[cx + d * 0.5, cy + d * 0.32], [cx + d * 0.95, cy - d * 0.32]], closed: false };
  return [body, x1, x2];
}

/**
 * A right-pointing "play" triangle centered at (cx, cy), spanning roughly
 * ±0.85d horizontally / ±0.8d vertically. Used by PlaybackControls' pause
 * button in its paused state, replacing the old "▶" text glyph.
 */
export function playPath(cx, cy, d) {
  return {
    points: [[cx - d * 0.5, cy - d * 0.8], [cx + d * 0.85, cy], [cx - d * 0.5, cy + d * 0.8]],
  };
}

/**
 * Two vertical "pause" bars centered at (cx, cy), each spanning ±0.75d
 * vertically — returns an array of two closed rectangle paths, same
 * multi-path shape as `trophyPath`/`xMarkPath`. Used by PlaybackControls'
 * pause button in its running state, replacing the old "II" text glyph.
 */
export function pausePath(cx, cy, d) {
  const barTop = cy - d * 0.75, barBottom = cy + d * 0.75;
  const bar = (centerX) => ({
    points: [
      [centerX - d * 0.16, barTop], [centerX + d * 0.16, barTop],
      [centerX + d * 0.16, barBottom], [centerX - d * 0.16, barBottom],
    ],
    closed: true,
  });
  return [bar(cx - d * 0.28), bar(cx + d * 0.28)];
}

/**
 * A stepped/blocky "?" glyph centered at (cx, cy) — an open-polyline hook
 * (straight segments standing in for the usual curve, same reasoning as
 * `speakerPath`'s waves) plus a small diamond dot underneath (reusing
 * `diamondPath`). Used by EnemyCodex's own toggle button in its closed
 * state, replacing the old "?" text glyph so it renders through the same
 * stroke/glow pipeline as every other button icon in the game rather than
 * as plain filled text.
 */
export function questionMarkPath(cx, cy, d) {
  // Hook's own horizontal extent runs -0.35d..+0.4d (its curve naturally
  // bulges right), and the stem/dot both sit at cx — balancing the overall
  // glyph's visual center-of-mass on cx rather than letting the hook's
  // rightward bulge read as "shifted right" inside its button circle.
  const hook = {
    points: [
      [cx - d * 0.375, cy - d * 0.5],
      [cx + d * 0.05, cy - d * 0.65],
      [cx + d * 0.375, cy - d * 0.35],
      [cx + d * 0.25, cy],
      [cx, cy + 0.15 * d],
      [cx, cy + d * 0.4],
    ],
    closed: false,
  };
  return [hook, diamondPath(cx, cy + d * 0.75, d * 0.13)];
}
