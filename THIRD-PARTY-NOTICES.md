# Third-party notices

This repository is a derivative work. Everything below is vendored, bundled, or
incorporated, with its licence and copyright as published by its author. Where a
component declares no licence, that is stated plainly rather than guessed at.

The base project dates its own modifications **2 August 2026**. This fork's
modifications are dated **1 September to 28 December 2026**. They are the commits after
`991945d`; reproduce the exact set with `git diff 991945d HEAD --stat`.

---

## Red Alert 2 engine — `redalert2/**`

Vendored from [huangkaoya/redalert2](https://github.com/huangkaoya/redalert2) at
commit `8c07f10`, which publishes under **GPL-3.0** (`redalert2/LICENSE`).

That repository descends from **Chrono Divide** by **Alexandru Ciucă**
(<https://chronodivide.com>), continued in Chinese as **RA2WEB**
(<https://www.ra2web.com>). Chrono Divide's game client has never been
open-sourced by its author, and huangkaoya's README states that all rights,
including profit rights, belong to Chrono Divide's owner.

That means the GPL-3.0 grant this repository relies on is **unverified**: a
licensor who states the rights are someone else's cannot make it operative. This
is documented rather than resolved. If Alexandru Ciucă objects, this repository
comes down.

## Skirmish AI up to 0.7.1 — removed

Up to 0.7.1 the skirmish AI was derived from
[Supalosa's Chrono Divide bot](https://github.com/Supalosa/supalosa-chronodivide-bot).
It stood in `redalert2/src/game/ai/thirdpartbot/builtIn/**`.

**No licence is declared** for that bot. The repository contains no LICENSE file and
both package manifests declare `"license": "UNLICENSED"`. The README invites forks,
which signals intent but is not a grant.

The directory was removed in 0.8.0. The computer houses that replace it
(`redalert2/src/game/house/**`, `redalert2/src/game/team/**`) were written for this
repository. **The git history and the older releases still contain the bot's code.**

What stays in `redalert2/src/game/ai/thirdpartbot/` is the loader, the sandbox and the
interface for a bot that a player uploads, with an example bot. No bot of a third party
is bundled. The credits text inside `redalert2/public/res/ra2cd.mix`, inherited from
Chrono Divide, still names Supalosa.

## 7-Zip WebAssembly build — `redalert2/public/7zz.wasm`

7-Zip, Copyright © 1999–2022 Igor Pavlov. Licensed **LGPL-2.1-or-later** with
the unRAR restriction. Full text: <https://www.7-zip.org/license.txt>

Bundled as a compiled artifact. Source for the corresponding version is
available from <https://www.7-zip.org/download.html>.

## Fira Sans Condensed — `redalert2/public/res/fonts/*.woff2`

Copyright © 2012–2015 The Mozilla Corporation and Telefonica S.A.
Licensed under the **SIL Open Font License 1.1**.
Full text: <https://raw.githubusercontent.com/mozilla/Fira/master/LICENSE>

## js-fileexplorer — `redalert2/public/other/file-explorer.css`, `fileexplorer_sprites.png`

Copyright © CubicleSoft. Dual-licensed **MIT or LGPL**.
<https://github.com/cubiclesoft/js-fileexplorer>

## Designs studied, not copied

Both were studied for the skirmish AI up to 0.7.1. The code that used them was removed
with it.

- **[OpenRA](https://github.com/OpenRA/OpenRA)** (GPL-3.0) — squad-state designs
  (attack-or-flee evaluation, leader-based movement, air AA-safety), reimplemented
  rather than ported.
- **EA's open-sourced C&C releases** — the Expert AI in Red Alert 1's
  `HOUSE.CPP` and Generals' skirmish pacing. Published by EA under GPL v3 *with
  additional terms*.

## Game content

Run `scripts/setup.sh` with your own copy of Red Alert 2 + Yuri's Revenge
([Steam](https://store.steampowered.com/app/2229850/)).

We set out to remove twelve whole Westwood files from `redalert2/public/res/ra2cd.mix`.
A filename hash error in `scripts/strip-retail-from-mix.py` missed two,
`MAJOR.PCX` and `MPFREEFORALLMD.INI`. We removed both on 28 December 2026.
Releases 0.2.0 to 0.7.1 still contain those two, and the repository history
still contains all twelve.
`scripts/check-retail-free.ts` checks for matches against a retail installation.

Three of the 13 remaining members are Chrono Divide's edits of Westwood
tables. They are `MPMODESCD.INI`, `UI.INI` and a map list based on `missions.pkt`.
Their bytes differ from the retail files. Their licence is unsettled.

Three nested archives in `ra2cd.mix` also contain 17 small pictures. Seven
are 60x48 unit icons. Five of those share 84 to 95 percent of their pixels
with Westwood's icons and are edited Westwood art. The other ten pictures
are two sets of the same five 52x32 command bar buttons based on the retail
button. All 17 remain in the archive. Their licence is unsettled. The byte
check cannot detect edited files.

Unit tests quote short INI fragments. The iOS app icon shows the game's
faction emblems. Its origin is undocumented.

## Trademarks

Command & Conquer, Red Alert and Yuri's Revenge are trademarks of Electronic
Arts Inc. This project is unaffiliated.

*EA has not endorsed and does not support this product.*
