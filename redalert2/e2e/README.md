---
created: 2026-09-03 19:57:20 (+04:00), Thursday
updated: 2026-09-04 02:55:09 (+04:00), Friday
---
# Live scenarios

Re-runnable reproductions of behaviour that only the running game shows. Each
one boots a skirmish in a real Chromium, sets the situation up through
`window.__ra2debug`, samples the simulation over time and asserts the numbers a
task doc cites. They are regression checks and demonstrations at the same time.

A unit test still comes first wherever the logic is testable without a browser
(`bun test`); a scenario covers what only the running game shows — a renderer
reacting to the sim, an fx handler firing, an animation slot stopping.

**Every live check ships as a scenario.** A probe written in a session
scratchpad proves the fix once and evaporates with the session; the repo rule
(`CLAUDE.md`, Verify gate) is that a behaviour verified by driving the game
lands here as one file, and the task doc's `### Verified (agent)` names the
scenario and the command.

## Prerequisites

- A dev server serving the game, started separately (the runner never starts
  one — the server is usually shared with a live session). From `redalert2/`,
  detached, with stdout to a file:

  ```
  RA2_HTTP=1 RA2_GAMERES_DIR="<repo>/gameres-export" bun --bun vite --port 4060
  ```

  Port 4000 is the operator's. Pick your own and pass it as `E2E_PORT`.
- `bun install` in this `redalert2/` (Playwright is a devDependency) and the
  Chromium browser Playwright downloads.
- The first run of a fresh profile loads `?shell=1`, which seeds the browser's
  OPFS from `gameres-export/` — about a minute. The persistent profile under
  `e2e/.profiles/<scenario>` keeps the seed, so later runs start in seconds.

## Running

```
bun run e2e --list                  # names and one-line descriptions
bun run e2e terror-drone-sparks     # one scenario
bun run e2e                         # all of them, one browser at a time
```

Exit code is 0 only if every selected scenario passed. A scenario stops at its
first failed expectation and prints the numbers that decided it.

## Environment

