/**
 * MissionSelectScene.js
 * Mission Mode's CHAPTER-select screen — reached after choosing MISSION
 * MODE on the title card (see PrologueScene) and finishing the tutorial.
 * Shows one node per chapter (Config.mission.chapterCount, 10 — see
 * Config.mission's own doc for why a chapter, not a single level, is the
 * unit here), laid out as a zigzag journey map — odd chapters on the left,
 * even on the right, joined by a connector path — instead of a plain
 * vertical list. Each node is locked (never unlocked yet), unlocked-not-
 * completed (tappable, starts that chapter from its first level), or
 * completed (tappable to replay the whole chapter from its first level
 * again, shown in green) — see MissionProgress.js for the persisted
 * unlock/completion rules, which a chapter earns by clearing its finale
 * boss level in GameplayScene (`mode: 'mission'`, playing continuously
 * through the chapter's `levelsPerChapter` levels — see Game.js's
 * `_startMissionChapter`). Dying partway through a chapter does NOT come
 * back here — Game.js resumes the same chapter from a mid-chapter
 * checkpoint instead (see its `_missionCheckpointLevel` doc); this screen
 * is only ever reached by finishing a chapter or tapping "back".
 *
 * All 10 chapter nodes end on a boss by construction (Config.mission's
 * `levelsPerChapter` === Config.bossSchedule.mission.everyNLevels), so
 * every node always draws the boss treatment — larger radius, danger-red
 * diamond hazard ring (core/shapes.js) — and its label folds the finale
 * boss's name into the status line rather than singling out a few nodes
 * as special (see _renderNode).
 *
 * The map is vertically drag-scrollable (handlePointerDown/Move/Up, the
 * same optional-handler convention GameplayScene's ship-drag uses —
 * Game.js forwards DragInput to whichever scene implements it) — see
 * Config.missionSelect's doc for the scroll-clamp shape. `handleTap` keeps
 * working unmodified alongside it: TapInput only fires for a
 * near-stationary pointer, DragInput only produces meaningful movement for
 * an actual drag, so the two gestures never fight over the same touch (see
 * DragInput.js's own doc comment).
 *
 * Same starfield backdrop every other scene uses — this is a menu, not
 * gameplay, but it shouldn't read as a different app.
 */
import { Config } from '../core/Config.js';
import { isChapterUnlocked, isChapterCompleted } from '../core/MissionProgress.js';
import { playButtonClick } from '../core/UiSound.js';
import { dangerColor } from '../core/Settings.js';
import { diamondPath, chevronLeftPath } from '../core/shapes.js';
import { Starfield } from '../entities/Starfield.js';

export class MissionSelectScene {
  /** @param {{ onSelectChapter: (chapter: number) => void, onBack: () => void }} options */
  constructor(renderer, { onSelectChapter, onBack }) {
    this.renderer = renderer;
    this._onSelectChapter = onSelectChapter;
    this._onBack = onBack;
    this._age = 0;
    this._starfield = new Starfield();

    this._dragging = false;
    this._dragStartY = 0;
    this._dragStartScrollY = 0;
    // Open already scrolled to whichever chapter the player would tap next,
    // rather than stranding a returning player at chapter 1's node every time.
    this._scrollY = this._clampScrollY(this._nodeCenter(this._frontierChapter()).y - Config.virtual.height / 2);
  }

  update(dt) {
    this._age += dt;
    this._starfield.update(dt);
  }

  handleTap(x, y) {
    if (this._isInsideBack(x, y)) { playButtonClick(); this._onBack?.(); return; }
    for (let chapter = 1; chapter <= Config.mission.chapterCount; chapter++) {
      if (this._isInsideNode(x, y, chapter) && isChapterUnlocked(chapter)) {
        playButtonClick();
        this._onSelectChapter?.(chapter);
        return;
      }
    }
  }

  handlePointerDown(x, y) {
    this._dragging = true;
    this._dragStartY = y;
    this._dragStartScrollY = this._scrollY;
  }

  handlePointerMove(x, y) {
    if (!this._dragging) return;
    this._scrollY = this._clampScrollY(this._dragStartScrollY - (y - this._dragStartY));
  }

  handlePointerUp() {
    this._dragging = false;
  }

