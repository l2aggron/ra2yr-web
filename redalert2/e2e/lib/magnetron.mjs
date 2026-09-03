// One row of the sim state the four Magnetron scenarios build their tables
// from: the victim's health, elevation and cell membership, the hold link, and
// where the Magnetron's turret is pointing.
//
// The cast is `window.__e2eCast` (lib/game.mjs `spawnCast`) with a `lifter` and
// a `victim`; the sim objects never cross the bridge.

export const magnetronState = (page) => page.evaluate(() => {
    const { lifter, victim, game } = window.__e2eCast;
    const occupation = game.map.tileOccupation;
    return {
        t: game.currentTick,
        hp: victim.healthTrait.getHitPoints(),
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
    };
});

/** Shortest angular distance between two facings, in degrees. */
export const arc = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
