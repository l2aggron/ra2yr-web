# RA2YR Web

**Red Alert 2 and Yuri's Revenge in the browser, rebuilt to behave like the retail game.**

![A battle at a base](docs/media/skirmish-battle.jpg)

You bring your own copy of the game. This project brings an engine that reads its files and plays it
on Windows, macOS and Linux, with no emulator and no retail binary at run time: a deterministic
simulation in TypeScript, drawn with WebGL.

**The aim is retail fidelity.** Where the engine and the retail game disagree, retail wins. The rules
come from the game's own ini files. Where those do not settle a question, the answer is read from a
decompile of `gamemd.exe`, and in some cases compared with retail's own code running on the same map
and seed.

## What you can play

- **Skirmish** as the Allies, the Soviets or Yuri, against computer opponents that follow the AI of the
  retail game.
- **The campaigns.** Both Yuri's Revenge campaigns, 14 missions, and the Red Alert 2 campaigns with
  Boot Camp. They have briefings, films, difficulty levels and a speed slider.
- **Multiplayer** for two or more players. Pair by a six-character room code, a QR code or a pasted
  invite. The players compare the state of the match as they play, so it cannot drift apart in silence.
- **Both games in one place.** The first launch asks for Red Alert 2 or Yuri's Revenge, and the main
  menu switches between them. Each keeps its own saves and replays.
- **Saves** that hold the state of the game, and replays.

This is a beta. What is missing or unproven stands first in the [changelog](CHANGELOG.md), under
*Known limitations*. The main points: most missions are not proven winnable by honest play, the Red
Alert 2 missions are not compared with retail, and play over the internet is not tested between two
homes.

| | |
|---|---|
| ![The base of a computer opponent](docs/media/skirmish-base.jpg) | ![The Moon mission](docs/media/campaign-moon.jpg) |
| The base of a computer opponent | The Moon mission of the Soviet campaign |

![The Psychic Dominator](docs/media/yuri-superweapon.jpg)

## Play

One command takes a fresh clone to a running game:

```sh
git clone https://github.com/l2aggron/ra2yr-web && cd ra2yr-web
scripts\play.cmd           # Windows
./scripts/play.sh          # macOS and Linux
```

It checks what is missing and offers to install it. Nothing is installed without your yes. Then it
finds your copy of the game, imports the files, starts a local server and opens the browser. Steps that
are already done are skipped, so the same command starts the game tomorrow. The Windows launcher is the
one that is tested. The macOS and Linux launchers have not been run on a real machine yet.

