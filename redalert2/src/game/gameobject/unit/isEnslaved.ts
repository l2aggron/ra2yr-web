/**
 * A slave (Slaved=yes) is enslaved while a live, deployed slave miner owns it.
 * `slaveOwnerMiner` is set by SlaveMinerTrait and cleared on undeploy, but a
 * miner that was destroyed leaves the back-reference dangling, so liveness is
 * part of the question. Retail lets the player select an enslaved slave and
 * nothing else; a freed one takes orders again.
 *
 * Kept import-free on purpose: the order pipeline, the sound handler and the
 * miner trait all ask this, and none of them may drag the others in.
 */
export const isEnslaved = (unit: {
    slaveOwnerMiner?: { isDestroyed?: boolean; isSpawned?: boolean };
}): boolean => {
    const miner = unit.slaveOwnerMiner;
    return !!miner && !miner.isDestroyed && !!miner.isSpawned;
};

/**
 * Whether the player may give this unit an order at all. The cursor pipeline
 * and the order pipeline both ask, so what the cursor offers and what the
 * simulation accepts cannot drift apart — an enslaved slave used to show a move
 * cursor and answer with its move voice for an order that was then discarded.
 */
export const canTakeOrders = (unit: {
    rules: { spawned?: boolean };
    slaveOwnerMiner?: { isDestroyed?: boolean; isSpawned?: boolean };
}): boolean => !unit.rules.spawned && !isEnslaved(unit);
