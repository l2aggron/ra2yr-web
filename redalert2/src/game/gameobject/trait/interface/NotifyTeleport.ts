// onBeforeTeleport(gameObject, gameState, fromTile, preserveMovement): the
// argument order MoveTrait.teleportUnitToTile and MoveTask pass. fromTile is
// always true today. preserveMovement is true for a teleport the unit makes
// itself (the Chrono Miner, the teleport locomotor) and false for the
// Chronosphere warp.
export const NotifyTeleport = {
    onBeforeTeleport: Symbol()
};
export interface NotifyTeleport {
    [key: symbol]: (...args: any[]) => void;
}
