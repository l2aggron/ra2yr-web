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
