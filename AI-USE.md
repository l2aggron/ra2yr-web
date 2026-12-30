# How AI was used on this project

Almost all the code added here was written by AI models, and a human directed the work. The commits
carry the human's name, so the history alone does not show that. This file does.

The project has two parts with different authors:

| | before this project | this project |
|---|---|---|
| when | up to 8 August 2026 | since 1 September 2026 |
| in git | up to commit `991945d` | `git log 991945d..HEAD` |
| who | Chrono Divide, RA2WEB and huangkaoya made the engine. [RedAlert2-Mac-iOS-iPad](https://github.com/ammaarreshi/RedAlert2-Mac-iOS-iPad) made the port on top of it | l2aggron, with Claude and Codex |
| what | the engine for the browser, the iOS app, touch controls, the first Yuri's Revenge support, saves through replays, the lighting, the Supalosa-based bot | the campaigns, the retail computer opponents, saves of the game's state, network play that checks itself, and unit and building behaviour compared with retail |
| AI models | Claude Fable 5, Gemini 3.6 Flash, GPT-5.6 Sol | Claude Fable, Opus and Sonnet; since 21 December also OpenAI Codex |

# Part 1. This project, since September 2026

## What was added

Counted from `991945d` to the release 0.8.0:

- about 1,300 commits;
- about 63,000 lines added to the game's source and 10,000 removed, tests not counted;
- 535 test files with about 8,700 tests, where the parent had 2 test files;
- about 190 scripts that drive the running game in a browser and check what happens.

By subject, with the full list in the [changelog](CHANGELOG.md):

- **Campaigns.** The fourteen Yuri's Revenge missions and the Red Alert 2 campaigns: map triggers, teams,
  reinforcements, briefings, difficulty and the score screen.
- **Computer opponents.** Easy, Normal and Brutal play by the AI of the retail game: its base plan, its
  attack teams, its choice of targets. This is new code. It does not continue the Supalosa bot.
- **Retail behaviour.** Movement, weapons, stealth, superweapons, economy and most of Yuri's units were
  checked against the retail game one by one and corrected.
- **Saves and network play.** A save holds the state of the game. The players of a match compare a
  hash of the whole state, so a match cannot drift apart unnoticed.

## Who did what

**The human** (l2aggron) decides what is built and in which order, plays the game, reports what looks or
feels wrong, judges recordings and pictures, answers the questions that the evidence leaves open, and
decides what is released. The human judges behaviour and does not review the code line by line.

**Claude, through Claude Code**, has done the long work since the first day:

- reads the decompile of the retail game and writes down the rules it finds;
- plans each change and states in advance how it will be checked;
- wrote the code until 21 December 2026, and still writes a part of it;
- reviews code in a separate session that did not write it;
- runs the tests and the scenarios, and writes the documentation, this file included.

The models changed as new ones came out: Fable 5.1, Opus 5 and Sonnet 5 in September, Opus 5.5 and
Fable 5.2 in November, and Opus 5.6 as well in December.

**OpenAI Codex** (`gpt-6.3-astra`) joined on 21 December 2026. It writes code from the plans made in
Claude Code, and Claude reviews the result. A large part of the retail computer opponents was written
this way.

## How a change is made

1. **Find out what retail does.** First the community's notes (the C&C wiki, ModEnc), then a decompile of
   the retail `gamemd.exe` made with Ghidra. Where reading does not settle a question, a script runs
   retail's own code on a staged scene and records the numbers.
2. **Write the rule down** as a short statement that can be checked, with its source: an address in the
   retail program, a key in the rules file or a measured value.
3. **Plan, then write the code**, each change on its own branch.
4. **Test.** A unit test has to fail without the change and pass with it. What only the running game can
   show gets a scenario that plays it in a browser and measures it.
5. **Review** by a model that did not write the code.
6. **The human looks** at what a machine cannot judge.

The decompile is a source of facts: numbers, conditions and order. It is not part of this repository.

## What this does not guarantee

- The models make mistakes, and some pass every check. Some of the faults that 0.8.0 fixes were found
  only by a person playing.
- Not everything was compared with retail. Red Alert 2 missions were not, and the changelog lists the other
  known gaps.
- Many tests are not proof of clean code. Read a part before you build on it.

# Part 2. Before this project

## The engine

Chrono Divide, RA2WEB and huangkaoya made the engine that everything here stands on. The parent
project described it as "not AI-written", as quoted at the end of this file.

## RedAlert2-Mac-iOS-iPad

Three models did different jobs there. The rest of this file is the parent's own text, unchanged, so
"this repository" and "this file" in it mean the parent's. The skirmish AI that it describes stayed in our
releases up to 0.7.1. The lobby no longer offers it, but its code is still in the tree.

### Claude (Fable 5) — via Claude Code

The long agentic work, and most of the code in this repository: the
Swift/WKWebView shell, first-launch asset seeding, RTS touch controls,
mid-match save/load on the replay system, Yuri's Revenge support, the lighting
audit and its fixes, and the thermal pass. Also the README, the porting
playbook and this file.

### Gemini 3.6 Flash

Play-testing and translation volume.

Flash has computer use built into the API, so it could operate the game itself
rather than being handed screenshots. It drove the desktop build in a browser —
its computer use covers browser, Android and desktop environments, not iOS, so
the iPad app was never driven directly — and played skirmishes looking for
things that don't show up in a test suite. Behavioural AI bugs are the obvious
case: "the Brutal bot never builds a refinery" is invisible to assertions and
obvious to something watching a match.

It also did the source-tree translation sweep, roughly 680 lines of Chinese
across 35 files.

### GPT-5.6 Sol

The skirmish AI.

Supalosa's Chrono Divide bot was the starting point at 7,367 lines; the AI in
this repo is 11,556, so this is roughly 4,400 lines of extension rather than a
rewrite. The substantial piece is parsing the retail `aimd.ini` and wiring it in
as the attack-team library — 132 TaskForces and 165 AITriggerTypes, with trigger
conditions, per-difficulty enables and outcome weighting — plus the superweapon
officer and the per-match personality and doctrine rolls.

Some of that logic came from EA's open-sourced Red Alert 1, which the code cites
by function name (`AI_Raise_Money`, `Super_Weapon_Handler` in `HOUSE.CPP`).
Generals' skirmish pacing was read for reference but no Generals symbols appear
in the code, so treat that as background rather than a direct port.

### What none of them did

The in-game English text is not translated by any model. `scripts/setup.sh`
extracts Westwood's own English string table verbatim from your retail
`language.mix`. The translation credited above is the source tree only.

The engine itself, roughly 127,000 lines, is not AI-written. It is Chrono
Divide's, via RA2WEB and huangkaoya — see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
