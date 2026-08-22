# Space Shooter

A mobile-first 2D space shooter built with vanilla JavaScript and the HTML5 Canvas API — no frameworks, no build step.

## Status

A complete game: an opening cinematic (`PrologueScene`) → a tutorial overlay (`TutorialScene`) → a title/mode-select card, from which a player picks **Mission Mode** (a 50-level, 10-chapter campaign, each chapter ending in one of 10 unique bosses) or **Survival Mode** (an endless loop through the same 50-level content, reading harder every pass as health/damage scaling keeps climbing). Along the way: a persistent gold economy and Shop for ship upgrades, an Enemy Codex reference, an Achievements panel, daily rewards, and a Settings panel.

`IntroScene` (a "swipe up to continue" prompt) is the live entry point for a first-time player; a returning player skips straight to the title card. See [CLAUDE.md](CLAUDE.md) for the full breakdown of the scene flow, the enemy/boss roster, and every architectural convention this codebase follows — that file is the maintained source of truth for how the game is put together; this README is deliberately just a quick-start pointer to it, so there's one place describing the architecture, not two that can drift out of sync.

## Tech stack

- Vanilla JavaScript (native ES modules, no bundler/transpiler)
- HTML5 Canvas 2D for rendering
- Plain CSS, organized in cascade layers (reset → layout → components)
- Served as static files (this repo lives under XAMPP's `htdocs/`)

## Running locally

This project uses native ES modules (`<script type="module">`), which browsers block from `file://` URLs — it must be served over HTTP:

- **XAMPP** (this repo already lives in `htdocs/`): start Apache and open `http://localhost/space-shooter/`
- **Or** any static file server, e.g. `npx serve .` from the project root

There is no build step and no test suite — verify changes by loading the page in a browser.

## Further reading

- [CLAUDE.md](CLAUDE.md) — architecture, conventions, and the current enemy/boss roster
- [docs/enemies.md](docs/enemies.md) — a fuller written reference for each enemy type, the source the in-game Enemy Codex is condensed from
- `preview.html` — a standalone design sandbox for sketching new enemy/boss hulls before wiring them into real entity classes; **not** part of the game and not reachable from `index.html`
