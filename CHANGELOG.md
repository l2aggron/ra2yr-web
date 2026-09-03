# Changelog

Every change in this fork relative to its base,
[ammaarreshi/RedAlert2-Mac-iOS-iPad](https://github.com/ammaarreshi/RedAlert2-Mac-iOS-iPad)
at commit `991945d` (2026-08-08). Upstream carries no version tags; that state
is treated here as **0.1.0**, and every release below is work done on top of it.

The theme throughout is *retail fidelity*: Yuri's Revenge rules keys that the
Chrono Divide-lineage engine never parsed, and behaviours that diverged from what
the retail binary actually does. Where a change cites an address
(`SomeClass::Method @0x4711A0`), it was read out of a Ghidra decompile of the
retail `gamemd.exe` rather than inferred — no retail code or data is included in
this repository.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/);
versioning is [semantic](https://semver.org/spec/v2.0.0.html).

## [0.7.1] — 2026-09-03

### Fixed

- **The main menu's title loop still did not start in two cases.** 0.7.0 starts
  playback when the clip's data arrives and when the menu reveals the element,
  which covers what could be measured — but a tab that was in the background
  while the menu was revealed never starts, and coming back to it is a
  document-visibility event rather than a layout one; and a browser configured to
  require a gesture before any media rejects the call outright, with nothing on
  that screen to trigger a retry. Both now retry.
## [0.7.0] — 2026-09-03

Eight fixes, most of them things a player sees within seconds of launching: how
sharp the game looks, whether the menu animates, and whether a re-import is
visible at all.

### Fixed

- **Every sprite was magnified on a scaled Windows display.** The port measured
  its viewport in CSS pixels, so at 125% or 150% the renderer's pixel ratio was
  1.25 or 1.5 and every sprite was blown up with nearest sampling — at a
  fractional ratio some texels end up one device pixel wide and their neighbours
  two, which is what reads as ugly pixelation rather than as pixel art. Retail
  never magnifies a sprite: SHPs and voxels are drawn 1:1, and so are they now.
- **The ground striped as you zoomed.** The previous fix quantised the zoom so a
  tile's 60 logical pixels of width landed on whole device pixels, but 60 is the
  wrong quantum. Every terrain tile, shroud diamond and shroud edge is a quad
  placed on the isometric lattice, where one tile step moves 30 logical pixels
  across and 15 down — so 15 is the finest placement quantum and the one that has
  to come out whole.
- **A re-import changed nothing you could see.** The step that copies
  `gameres-export/` into the browser's private storage only ran when the page was
  opened with `?shell=1`, and the launchers open the plain URL — so anyone who
  had ever loaded the game once kept whatever was copied that day, and re-running
  the import quietly changed files the game never read again. This is why 0.6.0's
  Yuri's Revenge menu art did not appear for anyone who had played before. The
  desktop launch now refreshes that copy every time.
- **The main menu's title loop sat on frame 0.** The clip loaded and was visible
  but never started: the mount guard required a `<div>` for a logo overlay the
  markup does not contain, so it bailed on every mount — with a perfectly good
  video source — and wired up nothing.
- **The Magnetron could hold a victim forever.** Two lifts in eight hung over the
  Magnetron at a distance of 20.00000000000017 leptons: the drag clamped its step
  to `distance - ARRIVAL_LEPTONS`, making the arrival ring an attracting fixed
  point, and at map scale the last sub-ULP step is lost to rounding, so the
  victim settles a few ULPs outside a ring it can then never enter.
- **The Magnetron beam was a hairline.** It was drawn as a six-device-pixel
  screen-space line; retail's magnetic wave is a world-space band — a quad with a
  constant 50-lepton half-width running the whole way from the firer's muzzle to
  the victim, with no taper and no inset.
- **The Floating Disc drained from beside the building.** Retail's destination is
  a *coordinate*, not a cell: `BuildingClass::GetCoords` puts it half a foundation
  from the origin of the top-left foundation cell, which coincides with the centre
  cell only when both foundation dimensions are odd. The disc now parks on the
  exact point.
- **The mind-control link was hidden in the one case it exists for.** A
  shared-intel gate blanked the line out, and retail applies no owner, viewer,
  shroud or intel test before drawing links — while this engine already lets you
  select a single enemy unit and already drops that selection when it goes back
  under the shroud. The gate and both endpoints now match the original.

### Known limitations

- **The macOS and Linux launchers are still unrun.** `play.cmd` is verified end
  to end on Windows; `play.sh` and `install-desktop-shortcut.sh` have a syntax
  check and a careful read behind them and nothing more. Reports welcome.
## [0.6.0] — 2026-09-03

Nine changes. The release that makes the repo runnable by someone who is not
holding a terminal, plus six retail-fidelity fixes found by playing.

### Added

- **One command that plays the game, on every desktop.** `scripts/play.sh`
  (macOS, Linux) and `scripts\play.cmd` (Windows) take a fresh clone to a
  running match: check the prerequisites, find your Red Alert 2 install, import
  the assets from it, install dependencies, start the server, open the browser.
  Every step already done is skipped, so the same command is also how the game
  starts tomorrow. Nothing is installed without an explicit yes.
- **A desktop icon on every desktop.** `scripts/install-desktop-shortcut.sh`
  builds a real `.app` bundle on macOS (whose executable opens the launcher in
  Terminal, because it asks questions and the server log is where a failure
  shows) and a `.desktop` entry with `Terminal=true` on Linux. The Windows
  installer keeps ripping the Yuri's Revenge "Y" logo out of your own
  `gamemd.exe`.
- **`scripts/detect-retail.ts` — one place that knows where the game is
  installed.** Every Steam library listed in `libraryfolders.vdf`, not just the
  default one, so a game on a second drive is found; the EA and Origin folders;
  CnCNet; Wine prefixes on Linux. Two levels deep, because both shapes that
  occur are two deep — the Ultimate Collection nests the game inside itself, and
  installers nest it inside a vendor folder. `RA2_RETAIL_DIR` still overrides it.

### Fixed

- **The menu opened on Red Alert 2's title art.** The asset import took both
  background layers from the RA2 half of the install — the main-menu video loop
  from `language.mix`, the loading splash from `ra2.mix > local.mix`
  (`glsl.shp` + `gls.pal`) — although Yuri's Revenge ships its own of each in
  `langmd.mix`: the video under the same name, the splash as `glslmd.shp` +
  `glsmd.pal`. Both now prefer the expansion's art and fall back to the RA2
  originals when `langmd.mix` is absent, so an RA2-only install still imports.
  **Re-run the import (`scripts/play.sh` does it, or
  `bun scripts/prepare-gameres.ts`) to pick the new art up.**
- **The main menu said `v0.0.1`.** `src/version.ts` was a hand-written literal
  while the package and the iOS bundle were at 0.5.0, so the string a player
  reads contradicted the build. It now comes from `package.json` — one source of
  truth, with the rest of the file tree-shaken out of the bundle.
- **The unexplored area showed a line of coloured dots.** The shroud lays one
  diamond per tile, each ending where its neighbours begin, and the camera
  frustum described the logical viewport while the GL viewport was
  `round(logical × pixelRatio)` device pixels — so the world was scaled by up to
  half a pixel and the diamonds stopped meeting. The scene is now on the device
  pixel grid.
- **The Floating Disc never actually drained.** It stopped one tile short of the
  foundation, so the link either never started or died at the next 16-tick cell
  test — a flash of `DISKRAY` and no power loss. The approach rule that keeps a
  hovering unit over its target was being switched off mid-approach.
- **A freshly built Slave Miner sat at the war factory.** Retail kicks an idle
  mobile miner back to work by itself: the guard missions poll the slave manager
  once the miner has held Guard for `[General] SlaveMinerKickFrameDelay` frames,
  and the wake scans for ore, drives there and deploys. Nothing here ever
  touched the vehicle side.
- **Three buildings ran on art rules that stood in for retail behaviour nobody
  had checked.** The Grinder's `SpecialAnim` had no trigger at all, so the
  "plays while grinding" animation was built and stayed hidden for the whole
  match; the refinery lamps and every war factory are corrected in the same
  pass.

### Changed

- **ffmpeg is no longer a prerequisite.** It converts the soundtrack and the
  intro clip — the only parts of the import that are not load-bearing — and its
  absence used to abort the whole asset tree. It is now probed once: no ffmpeg
  means no music and a loud warning, not a failed import.
- **The README opens with how to play**, not with how to build for iOS; the
  Xcode route is its own section.
- `.gitattributes` pins the launchers' line endings — a CRLF shell script fails
  at its shebang on exactly the systems these scripts exist for.
- `scripts/dev-desktop.cmd` is gone; `play.cmd` replaces it with the setup steps
  it lacked.

### Known limitations

- **The macOS and Linux launchers have not been run.** `play.cmd` was verified
  end to end on Windows; `play.sh` and `install-desktop-shortcut.sh` have a
  syntax check and a careful read behind them and nothing more, because no
  machine of either kind was available. Reports welcome — the shape of a failure
  there is most likely a missing tool on the `PATH`, not the logic.
## [0.5.0] — 2026-09-03

Eleven changes. A second desktop play session, plus the tooling that made
repeated play sessions cheap.

### Added

- **One-click desktop launcher.** `scripts/dev-desktop.cmd` starts the dev
  server under bun with `RA2_HTTP=1`, waits for port 4000 and opens the browser
  itself; `scripts/install-desktop-shortcut.ps1` puts a shortcut carrying the app
  icon on the desktop. Reviewing changes means booting the game repeatedly, and
  the documented `bun run dev` puts vite on Node, which fails below 20.19.

### Fixed — rendering

- **Building animations were sorted behind their own body.** A previous
  bunker-only correction had been generalised to every building: anim-slot depth
  was measured from the *occupant* plane, half a foundation further from the
  camera than the building's sprite anchor. Nothing but a bunker draws a unit
  inside its footprint.
- **Buildup sprites came up transparent.** Same root cause seen from the other
  end: the shipyard's construction animation drew the terrain through it and the
  Bio Reactor came up see-through, because a buildup sprite *replaces* the body
  rather than sitting in front of it.
- **The war factory disappeared while a vehicle drove out.** The building's own
  sprite was hidden for the deploying animations the way it is for buildup.
  Buildup is a full-building sequence, so hiding is right there; the deploying
  animation is not — measured on all three war factories, its frame 0 draws the
  roof and front wall and omits the rest.
- **A unit on a bridge cast its shadow on the ground below.** The scene has
  exactly one shadow receiver, the ground quad, so a vehicle four tile-heights up
  landed its shadow ~1.7 tiles away along the light direction. It is now caught on
  the deck it stands on. *(The ground ghost this leaves behind is a recorded,
  still-open gap.)*
- **The mind-control link was drawn from one end only.** Selecting a
  mind-controlled unit showed nothing, so there was no way to see who owned it.
  Retail draws the link once from each live techno's own end.

### Fixed — gameplay

- **The tank teleported into and out of the Tank Bunker.** Both halves of the
  dig-in were a jump: entering, the tank drove to the first foundation cell it
  touched and then covered the last 229×128 leptons in a single frame. It now
  drives in and out.
- **Packing a Slave Miner emptied the sidebar.** Undeploying unspawns the
  building and then spawns the vehicle, so the sidebar sees two separate world
  events, and at the instant between them the player owns neither a refinery nor a
  miner — dropping every `PROC`-gated cameo.
- **Relocating a Slave Miner left its slaves at the old patch.** Slaves are
  generic harvesters and a generic harvester remembers its ore site, so after the
  undeploy/move/redeploy every slave walked back to where the miner used to be.
- **`Foundation=3X3` yielded a NaN footprint.** Retail `artmd.ini` writes an
  uppercase X for `[CALA14]` and `[CALA15]`, both registered building types; the
  parser split on a lowercase `x` only, so both got width 3 and height NaN, and
  every consumer of the footprint inherited it.

### Changed

- The README quick start now names a command that actually runs, and points at
  the Windows launcher.
## [0.4.0] — 2026-09-02

Nineteen changes. A systematic pass: the retail `gamemd.exe` was decompiled in
Ghidra, the relevant call graphs read out cluster by cluster, and each verdict
turned into an implementation task. Every entry here cites behaviour read out of
the binary, not inferred from documentation.

### Fixed — weapons and projectiles

- **The Boomer had no cruise missile.** Retail keeps three inline
  `RocketStruct`s and picks between them on the missile's own aircraft type —
  V3Rocket, CMisl, and DMisl as the *fallback* for everything else, not an equal
  third case. An unknown missile type now flies on the DMisl numbers instead of
  throwing, and the vertical lift is modelled.
- **Proximity fuses read the wrong key.** Retail's fuse is an `Arm`-frame
  countdown started at launch, forced to zero against an aircraft target, then a
  hit inside a hardcoded 64 leptons of the launch-time target point and a miss on
  the first receding tick inside 512. `Ranged=yes` switches it on for a
  non-homing projectile; `Proximity` is a key retail never reads.
- **Boris' airstrike was hardcoded.** Retail builds one airstrike per techno
  that declares `AirstrikeTeam`, `EliteAirstrikeTeam`, `AirstrikeTeamType`,
  `EliteAirstrikeTeamType`, `AirstrikeRechargeTime` and
  `EliteAirstrikeRechargeTime`, each `Elite*` key defaulting to its non-elite
  twin — so an elite Boris sends 4 MiGs, not 2. The recharge starts when the last
  plane is home.
- **Psychic Reveal ignored the rules.** The radius comes from
  `[CombatDamage] PsychicRevealRadius`, not `[General]`; the hardcoded 10 was the
  right number behind a false comment, and `RevealArea2`'s cap at 10 is kept, so a
  mod lowering the key is now honoured.
- **The Genetic Mutator was a hardcoded Brute at radius 4.** It swept a tile
  ring, destroyed each infantryman and created a literal `BRUTE` — a footprint and
  a product retail has nowhere. `SuperClass::Launch` branches on
  `[General] MutateExplosion` and calls a damage area for the literal 10000 with
  the `[SpecialWeapons]` warhead.
- **Infantry death types 8, 9 and 10 had no deaths.** The enum stopped at
  `Nuke=7`, so virus, mutate and battering deaths parsed as None and played the
  gunfire animation (and `[VirusGas]` logged a parse warning every load). Retail
  plays one `[General]` animation for 8 and lets an animation make a Brute.

### Fixed — garrisons, bunkers and transports

- **A full garrison fired like a single occupant.** Retail hangs urban combat
  off `BuildingClass::CanOccupyFire`: the cooldown is divided twice — by the
  occupant count, then by `[CombatDamage] OccupyROFMultiplier` — the damage
  carries `OccupyDamageMultiplier`, and the range is *replaced*, not adjusted.
- **Every occupant fired the same weapon.** `BuildingClass::GetWeapon` resolves
  the shot from the occupant whose turn it is: his `OccupyWeapon`, his
  `EliteOccupyWeapon` when *he* is elite, and his own primary when he declares
  neither.
- **Tank Bunker entry accepted anything.** Retail's gate refuses a vehicle that
  is `Bunkerable=no`, turretless, unarmed, `SpeedType=Hover`, or carrying a Terror
  Drone, and searches the owning house's bunkers alone. Unloading force-tracks the
  occupant out on every ending but its own death, so neither the bunker's
  destruction nor a transfer kills the tank any more.
- **A dug-in tank fought at plain stats.** The three `[CombatDamage] Bunker*`
  keys were parsed nowhere: retail multiplies damage by 1.3, divides the ROF delay
  by 1.3 and adds two whole cells to the in-range test. `PenetratesBunker` decides
  who the damage lands on.
- **The Battle Fortress could not crush.** `ObjectClass::IsCrushable` is two
  branches sharing an alliance and iron-curtain test: `OmniCrusher` ignores
  `Crushable` and the deployed flag but never reaches a building and is vetoed by
  `OmniCrushResistant`. A dug-in Guardian GI is now shielded from the ordinary
  branch.

### Fixed — psionics

- **Both psionic immunities were one flag.** Retail defaults
  `ImmuneToPsionics` and `ImmuneToPsionicWeapons` to yes for buildings and no for
  everything else, and they do unrelated jobs: the first blocks mind control, the
  psychedelic gas and the Dominator; the second only zeroes psychic damage. Boris
  needs them to disagree.
- **Mind control eligibility was a class test.** `CaptureManager::CanCapture`
  has none: a target is takeable when its type is not `ImmuneToPsionics`. What
  keeps a Yuri clone and the Psychic Tower off buildings is the warhead's
  `Verses` — so Yuri Prime can take a base, as retail allows.
- **The Chaos Drone gassed its own side.** The psychedelic branch tests the
  target's *house* against the attacker's first, then immunity, then excludes
  exactly one class (Building) — so an aircraft in the cloud does go berserk. The
  duration is assigned, not accumulated, so a second weaker hit overwrites it.

### Fixed — buildings and houses

- **A captured Tech Hospital healed nothing.** Retail runs two independent
  heals: the per-object `SelfHealing` one HP per `round(RepairRate × 900)` frames,
  and a house-wide one adding `SelfHeal{Infantry,Unit}Amount` × the owner's
  `InfantryGainSelfHeal`/`UnitsGainSelfHeal` building count every
  `SelfHeal{Infantry,Unit}Frames`.
- **A captured Secret Lab granted nothing.** `HouseClass::CanBuild` opens with
  two jumps that land past prerequisites, tech level, `Owner=` and the factory: a
  type listed in the requested type's `PrerequisiteOverride`, or an owned building
  whose `SecretProduction` is that type. Both were unread.
- **The Bio Reactor was a hardcode.** Retail has none: absorption answers off
  `InfantryAbsorb`/`UnitAbsorb`, entry tests `NumPassengers + 1 <= Passengers` and
  `Size <= SizeLimit`, and the entrant is a plain limboed passenger. The power
  bonus is now paid inside the building's health scaling.
- **The cloning broadcast had no test.** An infantry factory that is not itself
  `Cloning` hands a fresh object of the produced type to every building its owner
  has, and only a `Cloning=yes` one places it, free, at its own exit. The engine
  did this already and nothing pinned it; two missing keys were read at the same
  time.

### Changed

- Two new test suites gained a damage getter their fake weapons were missing
  once the garrison change made the projectile read it.
## [0.3.0] — 2026-09-02

Twenty-six changes. The game had until now been exercised mainly through the iOS
shell; a batch of desktop play sessions surfaced a different set of defects, each
filed with a root cause and fixed against the decompile.

### Fixed — rendering

- **The Gatling tank's turret flew off.** Section meshes carry
  `matrixAutoUpdate=false`, so `applyMatrix4` compounded the HVA frame onto the
  previous tick's matrix every frame. The frame matrix is now assigned, not
  premultiplied. Same file: `lastTilt` aliased `TilterTrait`'s own object, so
  hull tilt never re-applied after the first frame.
- **Vehicles had no shadow.** three's shadow-receiver vertex path reads the
  normal attribute before `shadowNormalBias`; the merged `map_surface_shadow`
  geometry carried position only, so the normal read as the zero vector.
- **One stripe of resampled pixels slid across the screen.** three sizes the
  backing store as `floor(css × ratio)` and leaves the CSS box at full logical
  size, so a fractional device-pixel ratio stretched every frame by ~1.0006. The
  box is now sized to the backing store.
- **The Floating Disc neither spun nor showed its beam.** `TurretSpins` and
  `DiskLaser` were never parsed; `disk.hva` is single-frame, so no animation path
  was involved. The disc now uses retail's permaspin turret (+8/256 of a turn per
  frame, aiming discarded) and declares its laser.
