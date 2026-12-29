# How AI was used on this project

This file says which AI models did which jobs, because the commit history is authored by a human and
won't tell you.

## This project, since September 2026

The code was written with AI and directed by a human who plays the game, reports what looks wrong and
decides what ships. Claude, through Claude Code, plans the work, reads the decompile, reviews and tests.
Since 0.8.0 OpenAI's Codex has written much of the code from those plans.

The sections below describe the port that this project grew out of,
[RedAlert2-Mac-iOS-iPad](https://github.com/ammaarreshi/RedAlert2-Mac-iOS-iPad), where three models did
different jobs. Its own words are kept, but for the notes on 0.8.0.

## Claude (Fable 5) — via Claude Code

The long agentic work, and most of the code of that port: the
Swift/WKWebView shell, first-launch asset seeding, RTS touch controls,
mid-match save/load on the replay system, Yuri's Revenge support, the lighting
audit and its fixes, and the thermal pass. Also the README, the porting
playbook and this file.

## Gemini 3.6 Flash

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

## GPT-5.6 Sol

The skirmish AI up to 0.7.1. Since 0.8.0 the lobby no longer offers it; its code is still in the tree.

Supalosa's Chrono Divide bot was the starting point, and the model extended it: the
retail `aimd.ini` as the attack-team library, a superweapon officer, and personality
and doctrine rolls for each match. Some of that logic came from EA's open-sourced Red
Alert 1.

## The computer opponents since 0.8.0

The code of the Easy, Normal and Brutal seats was also written with AI. OpenAI's Codex wrote most of
it from plans made in Claude Code. The rules come from a decompile of the retail
`gamemd.exe`, and part of the result was compared with retail's own code running on the
same map and seed.

## What none of them did

The in-game English text is not translated by any model. `scripts/setup.sh`
extracts Westwood's own English string table verbatim from your retail
`language.mix`. The translation credited above is the source tree only.

The engine itself, roughly 127,000 lines, is not AI-written. It is Chrono
Divide's, via RA2WEB and huangkaoya — see
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
