# Command & Conquer Red Alert 2 + Yuri's Revenge — iPhone & iPad

On first launch, choose **Red Alert 2** or **Yuri's Revenge**. The game remembers your choice. To switch, select the other game's name on the main menu. If you need files you don't have, select **Choose another game** in the folder dialog to go back.

<img width="800" height="450" alt="0808" src="https://github.com/user-attachments/assets/c8efcdb7-72c4-47b8-86a7-cecd25eb4ace" />


**Red Alert 2 and Yuri's Revenge skirmish running natively on iPhone and
iPad** — fully in English, with touch controls built for RTS (tap-select,
drag-box, two-finger map grab, pinch zoom, long-press force-attack),
mid-match save/load, retail-accurate lighting, and computer opponents that follow
the AI of the retail game: its base plan, its production rules and the attack teams
of its own `aimd.ini`.

No emulation, and no rewrite either: this is the real Chrono Divide-lineage
TypeScript engine, with its core simulation loop and determinism model left
alone and the changes additive, wrapped in a native Swift shell. Rendering flows WebGL → ANGLE → Metal via WebKit; your retail game
assets ship inside the app bundle and never touch the network.

You need your own copy of
Red Alert 2 + Yuri's Revenge ([Steam](https://store.steampowered.com/app/2229850/),
part of the C&C Ultimate Collection). You can import either Red Alert 2 or Yuri's Revenge
from its installation folder in the game. For mission films, run the setup
script to import the full set of assets:

```sh
./scripts/setup.sh /path/to/your/ra2/install
```

## This fork

