/**
 * Which retail loss-counter path an ObjectDestroy event takes. Retail 0x5F5390 (c:418993-419000)
 * calls RegisterKill(HouseClass*) 0x703230 when a source house exists and there is no destroyer
 * techno or it is not that house's; otherwise RegisterDestruction(TechnoClass*) 0x702D40.
 * The port reads the source house as `attackerInfo.player` and the destroyer techno as
 * `attackerInfo.destroyer`, else `attackerInfo.obj` (built in Game.destroyObject). The house path
 * has no DontScore gate; the techno path counts only inside `if (!DontScore)`.
 * The producers give retail's pair (task destroyer-info-producers, 1.9f):
 * - a shrapnel or airburst sub-bullet names the parent's shooter as `destroyer` (retail child
 *   +0xB0 = parent +0xB0, 0x46A310 c:84823-84830) and blasts for that shooter's current house;
 * - a bullet blasts for its shooter's current house, read at detonation (c:84305-84315);
 * - a spawned missile names itself as `destroyer` (0x663030 c:509047), so its blast takes the
 *   techno path although retail passes a null house there and the port passes the missile's own.
 * - a bullet whose shooter died or went into limbo in flight (PointerExpired 0x4684E0 c:83357,
 *   DamageArea c:84306) has no source techno and no house, so it takes the techno path with no
 *   destroyer, as retail RegisterDestruction(null) does (task ownerless-bullet-score, 1.9h).
 * ceiling: a loose projectile that never had a shooter keeps its `fromPlayer` as `player` with
 * no `obj` (Projectile.detonationHouse), so it takes the house path; retail DamageArea reads
 * the house through Owner (c:84305-84308), which such a bullet lacks. The counters differ only
 * for a DontScore victim. Upgrade path: read the retail house of each loose-bullet producer.
 * ceiling: house path by construction, retail side not read: HospitalTrait.ts:81,
 * GarrisonTrait.ts:313, TransportTrait.ts:123, EvacuateTransportTask.ts:161
 * (`{ player: unit.owner }`), DockTrait.ts:179 (`{ player: building.owner }`), CabHutTrait.ts:71
 * (`{ player }`). Each differs from retail only for a DontScore victim; reading those retail
 * kill sites is the upgrade path.
 * ceiling: still on fire-time or house-only info: the Ivan bomb (TntChargeTrait.ts:64 detonates
 * with the `{ player }` stored at plant time, Projectile.ts:962, no obj), and the parasite
 * infantry kill (Projectile.ts:922), the temporal hit (Projectile.ts:1125) and the sonic wave
 * (Projectile.ts:703), which pass the fire-time `fromPlayer` beside the live-owner `obj`. Each
 * differs from retail only when the shooter changed owner between the shot (or the plant) and
 * the kill, or died or went into limbo in flight (1.9h, `Projectile.ownerExpired`); reading the
 * house at the kill, as `Projectile.detonationHouse` does, is the upgrade path.
 * Matches retail: the ChronoSphere sites (ChronoSphereEffect.ts:61/73/133) pass the superweapon
 * owner's house with no obj; retail c:596191-596199 passes that house with a null attacker.
 */
export function isHousePath(attackerInfo: any): boolean {
    const destroyer = attackerInfo?.destroyer ?? attackerInfo?.obj;
    return !!attackerInfo?.player && (!destroyer || destroyer.owner !== attackerInfo.player);
}
