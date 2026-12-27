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

## [Unreleased]

Not released: `redalert2/package.json` still says `0.7.1`.

This release turns a skirmish port into a game with a campaign. Both Yuri's
Revenge campaigns start from the main menu, two or more players can finish a
match over a local network without drifting apart, and a saved game stores the
state of the match. Under that, the skirmish went through a type-by-type
comparison with the retail binary.

### Known limitations

- **Ten of the fourteen missions are not proven winnable by honest play.** Every
  mission loads and reaches both its victory and its defeat in an automated run,
  but that run destroys most enemies directly, so it proves the mission scripts
  and not the balance. Four are won with only the forces that the map gives or
  the player builds: Allied missions 1, 3 and 6, and Soviet mission 6.
- **Only the two Yuri's Revenge campaigns are in.** The Red Alert 2 campaigns are
  not.
- **Computer opponents in a skirmish are still the bot, not retail's AI.** The
  computer houses inside a mission do follow retail's teams and scripts.
- **A room code needs a pairing server, and none is configured.** Without one the
  code field is disabled. A match is set up with the pasted invite or the QR code.
- **A save made during a match does not load in a build with another state
  version.** The save at the start of each mission does.
- **The mission movies come from the import script.** The import inside the browser
  does not convert them.
- **Some Magnetron cases and building animations still differ from retail**, among
  them a lifted transport whose passengers should keep firing and a vehicle lifted
  off a high bridge.

### Added: the campaign

- **Both Yuri's Revenge campaigns, seven Allied and seven Soviet missions**, from
  Single Player in the main menu, with the retail choice of side and difficulty. A
  victory leads to the next mission of the same side. A defeat offers the mission
  again.
- **The missions run on their own map data.** The map supplies the houses, their
  alliances and credits, the preplaced units and buildings, the triggers, the
  teams with their scripts, and the reinforcements by road, transport, paradrop or
  chrono. Computer houses build the members that their teams lack, rebuild their
  bases and answer an attack on them.
- **The mission is told as retail tells it**: the loading picture with the
  objectives, the briefing, the full-screen movies, the radar transmissions, the
  text and the spoken lines, and the single-player score with rank and par time.
- **Difficulty changes the campaign.** Firepower, armour, rate of fire, credits and
  the triggers follow the chosen level.
- **Base gates open for their owner and close again.**

### Added: saving

- **A save stores the state of the game instead of a replay of it.** This covers
  campaign missions and skirmishes against bots. Loading does not run the match
  again from its beginning. A skirmish with a custom bot or a custom bot difficulty
  still saves a replay.
- **Each mission leaves a save at its start.** It survives a new build.

### Added: network play

- **A match no longer drifts apart in silence.** The players compare a hash of the
  whole game state as they play. A difference stops the match, names the tick and
  saves a report on each machine.
- **Commands are scheduled ahead by a delay measured from the connection**, so a
  slower link does not stall every turn.
- **A player who disconnects is handled the same way for everyone.** The others see
  a waiting dialog, and after a timeout the drop applies on one agreed tick.
- **Different builds, rules or mods cannot start a match together.** The room
  refuses them with a reason.
- **Two players can pair by a six-character room code** where a pairing server is
  configured. The pasted invite and the QR code still work without one.

### Changed: the skirmish, compared with retail

The entries under **Fixed** below describe the first part of this work in detail.
Since then every unit, building and superweapon of the three sides was compared
with the retail binary. What a player is most likely to notice:

- **Movement.** Hovercraft accelerate, bob and steer as in retail. Ships use their
  own movement. Vehicles brake before a stop and react to slopes. MiGs fly through
  their target and turn, and never hover. Crawling infantry is slower. The Chrono
  Miner teleports as retail does.
- **Stealth.** Cloaking and submerging go through retail's stages, and a detector
  reveals a hidden unit only to its own house.
