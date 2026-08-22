/**
 * AudioSettings.js
 * A single module-level mute flag shared by every audio-playing system in
 * the game — every `AudioPool` instance (Bullets, WaveManager, Prologue/
 * TutorialScene blips) and the persistent background music `Audio` element
 * in Game.js. Centralized here rather than threaded through constructors
 * because the audio sources are scattered across many otherwise-unrelated
 * classes; each just imports this module and reads/subscribes independently.
 * Persisted via Storage.js so the preference survives a reload.
 *
 * Also owns two separate volume levels (0–1 each, independent of `muted`
 * and of each other) — the SettingsPanel's MUSIC and SFX sliders. Split
 * into two (rather than one shared `volume`, the original shape) so a
 * player can duck one without the other — e.g. music down for a podcast
 * playing alongside, gunfire SFX left at full punch. `musicVolume` is read
 * by `Game._updateAudioFades` (the persistent background/prologue theme
 * elements); `sfxVolume` by every `AudioPool.play()` call (every one-shot
 * sound effect in the game). Kept in this same module rather than
 * core/Settings.js since both are "how loud is the game," not the newer
 * accessibility/control settings.
 */
import { loadBool, saveBool, loadNumber, saveNumber } from './Storage.js';

let muted = loadBool('muted', false);
// Clamped the same way setMusicVolume/setSfxVolume clamp on write — see
// Settings.js's analogous sensitivity clamp for why the initial load needs
// its own guard. `sfxVolume` falls back to the legacy shared `volume` key
// on first read after this split so an existing player's prior single
// volume preference still applies to SFX (the more noticeable of the two)
// instead of silently resetting to full.
let musicVolume = Math.max(0, Math.min(1, loadNumber('musicVolume', loadNumber('volume', 1))));
let sfxVolume   = Math.max(0, Math.min(1, loadNumber('sfxVolume', loadNumber('volume', 1))));
const listeners = new Set();

export function isMuted() {
  return muted;
}

/**
 * @param {boolean} value
 */
function setMuted(value) {
  muted = value;
  saveBool('muted', muted);
  for (const listener of listeners) listener(muted);
}

export function toggleMuted() {
  setMuted(!muted);
  return muted;
}

/**
 * Notified with the new muted state on every change — e.g. Game.js uses
 * this to live-update the already-playing background music element's
 * `.muted` property, since that Audio instance isn't routed through
 * AudioPool (which checks `isMuted()` per-play instead).
 * @param {(muted: boolean) => void} listener
 * @returns {() => void} unsubscribe
 */
export function onMutedChange(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** @returns {number} 0–1 */
export function getMusicVolume() {
  return musicVolume;
}

/**
 * No change-notification here (unlike `setMuted`) — `Game._updateAudioFades`
 * already reads `getMusicVolume()` fresh every frame rather than caching it,
 * so there's nothing to push a value into.
 * @param {number} value 0–1, clamped
 */
export function setMusicVolume(value) {
  musicVolume = Math.max(0, Math.min(1, value));
  saveNumber('musicVolume', musicVolume);
}

/** @returns {number} 0–1 */
export function getSfxVolume() {
  return sfxVolume;
}

/**
 * No change-notification here (unlike `setMuted`) — `AudioPool.play`
 * already reads `getSfxVolume()` fresh on every play rather than caching
 * it, so there's nothing to push a value into.
 * @param {number} value 0–1, clamped
 */
export function setSfxVolume(value) {
  sfxVolume = Math.max(0, Math.min(1, value));
  saveNumber('sfxVolume', sfxVolume);
}
