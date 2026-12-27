import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { IonBlastEvent } from '@/game/event/IonBlastEvent';
import { SuperWeaponFxHandler } from '@/engine/renderable/fx/handler/SuperWeaponFxHandler';
import type { IonBlastFx } from '@/engine/renderable/fx/IonBlastFx';

const res = locateGameRes();

// The trigger queue hashes every dispatched event, so the hash before the event is no baseline:
// the same game without a view is.
test.skipIf(!res.dir)('AC-6 SOV01 a drawn wave leaves every tick hash as in the same game without a view', async () => {
    const name = 'sov01umd.map';
    const play = async (withView: boolean) => {
        const mapFile: any = loadMapFile(await loadHeadlessEngine(res.dir!), name);
        const game = await createHeadlessGame({
            mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'sov01',
            timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
        });
        game.start();
        const effects: IonBlastFx[] = [];
        const handler = new SuperWeaponFxHandler(game, { addEffect: (fx: IonBlastFx) => effects.push(fx) } as any, { addEffect() {} });
        if (withView) handler.init();
        const tile = [...game.map.tiles.getAll()].find((t: any) => game.map.mapBounds.isWithinBounds(t));
        game.events.dispatch(new IonBlastEvent(tile));
        effects[0]?.create3DObject();
        const hashes = [game.getHash()];
        for (let i = 0; i < 40; i++) {
            game.update();
            effects[0]?.update();
            hashes.push(game.getHash());
        }
        const n = effects[0]?.n;
        handler.dispose();
        return { hashes, n };
    };
    const drawn = await play(true);
    expect(drawn.n).toBe(40);
    expect(drawn.hashes).toEqual((await play(false)).hashes);
}, 60000);