- **The dug-in tank vanished into the Tank Bunker.** Entering `NATBNK` went
  through the shared limbo path, which drops the object from the world — and
  renderables are keyed on world membership. Limbo now takes a `keepRendered`
  flag, and the bunker's art opens around the tank.
- **An empty Tank Bunker rested wide open**, and its own art covered the tank
  inside it.
- **Yuri's superweapon cursors were RA2's.** Psychic Reveal, Spy Plane, Genetic
  Mutator, Psychic Dominator and Force Shield were aliased onto Storm/Nuke/Iron
  because their frames were thought missing. They sit at frames 450–511, past the
  end of RA2's 450-frame `mouse.shp`, in YR's own 517-frame sheet — which is now
  loaded.

### Fixed — combat and targeting

- **A garrisoned building was invisible to every passive scan.**
  `canPassiveAcquire` read the building's own `Insignificant`/`ThreatPosed`, and
  every occupiable civilian is `Insignificant=yes`. Retail reads what is *inside*
  it (`TechnoClass::GetThreatValue`).
- **A garrisoned building could not answer the infantry attacking it.** Not the
  retaliation gate — the range measurement. Distances are centre to centre and a
  building's centre sits half a foundation from the cell a shot crosses to, so a
  building now gets the same range allowance when it shoots as when it is shot at.
