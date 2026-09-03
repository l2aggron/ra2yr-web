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
| `E2E_BOOT_TIMEOUT_MS` | `600000` | how long a cold boot may take |
| `E2E_PROFILES_DIR` | `e2e/.profiles` | where persistent browser profiles live |
| `E2E_GAMERES_DIR` | `<repo>/gameres-export` | only used to print the dev-server command |

Headed with `--use-angle=d3d11` is the default on purpose: headless Chromium
renders through SwiftShader and answers renderer questions differently from the
machine the game is played on. `page.screenshot` captures the WebGL canvas
black here, so scenarios read the scene graph and the sim rather than pixels.

## Adding a scenario

Create `scenarios/<name>.mjs` exporting:

```js
export const description = 'one line, shown by --list';
export const boot = 'skirmish';        // optional: 'skirmish' (default) | 'menu' | 'none'
export const consoleFilter = /drain/;  // optional: page console lines to echo

export async function run({ page, context, config, expect, table, section, log, sample }) {
    // set the situation up through window.__ra2debug
    // sample it over time
    // table(...) what you sampled, then expect(...) the facts
}
```

The runner launches the browser, walks it to a running skirmish and closes
everything afterwards; the scenario only describes the experiment.

- `lib/browser.mjs` — launch, `toMenu`, `toSkirmish`, synthetic `click`.
- `lib/game.mjs` — wrappers over `__ra2debug.helpers` and `actionsApi`, spawn
  helpers, the `sample(page, probe, { every, times, until, arg })` loop, and the
  engine enums re-exported from `src/` so a renumbering cannot desync a
  scenario.
- `lib/report.mjs` — `expect` (fails fast, prints the deciding numbers),
  `table`, `section`, `log`.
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
