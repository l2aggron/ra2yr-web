/**
 * During morph the old master still holds the crew through ObjectUnspawn.
 * Its replacement takes over before ObjectMorph.
 * Kept import-free on purpose: the order pipeline, the sound handler and the
 * miner trait all ask this, and none of them may drag the others in.
 */
export const isEnslaved = (unit: {
    slaveOwnerMiner?: { isDestroyed?: boolean; isSpawned?: boolean; slaveMinerTrait?: { owns(slave: unknown): boolean } };
}): boolean => {
    const miner = unit.slaveOwnerMiner;
    return !!miner && !miner.isDestroyed && (!!miner.isSpawned || !!miner.slaveMinerTrait?.owns(unit));
};

/**
 * Whether the player may give this unit an order at all. The cursor pipeline
 * and the order pipeline both ask, so what the cursor offers and what the
 * simulation accepts cannot drift apart — an enslaved slave used to show a move
 * cursor and answer with its move voice for an order that was then discarded.
 */
export const canTakeOrders = (unit: {
    rules: { spawned?: boolean };
    slaveOwnerMiner?: { isDestroyed?: boolean; isSpawned?: boolean; slaveMinerTrait?: { owns(slave: unknown): boolean } };
}): boolean => !unit.rules.spawned && !isEnslaved(unit);

export const isFreedSlave = (unit: any): boolean => !!unit.rules?.slaved && !isEnslaved(unit);

export const hasMobileMiner = (unit: any): boolean =>
    isEnslaved(unit) && !!unit.slaveOwnerMiner.isVehicle?.();