- **Weapons and damage.** Units choose between two weapons, and pick targets by
  threat, as retail does. The Prism Tower, the Tesla Coil and the Gattling Cannon
  keep retail's timing. A Virus kill leaves its gas cloud. Radiation fades every
  frame. Bridges collapse by a chance roll.
- **Yuri.** Slave Miners, freed slaves, the Tank Bunker entry, the Chaos Drone gas,
  the Bio Reactor crew and the Terror Drone follow retail through their whole
  course. A captured unit can enter a transport.
- **Superweapons.** The Force Shield covers only allied buildings in its radius. The
  Psychic Dominator draws its shockwave. A launch raises its radar event. The lobby
  now has superweapons on, which is retail's default.
- **Economy.** Harvesting, unloading and ore values run at retail's rates. An oil
  derrick pays on retail's schedule. Low power slows building half as much as
  before.
- **Buildings.** A destroyed or sold building leaves retail's crew, Yuri's
  buildings included. The war factory holds the next vehicle until its door has
  closed. A garrison leaves in retail's order.
- **The end of a match.** Defeat with Short Game on and off, the wait before the
  score screen, the score itself and the layout of its table follow retail.
- **What you see and hear.** Vehicles are lit from the lower left, as in retail.
  Order lines, lasers, tints, health pips, cursors and shadows on bridges were
  redrawn from the binary. Eighteen Yuri's Revenge sounds that were never read now
  play, and the announcer queues and interrupts its lines as retail does.
- **The bot.** It rebuilds a lost refinery, keeps a second ore collector, uses
  superweapons and attacks buildings. A full match of each side against each side
  reaches the score screen.
- **The menu of a Yuri game has Yuri's artwork**, not the Soviet one.

### Fixed since then

- **Four ways for a match to stop dead**: a Gap Generator being placed, a unit
  retaliating against a target that had just died, a harvester on an Aboreus ore
  cell, and an endless threat scan in two missions.
- **Crates placed by the map did nothing when picked up.**
- **Boris could not call an airstrike on a friendly building.** Retail allows it when
  the attack is forced.
- **Opening the in-game menu made the cursor jump.**
- **F11 did not enter full screen on some scaled displays.**
- **A damaged campaign save locked the game** with no message and no way back.

### Fixed: the first part, in detail

- **A computer-controlled unit sniped from outside its sight never turned
  round.** Retail `TechnoClass::ReceiveDamage` (`0x701900`) drops a retaliation
  beyond weapon range only for a house that `IsControlledByHuman`, and only past
  `Sight + 0.5` cells; an AI house has no distance term at all. The port applied
  the human cut-off to every house.
- **Harvesters boxed each other in at a busy refinery.** A refused harvester
  aimed at the single art `QueueingCell`, so late arrivals parked "close enough"
  on the pad's own exit cells and the unloading harvester could not leave — four
  bot harvesters standing forever, each holding a live task. Retail
  (`Mission_Harvest` status 2) parks a refused harvester on a *free* cell near
  the refinery and re-asks for the dock every ~15 frames. The waiting cell is now
  a ring search that skips occupied cells, the pad and its exits; a waiter
  already on a valid cell stays put; a teleport without `keepDock` releases the
  dock reservation.
- **A power plant under a Floating Disc drain kept turning.** Retail keeps a
  second power-online test beside the brownout: a `PoweredSpecial=yes` building
  is offline while its owner is blacked out or one of the owner's power producers
  is being drained (`BuildingClass::IsPoweredActive 0x4555D0` on
  `HouseClass::IsBeingDrained` set by `0x508C30`), and `UpdatePowerAnims
  0x4549B0` then clears every anim slot whose art declares `<Prop>PoweredSpecial`
  and plays the `LowPower` family instead. Stock art puts that flag on exactly
  the `ActiveAnim` of `GAPOWR`, `NAPOWR` and `NANRCT`. The port parsed none of
  it. `YAPOWR` declares no flag and keeps animating, as in retail.
