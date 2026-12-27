import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { MoveState } from '@/game/gameobject/trait/MoveTrait';
import { openMission } from '@/test/support/missionRun';

// A dog aboard cuts the range of the Fortress to 1.5. The last step to the first
// cell in range is straight and the one after it, onto the building, is diagonal.
test('a short-ranged vehicle stops in range instead of curving into the building it attacks', async () => {
    const game: any = await openMission('all04dmd');
    const [x, y] = [86, 47];
    const tile = (dx: number, dy: number) => game.map.tiles.getByMapCoords(x + dx, y + dy);
    const fort = game.createUnitForPlayer(game.rules.getObject('BFRT', ObjectType.Vehicle), game.localPlayer);
    game.spawnObject(fort, tile(0, 0));
    fort.transportTrait.units.push(
        game.createUnitForPlayer(game.rules.getObject('ADOG', ObjectType.Infantry), game.localPlayer));
    const plant = game.createObject(ObjectType.Building, 'NAPOWR');
    plant.owner = game.getPlayerByName('YuriCountry');
    game.spawnObject(plant, tile(0, 14));
    fort.unitOrderTrait.addTask(new AttackTask(game, game.createTarget(plant, plant.tile), fort.primaryWeapon));

    for (let i = 0; i < 400 && plant.healthTrait.health === 100; i++) game.update();
    expect(plant.healthTrait.health).toBeLessThan(100);
    expect(fort.tile).toBe(tile(0, 13));
    expect(fort.moveTrait.moveState).toBe(MoveState.Idle);
}, 120000);
