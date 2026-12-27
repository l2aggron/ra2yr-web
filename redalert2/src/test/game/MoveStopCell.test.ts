import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { openMission } from '@/test/support/missionRun';

// SPEC-LOCO-53, -54. The numbers come from the oracle scenes hover-over-building and move-taken-cell.
async function scene(map = 'all04dmd', x = 86, y = 47) {
    const game: any = await openMission(map);
    const tile = (dx: number, dy: number) => game.map.tiles.getByMapCoords(x + dx, y + dy);
    const spawn = (name: string, type: ObjectType, at: any) => {
        const unit = game.createUnitForPlayer(game.rules.getObject(name, type), game.localPlayer);
        game.spawnObject(unit, at);
        return unit;
    };
    const go = (unit: any, to: any) => unit.unitOrderTrait.addTask(new MoveTask(game, to, false));
    const run = (ticks: number) => { for (let i = 0; i < ticks; i++) game.update(); };
    const plant = (at: any) => {
        const building = game.createObject(ObjectType.Building, 'NAPOWR');
        building.owner = game.localPlayer;
        game.spawnObject(building, at);
        return building;
    };
    return { game, tile, spawn, go, run, plant };
}
const cell = (unit: any) => [unit.tile.rx, unit.tile.ry];

test('a balloon vehicle stops over a building and stays there', async () => {
    const s = await scene();
    s.plant(s.tile(0, 8));
    const kirov = s.spawn('ZEP', ObjectType.Vehicle, s.tile(0, 0));
    s.go(kirov, s.tile(0, 8));
    s.run(700);
    expect(kirov.unitOrderTrait.hasTasks()).toBe(false);
    for (let i = 0; i < 4; i++) {
        s.run(50);
        expect(cell(kirov)).toEqual(cell({ tile: s.tile(0, 8) }));
        expect(kirov.zone).toBe(ZoneType.Air);
    }
}, 120000);

test('a balloon stops over a parked vehicle', async () => {
    const s = await scene();
    s.spawn('HTNK', ObjectType.Vehicle, s.tile(0, 6));
    const kirov = s.spawn('ZEP', ObjectType.Vehicle, s.tile(0, 0));
    s.go(kirov, s.tile(0, 6));
    s.run(700);
    expect(cell(kirov)).toEqual(cell({ tile: s.tile(0, 6) }));
}, 120000);

test('two balloons do not share a cell', async () => {
    const s = await scene();
    const kirovs = [s.spawn('ZEP', ObjectType.Vehicle, s.tile(0, 0)), s.spawn('ZEP', ObjectType.Vehicle, s.tile(2, 0))];
    for (const kirov of kirovs) s.go(kirov, s.tile(1, 6));
    s.run(900);
    const [a, b] = kirovs.map(cell);
    expect(a).not.toEqual(b);
    expect(Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]))).toBe(1);
}, 120000);

test('a Rocketeer still looks for a free cell beside a building', async () => {
    const s = await scene();
    s.plant(s.tile(0, 8));
    const jet = s.spawn('JUMPJET', ObjectType.Infantry, s.tile(0, 0));
    s.go(jet, s.tile(0, 8));
    s.run(700);
    expect(s.game.map.getGroundObjectsOnTile(jet.tile).some((o: any) => o.isBuilding())).toBe(false);
}, 120000);

test('the fourth man of a cell outside the playfield stops beside it', async () => {
    const s = await scene('all01umd', 76, 124);
    const goal = s.tile(0, 0);
    expect(s.game.map.isWithinBounds(goal)).toBe(false);
    const men = [[-3, 0], [-3, 0], [-3, 0], [-2, 0]].map(([dx, dy]) => s.spawn('INIT', ObjectType.Infantry, s.tile(dx, dy)));
    for (const man of men) {
        man.inPlayfield = false;
        s.go(man, goal);
    }
    s.run(400);
    const far = men.map(cell).map(([x, y]) => Math.max(Math.abs(x - 76), Math.abs(y - 124)));
    expect(far.filter(d => d === 0)).toHaveLength(3);
    expect(Math.max(...far)).toBe(1);
}, 120000);
