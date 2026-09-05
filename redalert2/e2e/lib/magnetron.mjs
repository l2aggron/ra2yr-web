// One row of the sim state the Magnetron scenarios build their tables from:
// the victim's health, elevation, fate and cell membership, the hold link,
// where the Magnetron's turret is pointing, and the Magnetron's veterancy.
//
// The cast is `window.__e2eCast` (lib/game.mjs `spawnCast`) with a `lifter` and
// a `victim`; the sim objects never cross the bridge.

export const magnetronState = (page) => page.evaluate(() => {
    const { lifter, victim, game } = window.__e2eCast;
    const occupation = game.map.tileOccupation;
    return {
        t: game.currentTick,
        // A destroyed victim keeps its handle: Game.destroyObject ends in
        // obj.dispose(), but GameObject.dispose() only disposes the traits and
        // empties the tick cache -- isSpawned, isDestroyed, tile and position
        // stay readable, so the probe survives the kill; the health trait reads
        // 0 then, and `dead` says which of the two it is.
        hp: victim.isDestroyed ? 0 : victim.healthTrait.getHitPoints(),
        dead: !victim.isSpawned || !!victim.isDestroyed,
        // The landing cell's terrain, for the fate the drop decides by it.
        land: victim.tile.landType,
        elev: +victim.position.tileElevation.toFixed(3),
        zone: victim.zone,
        held: !!victim.magnetizedTrait?.isActive(),
        beam: victim.magnetizedTrait?.getLifter()?.id ?? null,
        // The hold must not evict the victim from its cell: Warhead.detonate
        // collects victims from the raw per-cell set, so a lifted tank that is
        // in no cell is unreachable by every warhead in the game.
        inCell: occupation.getObjectsOnTile(victim.tile).includes(victim),
        inGroundLayer: occupation.getGroundObjectsOnTile(victim.tile).includes(victim),
        vic: [victim.tile.rx, victim.tile.ry],
        lift: [lifter.tile.rx, lifter.tile.ry],
        turret: +(lifter.turretTrait?.facing ?? -1).toFixed(1),
        hull: +lifter.direction.toFixed(1),
        target: lifter.attackTrait?.currentTarget?.obj?.id ?? null,
        magnetronVictim: lifter.magnetronVictim?.id ?? null,
        tasks: lifter.unitOrderTrait.getTasks().length,
        // The Magnetron's own record: a drop that kills a hostile is its kill.
        // `xp` is VeteranTrait's private field, read raw for the table.
        xp: lifter.veteranTrait?.xp ?? null,
        vet: lifter.veteranLevel,
    };
});

/** Shortest angular distance between two facings, in degrees. */
export const arc = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
