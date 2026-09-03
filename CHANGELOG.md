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
