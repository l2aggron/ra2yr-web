import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { IonBlastEvent } from '@/game/event/IonBlastEvent';
import { SuperWeaponFxHandler } from '@/engine/renderable/fx/handler/SuperWeaponFxHandler';
import type { IonBlastFx } from '@/engine/renderable/fx/IonBlastFx';

const res = locateGameRes();

test.skipIf(!res.dir)('AC-6 SOV01 IonBlast dispatch and render leave Game.getHash unchanged', async () => {
    const name = 'sov01umd.map';
    const mapFile: any = loadMapFile(await loadHeadlessEngine(res.dir!), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'sov01',
        timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
    });
    game.start();
    const effects: IonBlastFx[] = [];
    const handler = new SuperWeaponFxHandler(game, { addEffect: (fx: IonBlastFx) => effects.push(fx) } as any, { addEffect() {} });
    handler.init();
    const tile = [...game.map.tiles.getAll()].find((t: any) => game.map.mapBounds.isWithinBounds(t));
    const before = game.getHash();
    game.events.dispatch(new IonBlastEvent(tile));
    expect(effects).toHaveLength(1);
    effects[0].create3DObject();
    expect(game.getHash()).toBe(before);
    game.update();
    const next = game.getHash();
    effects[0].update();
    expect(effects[0].n).toBe(1);
    handler.dispose();
    expect(game.getHash()).toBe(next);
}, 60000);
