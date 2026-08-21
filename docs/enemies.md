# Enemy dictionary

Quick reference for every enemy type currently in the game — what it looks like, how it behaves, and where it lives in code. `type` is the string used both as the `Config.enemy[type]` key and as the `type` value in `Config.waves.levels` level definitions (`js/core/Config.js`). `#N` is the build order from commit history, for recall ("that was enemy #6, the one that dives").

## Scout / Rocketeer family — `js/entities/Enemy.js`

Same hull silhouette (a 10-point wireframe fighter), entrance glide → park → aim → fire cycle. Nose always points *away* from the player.

| # | Name | `type` | Color | Base HP (+/level) | Behavior |
|---|------|--------|-------|-------------------|----------|
| 1 | **Scout** | `scout` | Magenta `#ff3ec9` | 3 (+1) | Parks, then fires a 3-round burst of aimed bullets (each round re-aimed at the player's current position) on a 2.7s reload. |
| 2 | **Rocketeer** | `rocketeer` | Amber `#FFB020` | 2 (+1) | Slower reload (3.8s) but fires a homing rocket that tracks and detonates on proximity — harder to dodge than Scout's straight bullets. |
| 3 | **Spitter** | `spitter` | Toxic green `#39FF6A` | 3 (+1) | Same hull as Scout. Fires one unguided round glob per 3.0s reload cycle (aimed once at launch, no burst) that grows in flight and, 0.85s later, bursts into 3 shrapnel bullets fanned across ~52° around its own heading. |
| 14 | **Replicator** | `replicator` | Turquoise-cyan `#1FE5C9` | 9 (+1.65) | Same hull and combat tuning as Scout (identical burst/reload/lead-aim), just tankier — 3× Scout's base HP. Left alive for 3.5s since spawning (or since its last split), it strobes/shakes through a 0.6s telegraph, then splits: the original is consumed (no kill reward) and two fresh Replicators appear beside where it was, each with full health and its own fresh 3.5s timer — so an ignored one keeps dividing. `Config.enemy.replicator.duplicate.maxAlive` caps concurrent Replicators; a split past that cap just fizzles instead of spawning. |

## Sniper — `js/entities/SniperEnemy.js`

| # | Name | `type` | Color | Base HP (+/level) | Behavior |
|---|------|--------|-------|-------------------|----------|
| 4 | **Sniper** | `sniper` | Electric violet `#BF5FFF` | 8 (+2) | Same hull as Scout. Charges (1.0s, nose orb grows) → locks onto the player's CURRENT position (white "!" telegraph, 0.7s) → fires a real bullet that crawls at 35vp/s for 0.35s, then rockets up to 900vp/s over 0.25s → recovers (0.6s) and repeats. Tanky — rewards reading the warning AND the bullet's slow start rather than tanking hits. |

## Drifter family — `js/entities/DrifterEnemy.js`

One shared alien tentacle-creature body (bell-shaped head, 4 trailing tentacles, pulsing eyes), spawned in conga-line formations that all share one precomputed path. Each clone independently lashes a slow tracking projectile at the player on its own timer. Never rests or tracks the player positionally — just flies its path and exits. Exception: Diver and Weaver (the two variants whose paths dive low enough to reach it) deal `barrierDamage` to the barrier and are destroyed on contact if not killed first — a one-shot impact, unlike Bouncer's repeated bounces.

| # | Name | Path variant | `type` | Color | Base HP (+/level) | Formation | Behavior |
|---|------|:---:|--------|-------|-------------------|:---:|----------|
| 5 | **Drifter** | 1 | `drifter` | Amber `#FFB020` | 3 (+1) | 8 | Diagonal entry from a top corner → one full loop-the-loop → continues diagonally off the far bottom corner. |
| 6 | **Sweeper** | 2 | `sweeper` | Magenta `#ff3ec9` | 3 (+1) | 15 | Straight horizontal row sweeps, stepping down and reversing direction at each screen edge. |
| 7 | **Diver** | 3 | `diver` | Neon green `#39ff14` | 3 (+1) | 5 | V-shaped wedge that drops straight down, accelerating (kinematic fall), always facing the player. Damages the barrier (10) and is destroyed on impact if it reaches it. |
| 8 | **Weaver** | 4 | `weaver` | Electric violet `#BF5FFF` | 3 (+1) | 6 | Descends straight down the screen while swaying side-to-side in a sine wave. Damages the barrier (10) and is destroyed on impact if it reaches it. |

## Bouncer family — `js/entities/BouncerEnemy.js`

Wireframe-only hexagon (no fill), drops from the top and bounces indefinitely off walls/top/barrier under constant gravity — never exits on its own, only destruction removes it. Each barrier bounce damages the barrier. Remaining health is drawn as a number at its center.

| # | Name | `type` | Color | Radius | Base HP (+/level) | Behavior |
|---|------|--------|-------|:---:|-------------------|----------|
| 9 | **Bouncer** | `bouncer` | Amber `#FFB020` | 20vp | 4 (+1.2) | The baseline — bounces forever, no special ability. |
| 10 | **Splitter** | `splitter` | Amber (same) | 40vp (~2×) | 14 (~3.5×, +1.8/level) | Larger and tankier; on death breaks into 3 small `fragment` clones that kick outward. |
| 11 | **Shielded** | `shielded` | Amber core + ice-blue `#6FE0FF` shield ring | 32vp shield / 20vp core | 4 (+1.8) core | An outer shield ring (spins with the core) absorbs 2 hits — and sets the bounce/collision radius while up — before the core takes damage like a normal Bouncer. |
| 16 | **Amplifier** | `amplifier` | Electric violet `#BF5FFF` (matches Sniper, not the family's amber) | 24vp | 40 (+4.5/level) | The family's tankiest member and hardest barrier-hitter (`barrierDamage` 12 vs the base 5). Every 3s it pulses ONE random buff — heal, fire rate, damage, or speed (never all four at once) — onto every other Scout/Rocketeer/Sniper/Drifter/Bouncer-family enemy on screen, for 4.5s (refreshed, not stacked, by a repeat). Never buffs itself. Debuts at level 20, alongside the Snake boss fight. |
| — | *Fragment* | `'fragment'` (runtime-only, not a level `type`) | Amber | 12vp | 1 | Spawned only by a Splitter's death — not directly placeable in a level's enemy list. |

## Tetra — `js/entities/TetraEnemy.js`

A small, placeable-in-any-wave original design sharing Boss #5 "Tetra"'s (`js/entities/TetraBoss.js`) name, electric-blue color, and seed→fragment scatter attack — but not its square silhouette (a round hull with 4 cannons mounted evenly around it instead) or its bounce/laser state machine (its own simple move/fire loop instead). Continuously spins in every state. Loops forever between two states: `'moving'` (eases to a freshly-rolled random point, `moveDuration` seconds) and `'firing'` (the instant it arrives, fires ONE simultaneous volley — one seed from each of the 4 cannons, launched along that cannon's own current outward direction, the same "N shots evenly spaced around the current rotation" pattern the boss's own `_fireDirection` uses, NOT aimed at the player — then holds `recoverDuration` before relocating). Each seed bursts into a ring of `fragment.count` shrapnel `seed.scatterDelay` seconds after launch, via its own `TetraEnemySeedBullets.js`/`TetraEnemyBullets.js` pools (separate from the boss's own, same tuning shape at this type's own weaker numbers). No barrier interaction and no contact damage — the only threat is the seed/fragment volley.

| # | Name | `type` | Color | Base HP (+/level) | Behavior |
|---|------|--------|-------|-------------------|----------|
| 12 | **Tetra** | `tetra` | Electric blue `#3DA5FF` | 10 (+4.46) | Glides to a random point, stops, fires a 4-direction seed volley (one per cannon) that each burst into shrapnel, then glides to a new random point and repeats — spinning continuously throughout. |

## Reflector — `js/entities/ReflectorEnemy.js`

A spiked mirror-mine — a small faceted "cut gem" core (a low-poly decagon, filled+stroked+glowing) ringed by 8 sharp radiating spikes in the game's danger-red, batched into one extra fillStrokePaths call — read as dangerous at a glance, unlike the plain smooth orb (and, before that, the eye-like diamond hull) earlier revisions used. The only enemy in the roster that genuinely **cannot be killed**. Spawns at a random x above the top edge and drifts straight down slowly, spinning steadily (the spikes make the spin actually read), never tracking or firing — removed once it sinks past the bottom edge, same "ignore it and it's gone" contract as Drifter. `hit()` always reports "not fatal"; every hit instead calls its own `tryReflect()` (throttled by a per-instance cooldown) to decide whether that hit reflects damage back at the player — a bullet, missile, or skill-bomb detonation alike. Because it can never be destroyed, it has no kill reward and PlayerMissiles' homing search skips it outright. Its slow fall speed, not the reflect damage itself, is the real difficulty lever: the longer it lingers, the longer the player has to keep dodging sideways out of their own auto-fire's column instead of it flashing past in an instant. Like the Drifter family's own formations, it gets a pre-spawn telegraph too — a pulsing corner-bracket reticle (`WaveManager._buildReflectorWarning`/`_renderReflectorWarning`) marks exactly where it's about to enter, in its own danger-red, before it actually appears. Debuts at level 17.

| # | Name | `type` | Color | HP | Behavior |
|---|------|--------|-------|:---:|----------|
| 15 | **Reflector** | `reflector` | Ice-mirror core `#F2FBFF` + danger-red spikes `#ff3b3b` | Unkillable | Drifts straight down slowly, spinning, from a random x; never fires. Reflects `reflectDamage` (8 at level 1, scales with `Config.enemy.damageGrowthPerLevel`) each time `tryReflect()` succeeds, throttled to at most once every `reflectCooldown` (0.5s). |

## Meteor — `js/entities/MeteorEnemy.js`

Structurally different from every type above: it's never placed in `Config.waves.levels`/`Config.missionWaves.levels` at all. WaveManager spawns it on its own independent ambient timer (`_spawnMeteor`/`_rollMeteorSpawnInterval`, ticking alongside — not instead of — the level's own scheduled roster), so it's the same "every level, occasionally, at a random x" hazard everywhere rather than a scripted beat on specific levels. Visually the odd one out: every combatant in the roster is a filled hull in its own faction color, but Meteor is environmental debris, not a combatant — a wireframe-only (no fill), plain near-white rock with rough, angular, randomly-jittered edges (both radius and angle, so it reads as a chunky rock rather than a jittered circle; no two identical), the same "outline + neon glow, no fills" vector-HUD language the player ship and Bouncer's own hexagon already use. Falls straight down — no lateral drift — at a fast, constant speed from the instant it appears (no ramp-up, unlike Diver). Deals one heavy one-shot hit to the barrier and is destroyed on contact, same contract as Diver/Weaver, and deals no damage to the player directly — it's purely a shield hazard. The tankiest thing a level-1 player can meet (see its own Config doc for the EffortScore math), so actually killing one before it lands is a real commitment.

| # | Name | `type` | Color | Base HP (+/level) | Behavior |
|---|------|--------|-------|-------------------|----------|
| 17 | **Meteor** | `meteor` | Wireframe near-white `#F2F6FF` (no fill) | 14 (+3.63) | Falls straight down from a random x, fast and constant, on its own ambient per-level timer. Deals `barrierDamage` (30) to the barrier in one shot and is destroyed on contact if not killed first. |

## Shared combat plumbing

Hit-flash, death-flash-then-remove, entry-glide, and engine-flame/core rendering are shared across Scout/Rocketeer/Spitter/Replicator/Sniper/Drifter (and partially Bouncer/Tetra/Reflector/Meteor) via `js/entities/EnemyCombat.js` rather than duplicated per file — see that file if you're adding another enemy type and want to reuse the same building blocks. Reflector only opts into `tickDeathState`'s hit-flash decay timing (its own `hit()` never actually sets the dying flag, since it can't be killed — see its own doc); it doesn't use `applyHit`, entry-glide, or engine-flame/core at all. Meteor opts into both `applyHit` and `tickDeathState` (it has real health and a real death) but, like Reflector/Bouncer, has no entry-glide or engine-flame/core — it's individually rendered with its own jagged wireframe hull, not the shared ship silhouette. Tetra also opts into `applyHit`/`tickDeathState`/`setState` (its own 'moving'/'firing' loop) but, like Meteor/Reflector/Bouncer, has no entry-glide or engine-flame/core — its idle center-glow is its own `_renderCore`, not the shared one.

The same file also holds the Amplifier's buff-state helpers (`initBuffState`/`grantBuff`/`tickBuff`/`buffMult`/`applyHeal`) — opted into by Enemy/SniperEnemy/DrifterEnemy/BouncerEnemy (the "standard roster" an Amplifier's pulse can affect; see `WaveManager.BUFF_ELIGIBLE_TYPES`), not by Tetra/Reflector/any boss.