  render() {
    const cfg = Config.missionSelect;
    const { width: vW } = Config.virtual;
    const alpha = Math.min(this._age / cfg.fadeInDuration, 1);

    this.renderer.clear(Config.colors.void);
    this._starfield.render(this.renderer);

    this._renderPath(alpha);
    for (let chapter = 1; chapter <= Config.mission.chapterCount; chapter++) this._renderNode(chapter, alpha);

    // Title/back button last, on top of the scrollable map, since they're fixed chrome.
    this.renderer.drawText('SELECT CHAPTER', vW / 2, cfg.titleY, {
      font: cfg.titleFont, color: cfg.titleColor, alpha,
    });
    this._renderBack(alpha);
  }

  /** The highest chapter the player could tap right now — used to open the map pre-scrolled to it. */
  _frontierChapter() {
    let chapter = 1;
    while (chapter < Config.mission.chapterCount && isChapterUnlocked(chapter + 1)) chapter++;
    return chapter;
  }

  /** Content-space zigzag layout: y advances per chapter, x alternates left/right. Unaffected by scroll. */
  _nodeCenter(chapter) {
    const cfg = Config.missionSelect;
    const { width: vW } = Config.virtual;
    const side = chapter % 2 === 1 ? -1 : 1; // odd chapters left, even chapters right
    return {
      x: vW / 2 + side * cfg.nodeXOffset,
      y: cfg.nodeStartY + (chapter - 1) * cfg.nodeSpacingY,
    };
  }

  /** Screen-space node center — content position minus the live scroll offset. */
  _screenNodeCenter(chapter) {
    const { x, y } = this._nodeCenter(chapter);
    return { x, y: y - this._scrollY };
  }

  _maxScrollY() {
    const cfg = Config.missionSelect;
    const { height: vH } = Config.virtual;
    const lastY = this._nodeCenter(Config.mission.chapterCount).y;
    return Math.max(0, lastY - (vH - cfg.scrollBottomPadding));
  }

  _clampScrollY(value) {
    return Math.min(Math.max(value, 0), this._maxScrollY());
  }

  /** This chapter's finale boss — every chapter ends on one, see Config.mission's doc. */
  _bossInfoFor(chapter) {
    const schedule = Config.bossSchedule.mission;
    const key = schedule.roster[(chapter - 1) % schedule.roster.length];
    return { key, cfg: Config.boss[key] };
  }

  _isInsideNode(x, y, chapter) {
    const cfg = Config.missionSelect;
    const { x: nx, y: ny } = this._screenNodeCenter(chapter);
    const radius = cfg.nodeHitRadius + cfg.bossRadiusBonus; // every chapter node carries the boss-finale treatment now
    const dx = x - nx, dy = y - ny;
    return dx * dx + dy * dy <= radius * radius;
  }

  /**
   * Hit-tests against `hitRadius` (bigger than the drawn `radius`) rather
   * than the visible circle itself — same mobile accessibility reasoning as
   * SettingsPanel.isInsideButton's own doc.
   */
  _isInsideBack(x, y) {
    const { x: bx, y: by, hitRadius } = Config.missionSelect.backButton;
    const dx = x - bx, dy = y - by;
    return dx * dx + dy * dy <= hitRadius * hitRadius;
  }

  /**
   * Same circular strokeCircle + glyph chrome as every other dismiss/toggle
   * button in the game (see Config.missionSelect.backButton's own doc) —
   * a left-pointing chevron instead of the old plain "◀ BACK" text link.
   */
  _renderBack(alpha) {
    const cfg = Config.missionSelect.backButton;
    this.renderer.strokeCircle(cfg.x, cfg.y, cfg.radius, {
      color: cfg.color, lineWidth: cfg.lineWidth, glowBlur: cfg.glowBlur, alpha,
    });
    this.renderer.strokePaths([chevronLeftPath(cfg.x, cfg.y, cfg.iconSize)], {
      color: cfg.color, lineWidth: cfg.lineWidth, glowBlur: cfg.glowBlur, alpha, lineCap: 'round',
    });
  }

  /** Connector line between consecutive nodes — drawn first so each node's fill covers its endpoints. */
  _renderPath(alpha) {
    const cfg = Config.missionSelect;
    for (let chapter = 1; chapter < Config.mission.chapterCount; chapter++) {
      const from = this._screenNodeCenter(chapter);
      const to = this._screenNodeCenter(chapter + 1);
      const traveled = isChapterCompleted(chapter);
      this.renderer.strokePaths([
        { points: [[from.x, from.y], [to.x, to.y]], closed: false },
      ], {
        color: traveled ? cfg.unlockedColor : cfg.lockedColor,
        lineWidth: cfg.pathLineWidth,
        glowBlur: traveled ? cfg.pathGlowBlur : 0,
        lineDash: traveled ? undefined : cfg.pathLockedDash,
        alpha,
      });
    }
  }