- **Gattlings reached their top weapon in seven seconds instead of
  twenty-seven.** The escalation ignored `Stage1..StageN` and stepped every 54
  ticks, and an elite Gattling was no faster than a green one. The timer now
  follows `GattlingRateUp`/`RateDown` against the rules' stage thresholds.
- **Kills from a garrison or a bunker promoted nobody.** A building is
  `Trainable=no` and carries no veterancy trait, so the kill dispatch found
  nothing. `RegisterDestruction` ends its chain with a building branch that
  credits the *occupant* who fired.
- **The Magnetron was a pin, not a beam.** A hardcoded 40-tick freeze, a flat
  15% of max strength on release, and no friendly check — force-firing it froze
  your own tanks. Retail's `[LocomotorBeam]` lifts, drags and drops, and its
  locomotor CLSID is `JumpjetLocomotionClass` piggybacked, not a Magnetron
  locomotor.
- **The Magnetron lift was corrected against the decompile.** Arrival within 20
  leptons of the manipulator is itself a drop trigger, and the fall accelerates.
- **The Magnetron's hold was a timer that nothing could refresh.** Lifting sets
  the victim's zone to Air; the beam weapon declares no `AA=`, so the weapon could
  never re-acquire and the victim rose a fifth of the way and dropped. The hold is
  now a link.
