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
