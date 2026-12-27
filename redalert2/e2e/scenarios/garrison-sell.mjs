// Run with E2E_COUNTRY=5 and E2E_GAME_SPEED=6.
import { gameSpeedState } from '../lib/browser.mjs';
import {
    ObjectType, OrderType, caption, castSelect, frameCast, markAction,
    orderUnits, revealCast, spawnCast,
} from '../lib/game.mjs';

export const description = 'AC-20 | Sale of a Soviet Battle Bunker at speed 6';
export const map = 'bayopigs.map';
export const startPos = 2;

export async function run({ page, config, expect, log }) {
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'AC-20 speed 6', speed);
    const soviet = await page.evaluate(() => window.__ra2debug.localPlayer.getOwnedObjects()
        .some(unit => unit.isSpawned && unit.name === 'SMCV'));
    expect(soviet, 'AC-20 Soviet player (set E2E_COUNTRY=5)', config.country);

    const ids = await spawnCast(page, {
        bunker: ['NABNKR', ObjectType.Building, 0, 6],
        men: [-1, 0, 1].map(x => ['E2', ObjectType.Infantry, x, 3]),
    });
    await page.waitForFunction(() => window.__e2eCast.bunker.buildStatus === 1);
    const [, , x, y] = ids.bunker;
    const extraTiles = [{ rx: x - 3, ry: y - 4 }, { rx: x + 4, ry: y + 4 },
        { rx: x - 3, ry: y + 4 }, { rx: x + 4, ry: y - 4 }];
    const clear = await revealCast(page, null, { extraTiles });
    const frame = await frameCast(page, null, { extraTiles });
    expect(clear.clear, 'AC-20 bunker and exit out of shroud', clear);
    expect(frame.visible, 'AC-20 cast on screen', frame);
    const line = text => 'Battle Bunker sale | AC-20 | ' + text;
    await markAction(page, { caption: line('Three Conscripts enter the bunker') });
    await orderUnits(page, ids.men.map(([id]) => id), OrderType.Occupy, ids.bunker[0]);
    await page.waitForFunction(() => window.__e2eCast.bunker.garrisonTrait.units.length === 3);
    await castSelect(page, 'bunker');
    await caption(page, line('Sell the occupied bunker'));
    await page.waitForTimeout(700);
    const start = await page.evaluate(() => {
        const { game, actionsApi } = window.__ra2debug;
        actionsApi.sellObject(window.__e2eCast.bunker.id);
        return game.currentTick;
    });
    const time = Date.now();
    await page.waitForFunction(() => !window.__e2eCast.bunker.isSpawned);
    const result = await page.evaluate(() => {
        const { game, localPlayer } = window.__ra2debug;
        const { bunker, men } = window.__e2eCast;
        return {
            tick: game.currentTick,
            gone: !game.getWorld().hasObjectId(bunker.id) && !bunker.garrisonTrait.isOccupied(),
            men: men.map(man => ({
                id: man.id, alive: man.name === 'E2' && man.isSpawned && !man.isDestroyed && !man.limboData,
                owned: man.owner === localPlayer,
                onMap: game.map.getGroundObjectsOnTile(man.tile).includes(man),
            })),
        };
    });
    log(`AC-20 sale at speed 6 took ${result.tick - start} ticks in ${(Date.now() - time) / 1000}s`);
    expect(result.gone && result.men.length === 3 && result.men.every(m => m.alive && m.owned && m.onMap),
        'AC-20 all three original Conscripts returned to the player', result);
    const exit = await frameCast(page, ['men'], { extraTiles });
    expect(exit.visible && !exit.shrouded.length, 'AC-20 all three Conscripts visible', exit);
    await caption(page, line('All three Conscripts are back on the map'));
    await page.waitForTimeout(1200);
}