A fork of [ammaarreshi/RedAlert2-Mac-iOS-iPad](https://github.com/ammaarreshi/RedAlert2-Mac-iOS-iPad),
branched at `991945d`. Everything else in this README describes the port as
upstream built it; this section is what has been added on top.

The work here is **retail fidelity for Yuri's Revenge**: rules keys the
Chrono Divide-lineage engine never parsed, and behaviours that diverge from what
the retail binary actually does. Where the ini files do not settle a question,
the answer was read out of a Ghidra decompile of the retail `gamemd.exe` — the
addresses cited in the changelog and in commit messages come from there. The
current tree contains no whole retail file. Unit tests quote short INI fragments.

Since 0.8.0 it is more than a skirmish: both Yuri's Revenge campaigns are in the
main menu, and two or more players can finish a match over a network. What is
missing or unproven stands first in the changelog, under *Known limitations*.

Released in slices, so the progress is readable one step at a time:

| release | what |
|---|---|
| [0.2.0](../../releases/tag/v0.2.0) | Industrial Plant, Mastermind overload, Floating Disc drain, Battle Fortress passengers — four mechanics whose rules keys were never read at all |
| [0.3.0](../../releases/tag/v0.3.0) | 26 fixes found by playing on desktop: draw order and shadows, garrison and bunker combat, the Magnetron, Yuri's mining, building passability |
| [0.4.0](../../releases/tag/v0.4.0) | 19 fixes read out of the retail decompile: weapons and fuses, urban combat, the two psionic immunities, buildings driven off their ini keys instead of hardcodes |
| [0.5.0](../../releases/tag/v0.5.0) | 11 fixes from a second desktop pass, plus a one-click Windows launcher |
| [0.6.0](../../releases/tag/v0.6.0) | one command that plays the game on macOS, Linux and Windows, a desktop icon on each, and six fixes found by playing |
| [0.7.0](../../releases/tag/v0.7.0) | sprites drawn 1:1 as retail draws them, a re-import you can actually see, and five more fixes from playing |
| [0.7.1](../../releases/tag/v0.7.1) | the title loop starts in the two cases 0.7.0 could not measure |
| [0.8.0](../../releases/tag/v0.8.0) | both Yuri's Revenge campaigns, saves that hold the game state, network matches that check themselves, computer opponents that follow retail's own AI, and the skirmish compared with retail type by type |

[CHANGELOG.md](CHANGELOG.md) states every one of them and why.

Upstream ships no version tags and left `redalert2/package.json` at `0.0.0`
while the iOS bundle said `0.1.0`. That base state is fixed here as 0.1.0, and
the web package and the iOS bundle now carry the same version.

## Why this port is shaped differently than Generals

The sibling project ([Generals-Mac-iOS-iPad](https://github.com/ammaarreshi/Generals-Mac-iOS-iPad))
ports EA's released C++ engine: real engine, ARM64 compile, DXVK→MoltenVK
underneath. **RA2 has no released engine source.** EA opened Tiberian Dawn and
Red Alert 1 alongside the Remastered Collection in 2020, then in February 2025
released the recovered originals plus Renegade and Generals — all under GPL v3
*with EA's additional terms*, which is why GitHub classifies them as "Other"
rather than plain GPL-3.0. No RA2 engine in either release. (EA has published
the RA2/Tiberian Sun *mission editor* under GPL-3.0, which is not the same
thing.) The engine source is widely believed lost, though that traces to
community accounts rather than any statement from EA.

So there is no engine source to compile. The other route — x86 emulation of the
retail binary, the way CnCNet-under-Wine works — is a non-starter on iOS.

What exists instead is a from-scratch reimplementation: Chrono Divide, rebuilt
over years into a deterministic TypeScript sim + Three.js renderer, continued
by the RA2WEB community. So the Generals playbook still applies — *preserve
the battle-tested engine, swap the platform underneath it* — but the
translation layer is different:

| Generals port | This port |
|---|---|
| Real 2003 C++ engine, untouched | Real Chrono Divide-lineage TS engine, untouched where it counts |
| DX8 → DXVK → Vulkan → MoltenVK → Metal | WebGL → ANGLE → Metal (Apple ships this in WebKit, JIT included) |
| Filesystem rerouted into the bundle | Assets bundled + first-launch seed into origin storage, self-healing |
| SDL touch → RTS touch semantics | Custom gesture engine → the engine's pointer layer |
| "iOS owns your process" lifecycle work | Same, via the shell owning the WebView lifecycle |

And where the Generals engine came with its AI, its lighting, and its
expansion content built in, here each of those became its own campaign —
which is where most of the story below happened.

## The story of the effort

The engine ran in a desktop browser on day one. Everything between that and
"a full RA2+YR experience that plays great on an iPad" was the actual work.
In rough chronological order:

### Making it a product
- **English, all the way down.** The fork was Chinese. In-game strings turned
  out to be 99.98% recoverable from the retail English `ra2.csf` (one key was
  a translator credit); ~38 source files of UI/comments/dev-tools were
  translated by hand.
- **A native shell with zero network dependency.** Custom URL-scheme handler
  serving the built app and ~750MB of game assets from the bundle (the Yuri's Revenge build; RA2-classic is ~400MB);
  first-launch seeding into browser origin storage that verifies per-file and
  self-heals when iOS purges storage under disk pressure.
- **Touch controls that feel like an RTS**, not a webpage: one-finger
  tap/drag-box, two-finger 1:1 map grab, pinch zoom (which meant *unlocking
  camera zoom in the engine* and making pan limits zoom-aware), long-press
  force-attack, and cancelled touches that never ghost-click.
- **Native-resolution rendering** (logical UI scale × devicePixelRatio into
  the WebGL backing store) so an iPad mini renders the battlefield at
  2560×1440 instead of an upscaled 1280×720 — which surfaced input-mapping
  and shroud-seam bugs that only exist at fractional scales.
- **Mid-match save/load**, built on the engine's replay system: a save is the
  action log up to the saved tick; loading resimulates it deterministically
  at maximum speed and hands control back. This forced a real determinism
  audit (an RNG seed was silently losing millisecond precision in a
  round-trip through the save format). Since 0.8.0 of this fork a save holds the
  game state itself, and only a skirmish with a custom bot still saves a replay.

### Making it Yuri's Revenge
The engine had YR scaffolding but booted RA2-only. Getting to a **fully
playable third faction** took three phases: engine-mode plumbing and md-asset
import; the slave-miner economy (the faction's core loop — slaves, grinder,
bio reactor occupancy power); and the exotics — Mastermind mind-control capacity (retail's
overload self-damage is not modelled), Magnetron vehicle lifting, Tank Bunkers, Cloning Vats, Psychic
Dominator and Genetic Mutator superweapons, Battle Fortress open-topped fire (proxied as the strongest
passenger's weapon at a scaled rate, not five passengers firing), Robot Tanks with a live control-center dependency, Boris airstrikes,
berserk gas. Plus the YR-specific crash archaeology: the retail `rulesmd.ini`
*omits* ~25 `[AudioVisual]` keys that the YR binary hardcodes — the first
move order in any YR game was a fatal crash until the engine learned the
retail defaults.

### Making it look right
A 26-agent audit compared every asset and lighting path against retail
seeded archives byte-identical to Steam, VXL parsing byte-equal to the
CNCMaps reference implementation (not to the retail binary, which nothing here
was compared against), all four voxel normal tables exact. The audit also
found real divergences, all fixed: map `[Lighting]` ground term applied with
the wrong sign, palette lighting multiplied in the wrong color domain (now
exact gamma-domain math in the shaders), voxel shading rebuilt to the retail
`palette × (0.8 + 1.3·dotNL) × cell light` model, invisible lamp buildings
that should cast light without rendering (the source of YR's famous
white-washed city blocks), and per-country loading-screen palettes (YR
repainted every one; the engine was using the RA2 palette — hence the
"16-bit-looking" load screens).

### The computer opponent
Since 0.8.0 an Easy, Normal or Brutal seat is played by the house AI of the retail
game. The rules were read from a decompile of `gamemd.exe` 1.001. For some of them the
result was also compared with retail's own code running on the same map and seed: the
order of the base plan for three countries, and the cells of 38 planned buildings.

- **Base.** When the MCV deploys, the house makes a list of buildings for its country
  and difficulty, with extra refineries and defence slots at random places. It then
  builds the list in order.
- **Defences.** A slot becomes a defence on the weakest side of the base, chosen
  against the forces of its current enemy, or a ring of walls.
- **Money.** Below 1000 credits the house usually builds either structures or units, not both.
  If it cannot pay for a lost refinery or harvester, it sells buildings. If it has no
  factory left, it sells the base and attacks with everything.
- **Attacks.** The teams come from the 165 triggers of the retail `aimd.ini`, each with
  its own conditions and difficulty flags.
- **Superweapons.** A ready weapon fires at a target chosen by retail's rules.
  The Force Shield answers a strike near the base.
- **Difficulty.** Brutal starts with five times the lobby money and has the most
  defence slots. It also earns more from each load of ore, as in retail.

The AI follows retail in its weak points too. It can order a building again and again
when its base has no room for it, and then nothing later in the plan is built. The
known limits are in the [changelog](CHANGELOG.md).

**The bot of 0.7.1 is still here.** Before 0.8.0 these seats were played by an extended
version of Supalosa's Chrono Divide bot, with its own personalities and strategies. It is
now a separate opponent: pick Supalosa (Easy), (Normal) or (Brutal) in the lobby. One
lesson from it stays: **a bot that does nothing throws nothing.** Error-free test
matches passed while large parts of the bot never ran. For that reason
`scripts/ai-liveness-probe.js` checks a running match. It fails if a computer house
selects no attack trigger, builds nothing or forms no team, and `build-ios.sh --device`
asks you to confirm that check.

### Making it cool (thermally)
Frame-rate caps with the sim decoupled (60/30/uncapped graphics option,
menus hard-capped at 30fps), no framebuffer preservation, scene-graph matrix
auto-update disabled in favor of explicit updates, octree re-slotting only on
tile changes — the earlier performance pass that took total frame CPU to
~3.6ms.

Then the iPad still ran hot, and CPU profiling said the wrong thing: rendering
at one-eighth the pixels saved only 5% of frame CPU. The GPU does its work
asynchronously, so the bytes it drags through DRAM — the term that actually
dominates power on a tile-based mobile GPU — never show up in a
`performance.now()` delta. Measuring bytes instead found that the sprite
batches were drawing all 10,000 preallocated slots every frame at 2.4%
occupancy, the shadow map covered 233 tiles for a 31-tile view, every sprite
atlas was RGBA8 carrying a single payload byte, and the palette shader ran
nine `pow()` per fragment computing the identity function. Fixing those took
the two biggest buffer terms about 5.7x lower, with shadows that are sharper rather than degraded (the shadows are *sharper*: refitting the box from a fixed 233-tile square to
the visible rect plus a caster margin gives ~2.4x finer texels even at a
quarter the map size). The shell now also reports `ProcessInfo.thermalState` to the
page, so the renderer — never the simulation — throttles itself when iOS says
the device is under thermal stress.

**→ The complete engineering log: [docs/PORTING_PLAYBOOK.md](docs/PORTING_PLAYBOOK.md)**

Like the Generals port, this is a **human + AI collaboration**: the
engineering was done with AI — see [AI-USE.md](AI-USE.md) for which model did
what — directed and playtested by a human who
described symptoms like *"tapping the MCV won't detect the touch"* and *"one
of the Yuri AIs just made like 20 bio reactors"* and owned every decision.

## Just play it

On a desktop — macOS, Linux or Windows — one command takes a fresh clone to a
running match:

```sh
git clone https://github.com/l2aggron/ra2yr-web && cd ra2yr-web
./scripts/play.sh          # macOS and Linux
scripts\play.cmd           # Windows
```

It checks what is missing, offers to install it (nothing is installed without a
yes), finds your own Red Alert 2 install, imports the assets from it, starts the
server and opens the browser. Every step it has already done is skipped, so the
same command is also how you start the game tomorrow.

Want an icon instead of a command?

```sh
./scripts/install-desktop-shortcut.sh     # macOS: an .app · Linux: a .desktop entry
powershell -ExecutionPolicy Bypass -File scripts/install-desktop-shortcut.ps1   # Windows
```

The Windows shortcut wears the retail Yuri's Revenge "Y" logo, ripped out of
your own `gamemd.exe`; macOS and Linux get this repo's own icon.

What it needs from you:

| | why | if it is missing |
|---|---|---|
| **your own copy of Red Alert 2** ([Steam](https://store.steampowered.com/app/2229850/), CnCNet, a disc) | every game asset comes from it, nothing is downloaded | the launcher stops and asks you to point `RA2_RETAIL_DIR` at the folder holding `ra2.mix` |
| [bun](https://bun.sh) | runs the server and the asset import | the launcher offers to install it |
| ffmpeg | converts the soundtrack and the intro video | offered; decline and the game plays without music |

Your install is found automatically in the usual places — every Steam library
(including the ones on another drive), the EA and Origin folders, CnCNet, and
Wine prefixes on Linux. `RA2_RETAIL_DIR` overrides the search.

The import takes a few minutes and writes ~700 MB into `gameres-export/`, which
is gitignored. It also writes the game's text, `general.csf` and `generalmd.csf`,
into `redalert2/public/`, so a `dist` built after the import holds that text: do
not pass such a build on.

## Building for iOS

Prerequisites (one time, macOS only):

```sh
xcode-select --install                  # plus full Xcode for device builds
brew install xcodegen ffmpeg
curl -fsSL https://bun.sh/install | bash
```

Import the assets, then build:

```sh
./scripts/setup.sh "/path/to/steamapps/common/Command & Conquer Red Alert 2"
./scripts/build-ios.sh                  # build + iPhone simulator
RA2_TEAM_ID=<your-team-id> ./scripts/build-ios.sh --device   # iPhone/iPad
```

Find your team id in Xcode → Settings → Accounts. Install the device build
with `xcrun devicectl device install app --device <id> <path to RA2.app>`.

To exercise the exact iOS boot path in a desktop browser — first-launch asset
seeding and all — start the launcher in shell mode: `./scripts/play.sh shell`
(`scripts\play.cmd shell` on Windows), which opens `?shell=1`.

## Where things are

| Path | What it is |
|---|---|
| [`docs/PORTING_PLAYBOOK.md`](docs/PORTING_PLAYBOOK.md) | Engineering log: every failure mode, root cause, fix |
| `redalert2/` | The engine (Bun + Vite + React + Three.js). Base: [huangkaoya/redalert2](https://github.com/huangkaoya/redalert2) @ `8c07f10` |
| `redalert2/src/shell/` | Shell integration: first-launch asset seeding, shell detection, debug log pipe |
| `redalert2/src/game/house/` | The computer house: base plan, building sites, defences, production, money, superweapons |
| `redalert2/src/game/team/` | Attack teams: the retail `aimd.ini` triggers, team types and scripts |
| `redalert2/src/game/ai/thirdpartbot/` | The Supalosa bot (`builtIn/`, **no licence declared**, see Licence), and the loader and sandbox for a custom bot that a player uploads |
| `redalert2/src/gui/screen/mainMenu/loadGame/` | Mid-match save/load |
| `ios/` | XcodeGen project: Swift shell, WKWebView, bundle scheme handler |
| `scripts/setup.sh` | One-shot setup: deps + retail import + next steps |
| `scripts/prepare-gameres.ts` | The asset importer (what `setup.sh` runs for you) |
| `scripts/build-ios.sh` | Web build → asset staging → xcodegen → xcodebuild |

## What's upstream and what isn't

This repo's history starts from the vendored engine, so the split is verifiable
against upstream directly:

```sh
git clone https://github.com/huangkaoya/redalert2 /tmp/upstream
git -C /tmp/upstream checkout 8c07f10
diff -rq /tmp/upstream/src redalert2/src | wc -l
```

| | lines | whose |
|---|---|---|
| `redalert2/**` (engine, 1,300 files) | ~127,000 | Chrono Divide → RA2WEB → [huangkaoya/redalert2](https://github.com/huangkaoya/redalert2) @ `8c07f10` |
| `redalert2/src/game/house/**`, `redalert2/src/game/team/**` (computer houses) | ~7,100 | this repo |
| `ios/**` (Swift shell) | 444 lines of Swift | this repo |
| `scripts/**` (import, build, probes) | ~2,600 | this repo |

Most of the port work is not in those two directories. Roughly 9,800 of the
insertions land *inside* `redalert2/**` — Yuri's Revenge, the lighting fixes,
touch controls and the AI all modify the engine tree rather than sitting beside
it. The row above assigns that tree to upstream because upstream wrote the
127,000 lines it started from, not because nothing was added to it.
| `docs/`, `README` | ~1,200 | this repo |

On the English: the in-game strings are not translated by anyone here — they
are extracted verbatim from the retail English `language.mix` by
`scripts/prepare-gameres.ts`, i.e. Westwood's own text. The translation work in
this repo is the source tree: ~680 lines of Chinese across 35 files, plus the
UI plumbing to select the English tables.

See [AI-USE.md](AI-USE.md) for which AI models were used and on what.

## Licence

GPL-3.0, inherited from the upstream engine. The full text is in `LICENSE`.

The chain has a weak link and it is better to state it than to be told it.
Upstream `huangkaoya/redalert2` ships GPL-3.0, but its own README says all rights
belong to Chrono Divide's author, who has never open-sourced the engine. A
licensor who says the rights are someone else's cannot make a GPL grant stick,
so treat that grant as unverified rather than settled. This repository exists at
Alexandru Ciucă's sufferance and comes down the day he asks.

Two related gaps, stated rather than buried:

- The opponent named Supalosa derives from **Supalosa's Chrono Divide bot**, which
  declares no licence at all (`"license": "UNLICENSED"` in both package manifests, no
  LICENSE file). His README invites forks, but that is not a grant. Used
  here pending an explicit licence from its author.
- Vendored third-party components and their notices are listed in
  [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

**No iOS build is distributed here.** GPL-3.0 §6's
Installation Information requirement cannot be satisfied under iOS code signing,
so this ships as source you build with your own signing identity.

Per EA's [C&C modding guidelines](https://www.ea.com/games/command-and-conquer/command-and-conquer-remastered/news/modding-faq),
this project is free, non-commercial, and carries their required notice:
*EA has not endorsed and does not support this product.*

## Lineage & credits

This project stands on a chain of remarkable work, and this time we want to
name all of it:

**The engine lineage**
- **[Chrono Divide](https://chronodivide.com)** by **Alexandru Ciucă** — the
  from-scratch RA2 engine reimplementation this all descends from: a
  deterministic, faithful RA2 simulation built in TypeScript over many
  years. Never open-sourced by its author; see the disclaimer below.
- **[RA2WEB](https://www.ra2web.com)** — the authorised Chinese-language
  operation of the official client, which contributed the Chinese translation
  and a mobile control panel back upstream. Not a fork: Chrono Divide has been
  under continuous development by its author throughout.
- **[huangkaoya/redalert2](https://github.com/huangkaoya/redalert2)** — the
  React + Three.js refactor this repo builds on directly.

**The computer opponents**
- **The retail `aimd.ini`** — Westwood's own AI designers wrote the 132 task forces
  and 165 triggers that the computer houses use. The file is read from your install.
- **[Supalosa's Chrono Divide bot](https://github.com/Supalosa/supalosa-chronodivide-bot)**
  (**no licence declared** — see Licence) — the only skirmish opponent up to 0.7.1, and a
  separate one in the lobby since then.
- **[OpenRA](https://github.com/OpenRA/OpenRA)** (GPL-3.0) and EA's releases of
  [CnC_Red_Alert](https://github.com/electronicarts/CnC_Red_Alert) and
  [CnC_Generals_Zero_Hour](https://github.com/electronicarts/CnC_Generals_Zero_Hour) —
  studied for the extensions to that bot, which were removed with it.

**The reference keepers**
- **[ModEnc](https://modenc.renegadeprojects.com)** — the C&C modding
  encyclopedia; the semantics of every ini key, script action, and AI knob
  used here were verified against it.
- **[CNCMaps / ccmaps-net](https://github.com/zzattack/ccmaps-net)** by
  **zzattack** — the rendering reference used to verify VXL parsing and
  reconstruct retail lighting math (`Palette.ApplyLighting`).
- **[Project Perfect Mod](https://www.ppmsite.com)** and **DeeZire's RA2/YR
  INI Editing Guide** — decades of community documentation on how this game
  actually works.
- **[CnCNet](https://cncnet.org)** and the wider C&C community — for keeping
  these games alive for 25 years.

**The tools**
- [Three.js](https://threejs.org), [React](https://react.dev),
  [Vite](https://vitejs.dev), [Bun](https://bun.sh),
  [@timohausmann/quadtree-ts](https://github.com/timohausmann/quadtree-ts),
  [js-logger](https://github.com/jonnyreeves/js-logger), and
  [7-Zip](https://www.7-zip.org) (the WASM build powers in-browser archive
  import).
- [Claude Code](https://claude.com/claude-code), Gemini and GPT — see
  [AI-USE.md](AI-USE.md) for the split. Claude Code did the
  engineering.

**The originators**
- **Westwood Studios** — for Red Alert 2 and Yuri's Revenge, still the high
  point of the genre. © 2000–2001 Electronic Arts Inc. Command & Conquer,
  Red Alert, and Yuri's Revenge are trademarks of Electronic Arts Inc.

If we've still missed anyone whose work this builds on, please open an
issue — credit will be added, gladly.

## Disclaimer

This is a non-profit fan project, not affiliated with Electronic Arts Inc.
No copyright infringement is intended; all rights are held by their
respective owners. The engine this builds on is published under GPL-3.0 (see
Licence above), while the Chrono Divide/RA2WEB lineage it descends from states
that its engine reconstruction remains the author's and that commercial use is
prohibited. This project is non-commercial and takes no position between them.

You need a legally owned copy of Red Alert 2 + Yuri's Revenge. The import
script reads the game files from your installation.

The engine loads the inherited `redalert2/public/res/ra2cd.mix` at startup.
It now contains 13 members and is 104,818 bytes long. On 28 December 2026
we removed two retail files, `MAJOR.PCX` and `MPFREEFORALLMD.INI`. Releases
0.2.0 to 0.7.1 still contain both. The history of this repository still contains
them and the ten retail files that were removed earlier.
See [Third-party notices](THIRD-PARTY-NOTICES.md) for the edited tables and pictures
and other material that remains.

Upstream's `ini.mix` bundle was removed here after verifying the local
boot path never reads it. If you are a rights holder and would like anything
here changed or removed, open an issue and it will be handled immediately.