- **Debris and the Psychic Dominator detonated as Weather Control strikes.**
  The 13th argument of warhead detonation is the storm flag — it suppresses the
  `AnimList` explosion, skips verses against bridges and walls, and makes the
  renderer draw a lightning bolt with thunder. Both callers passed it wanting
  only the first of the three.
- **The Mastermind's overload never ran anywhere in the game.** The keys were
  read from `[General]`; retail keeps them in `[CombatDamage]`. Victims are now
  marked, and the controller burns.

### Fixed — economy and production

- **Idle harvesters never went back to work.** Every exit from the gather and
  return tasks lands the harvester in Idle, but the only Idle branch that re-armed
  it required a flag that only a player Move/AttackMove/ForceMove/Scatter order
  sets. A bot issues none of those, so any harvester that lost its queue stalled
  permanently.
- **The Superweapons lobby option removed the battle labs from production.** It
  acted in `isAvailableForProduction` and all three labs carry
  `SuperWeapon=ForceShieldSpecial`, so with the option at its default (off)
  `GATECH`, `NATECH` and `YATECH` were unbuildable in a default game.
- **…and the corrected rule.** The decompile says the checkbox bans the
  superweapon *building* too, exempting only `[AI] BuildTech` — otherwise a human
  could buy a Psychic Dominator that grants nothing.