| you need | why | if it is missing |
|---|---|---|
| **your own copy of the game** ([Steam](https://store.steampowered.com/app/2229850/), CnCNet, a disc) | all original art, sound, maps and text come from it | the launcher stops and asks you to point `RA2_RETAIL_DIR` at the folder that holds `ra2.mix` |
| [bun](https://bun.sh) | runs the server and the import | the launcher offers to install it |
| ffmpeg | converts the music and the films | offered; without it the game plays, but with no music and no films |

Your copy is found in the usual places: every Steam library, the EA and Origin folders, CnCNet, and
Wine prefixes on Linux. The import takes a few minutes and writes about 700 MB into `gameres-export/`,
which git ignores. For the mission films, use the launcher or `scripts/setup.sh`.

You can also import a game folder or an archive from inside the game. That way downloads ffmpeg for the
browser from unpkg.com to convert the music and the menu video. Your files stay on your machine. Without
access to that site the game waits up to three minutes and goes on without music and the menu video.

For an icon on the desktop:

```sh
powershell -ExecutionPolicy Bypass -File scripts/install-desktop-shortcut.ps1   # Windows
./scripts/install-desktop-shortcut.sh     # macOS: an .app, Linux: a .desktop entry
```

The import also writes the text of the game into `redalert2/public/`. A `dist` that you build after the
import holds that text, so do not pass such a build on.

## The computer opponents

**Easy, Normal and Brutal are our implementation of the AI of the retail game.** It was written for
this project from the decompile, and it uses the attack teams of your own `aimd.ini`.

- **Base.** When its MCV deploys, the opponent lists the buildings for its country and difficulty, with
  extra refineries and defences at random places in the list, and builds them in order. For three
  countries the order matches retail's own code on the same map and seed.
- **Defences** go to the weakest side of the base, and their type answers the forces of the enemy.
- **Attacks** come from the 165 triggers of `aimd.ini`, each with its own conditions.
- **Money.** With little credit it builds either structures or units. If it cannot pay for a lost
  refinery or harvester, it sells buildings. With no factory left, it sells the base and attacks with
  everything.
- **Superweapons** fire at a target chosen by retail's rules.

It follows retail in its weak points too. The changelog lists them.

**Custom** takes a bot of your own. Up to 0.7.1 the opponents were an extended version of
[Supalosa's Chrono Divide bot](https://github.com/Supalosa/supalosa-chronodivide-bot). Its code is still
in the tree, but the lobby does not offer it.

## How fidelity is checked

- The rules in force are written down as short clauses, each with its source: an ini key, an address in
  the binary or a measured value.
- Unit tests pin those clauses. Scripted scenes in `redalert2/e2e/` drive the running game in a browser
  and can record a clip.
- Retail itself can be observed. The scripts in `redalert2/e2e/retail/` run a staged scene with code
  translated from your own `gamemd.exe` and print what each object does in each frame.
- One match is played twice from one seed, and the state is compared on every tick.

No retail code and no whole retail file is in the current tree. Unit tests quote short ini fragments.

## Releases

| release | what |
|---|---|
| [0.2.0](../../releases/tag/v0.2.0) | Industrial Plant, Mastermind overload, Floating Disc drain, Battle Fortress passengers: four mechanics whose rules keys were never read |
| [0.3.0](../../releases/tag/v0.3.0) | 26 fixes found by playing on desktop |
| [0.4.0](../../releases/tag/v0.4.0) | 19 fixes read out of the retail decompile |
| [0.5.0](../../releases/tag/v0.5.0) | 11 more fixes and a one-click Windows launcher |
| [0.6.0](../../releases/tag/v0.6.0) | one command that plays the game on macOS, Linux and Windows |
| [0.7.0](../../releases/tag/v0.7.0) | sprites drawn 1:1, as retail draws them |
| [0.7.1](../../releases/tag/v0.7.1) | the title loop starts in the two cases that 0.7.0 could not measure |
| [0.8.0](../../releases/tag/v0.8.0) | the campaigns of both games, retail's own computer opponents, network matches that check themselves, saves that hold the game state |

[CHANGELOG.md](CHANGELOG.md) states every change and why.

## Where things are

| path | what it is |
|---|---|
| `redalert2/` | the game: Bun, Vite, React, Three.js |
| `redalert2/src/game/` | the simulation; `house/` and `team/` hold the computer opponents, `trigger/` the mission scripts |
| `redalert2/src/game/ai/thirdpartbot/` | the loader for a bot of your own, and the bot of 0.7.1 (`builtIn/`, not offered in the lobby) |
| `redalert2/src/network/lan/` | network matches between browsers |
| `redalert2/signalling/` | the small server that pairs two players by a room code |
| `redalert2/e2e/` | scripted scenes in the running game, and the tools that observe retail |
| `scripts/` | launchers, the import, the test runner |
| `ios/` | the iPhone and iPad shell |
| [`docs/0.8.0-details.md`](docs/0.8.0-details.md) | the longest entries of 0.8.0, with addresses and measurements |
| [`docs/PORTING_PLAYBOOK.md`](docs/PORTING_PLAYBOOK.md) | the engineering log of the iOS port, by its author |

## iPhone and iPad

The shell for iOS comes from the project that this one grew out of (see below). It still ships as
source. Work here is done and tested on the desktop, and **0.8.0 has not been built or run on a
device**. On a Mac with Xcode:

```sh
brew install xcodegen ffmpeg
./scripts/setup.sh "/path/to/Command & Conquer Red Alert 2"
./scripts/build-ios.sh                                       # simulator
RA2_TEAM_ID=<your-team-id> ./scripts/build-ios.sh --device   # iPhone or iPad
```

No iOS build is distributed: iOS code signing does not allow what GPL-3.0 § 6 asks for.

## How this project came to be

Nobody outside EA has the source of Red Alert 2. This project is the latest step in a chain of work by
other people, and it would not exist without any of them.

1. **[Chrono Divide](https://chronodivide.com)** by **Alexandru Ciucă**: the engine of Red Alert 2,
   rebuilt from scratch for the browser over many years. The simulation and the renderer here descend
   from that work.
   The author of Chrono Divide has known about this fork since September 2026.
2. **[RA2WEB](https://www.ra2web.com)**, the Chinese-language operation of Chrono Divide, which gave it
   a Chinese translation and a control panel for mobile devices.
3. **[huangkaoya/redalert2](https://github.com/huangkaoya/redalert2)**, the version on React and
   Three.js. Its commit `8c07f10` is the engine that the next step started from.
4. **[RedAlert2-Mac-iOS-iPad](https://github.com/ammaarreshi/RedAlert2-Mac-iOS-iPad)** by
   **Ammaar Reshi**, the direct parent of this repository. It brought the game to the iPhone and the
   iPad with touch controls and a native shell, translated it to English, and made Yuri's Revenge
   playable: the third faction, its economy and its superweapons. It also added saves, corrected the
   lighting and made the renderer cheap enough for a tablet. We branched from its commit `991945d` of
   8 August 2026. The story of that port is in its
   [README](https://github.com/ammaarreshi/RedAlert2-Mac-iOS-iPad#readme) and in the
   [porting playbook](docs/PORTING_PLAYBOOK.md). If you want the game on an iPad, start there.
5. **This project** took the desktop and fidelity as its subject: the comparison with the retail binary,
   the campaigns, the AI of the retail game and network play.

The history of this repository keeps the commits of the parent. To see what was added here:
`git log 991945d..HEAD`.

## Credits

- **Westwood Studios** for Red Alert 2 and Yuri's Revenge. Its designers also wrote the attack teams
  that the computer opponents use.
- **[Supalosa](https://github.com/Supalosa/supalosa-chronodivide-bot)** and contributors for the bot (MIT).
- **[ModEnc](https://modenc.renegadeprojects.com)**, the
  **[C&C wiki](https://cnc.fandom.com)**, **[Project Perfect Mod](https://www.ppmsite.com)** and
  **DeeZire's INI Editing Guide** for decades of notes on how this game works.
- **[CNCMaps](https://github.com/zzattack/ccmaps-net)** by **zzattack**, the reference for voxels and
  lighting.
- **[OpenRA](https://github.com/OpenRA/OpenRA)** and EA's source releases of
  [Red Alert](https://github.com/electronicarts/CnC_Red_Alert) and
  [Generals](https://github.com/electronicarts/CnC_Generals_Zero_Hour), studied for the extensions to
  the Supalosa bot.
- **[CnCNet](https://cncnet.org)** and the C&C community for keeping these games alive.
- [Three.js](https://threejs.org), [React](https://react.dev), [Vite](https://vitejs.dev),
  [Bun](https://bun.sh), [quadtree-ts](https://github.com/timohausmann/quadtree-ts),
  [js-logger](https://github.com/jonnyreeves/js-logger) and [7-Zip](https://www.7-zip.org).

The code is written with AI and directed by a human. [AI-USE.md](AI-USE.md) says which model did what, here
and in the project before this one.

## Licence and disclaimer

GPL-3.0, inherited from the engine; the text is in [LICENSE](LICENSE). Third-party parts and their
licences are in [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

The chain has one weak link. huangkaoya/redalert2 is published under GPL-3.0, but its own README says
that all rights belong to the author of Chrono Divide, who has never opened the source of the engine.
So treat that grant as unverified. If Alexandru Ciucă objects, this repository comes down.

This is a free, non-commercial fan project. It is not affiliated with Electronic Arts.
*EA has not endorsed and does not support this product.* Command & Conquer, Red Alert and Yuri's Revenge
are trademarks of Electronic Arts Inc. You need a legally owned copy of the game.

`redalert2/public/res/ra2cd.mix`, inherited from Chrono Divide, still holds edited Westwood tables and
small pictures. Releases 0.2.0 to 0.7.1 and the history of this repository also hold whole retail files
that are removed from the current tree. The [notices](THIRD-PARTY-NOTICES.md) list both.

If you hold rights to anything here and want it changed or removed, or if we missed somebody in the
credits, please open an issue.
