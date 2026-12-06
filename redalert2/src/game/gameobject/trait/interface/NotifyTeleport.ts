// onBeforeTeleport(gameObject, gameState, fromTile, preserveMovement): the
// argument order MoveTrait.teleportUnitToTile and MoveTask pass. fromTile is
// always true today; preserveMovement is true for the Chrono Miner and the
// teleport locomotor and false for the Chronosphere. A hook that must run on
// every teleport does not read the 3rd or 4th argument.
export const NotifyTeleport = {
    onBeforeTeleport: Symbol()
};
export interface NotifyTeleport {
    [key: symbol]: (...args: any[]) => void;
}