- **Yuri had no mining.** The engine knew only "`Slaved` means harvester,
  `Enslaves` means refinery". The miner could not be ordered onto a patch at all,
  because the gather order demanded a harvester. It is now orderable, relocates,
  and its slaves follow it.
- **The Slave Miner ignored where it was pointed**, and its slaves were noisy.
  The harvest cursor is decided from `ResourceGatherer` + `ResourceDestination`,
  not from the unit's class.

### Fixed — buildings and pathing

- **Any tank could drive across any war factory, refinery or civilian
  outpost.** `NumberImpassableRows` was applied to every mover; retail consults
  `BuildingClass::IsCellImpassable` on two conditions, gated by radio contact.
- **An explicit `NumberImpassableRows=0` blocked the whole building.** The key
  was parsed with the ini default 0 and read through `impassableRows ||
  foundation.width`, so `[NATBNK]`'s deliberate 0 — its own comment says it means
  "not the default" — blocked everything.
- **Only a strip at a war factory's edge was drivable.** There is a third branch
  in `UnitClass::IsCellOccupied` that opens a Bib building's door column; the exit
  also came off the roof.
- **A unit leaving a factory decided the exit was over by a blocker test**
  rather than by asking the factory, which released the factory link at the wrong
  moment.

### Fixed — desktop shell

