import { ObjectType } from '@/engine/type/ObjectType';
import { MovementZone } from '@/game/type/MovementZone';
import { fakeGame } from './teamFakes';

/** Supply the shared scan's flat map and creation list to the weapon and alliance fixtures. */
export function huntFixture(game: any, unit: any, objects: any[], attack: any) {
    const flat = fakeGame([]);
    Object.assign(game.map, flat.map, {
        isWithinBounds: ({ rx, ry }: any) => rx >= 0 && rx <= 24 && ry >= 0 && ry <= 24,
    });
    Object.assign(game.rules, { missionControl: flat.rules.missionControl, getLandRules: flat.rules.getLandRules });
    game.createTarget = (obj: any, tile: any) => ({ obj, tile });
    game.getAllPlayers = () => [{ getOwnedObjects: () => objects }];
    for (const [id, obj] of objects.entries()) {
        obj.id = id;
        obj.type = obj.isAircraft() ? ObjectType.Aircraft : ObjectType.Vehicle;
        obj.isSpawned = true;
        obj.position.getMapPosition = () => ({ x: obj.tile.rx * 256, y: obj.tile.ry * 256 });
    }
    unit.primaryWeapon.getCooldownTicks = () => 0;
    unit.attackTrait = attack;
    unit.rules.movementZone = MovementZone.Normal;
    unit.primaryWeapon.projectileRules = { ...unit.primaryWeapon.projectileRules, isAntiGround: true };
    return game;
}
