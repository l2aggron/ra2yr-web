import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

test('all04dmd AC-1..7: four GIs stop outside GAPILE, the fifth follows the rally', async () => {
    const name = 'all04dmd.map';
    const { dir } = locateGameRes();
    const mapFile = loadMapFile(await loadHeadlessEngine(dir!), name);
    // Use the open ground inside the larger factory footprint (HousePost.test.ts).
    const site = mapFile.structures.find(b => b.owner === 'YuriCountry' && b.name === 'YAWEAP')!;
    site.name = 'GAPILE';
    const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6),
        gameId: 'barracks-door', timestamp: 1765670400000, localPlayerName: mapFile.basic.player });
    game.start();
    const house = game.getPlayerByName('YuriCountry');
    const b: any = [...house.buildings].find(o => o.name === 'GAPILE' && o.tile.rx === site.rx && o.tile.ry === site.ry)!;
    const tile = (x: number, y: number) => game.map.tiles.getByMapCoords(site.rx + x, site.ry + y)!;
    const rules = game.rules.getObject('E1', ObjectType.Infantry);
    for (let i = 0; i < 5; i++) {
        const rally = tile(4, 1);
        if (i === 4) b.rallyTrait.changeRallyPoint(rally, b, game);
        b.factoryTrait.deliver(b, { rules }, game);
        const man = b.factoryTrait.deliveringUnit;
        const exit = tile(i < 3 ? 1 : 0, 2);
        expect(man.tile).toBe(tile(i < 3 ? 1 : 0, 1));
        expect(man.position.getTileOffset()).toMatchObject(i < 3 ? { x: 64, y: 192 } : { x: 128, y: 128 });
        let crossed = false;
        for (let tick = 0; tick < 180; tick++) {
            game.update();
            if (man.tile === exit) crossed = true;
            if (crossed && man.unitOrderTrait.isIdle()) break;
        }
        expect(crossed).toBe(true);
        expect(man.unitOrderTrait.isIdle()).toBe(true);
        expect(man.tile).toBe(i === 4 ? rally : exit);
        if (i < 4) {
            expect(man.position.getTileOffset()).toEqual(man.position.computeSubCellOffset([2, 4, 3, 2][i]));
        }
    }
}, 120000);