- **No menu music, and half the options panel out of reach.** `?shell=1` is a
  desktop dev aid but `isNativeShell()` could not tell it from the real shell, so
  the boot path skipped the audio-permission dialog.
## [0.2.0] — 2026-09-02

Eleven changes. Four Yuri's Revenge mechanics whose rules keys the engine never
read at all, then two correction rounds against the decompile of the retail
binary.

### Fixed — rules keys that were never parsed

- **Industrial Plant did nothing.** `[NAINDP] FactoryPlant=yes` and its six
  per-category `*CostBonus` keys were unread. `TechnoRules` now reads them,
  purchase value multiplies `Cost` by the owner's stacked plant bonuses
  (`HouseClass::CalculateCostMultipliers` semantics) and the queue charges that
  price. Build time still follows raw `Cost`, so the plant changes what is paid,
  not how long it takes.
- **A Mastermind could hold any number of units for free.**
  `OverloadCount` / `OverloadDamage` / `OverloadFrames` were unread. The
  controller now falls into the retail tier for its controlled count and takes
  that tier's damage on that tier's cadence — 3 free, 4–6: 50 per 60 frames,
  7–10: 100, 11+: 500 (lethal at `Strength=500`) — and a controller the burn
  kills plays `MasterMindOverloadDeathSound`. The countdown is hashed for
  lockstep.