  _renderNode(chapter, alpha) {
    const cfg = Config.missionSelect;
    const { x: nx, y: ny } = this._screenNodeCenter(chapter);
    const boss = this._bossInfoFor(chapter);

    const unlocked = isChapterUnlocked(chapter);
    const completed = isChapterCompleted(chapter);
    const color = !unlocked ? cfg.lockedColor : completed ? cfg.completedColor : cfg.unlockedColor;
    const radius = cfg.nodeRadius + cfg.bossRadiusBonus; // every chapter node carries the boss-finale treatment now

    // Skip nodes scrolled up behind the fixed title/back chrome entirely,
    // rather than drawing them half-obscured underneath it (there's no
    // canvas clipping in this scene — see Config.missionSelect's doc).
    if (ny + radius < cfg.mapClipTopY) return;

    this.renderer.fillEllipse(0, 0, radius, radius, {
      x: nx, y: ny, fillColor: Config.colors.void, alpha,
    });
    this.renderer.strokeCircle(nx, ny, radius, {
      color, lineWidth: cfg.nodeLineWidth, glowBlur: cfg.nodeGlowBlur, alpha,
    });

    const bossColor = dangerColor(cfg.bossColor);
    this.renderer.strokePaths([diamondPath(0, 0, radius * cfg.bossRingScale)], {
      x: nx, y: ny,
      color: unlocked ? bossColor : color,
      lineWidth: cfg.bossRingLineWidth,
      glowBlur: unlocked ? cfg.bossRingGlowBlur : 0,
      alpha,
    });

    this.renderer.drawText(`${chapter}`, nx, ny, {
      font: cfg.nodeNumberFont, color, alpha,
    });

    const labelY = ny + radius + cfg.labelGap;
    const bossY = labelY + cfg.statusGap;
    const nameText = Config.mission.chapterNames[chapter - 1].toUpperCase();
    const nameWidth = this.renderer.measureText(nameText, cfg.nameFont).width;
    const nameScale = Math.min(1, cfg.labelMaxWidth / nameWidth);

    // Boss name + status folded into one line (rather than a separate status
    // line below it) so every node's label stays two lines tall regardless
    // of state — see Config.missionSelect's doc for why that budget matters
    // at this node spacing. Status kept to one word (not "TAP TO ...") since
    // the combined line already competes with the boss name for
    // cfg.labelMaxWidth — see that field's own doc.
    const statusSuffix = !unlocked ? 'LOCKED' : completed ? 'REPLAY' : 'START';
    const bossText = `BOSS: ${boss.cfg.name} — ${statusSuffix}`;
    const bossWidth = this.renderer.measureText(bossText, cfg.bossLabelFont).width;
    const bossScale = Math.min(1, cfg.labelMaxWidth / bossWidth);

    // Backdrop plate first — see Config.missionSelect.labelPlatePadX's doc for
    // why the label needs one (the zigzag connector paths cut diagonally
    // straight through this exact spot for half the nodes on the map).
    const plateHalfWidth = Math.max(nameWidth * nameScale, bossWidth * bossScale) / 2 + cfg.labelPlatePadX;
    this.renderer.fillStrokePaths([{
      points: [
        [nx - plateHalfWidth, labelY - cfg.labelPlateTopPad],
        [nx + plateHalfWidth, labelY - cfg.labelPlateTopPad],
        [nx + plateHalfWidth, bossY + cfg.labelPlateBottomPad],
        [nx - plateHalfWidth, bossY + cfg.labelPlateBottomPad],
      ],
      closed: true,
    }], {
      fillColor: Config.colors.void, strokeColor: Config.colors.void, lineWidth: 1,
      alpha: alpha * cfg.labelPlateAlpha,
    });

    this.renderer.drawText(nameText, nx, labelY, {
      font: cfg.nameFont, color, alpha, scale: nameScale,
    });
    this.renderer.drawText(bossText, nx, bossY, {
      font: cfg.bossLabelFont,
      color: unlocked ? bossColor : color,
      alpha: alpha * 0.9,
      scale: bossScale,
    });
  }
}
