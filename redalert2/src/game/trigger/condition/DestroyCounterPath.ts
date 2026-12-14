/**
 * Which retail loss-counter path an ObjectDestroy event takes. Retail 0x5F5390 (c:418993-419000)
 * calls RegisterKill(HouseClass*) 0x703230 when a source house exists and there is no destroyer
 * techno or it is not that house's; otherwise RegisterDestruction(TechnoClass*) 0x702D40.
 * The port reads the source house as `attackerInfo.player` and the destroyer techno as
 * `attackerInfo.obj` (built in Game.destroyObject). The house path has no DontScore gate;
 * the techno path counts only inside `if (!DontScore)`.
 * ceiling: the predicate matches retail, but several producers build attacker info that differs
 * from retail's source house / destroyer techno. Each divergence changes a count only for a
 * DontScore victim (any other victim is counted on both paths). Upgrade path: queue row 1.9f
 * `destroyer-info-producers` reroutes the producers so `obj`/`player` carry retail's destroyer
 * and source house.
 * - House path by construction, retail side not read: HospitalTrait.ts:81, GarrisonTrait.ts:313,
 *   TransportTrait.ts:123, EvacuateTransportTask.ts:161 (`{ player: unit.owner }`),
 *   DockTrait.ts:179 (`{ player: building.owner }`), CabHutTrait.ts:71 (`{ player }`).
 * - House path in the port, techno path in retail:
 *   (a) shrapnel/airburst sub-bullets: Game.createLooseProjectile sets `fromObject = undefined`
 *       (Game.ts:670) and the detonation passes `{ player: fromPlayer, obj: undefined }`
 *       (Projectile.ts:1126-1128); retail builds the child with the parent bullet's Owner
 *       (c:84823-84830) and the detonation passes Owner and Owner's house (c:84305-84315).
 *   (b) spawned missiles: MissileSpawnTrait.ts:47-48 and AirSpawnTrait.ts:217 pass
 *       `obj = missileBlastScorer(launcher)`, undefined once the launcher is dead; retail's
 *       destroyer is the missile itself (c:636206).
 *   (c) a shooter that changed owner while its shot flew: Game.createProjectile freezes
 *       `fromPlayer` at fire time (Game.ts:647-648) while `fromObject` follows the live unit;
 *       retail reads the current Owner->Owner at detonation (c:84305-84308).
 * - Matches retail: the ChronoSphere sites (ChronoSphereEffect.ts:61/73/133) pass the
 *   superweapon owner's house with no obj; retail c:596191-596199 passes that house with a
 *   null attacker.
 */
export function isHousePath(attackerInfo: any): boolean {
    return !!attackerInfo?.player && (!attackerInfo.obj || attackerInfo.obj.owner !== attackerInfo.player);
}