- **No building's power output had ever followed its health.**
  `HealthTrait.applyHitPoints` notified the world traits with the *object*-trait
  `NotifyHealthChange` symbol, while the world `PowerTrait` listens on the world
  family's own separate symbol — a different module with its own `Symbol()` call
  — so the world pass matched nobody and `PowerTrait`'s `onChange` arm never ran.
  Found by driving the game: a Bio Reactor shot from 700 to 350 hit points with
  five men aboard kept paying 650 where the spec wants `trunc(0.5 × 650) = 325`.
  Stated plainly, because it is a live economy change: every building whose
  output scales with health now does, for every house, damaged ordinary power
  plants included.

- **The Bio Reactor showed both of its two looks at once, so deploying it
  changed nothing on screen.** `[YAPOWR]` declares `ActiveAnim=YAPOWR_A` for the
  empty reactor and `ActiveAnimTwo=YAPOWR_B` for the garrisoned one, and retail
  draws exactly one: `BuildingClass::UpdateAnimations @0x4509D0:59-73` destroys
  slot 4 and plays slot 3 below one passenger, and the reverse at one or more.
  The renderable read no occupancy at all and ran both members together. Retail's
  gate has two further conditions this release also carries: the recompute stays
  out of the construction state (`CurrentBState`, `@0x4509D0:59-60`), so no
  building's `ActiveAnim`s are drawn over its own buildup or unbuild strip, and a
  destroyed building is excluded, so an occupied reactor killed on the tick no
  longer draws `YAPOWR_A` over its own rubble.
- **The tank bunker's back half was drawn in front of the tank inside it.**
  `SpecialAnimTwo=NATBNK_B` is retail's "anim behind" (`ZAdjust=-10`) and was
  landing 6.1 view units *in front* of the dug-in occupant: `animSortKey = ySort
  - zAdjust` negates `ZAdjust`, which orders a building's own layers correctly
  and inverts the occupant-relative case.
- **An infested vehicle took damage in silence.** Retail
  `ParasiteClass::Update` (`0x629FD0`) spawns a particle system at the victim on
  every damage tick of a non-organic parasite, and since `[DroneJump]` has no
  `Anim=` and `[Parasite]` no `AnimList`, that burst plus the rocking tilt is the
  *whole* visual of an infestation. The port modelled the burst in
  `ParasiteSparkFxHandler` and never constructed it — `WorldView` built the other
  five fx handlers and not this one.
- **Nothing in the game ever rocked.** De-obfuscation had folded two identifiers
  into one module-level `P` in the vehicle renderable: it started as `PI/4`, the
  rock amplitude, and was overwritten with the highlight intensity on every
  vehicle's first update — zero, globally and for good. Every rocker path
  (parasite, warhead `Rocker`, wall crush) computed a tilt that was drawn as
  nothing. The sim now owns the rock on retail's model: `TechnoClass::Rock`
  (`0x70B280`) sets a tilt speed of `(0.04 - 0.000025 × dist) × magnitude /
  Weight`, nothing under 0.01, saturating at 0.05, and `UpdateBodyTilt`
  (`0x70B570`) integrates it once a frame; an infested Rhino peaks at 8.6° over
  21 frames.
- **A Mastermind overloading itself showed nothing on the hull.**
  `CaptureManagerClass::HandleOverload` (`0x471A50`) does two visible things on
  every damaging tick that the port skipped: five `DefaultSparkSystem` bursts at
  the controller (±200 leptons in the ground plane, raised 100) and a direct
  write of `RockingSidewaysPerFrame` of ±0.015 (tier 1) or ±0.03, sign by a 50 %
  roll, when the hit leaves the unit alive.
- **The Magnetron's hold was not an attack, so the turret snapped away and Stop
  did nothing.** `GetFireError` (`0x6FC0B0`) answers `REARM(3)` for the holder —
  a soft error `ValidateAttackTarget` (`0x7087C0`) never drops a target on — so
  in retail the attack stays alive, the turret keeps facing the victim, and no
  second beam is fired; every `ReleaseLocomotor` caller is an end of that attack,
  `EnterIdleMode` (`0x7389BF`, the Stop order) included. The port read the victim
  as an illegal target from the first tick.
