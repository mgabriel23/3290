/**
 * MissionProgress.js
 * Persisted unlock/completion state for Mission Mode's CHAPTERS (see
 * Config.mission, MissionSelectScene.js, GameplayScene's mission-mode
 * handling). Chapter 1 is always unlocked; chapter N (N > 1) unlocks the
 * instant chapter N-1 is marked completed — completing a chapter means
 * clearing its finale boss level, the last of its `levelsPerChapter`
 * levels (Game.js's `_startMissionChapter`/`onMissionComplete`), not any
 * individual level within it. Backed by Storage.js's loadBool/saveBool,
 * same `spaceShooter.` prefix every other persisted value (best score,
 * gold, Shop's owned parts) already uses.
 *
 * Storage keys are namespaced `mission.chapter.N` (distinct from this
 * file's earlier per-level `mission.N` keys, back when Mission Mode had no
 * chapters) — deliberately not migrated, so any leftover old keys just sit
 * unused rather than being reinterpreted as chapter progress.
 */
import { loadBool, saveBool } from './Storage.js';

/** @param {number} chapter 1-based @returns {boolean} */
export function isChapterCompleted(chapter) {
  return loadBool(`mission.chapter.${chapter}.completed`, false);
}

/** @param {number} chapter 1-based @returns {boolean} */
export function isChapterUnlocked(chapter) {
  return chapter <= 1 || isChapterCompleted(chapter - 1);
}

/** @param {number} chapter 1-based */
export function completeChapter(chapter) {
  saveBool(`mission.chapter.${chapter}.completed`, true);
}