| variable | default | meaning |
|---|---|---|
| `E2E_PORT` | `4060` | port the dev server answers on |
| `E2E_HOST` | `localhost` | host the dev server answers on |
| `E2E_DSF` | OS setting | `--force-device-scale-factor` |
| `E2E_WINDOW` | `1366,768` | browser window size |
| `E2E_HEADLESS` | off | run headless (falls back to SwiftShader — do not use for renderer questions) |
| `E2E_SAMPLE_MS` | `1000` | the reporting period a scenario samples at |
| `E2E_GAME_SPEED` | `6` | game speed every scenario runs at (the speed network games use; the skirmish lobby's own default is 5) |
| `E2E_BOOT_TIMEOUT_MS` | `300000` | how long a cold boot may take before the scenario fails |
| `E2E_CLOSE_TIMEOUT_MS` | `30000` | how long a browser gets to exit before it is killed over CDP |
| `E2E_SETTLE_BETWEEN_MS` | `5000` | pause between scenarios so a closing browser does not collide with the next launch |
| `E2E_VIDEO` | off | `1` records each scenario's browser to `e2e/out/<scenario>-<timestamp>.webm` |
| `E2E_OUT_DIR` | `e2e/out` | where recordings land |
| `E2E_PROFILES_DIR` | `e2e/.profiles` | where persistent browser profiles live |
| `E2E_GAMERES_DIR` | `<repo>/gameres-export` | only used to print the dev-server command |

A few scenarios read a knob of their own, named in their header comment
(`E2E_POLL_MS`, `E2E_POLLS`, `E2E_MAXIMIZE`, `E2E_SETTLE_MS`).

Headed with `--use-angle=d3d11` is the default on purpose: headless Chromium
renders through SwiftShader and answers renderer questions differently from the
machine the game is played on. `page.screenshot` captures the WebGL canvas
black here, so scenarios read the scene graph and the sim rather than pixels.

`E2E_VIDEO=1` still gets you a watchable recording: Playwright's `recordVideo`
goes through Chromium's screencast, which is a different path from
`page.screenshot` and does capture the WebGL canvas (verified on this machine --
the frames show the terrain, units and HUD). The screencast drops idle frames,
so a two-minute scenario becomes about forty seconds of video; it is a record of
what happened, not a wall-clock-paced one.

## Speed

Every scenario runs at game speed 6 -- the speed network games use. The skirmish
lobby's own default is 5, and `__ra2debug.skirmishLobby.gameOpts` is a clone
(`PregameController.getSnapshot`), so the lobby cannot be told otherwise before
`startGame()`. `toSkirmish` therefore sets `game.desiredSpeed` right after the
game starts -- `SoloPlayTurnManager` copies that into `game.speed` at the top of
every turn -- and reads the result back, which the runner prints per scenario:

```
  skirmish running at speed 6 (lobby 5, x4 = 60 ticks/s)
```

A run at the wrong speed is visible in that line and in the run header.

## Adding a scenario

Create `scenarios/<name>.mjs` exporting:

```js
export const description = 'one line, shown by --list';
export const boot = 'skirmish';        // optional, see below
export const shell = false;            // optional: boot on the plain URL
export const consoleFilter = /drain/;  // optional: page console lines to echo

export async function run({ page, context, config, expect, table, section, log, sample, launch }) {
    // set the situation up through window.__ra2debug
    // sample it over time
    // table(...) what you sampled, then expect(...) the facts
}
```

The runner launches the browser, walks it to a running skirmish and closes
everything afterwards; the scenario only describes the experiment.

`boot` picks how far the runner walks it:

| value | what the runner does |
|---|---|
| `'skirmish'` (default) | menu, then a started skirmish |
| `'menu'` | the main menu only — the scenario calls `toSkirmish` itself when something has to happen first (a window-state change, say) |
| `'none'` | a browser on a blank page |
| `'self'` | launches nothing. The scenario gets `launch` and opens every browser itself, for the launch parameters the runner fixes — page zoom lives in the profile and is read at launch |

`shell` picks the URL the menu is reached on. The default (`true`) is `?shell=1`,
which is what seeds `gameres-export/` into OPFS. It also makes `isNativeShell()`
true, and `FullScreen.isFullScreen()` then answers true UNCONDITIONALLY — so a
scenario that asks anything about the window sets `shell = false` and gets a
second load of the plain URL on the already-seeded profile.

- `lib/browser.mjs` — launch (with per-launch `window` / `dsf`), `toMenu`,
  `toSkirmish`, synthetic `click`.
- `lib/game.mjs` — wrappers over `__ra2debug.helpers` and `actionsApi`, spawn
  helpers (`spawnOnTile` for either house, `spawnAdjacentPair`, `spawnCast` +
  `castAttack` / `castStop` for a named cast kept in the page), the
  `sample(page, probe, { every, times, until, arg })` loop, and the engine enums
  re-exported from `src/` so a renumbering cannot desync a scenario.
- `lib/layout.mjs` — what the page rather than the sim answers: `layoutState`,
  `setUiScale`, `ctrlWheel`, `parkCamera`, and the two capabilities Chromium
  grants only to a trusted gesture (`withUserGesture`, and `lockPointer` /
  `enterDocumentFullscreen` built on it).
- `lib/magnetron.mjs`, `lib/targeting.mjs` — the state probe and the in-page api
  their subsystem's scenarios share.
- `lib/report.mjs` — `expect` (fails fast, prints the deciding numbers),
  `expectClose`, `expectEqual`, `table`, `section`, `log`.
- `lib/config.mjs` — everything the environment can change.

Rules of thumb:

- Assert observable numbers, not shapes. `expect` takes a detail object; put
  the series that decided the verdict in it, so a failure is readable without
  re-running.
- Watch it fail. Break the mechanism on purpose, confirm the scenario goes red
  with a legible line, then restore.
- Sample faster than the effect you are looking for. A spark burst lives under
  a second of wall time; `terror-drone-sparks` polls five times per reported
  second and counts bursts by mesh identity, because a once-a-second snapshot
  misses about a third of them at random.
- Clean up after yourself inside the game: despawn what would keep acting (a
  Floating Disc left on the map re-acquires its target).
