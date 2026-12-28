---
created: 2026-09-03 19:57:20 (+04:00), Thursday
updated: 2026-09-08 01:33 (+0400)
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

## Scenario editor

A read-and-nudge view of the scenarios in this folder: `bun run e2e:editor`
serves it on `E2E_EDITOR_PORT` (default 4070, 127.0.0.1 only). Left pane the
scenario list, middle the header comment ("why") and the numbered steps, right
the cast drawn on the map -- iso like the game, or a plain grid -- with the
selected step's action on it (an attack arrow, an order arrow, a highlight ring
on the keys a `stop`/`select` names). Each scenario is re-extracted on the
request, so an edit made in an editor shows on a reload.

What can be dragged: a member whose position is a literal offset in the file
(`spawnCast` / `spawnOnTile` rows). The drag snaps to the cell under the
pointer, and **Apply to file** rewrites those numeric literals -- nothing else
in the file is touched, and the next `bun run e2e <name>` runs the new
geometry. A member the file computes in the page (a ring, a tile derived at run
time) is drawn dashed or listed in the "computed at run time" tray and cannot
be dragged: describe the change in the step's note instead, and **Copy prompt**
hands you the notes and the drags as one instruction for an agent to implement.

A cast spread from a local helper (`...cell(-5, 0)`, where
`const cell = (dx, dy) => [dx + LEAN, dy - LEAN]` leans the whole stage by an
amount the page decides) is drawn and dragged in the helper's own frame: the
member is labelled with a trailing `~`, its step says `at cell(-5, 0) — +LEAN at
run time`, the detail pane under the map prints the helper's line, and a drag
rewrites the call's arguments rather than the offsets the run ends up at.

Notes are per step, kept in the browser's `localStorage`; pending drags are
not persisted -- a reload re-extracts the file. The prompt text comes from the
server (`POST /api/scenario/:name/prompt`), so its wording lives in
`e2e/editor/prompt.mjs` alone.

The Slave Miner comes in the grouped/atomic pair the repo rule asks for:

- `slave-miner-economy` — the grouped run. One Yuri base, one boot: the packed
  miner already satisfying PROC, the drive and deploy, the workforce and the
  art it works in (Shovel while digging, Carry while walking loaded), a killed
  slave coming back exactly `SlaveRegenRate` ticks later, the enslaved slave
  ignoring a move order, the ordered relocation with its chosen deploy cell
  taken away mid-drive, the freed slave obeying again, the workforce following,
  and the unordered relocation when the patch runs out.
- `slave-miner-order-lockout-cursor` — the atomic run for the INTERFACE half:
  the same slave selected with a real mouse click answers `SlaveWorkerSelect`
  and never `SlaveFreedSelect`, is offered no Move or attack cursor over ground
  or over an enemy, and takes nothing from either mouse button -- with a free
  unit put through the same hovers and the same click as the positive control.

Both stage the same scene, and both pin the map AND the start position
(`SCENE_MAP` / `SCENE_START_POS` in `lib/slaveMiner.mjs`, written as
`_r_lastMap` and `_r_lastStartPos` before the lobby is built). They boot on
`'menu'`, so the runner's own `map` handling never reaches them and they apply
it themselves -- `E2E_MAP` still wins. The pinning is not cosmetic: the scene
is surveyed outward from the MCV, so an unpinned `RANDOM_START_POS` dropped the
base on different terrain every boot and picked a different patch axis,
different plantable cells and a different building layout, which is what made
the economy run fail on the map rather than on the miner (2026-09-07).

## Environment

