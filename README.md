<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/hero-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/hero-light.svg">
  <img alt="Space Shooter — Last Defense Protocol. A mobile-first 2D space shooter built with vanilla JavaScript and the HTML5 Canvas API — no frameworks, no build step. Mission Mode: 50 levels, 10 chapters, 10 bosses. Survival Mode: endless, ramping difficulty." src="assets/hero-light.svg" width="880">
</picture>

<p>
<a href="https://3290.itsmebryle.com/">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/btn-live-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="assets/btn-live-light.svg">
    <img alt="Play Now" src="assets/btn-live-light.svg">
  </picture>
</a>
</p>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/privacy-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/privacy-light.svg">
  <img alt="No sign-up, no login, no server — all progress and gold autosave to your browser's localStorage." src="assets/privacy-light.svg" width="880">
  <br/>
</picture>

## Status

A complete game: an opening cinematic (`PrologueScene`) → a tutorial overlay (`TutorialScene`) → a title/mode-select card, from which a player picks **Mission Mode** (a 50-level, 10-chapter campaign, each chapter ending in one of 10 unique bosses) or **Survival Mode** (an endless loop through the same 50-level content, reading harder every pass as health/damage scaling keeps climbing). Along the way: a persistent gold economy and Shop for ship upgrades, an Enemy Codex reference, an Achievements panel, daily rewards, and a Settings panel.

## Tech Stack

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="assets/stack-dark.svg">
  <source media="(prefers-color-scheme: light)" srcset="assets/stack-light.svg">
  <img alt="Core: Vanilla JavaScript (ES6+), HTML5 Canvas 2D, No build step; Style: CSS — Cascade Layers; Runtime: Static files, XAMPP or any HTTP server" src="assets/stack-light.svg" width="880">
</picture>

No frameworks, no bundler, no build step — the repository is the deployable artifact.