- **A lifted victim could not be shot, and it flew onto the Magnetron itself.**
  The port took the victim out of its cell, and `Warhead.detonate` enumerates the
  raw occupation set, so a unit in no cell was invisible to every warhead. Retail
  never flies the victim onto the lifter either: `ImbueLocomotor` (`0x710000`)
  sets the lifter as destination, but `JumpjetLocomotionClass::MoveTo`
  (`0x54B1C0`) replaces it with `MapClass::NearByLocation` (`0x56DC20`), a spiral
  from the lifter's own cell keeping only cells `IsClearToMove` accepts with
  occupants counted — and the Magnetron occupies ring 0. The victim now keeps its
  cell while airborne and lands beside the lifter.
- **A Magnetron and its victim walked across the map in a lift-drop-lift
  chain.** The arrival release in retail's Cruising handler (`0x54C1CB`: `push 1;
  call 0x70FEE0`) clears the lifter's target — of eleven release sites only
  `BulletClass::Detonate` passes 0 — after which `Mission_Attack` (`0x4D4DC0`)
  goes to `EnterIdleMode`, and `[TELE] CanPassiveAquire=no` keeps the idle
  Magnetron from picking the same tank back up. The port dropped the victim and
  left the attack order standing, so the tank sat inside `MinimumRange=3` and the
  ordinary attack loop backed the Magnetron off and re-fired.
- **A Magnetron drop dealt lethal damage and killed nobody.**
  `MagnetizedTrait.land()` spent it through `HealthTrait.inflictDamage`, which
  only moves hit points; every kill in the engine runs through
  `Warhead.inflictDamage`. The crush now goes through `[CombatDamage]
  CrushWarhead`. The same run exposed why it read as "0 hit points and alive":
  `FallingDamageMultiplier` and `CurrentStrengthDamage` were read from
  `[General]`, where the stock 1.001 rules do not keep them, so the damage was
  sized off the faller's *maximum* strength — exactly 400 against a 400-hit-point
  target. Both keys moved to `CombatDamageRules`.

- **The dropped vehicle always survived, whatever it landed on.** Retail's
  Crashing handler (`0x54CA90`) kills a dropped vehicle when a Unit or Building
  sits in the cell, or when the cell's land Cost for the faller's own `SpeedType`
  is zero — water for a tank, land for a ship, `Wheel` standing in for an
  aircraft (`0x54CA90:99-103`); only clear passable ground leaves it unharmed. A
  beach-side drop used to park a Grizzly afloat and the Magnetron's kill credit
  never fired. The verdict is taken *before* the crush, so an emptied cell cannot
  save the faller, and the removal goes through `Game.destroyObject` with the
  lifter as killer, so veterancy is credited.
- **Boris' MiGs always came from the north.** `chooseEntryPoint` read
  `Player.startLocation` — an index into `map.startingLocations` — as
  coordinates, so every distance was `NaN` and the owner-edge choice fell through
  to the same edge every time.
- **The designated building showed no tint, and the strike was silent.** Nothing
  rendered `Techno.airstrikeMark`, and `TriggerActionFxHandler` was never
  constructed, so `TriggerSoundFx` and `TriggerAnim` went nowhere. The mark is
  now drawn as the `[ColorAdd]` triple applied as extra light at constant
  intensity — it survives a global relight and yields to the Iron Curtain — and a
  `TriggerSoundFx` carrying no tile plays on the effect channel instead of
  warning.
- **The planes flew on to a target Boris had stopped painting, and could cross
  it twice on the way out.** `TechnoClass::SetTarget` (`0x6FCDB0`) calls
  `AirstrikeClass::ClearTarget` (`0x41DB40`) when the designator's target
  changes, and retail re-tasks the survivors toward the edge they entered from
  with mission Retreat; the port only flipped a flag, so the run was
  indistinguishable from a delivered strike. The retreat is now drawn off the
  stored launch lane rather than a ray through the entry point — the commonest
  abort of all, the strike's own bomb killing the building, used to turn every
  plane back over the wreck. A plane past the target keeps its outbound leg, with
  a margin of the turn radius plus the break lag, speed-proportional and clamped
  to half the approach; the abort sound belongs to the designator's death alone,
  and a limbo (`NotifyUnspawn` from `Game.limboObject`) clears silently.
- **Re-pointing a strike lost the team, and two quick flares halted the sim.**
  The cancelled flight's unspawn callback still fired once its `MoveTask`
  finished its stop manoeuvre, so every re-pointed team vanished, and the new
  lane ran straight from the plane to the exit tile, missing the second building
  by eight tiles. A second re-point inside the ~120 ticks the cancelled task
  takes to stop hit `Task.cancel` on a `NotStarted` `TaskGroup` with children,
  which throws — and with `Flare` ROF at 60, two quick target clicks did it.
- **The bombing run fired no missile.** It detonated a bare warhead, so no
  `AirToGroundMissile` was created, no `PrimaryFireFLH` muzzle point was used and
  no `WeaponFireEvent` went out for `[Maverick3] Report=MigAttack`. The run now
  fires the plane's own primary weapon through the normal path, with the trait
  still owning the `Burst`/ROF cadence.
- **An elite strike entered as one aircraft.** The whole team shared one entry
  cell and every plane released on the same tick; retail picks a cell per plane
  inside the spawn loop. Retail also selects the designator only against a
  building whose type has `CanC4=yes`, where the port selected against any
  building.
  (The first part of this strike, driven from its six ini keys, already shipped in
  0.7.x and was missing from that changelog.)

- **A superweapon building that holds no super weapon kept its dish shut for the
  whole match.** The charge arm bailed out when `getSuperWeapon()` was undefined,
  so the building held `SuperAnim` — the shut one-frame dish. ModEnc's
  `ChargedAnimTime` says retail does not check whether the weapon exists and
  enters the `SuperAnimThree` phase straight after buildup, the open looping
  dish. That state is reached by a captured superweapon building and by every one
  of them in a superweapons-off lobby, and a Psychic Dominator frozen shut is
  exactly what was reported.
- **All six superweapon buildings kept their lights blinking through a
  brownout.** `setPowered` let the SUPER branch swallow the `ActiveAnim`
  handling, while every other building stops them; `ActiveAnimPowered` defaults
  to yes and none of the six overrides it.
- **An animation whose art is missing stayed in the world, invisible and
  permanent.** `createMainObject` caught `MissingImageError`, warned once and
  returned undefined; the `Animation` was then never built, so `isAnimFinished()`
  compared undefined to `STOPPED` and was false forever, and `TransientAnim`
  never removed the object. Measured rather than suspected — the Dominator
  scenario was run with `createMainObject` forced to return undefined for
  `PDFXCLD`, and the obvious assertions stayed green for the full eight seconds.
- **A unit under a bridge and a unit on it traded fire forever, and neither
  died.** `RangeHelper` carried no bridge term at all, so a unit under a deck
  acquired and aimed at anything above it, and the one gate that existed ended
  the task, so the pair re-acquired each other on every scan. The three rules of
  `TechnoClass::CheckTargetLOS` (`0x6F7220`, `gamemd.exe.c:628380-628464`) are
  ported: a floor target in a bridge cell is measured at deck height, a shooter
  in a bridge cell below the deck reaches nothing at or above it, and an arcing
  weapon may not lob more than three levels onto a bridge cell. The gate runs on
  all three paths into firing and at acquisition, so a pair that can never trade
  fire is never acquired, and a shooter is measured at its real firing position
  rather than at ground height in a bare cell.
- **A shell crossing a bridge flew straight through the deck.** The
  deck-crossing test looked up the bridge only on the tile the projectile
  entered; retail's `BulletClass::Update` (`0x4666E0`,
  `gamemd.exe.c:82608-82624`) tests the cell it *left* as well. Nothing clamped
  the bullet afterwards either — `Projectile.update` repositioned for
  `CollisionType.Wall` only — so a bridge hit detonated wherever the step
  happened to end, a level under or over the deck.
- **A blast on a bridge killed what stood underneath it.** The filter skipped
  on-bridge units for an `UnderBridge` collision, had no converse rule, and was
  inert whenever `collisionType` was `None` — which is every superweapon,
  `CellSpread` splash and debris chunk. Retail's `MapClass::DamageArea`
  (`0x489280`, `gamemd.exe.c:110080`, `:110120`) never consults the collision: it
  classifies by the detonation's own altitude over the blast cell, admitting the
  on-deck chain above half the deck elevation and the ground chain at or below
  it. Air-zone objects stay exempt, as retail keeps them out of both chains.
- **A click near the end of a bridge sent the unit onto the bridge.** The deck
  pick was screen proximity with nothing to lose to: any pixel within 72 px of a
  deck's drawn centre chose the deck, even with the pointer on ordinary ground —
  and the bank cell one step beyond a high-bridge head stands at the deck plane
  and carries no bridge, so the order was silently retargeted one cell up-span
  with the cursor, `isValid`, `isAllowed` and `isEligibleTile` all happy about
  the wrong tile. A deck is now taken only where it is at least as close as the
  hovered ground tile's own projected centre and the pointer resolved onto it;
  ties go to the deck, measured live at two zooms.
- **The deck sprite painted over a unit standing level with it.** Bridge
  overlays draw with `depthTest` off, and the draw bucket keyed on the `onBridge`
  flag — which the cell just beyond a bridge head does not carry even though it
  stands at the deck plane, so driving across the head made the sprite pop. The
  bucket is now a height test over the 3×3 around the unit's tile, lifting only
  over decks drawn behind-or-level with the unit in isometric order (a deck in
  front must never occlude, since it draws without depth testing).
- **A vehicle on a bridge cast its shadow on the ground beneath it.** A high
  deck sits four tile-heights above the ground quad, and one shadow map darkens
  every receiver behind a caster along the light, so a tank on the deck also
  darkened the terrain 1.7 tiles down-right of it. Retail draws a ground unit's
  shadow flat at its own coordinate (`LocomotionClass::Shadow_Point 0x55A8C0` →
  `ObjectClass::GetHeight 0x5F5F40`, which subtracts `BridgeHeight` when
  `OnBridge`). Both receivers now use a reach-limited `ShadowMaterial` that
  ignores occluders past a set height.
- **Tall vehicles lost the far end of their shadow.** The two taps of the
  reach-limited mask share one `vDirectionalShadowCoord.xy`, so they are two
  points on one light ray: descending `h` costs `h / cos(light, up)`, and the
  shader multiplied by `cos` instead. That made the reach short by `cos² =
  0.4771`, so the stated 3 tile-heights acted as 1.43 — a Rhino at 1.15 fitted
  under the broken ceiling, an MCV at 1.88 lost 55 % of its ground shadow and a
  Battle Fortress at 2.29 lost 38 %, each truncated at the far down-light end.
  The reach is now 3.5, inside the window a census of every casting type gives:
  3.16 (`CARRIER`, the tallest ground caster) to 4.00 (the high bridge deck).
- **A complex building's shadow was dragged off its plane by its own art.**
  Retail draws the two halves of an animation layer with two sort keys:
  `AnimClass::Render` (`0x422CA0`) feeds the slot's `ZAdjust` to the body blit
  (`gamemd.exe.c:31424`) while the shadow blit (`:31443-31462`) deliberately
  omits it and takes `-2 - ZCoordToScreenY(GetHeight())`, so every layer's shadow
  lands on one common height-derived plane. Both art-key depth sites here
  translated the layer container, which carries the colour mesh *and* its sibling
  shadow mesh. The Psychic Amplifier shows it worst — that building's whole
  silhouette is authored into its `ActiveAnim`'s shadow half, and
  `ActiveAnimZAdjust=-60` ranks the slot.
- **A Brute mutated on a bridge appeared on the ground under the deck.** Retail
  `AnimClass::Update` (`0x423AC0`) re-reads the cell after `Unlimbo` and marks
  the new man `OnBridge` when the cell carries a bridge whose floor is strictly
  below the animation's Z; the trait here captured the victim's bridge state for
  the obstacle test and then dropped it at `spawnObject`, which sets only the
  tile. The mark, the deck elevation and the zone now move together. The zone is
  read off the surface underfoot rather than off the mark, because a low bridge
  withholds the mark under retail's strict test — deriving the zone from that
  absent mark read the *water* the bridge spans, which made the Brute a naval
  object, unable to rejoin the deck and without its death sequence.
- **The cursor picked the wrong tile away from the centre of the screen at any
  zoom but 1.** The engine carried two pointer inverses: `RaycastHelper` goes
  through the real camera and is right at every zoom, while
  `MapTileIntersectHelper` and the iso fallback in `WorldViewportHelper` used the
  raw camera pan with no zoom term at all. The error is `|point − viewportCentre|
  × (zoom − 1)` — zero at the centre, 8 tiles at the corner measured at zoom 2 —
  which is why the 1:1 pixel-scale option could not fix cursor precision: the
  pointer path never reads the pixel ratio. Both hand-rolled inverses now un-zoom
  about the world-viewport centre and add the pan the camera actually applied,
  taken from `WorldScene.getSnappedPan()`.
- **Under pointer lock the software cursor ran slower than the mouse.** The
  position accumulated `movementX/Y` — CSS pixels — into logical pixels, so in
  Native pixel scale 300 px of mouse moved it 200 px on screen. Every mouse
  position now derives from the client rect rather than `offsetX`, which only
  Chromium un-transforms.

### Added

- **The Magnetron can lift aircraft.** Retail capture is Unit *or* Aircraft:
  `ReleaseLocomotor` sets `IsCrashing` on any airborne victim, and
  `FlyLocomotion` wrecks `AirportBound` types and lands the rest, while arrival
  puts every type down intact. A prerequisite came out of the same work —
  `MoveTrait` now skips locomotor ticks while movement is disabled, without which
  `WingedLocomotor.tickStationary` crashed a Harrier the moment the hold lifted
  it off the ground.
- **Pulsing range rings under an armed superweapon cursor.** Stock YR 1.001
  draws a house-coloured ring set of the superweapon's `Range` key under the
  pointer while Action Lines is on
  (`TacticalClass::DrawPlacementCircles 0x6DBE20`); `SpecialActionMode` only set
  the cursor, so the Genetic Mutator and Psychic Dominator showed nothing on the
  terrain. `floor(LineMultiplier·Range)+1` circles of radii `i/LM` tiles, the
  player colour lerped toward black by retail's `Color_Lerp` (`0x6612C0`,
  `c += w·(0−c)/256`, counter ±10 a frame), each ring one step ahead of the
  previous. Note that these are the weapon's `Range`, not the effect footprint —
  5 cells for the Mutator, 1.4 for the Dominator.
- **A HUD Scale control, back in Native pixel scale.** In Native the logical
  viewport is the window in device pixels, and browser page zoom moves
  `devicePixelRatio` and the CSS window size by reciprocal factors — measured:
  zoom 1.25 took dpr 1.5 to 1.875 and `innerWidth` 1186 to 949, product unchanged
  — so page zoom could never move the layout, and the OS display scale cannot be
  recovered from the DOM at all. The game therefore owns the gesture: Ctrl+wheel
  walks a UI scale through Chromium's own presets, Ctrl+0 resets, and Options
  shows it as **HUD Scale**. Scaled mode is untouched and keeps the browser's
  zoom.

### Changed

- **The Psychic Dominator runs off its animations instead of an invented
  countdown.** Retail's state machine (`0x53AE50` / `0x53AF40` / `0x53B080`) has
  no tick countdown: the blast fires when `DominatorFirstAnim` reaches
  `DominatorFireAtPercentage` of its frames — at the latest when that anim runs
  out — the damage is `DominatorWarhead` over its own `CellSpread`, and the
  capture sweeps `min(DominatorCaptureRange, 10)` cells with the
  `CanBePermaMindControlled` predicate, creating no controller link and consuming
  no capacity. The sequence ends off the second anim's own tail. The invented
  45-tick deferment and 30-tick blast shield are gone, and the capture footprint
  is retail's `CellSpreadCount` (9/21/37) rather than a Chebyshev square.
- **Area guard scans twice a unit's range, capped at 16 cells.** Retail
  `GetGuardRange(1)` (`0x707E60`): `GuardRange` when the type sets one, else the
  longer of the two weapon slots, doubled and capped at 4096 leptons; the port
  had `min(15, 2g−1)` over a selected-weapon-only maximum. The plain idle reach
  stays the weapon range, which is retail's `ThreatType::Range` scan falling
  through to `IsCloseEnough`.

### Tooling and verification (not player-facing)

- **Live checks became committed scenarios.** `redalert2/e2e/` now carries a
  shared Playwright driver (`bun run e2e [--list] [name …]`, a persistent profile
  per scenario, `__ra2debug` wrappers, engine enums re-exported from `src/` so a
  renumbering cannot desync a scenario, a fail-fast `expect`/`table` reporter,
  every knob from the environment) and roughly three dozen scenarios covering the
  behaviours above. Before this, every fix was proved by a probe written into the
  session scratchpad and gone with it.
- **A run leaves a watchable recording.** `E2E_VIDEO=1` records the scenario's
  context to `e2e/out/<name>-<timestamp>.webm`; `setLobbySpeed` drives the lobby
  slider and the boot fails if the read-back tick multiplier disagrees;
  `markAction` plus an ffmpeg cut drop the boot; `frameCast`/`revealCast` put
  every actor on screen and out of the shroud before the mark; captions are
  written through the game's own debug-text HUD (raised to 20 px, previous lines
  sliding down and greying rather than being replaced) so a clip says what it is
  proving.

- **A limit watchdog that actually resumes.** A detached PowerShell process
  reads `quotaLimits.resetsAt` and `rateLimitType` out of the transcript, sleeps
  out the five-hour window and resumes the session — in the orchestrator's own
  permission class, through `Start-Process` with stdout, stderr and stdin
  redirected to real files — and it keeps ticking rather than standing down after
  one wake. `-TestResume` runs the action path on demand, which is what the first
  version lacked: it detected a real limit to the second and then failed six
  resumes in silence.
- **Agent and hook rollout under `.claude/`.** A `safe-destructive` hook that
  denies the shapes the CLI's own guard would stop to ask a human about; the
  `implementer` agent type (Opus 5, medium effort) and the fan-out-free
  `doc-worker`; the dispatch prompt template taken from konung-flow after the
  `.md` form broke every spawn.
- **Checks that could not fail, fixed.** `framesOf` built its pattern with `\d`
  inside a template literal, so every "real artmd section" superweapon test ran
  against a one-frame fallback instead of the frame counts it quoted; the
  Dominator's dish is now pinned against the real transition table with all six
  buildings' `LoopCount=-1` read from the ini rather than retyped; the drain
  round's AC-2 counts reads of the weapon range instead of relying on a fixture
  that crashed; a break watch gates on sampling *density* rather than an absolute
  frame count; pixel assertions are fractions of the box actually read rather
  than absolute counts against a viewport-clamped strip; the `Cloneable` source
  scan got a timeout that fits what it does.
- **Stale baselines swept out of the criteria.** Forty task documents and
  thirty-five `kflow/specs/` verify lines no longer quote a fixed typecheck count
  as the target; they name the measurement. Every `AC-<n>` id in
  `BuildingActiveAnim.test.ts` and in `building-anim-layers.md` now names its
  owning task, after two tasks' numbering had collided in one file.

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