| variable | default | meaning |
|---|---|---|
| `E2E_STAGING` | `enforce` | Reject invalid scenario placements. Use `report` to log each violation, allow the spawn and print counts per scenario. A scenario that needs an impossible setup can use `export const staging = { free: 'reason' }` with a specific reason. |
| `E2E_PORT` | `4060` | port the dev server answers on |
| `E2E_HOST` | `localhost` | host the dev server answers on |
| `E2E_DSF` | OS setting | `--force-device-scale-factor` |
| `E2E_WINDOW` | `1366,768` | browser window size |
| `E2E_WINDOW_POS` | `secondary` | where the window opens: the first non-primary screen (so a run does not cover what the operator is watching; the primary when there is only one, said in the log), `primary`, or an explicit `x,y`. On the secondary screen a window larger than its working area is shrunk to fit -- Chromium would let it hang past the edge -- and the run says so; the recording takes the shrunk size |
| `E2E_HEADLESS` | off | run the full Chromium without a window, on the GPU. The laptop launcher sets it: a window opened over ssh is cut to 1044 px wide |
| `E2E_SAMPLE_MS` | `1000` | the reporting period a scenario samples at |
| `E2E_GAME_SPEED` | `6` | game speed every scenario runs at (the speed network games use; the skirmish lobby's own default is 5) |
| `E2E_MAP` | the scenario's `map` export, else the lobby's remembered map | map file name the skirmish boots on, as `MapList.getByName` knows it (`bayopigs.map`; an `.mmx`/`.yro` archive's `.pkt` section name, lowercased, plus `.map`). Set through localStorage `_r_lastMap` (`StorageKey.LastMap`) before the lobby opens; the boot fails if the lobby reports another map. It overrides the map for EVERY scenario in the run, including the ones whose casts are laid out by MCV-relative offsets and tuned to their default map, so it is meant for a single-scenario run |
| `E2E_ZOOM` | `2` | camera zoom the game is framed at from its first frame (the engine's maximum is 2); see **Framing** |
| `E2E_WALL_LIMIT_MIN` | `20` | positive minutes for each scenario's `run`, including self-managed launches. Managed boot has its own deadline. A scenario can override this with `export const wallLimitMinutes = 45`. On expiry the runner reports FAIL with game state when available, closes browsers and continues. |
| `E2E_BOOT_TIMEOUT_MS` | `300000` | how long a cold boot may take before the scenario fails |
| `E2E_CLOSE_TIMEOUT_MS` | `30000` | how long a browser gets to exit before it is killed over CDP |
| `E2E_SETTLE_BETWEEN_MS` | `5000` | pause between scenarios so a closing browser does not collide with the next launch |
| `E2E_VIDEO` | off | `1` records each scenario to `e2e/out/<scenario>-<timestamp>.webm`, cut to the action and cropped to the canvas, with the game's audio as its sound track; `raw` keeps the uncut recording next to it as `-raw.webm` and the recorded audio as `-audio.webm` |
| `E2E_KEEP_GOING` | off | `1` makes a failed `expect` print its `FAIL` line and carry on; the scenario then ends `FAIL` listing every failed label and the run exits 1. One run shows every expectation a deliberate break turns red |
| `E2E_FFMPEG` | `ffmpeg` | the ffmpeg that cuts and crops the recording (Playwright ships one under `ms-playwright/ffmpeg-*/` if PATH has none) |
| `E2E_OUT_DIR` | the **main** checkout's `e2e/out` | where recordings land. The default is resolved through `git rev-parse --git-common-dir`, so a scenario run inside a worktree still writes to the one directory the operator watches — a recording left beside its branch dies with the worktree, and one did. Set it explicitly only when a run genuinely wants its own directory. |
| `E2E_PROFILES_DIR` | `e2e/.profiles` | where persistent browser profiles live. This is what separates CONCURRENT runs -- Chromium locks a profile directory, so a second run against the same one fails its launches with `Extension State/LOCK: Device or resource busy` |
| `E2E_PROFILE` | `shared` | the profile every scenario uses unless it exports its own (`export const profile`). One profile, one copy of the 720 MB OPFS seed: it used to be the scenario's name, which meant 42 copies -- 46.8 GB in 120 393 files, most of them half-seeded |
| `E2E_COUNTRY` | `0` | the player's country, as the INDEX the lobby saves (`_r_lastCountry`). Written during the profile reset, because `PregameController.initOptions` reads it before a lobby exists to resolve a name against and falls back to a RANDOM side without it. `0` resolves to Americans here; `toSkirmish` logs the name it got, so every run states the side it played |
| `E2E_DISABLE_WEBGL` | off | `1` starts Chromium with `--disable-3d-apis`. A page without WebGL fails the boot at once with "Failed to initialize WebGL renderer", and the runner boots the browser up to three more times before it fails the scenario; this knob runs that branch on demand |
| `E2E_SEED_STALL_MS` | `45000` | how long the OPFS seed may copy nothing before the boot fails with "the OPFS seed is stuck". The seed publishes a byte counter that advances chunk by chunk (`window.__ra2seed`), so even the 269 MB `ra2.mix` keeps it moving -- standing still this long is not slowness. See **The OPFS seed** |
| `E2E_MIN_SERVE_MBPS` | `30` | the floor the dev server must clear on `/gameres/` before a sweep starts. Healthy is 250-370 MB/s; a server whose watcher is choking served the same file at 1.67 |
| `E2E_GAMERES_DIR` | `<repo>/gameres-export` | only used to print the dev-server command |

A few scenarios read a knob of their own, named in their header comment
(`E2E_POLL_MS`, `E2E_POLLS`, `E2E_MAXIMIZE`, `E2E_SETTLE_MS`).
`scroll-stripe-pixel-grid` has two:

| variable | meaning |
|---|---|
| `E2E_PX_FORCE_ZOOM` | writes `cameraZoom.zoom` straight past `zoomOnDeviceGrid`, so the ground lattice sits off the device-pixel grid. This is the scenario's RED knob: `E2E_PX_FORCE_ZOOM=1.0 E2E_DSF=1.25` reproduces the defect it exists for -- 671 pixels over 22 rows, 74 in the worst row, against a floor of 3 |
| `E2E_PX_HIDE` | comma-separated scene object names (trimmed) hidden for the pixel readback, overriding the default. Only an **unset** variable takes the default `map_surface_shadow,bridge_deck_shadow`; an explicitly empty value hides nothing, which is how a run asks what those receivers contribute. For diagnosing which layer a mismatch comes from; a green run leaves it unset |

`scroll-stripe-pixel-grid` is also the one scenario that wants running **twice**,
once at the machine's own display scale and once at `E2E_DSF=1.25`: the runner
takes one display scale per process (`config.dsf` is a launch flag), and the
scale decides both the layout AC-1 measures and the pixel ratio the Scaled mode
picks up. The three pixel ratios it walks (Native at UI scale 1 and 1.25,
Scaled) are reached in-run, because Native mode holds `activePixelRatio` at
exactly 1 whatever the display scale.

Headed with `--use-angle=d3d11` is the default on purpose: headless Chromium
renders through SwiftShader and answers renderer questions differently from the
machine the game is played on. `page.screenshot` captures the WebGL canvas
black here, so scenarios read the scene graph and the sim rather than pixels.

`E2E_VIDEO=1` still gets you a watchable recording: Playwright's `recordVideo`
goes through Chromium's screencast, which is a different path from
`page.screenshot` and does capture the WebGL canvas (verified on this machine --
the frames show the terrain, units and HUD). The recording is wall-clock paced
(a 52.6 s run gives a 52.56 s file), which is what makes the cut exact: the
runner notes when the scenario's action began -- the moment `frameOn` put the
camera on the spawned units, else the start of `run` -- when the scenario
returned, and when the browser closed; `ffmpeg` then keeps the action
measured back from the file's end (`-sseof` and `-t`; the end is the close,
whereas the start trails the launch by an unmeasured amount, and the seconds
the close takes are left out) and crops it to the page's inner size,
because Playwright records the window's size and the ~90 px Chromium's own
chrome takes come out as a grey band under the canvas. The raw recording is deleted unless
`E2E_VIDEO=raw`; when the cut fails (no ffmpeg, an ffmpeg error) the raw file
is kept under the final name and the reason is printed, not hidden.

The recording carries the game's **sound track** as well (`lib/audio.mjs`).
Playwright's `recordVideo` is video only, so a recorded launch installs an
audio tap as an init script: every `AudioContext`'s `destination` getter
answers with a bus `GainNode` that feeds a `MediaRecorder` (opus in webm,
500 ms chunks handed to Node through a binding) and, through a gain of exactly
0, the real output. Playwright's default `--mute-audio` stays on; the recorder
taps the graph, not the device, so the machine stays silent twice over. The
runner stops the recorders before it closes the browser, then muxes the audio
into the cut in the same ffmpeg call. Neither file's own ends sit on the wall
clock closely enough (measured by `e2e-audio-sync`: the audio's t=0 wandered by
over 600 ms between runs, and the AudioContext clock fell up to 2.4 s behind the
wall clock in a long run), so both are placed by an **end mark**: when the
runner stops the recorders, the page goes white and a 15 kHz beep enters the
recorder (never the speakers), in one JS task, after the scenario returned and
so outside the cut. The cut's video starts the right number of wall seconds
before the white frame; its audio the right number of AudioContext seconds
before the beep, read off (wall, `currentTime`) pairs the page samples every
250 ms, and stretched (`atempo`) when that clock ran off the wall clock inside
the cut (`markedPlan`, `fileZero`, `ctxAt`, `audioWindow`). Every recorded run
logs how long the browser took to close. Without the mark (no tap, or no
white frame found) the video is counted back from its end (the close start
plus Playwright's 1 s end pad) and saved **without** sound, and the log says
why; a track that cannot be placed is not muxed. Without a recording there is
no tap at all. The raw audio (`-audio.webm`) is kept only under
`E2E_VIDEO=raw` or when it did not make it into the cut. `e2e-audio-sync` is
the atomic check of all this: at each sound it flashes the page white in the
same JS task, and asserts each sound's onset in the saved track within 150 ms
of its flash's first frame in the saved picture (ffmpeg `signalstats`); it
also checks the monitor gain 0. Run it again with `E2E_VIDEO=0` for the no-tap
branch.

A scenario that asserts on the saved file exports `afterRecording({ recording,
config, expect, table, section, log })`: the runner calls it after the save and
before the verdict, with `recording = { file, plan, audio, close }` (null when
the run did not record). `installSoundLog` / `readSoundLog` / `waitForSound` log
every sound the game starts with its wall time (through `__ra2debug.sound`;
EVA and other direct wav plays as `wav:<file>`), `watchAudioErrors` collects the
page's audio decode and playback errors, and `readTrackLevels` + `onsetCheck`
(an onset over max(floor + 20 dB, -70 dBFS) after a quiet pre-window) /
`onsetAt` / `peakIn` / `floorOf` read the cut's audio at a moment; `yr-sounds`
uses all of them, writes a `.phases.json` sidecar with each
review card's span in seconds of the cut, and cuts one clip per card into
`<out>/yr-sounds/deck/`.

## The OPFS seed

A cold profile copies the 720 MB `gameres-export` bundle into the browser's
origin-private storage before the game can start -- about 26 s against a healthy
dev server. Three things follow that are worth knowing before reading a red run:

- **The seed resumes.** It compares each file's size against the manifest and
  fetches only what is missing, so a run killed mid-copy costs the file that was
  in flight and nothing else.
- **A seeded profile belongs to an ORIGIN.** Changing `E2E_PORT` invalidates
  every profile's OPFS and the next run pays the seed again, silently.
- **A stuck seed names itself.** `waitForShell` watches `window.__ra2seed` and
  fails with `the OPFS seed is stuck: at X / Y MB, on <file>, and has not
  advanced for N s` instead of waiting out `E2E_BOOT_TIMEOUT_MS` with nothing to
  report. If you see it, suspect the dev server before the scenario.

The usual reason a seed goes slow is the dev server's file watcher: the profile
store and `out/` are ignored in `vite.config.ts` precisely because watching them
costs the server its event loop and drops `/gameres/` from ~320 MB/s to under 4.
A long-lived server can also simply degrade; the runner's throughput check at the
start of a sweep exists to say so before 43 scenarios pay for it.

`bun run e2e opfs-seed-resume` is the scenario that pins all of this.

## Speed

Every scenario runs at game speed 6 -- the speed network games use. The skirmish
lobby's own default is 5, and `__ra2debug.skirmishLobby.gameOpts` is a clone
(`PregameController.getSnapshot`), so writing there reaches nothing. The one
entry point is the lobby's GameSpeed slider, whose React `onChange` calls
`PregameController.applyGameOption`: `setLobbySpeed` puts the value in through
the input's prototype setter plus an `input` event (a plain `.value = 6` is
invisible to React), waits for the snapshot to say 6, and only then does
`toSkirmish` call `startGame()`. The game runs at 60 ticks/s from tick 0, the
lobby a recording shows says 6, and the runner reads the tick multiplier back
and fails the boot if it is not the one `GameSpeed.computeGameSpeed` gives:

```
  skirmish running at speed 6 (lobby 6, x4 = 60 ticks/s)
```

## Framing

A scenario is watched -- live, or in its recording -- so the view is set up
for watching, and set up before there is anything to watch, never changed
mid-match:

- the moment the game screen exists, `toSkirmish` zooms the camera to
  `E2E_ZOOM` and centres it on the start location again (`frameGame`). At
  zoom 1 on a 1366-wide window the lit area around the start is a small
  patch on a black map with units a few pixels tall; at zoom 2 it fills the
  view, so the shroud stays as the game has it. The second centring is not
  redundant: the game's own centring is clamped to the zoom-1 pan limits,
  which near a map corner leaves the MCV well off-centre, and a zoom change
  re-clamps the current pan instead of re-centring -- the runner's `camera:`
  line says where the camera landed and whether the map edge clamped it;
- a scenario whose spawn is worth watching -- units appearing next to the
  MCV, which is where the spawn helpers anchor -- calls `markAction(page)`
  right before spawning: it marks the start of the action for the
  recording's cut and holds 1.5 s of still scene, so the footage opens on
  the framed map and shows the units appear and move. The view never changes
  after that; the drone scenarios spawn the drone six tiles from its victim
  (`gap`) so its run is watchable rather than a flash;
- a scenario whose subject is far from the MCV (an enemy building) calls
  `frameOn(page, tile)` once it exists: it centres the camera on that tile
  and marks the action after the pan has settled, so the footage opens
  framed and the camera jump stays out of it. Near a map edge the pan clamps
  and the tile sits off-centre -- `frameOn` returns `wanted` and `pan` so a
  scenario can say so;
- a grouped scene with several actors (`frameCast`) does **not** mark
  before spawn. Order is spawn → `revealCast` (so nobody sits in unexplored
  shroud) → `frameCast` (zoom out until the whole cast, foundations
  included, fits) → assert `visible` and `shrouded.length === 0` →
  `markAction`. The recording then opens on the framed, lit scene. `fits`
  is not the check: it stays true when a map-edge clamp has pushed someone
  off screen. A Magnetron 16 tiles from the MCV passed `fits` and was
  invisible for the whole clip.

The sim does not care about the camera, and the scene graph holds every
renderable whether the camera looks at it or not -- so scenarios frame
unconditionally, and a recorded run is the same run as an unrecorded one.
A scenario that measures the camera zoom
itself (`wheel-zoom-cursor-hit`, `page-zoom-hud-scale`) exports
`frame = false` and gets the game at its own zoom 1.

## A whole match: `skirmish-full-match`

One human against one built-in bot on `riverram.map` (asserted to have 2 slots; `bayopigs.map`, the first candidate, has 6)
at game speed 6, played to the score screen. It guards the game loop: the bot
must build and produce, a decisive force must end the match through ordinary
`Attack` orders, and the GUI must show the score table. Phases: A setup (MCV
deploys, force stands frozen near the bot), B a 5400-tick liveness window
(AC-3 AC-4 AC-5), C the attack (AC-6) with a 9000-tick budget, D `onEnd` and the
score screen (AC-7..AC-10). Spec: `kflow/specs/game-end.md` (SPEC-END-*).

The outcome is read only from the engine: the `defeated` flags, `game.onEnd`
(copied into `window.__e2eMatch` by `installMatchTap`, because leaving the game
clears `__ra2debug`) and the score screen's DOM. The scenario never calls
`game.end()`, never writes `defeated`, never resigns, never removes or damages a
bot asset and never uses `castAttack`. `getVictoryBlockers` only picks which
asset to order the force at. In phase C the force first attacks the bot's armed
ground units within 6 tiles of any force unit (nearest first; a unit under an
Attack order on a building does not answer what shoots it), then the nearest
qualifying building. The outcome still comes only from the engine. The result
carries `forceLeft`, the force size at the last poll, which `match-matrix` shows
as a column.

```
E2E_PORT=4073 E2E_GAME_SPEED=6 E2E_VIDEO=1 bun run e2e skirmish-full-match
```

| variable | default | meaning |
|---|---|---|
| `E2E_MATCH_PLAYER` / `E2E_MATCH_BOT` | `0` / `1` | country name (regex) or countryId of each side |
| `E2E_MATCH_DIFFICULTY` | `easy` (win), `normal` (lose) | bot difficulty: `brutal`, `medium`, `easy`, `normal`. A Normal bot wrecks the undefended player base by about tick 6800, racing the player's own attack; an Easy bot holds its first offensive for 235 s |
| `E2E_MATCH_START` / `E2E_MATCH_BOT_START` | `0` / `1` | start positions |
| `E2E_MATCH_OUTCOME` | `win` | `lose`: nobody orders anything and the bot must defeat the player (AC-14, AC-15). An end inside the liveness window counts when the bot defeated the player and destroyed at least one of its buildings |
| `E2E_MATCH_WINDOW_TICKS` | `5400` | length of the bot liveness window |
| `E2E_MATCH_BUDGET_TICKS` / `E2E_MATCH_LOSE_BUDGET_TICKS` | `9000` / `24000` | ticks after the window before the run fails with "no end within budget" |
| `E2E_MATCH_BREAK` | unset | `end` silences the engine's end check, `bot` silences the bot's tick once its yard stands, `freeze` stops the sim at the start of phase C (the stall check fails the run when the tick has not moved for 10 s of wall time, naming the stuck tick). Each must turn the run red (AC-12, AC-13) |
| `E2E_MATCH_FORCE` | the player's side | the decisive force, `UNIT:COUNT,...` (e.g. `APOC:6,HTNK:8`). Default: Allied `SREF:6,MTNK:8`, Soviet `APOC:6,HTNK:8`, Yuri `LTNK:14,YTNK:10` (and a home guard of the same side), from `lib/matchMatrix.mjs` |
| `E2E_MAP` | `riverram.map` | the map; it must have 2 slots |

Parameters are env knobs so item 5.7 `match-matrix` can sweep sides,
difficulty and map without editing the file.

**Framing deviation.** The repo rule wants every participant in the viewport for
the whole run. A whole match does not fit in one frame, so this scenario holds one
shot on the base where the action happens (the bot's; the player's for
`E2E_MATCH_OUTCOME=lose`). The force and a box of tiles around that base satisfy
`revealCast.clear` and `frameCast.visible` before `markAction`. The other base is
off-camera and is checked only through the engine's `defeated` flag, and the
score screen is GUI, not world. Decided by the orchestrator, 2026-11-22.

## Retail AI attacks

| scenario | grain | ACs |
|---|---|---|
| `retail-ai-attack` | Three Brutal bots in separate matches on xeb5.map at speed 6. An aimd.ini team vehicle reaches the idle American base within 24000 ticks. | AC-15 |

Run `bun run e2e retail-ai-attack`. Set `E2E_AI_ATTACK_BOT` to `Americans`, `Russians` or
`YuriCountry` for one match. With `E2E_AI_ATTACK_BREAK=quiet` the bot stops after
deploying its yard and the contact check should fail.

## Every side pairing: `match-matrix`

The grouped grain of `skirmish-full-match` (task `match-matrix`, yr-port 5.7): 12 full
matches against the built-in bot at game speed 6, one browser, the main menu between
cells. The guard for "Skirmish stays whole while the campaign is built".

- Cells 1-9: win, every player country (Americans, Russians, YuriCountry) against every bot
  country, bot Easy. Cells 10-12: lose, bot Normal: (Russians, Americans),
  (YuriCountry, Russians), (Americans, YuriCountry). Start positions 0 (player) and 1 (bot).
- Each side fights with its own units (`SIDE_FORCES` in `lib/matchMatrix.mjs`; every unit's
  `Owner=` lists the side's country).
- A failed expectation or an exception marks the cell FAIL and the next cell is played.
  After the last cell the table is printed, `match-matrix.json` (and a stamped copy) is
  written to the output directory, then one expectation per cell decides the exit code.
- The recording keeps the action mark of the first played cell; every caption starts
  with `match-matrix <n>/12: <player> vs <bot> (<outcome>)`.

```
python ../scripts/e2e/e2e-run.py match-matrix -- bun run e2e match-matrix
```

| variable | default | meaning |
|---|---|---|
| `E2E_MATRIX_CELLS` | all | 1-based cell indexes, played in the listed order (`3,1`); an unknown index is an error |
| `E2E_MATRIX_BREAK` | unset | cell index whose engine end check is silenced at the start of phase C; that cell must go red with "no end within budget" while the others still play |
| `E2E_MATCH_FORCE`, `E2E_MATCH_WINDOW_TICKS`, `E2E_MATCH_BUDGET_TICKS`, `E2E_MATCH_LOSE_BUDGET_TICKS` | as in `skirmish-full-match` | apply to every cell |

The atomic tool for one cell is `skirmish-full-match` with its `E2E_MATCH_*` knobs
(`E2E_MATCH_PLAYER`, `E2E_MATCH_BOT`, `E2E_MATCH_OUTCOME`, ...): when the matrix goes red,
rerun that one cell there.

## Bots against bots: `bot-full-game`

The local player observes; two or more built-in bots (Brutal by default) play a
whole match at game speed 6 (task `bot-full-game`, yr-port 5.6a; spec
`kflow/specs/skirmish-bot.md`, SPEC-BOT-*). A measuring run: a red per-bot
criterion is a defect of the bot. The helpers live in `lib/botMatch.mjs`
(`toBotMatch` seats the observer and the bots, `frameBots` zooms the free
camera out over every start area, `installBotTap` records per bot) and the
verdict rules in `lib/botVerdicts.mjs` (pure, `botVerdicts.test.mjs`). The tap
counts ore income where ore becomes credits, by wrapping
`ReturnOreTask.prototype.onTick` from the page, never as a credit delta. The
run prints a verdict table (PASS / FAIL / UNJUDGED with the numbers) and writes
it as JSON to the output directory before the expectations run.

```
python ../scripts/e2e/e2e-run.py bot-full-game -- bun run e2e bot-full-game
```

| variable | default | meaning |
|---|---|---|
| `E2E_BOT_SIDES` | `Americans,Russians` | one country per bot, a name regex or a countryId |
| `E2E_BOT_TEAMS` | none | one team id per bot (`0,0,1,1` for a 2-on-2) |
| `E2E_BOT_STARTS` | `0,1,...` | start positions |
| `E2E_BOT_DIFFICULTY` | `brutal` | `brutal`, `normal`, `easy`, `medium` |
| `E2E_BOT_BUDGET_TICKS` | `43200` | ticks before the run stops (12 min at speed 6); in a shorter run a whole-match criterion (AC-7, AC-9, AC-10) that was not met is UNJUDGED for a bot still standing and FAIL for a defeated one; a met one is PASS |
| `E2E_BOT_BREAK` | unset | `bot:<n>` silences the bot in AI slot n from its first tick (`breakEngine`); its AC-3..AC-6 must turn red |
| `E2E_MAP` | `riverram.map` | the 2-on-2 run uses `mojosprt.map` (Mojo Sprite, 4 slots) |
| `E2E_BOT_SUPERWEAPONS` | `1` | the lobby's Superweapons option, `1` or `0`; AC-17 expects the match to carry it |
| `E2E_BOT_PROBE` | `0` | ticks between logged looks inside each bot's structure choice (`botBuildProbe`); `0` = off. The probe asks no placement that draws a random number (static defences print `@skip`) |

Task `bot-superweapon-tech` adds two criteria. AC-17: the match carries the
lobby's Superweapons option. AC-18, per bot: a main superweapon within 15000
ticks of the start of the first battle-lab stand that lasted that long (the tap
records each lab's loss and rebuild in `swLost`); FAIL only when the bank held
2500 credits at a sample of that window. It is UNJUDGED when the base had no
site: the bot built main superweapons and dropped them at placement, more than
once, the last time within 3200 ticks of the end of the window (`swNoSite`).

The atomic grain of this scenario is the same file with knobs, not a second
file. `E2E_BOT_BUDGET_TICKS=7200` stops the run at the last economy deadline, so it
isolates the economy clauses AC-3..AC-6. `E2E_BOT_BREAK=bot:<n>` isolates the
break of AC-16: the run expects exactly AC-3, AC-4, AC-5 and AC-6 of bot n to be
FAIL. To find which behaviour a red grouped run broke, run it with
`E2E_KEEP_GOING=1` and read the per-AC verdict table: it gives every clause of
every bot its verdict and numbers in one run.

The framing pads every start area by the 15-cell intrusion radius, and every 600
ticks the run re-checks every object of every bot against the frame
(`botsOnScreen`), zooming out when one has left it (`recheckFrame`). AC-14
expects that no re-check left an object off the frame.

## Two or three browsers, one LAN match: `lan-*`

Task `two-browser-e2e` (yr-port 8.4a; spec `kflow/specs/netplay-lockstep.md`). Two
persistent profiles, `lan-host` and `lan-guest`, in two windows side by side on the
run's screen (`screenArea`, `launch({ windowOffset, extraArgs })`), with
`KEEP_RUNNING_ARGS` so a covered window keeps its timers and frames. The helpers are in
`lib/lan.mjs`: the host opens a room (map, speed 6, start units and short game read
back from `roomSnapshot.roomState.gameOpts`), the pages pair by the pasted invite and
join response (`data-lan-*` controls), and `armLanTap`, armed in the lobby, wraps the
page's `LanLockstepTurnManager` (`findDesync`, `recordCheckpoint`) and `game.update`
before tick 0 to log every hash comparison, every local checkpoint hash and the
end-of-match facts into `window.__e2eLan`. Captions are a DOM box with a wall clock and
the game tick: the HUD line stops with the renderer (a desync, the score screen), and
the clock keeps the page repainting, which an idle page's recording needs for its cut.

| scenario | grain | ACs |
|---|---|---|
| `lan-pairing` | atomic: pairing only, leg times | AC-1, AC-9 |
| `lan-hash-exchange` | atomic: 600 idle ticks, every checkpoint compared | AC-2..AC-4, AC-9 |
| `lan-forced-desync` | atomic: the guest's tap adds 1 credit at tick 300; both stop, both write `desync/…json`, `scripts/desync-diff.ts` names the credits | AC-7..AC-8a, AC-9 |
| `lan-two-browser-match` | grouped: River Rampage, 10 start units, short game; the guest moves its units, both deploy, the host's units destroy the guest's yard, score screen | AC-1..AC-6, AC-9..AC-9b |
| `lan-three-browser-delay` | grouped: three players move on xeb5.map at speed 6 with 5-tick turns and 15 ticks of delay, then two compare hashes for another 600 ticks after the third leaves | delay-3plus AC-4, AC-5 |

```
python ../scripts/e2e/e2e-run.py two-browser-e2e -- bun run e2e lan-two-browser-match
```

Each scenario saves `<name>-host-…webm` and `<name>-guest-…webm`. The three-browser run adds profile `lan-third` and saves `<name>-third-…webm` when that browser closes.

## Adding a scenario

Create `scenarios/<name>.mjs` exporting:

```js
export const description = 'one line, shown by --list';
export const boot = 'skirmish';        // optional, see below
export const shell = false;            // optional: boot on the plain URL
export const frame = false;            // optional: leave the camera at zoom 1, see Framing
export const map = 'bayopigs.map';     // optional: the map to boot (E2E_MAP overrides); see the env table
export const startPos = 2;             // optional: the 1-based lobby seat (E2E_START_POS overrides); unset, the lobby rolls it
export const profile = 'my-profile';   // optional: a profile of its own instead of the shared one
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
  `toSkirmish` (with `setLobbySpeed` and `frameGame`, which zooms and centres
  on the MCV), synthetic `click`,
  `saveVideo` (the cut and the crop).
- `lib/game.mjs` — wrappers over `__ra2debug.helpers` and `actionsApi`, spawn
  helpers (`spawnOnTile` for either house, `spawnAdjacentPair`, `spawnCast` +
  `castAttack` / `castStop` / `castFreeze` / `castRebind` for a named cast kept
  in the page -- a cast row takes an optional fifth element `'enemy'` to spawn
  that member for the hostile house, and `spawnCast(page, cast, { anchor:
  { rx, ry } })` places the cast at a tile the scenario chose instead of
  beside the MCV, `{ merge: true }` adds to the cast already on the page),
  `markAction`
  / `frameOn` for the recording's cut and the camera, the `sample(page,
  probe, { every, times, until, arg })` loop, and the engine enums
  re-exported from `src/` so a renumbering cannot desync a scenario.
- `lib/layout.mjs` — what the page rather than the sim answers: `layoutState`,
  `setUiScale`, `ctrlWheel`, `parkCamera`, and the two capabilities Chromium
  grants only to a trusted gesture (`withUserGesture`, and `lockPointer` /
  `enterDocumentFullscreen` built on it).
- `lib/magnetron.mjs`, `lib/targeting.mjs`, `lib/superweapon.mjs` — the state
  probe, the in-page api and the arm/hover/drop calls their subsystem's
  scenarios share (`superweapon-range-indicator`, `superweapon-cursors`).
- `lib/slaveMiner.mjs` — the Yuri staging both slave-miner scenarios share: the
  lobby walk onto Yuri on a pinned map and a pinned start position, the
  deterministic two-patch scene around that start location, `clearOre` (ore
  grows and spreads, and the long scan is 48 cells, so the sweep is repeated
  right before the miner is asked to find ore on its own), the miner/workforce
  probes and the `[General]` slave-miner keys.
- `lib/cursor.mjs` — the real cursor: `hoverOnTile` calibrates screen-to-tile
  live and aims at a named cell, `hoverOnObject` aims at the point an
  object is drawn at (`objectClickPoint`, which works for the enemy's units
  too, unlike the owner-scoped debug helper), and `pointerType` reads the
  cursor the game is showing.
- `lib/report.mjs` — `expect` (fails fast, prints the deciding numbers),
  `expectClose`, `expectEqual`, `table`, `section`, `log`.
- `lib/config.mjs` — everything the environment can change.

Rules of thumb:

- Assert observable numbers, not shapes. `expect` takes a detail object; put
  the series that decided the verdict in it, so a failure is readable without
  re-running.
- Watch it fail. Break the mechanism on purpose, confirm the scenario goes red
  with a legible line, then restore. One run per mechanism break, with
  `E2E_KEEP_GOING=1`: every expectation the break turns red shows in that one
  run, so there is no run per AC.
- Every agent run records. `scripts/e2e/e2e-run.py <slug> -- bun run e2e <name>`
  starts a private dev server and sets `E2E_VIDEO=1` unless you set it, so the
  last green run is the recording. There is no separate video run.
- From the repo root, run `python scripts/e2e/e2e-laptop.py <slug> -- bun run e2e <name>`
  to test your working tree on the laptop. Its guard queues runs for up to
  60 minutes by default. Set `--wait-min N` before `--` to change the limit.
  The launcher checks each new file against its SHA-1 and saves it under
  `<state root>/tmp/<slug>/out-laptop` or `--out DIR`, even if the test fails.
- Do not repeat a green run on an unchanged tree. Nothing new can come out of it.
- A fail near a threshold is a finding. Write the margin down (value against
  threshold) in the task doc and look at the threshold or the mechanism; do not
  rerun until it passes.
- Iterate on an atomic scenario. Run the grouped one once, at the end.
- Sample faster than the effect you are looking for. A spark burst lives under
  a second of wall time; `terror-drone-sparks` polls five times per reported
  second and counts bursts by mesh identity, because a once-a-second snapshot
  misses about a third of them at random.
- Clean up after yourself inside the game: despawn what would keep acting (a
  Floating Disc left on the map re-acquires its target).
- Mark the action (`markAction` before a spawn worth watching next to the
  MCV, `frameOn` / `revealCast`+`frameCast` then `markAction` after a
  grouped spawn) before the first order: the recording is cut from that
  mark, and a run someone watches live should not need the minimap to find
  the units. Assert `frameCast.visible` and `revealCast.clear`, not `fits`.
- Select what the scenario measures (`selectUnits` / `castSelect`): a
  number the table asserts -- hit points above all -- has to be visible to
  whoever watches, and the health bar is how the game shows it. Size the
  cause so the change is visible too: three Gattling Tanks on a lifted tank,
  not one.