- **The Floating Disc lasered buildings like any other unit.** `DrainWeapon`
  and `Drainable` were unread. A drain weapon now opens a *link* instead of
  firing a projectile: a drained refinery streams `DrainMoneyAmount` credits to
  the disc's owner every `DrainMoneyFrameDelay` ticks, a drained power building
  is forced to Low power, a drained defence cannot fire. The link breaks on
  range, death, or the target turning friendly; one drainer per building.
- **Open-topped transports fired one borrowed weapon.** The Battle Fortress
  used to take its strongest passenger's weapon at ROF divided by the passenger
  count. Retail lets *every* passenger fire its own weapon, on its own cooldown,
  at its own target. `OpenToppedTrait` now hosts one gunner per eligible
  passenger, with `OpenToppedRangeBonus` and `OpenToppedDamageMultiplier`;
  `FireInTransport=no` weapons and effects a transport cannot proxy (mind
  control, temporal, limbo-launch, spawner) ride without firing, and the
  transport keeps its own gun at full rate.

### Fixed — corrections against the retail decompile

- **A draining disc kept its laser.** `TechnoClass::SelectWeapon` never offers
  the drain weapon while a link is up but does return the primary, so the disc
  goes on shooting other things. Starting a link also frees the target's own
  mind-controlled units.
- **Battle Fortress deploy weapons and passenger bonuses.**
  `InfantryClass::GetDeployWeaponIndex` returns `DeployFireWeapon` while in an
  open-topped transport, so a GI fires Para and a Guardian GI its missile
  launcher from inside. Passengers fire "as-is" — their own promotion and crate
  firepower — while kill credit stays with the Fortress, and Yuri clones turn it
  into a five-link Mastermind whose links are drawn. Controllers are also
  released on `NotifyDestroy`, which a limboed passenger dying inside a
  destroyed transport otherwise skipped.
- **Industrial Plant prices were a credit off.** `TechnoTypeClass::GetCost`
  truncates with `_ftol` and the running plant product is a float32 house field,
  so a plant makes a 1750 Mastermind cost 1312, not 1313. Rounding half-up in
  doubles was wrong on both counts. `FactoryClass::DemandProduction` also fixes
  the refund basis when the item is *queued*, so a plant destroyed mid-build no
  longer changes what the finished unit refunds — and the bot now compares its
  credits against the charged price instead of raw `Cost`.
- **Mastermind overload restarted its countdown on every capture.**
  `CaptureManagerClass::HandleOverload` reads as a free-running countdown: the
  constructor sets 30 frames, every expiry reloads `OverloadFrames[tier]`, and
  nothing else writes it. Capacity comes from the weapon, and the cue fires on
  the first hit.
- **The drain link was held by range.** `UnitClass::Update` ends a link by
  geometry alone: every 16th frame, is the building on the drainer's own tile
  still the drained one? Nothing reads a range. Money is paid on the global
  frame counter, and the `DISKRAY` animation is drawn.
- **Temporal erase credited only one of the two.** `TemporalClass::Update`
  gives the eraser its own experience from the raw target cost *and then*
  registers the destruction, so a Chrono Legionnaire firing from a Battle
  Fortress scores for both. The Fortress also closes to the passenger's range.
- **A draining disc could not be ordered to shoot its victim.** The previous
  round had added a special case retail has nowhere: `SelectWeapon` never reads
  `DrainTarget`. Removed.
