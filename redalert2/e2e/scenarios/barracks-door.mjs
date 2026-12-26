import { caption, captionOff, frameCast, markAction, revealCast, spawnCast } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description = 'Infantry stop at the barracks door. A fourth GI uses the next exit.';

export async function run({ page, config, expect, section }) {
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'Game speed 6', speed);
    const anchor = await page.evaluate(() => {
        const { game, localPlayer } = window.__ra2debug;
        const origin = localPlayer.getOwnedObjects().find(o => o.isUnit() && o.isSpawned).tile;
        const foot = game.rules.getObject('E1', 3).speedType;
        const clear = (rx, ry) => {
            for (const x of [0, 1, 2, 5, 6, 7]) {
                for (const y of [0, 1, 2, 5, 6, 7]) {
                    const tile = game.map.tiles.getByMapCoords(rx + x, ry + y);
                    if (!tile || !game.map.isWithinBounds(tile) || tile.rampType ||
                        !game.map.terrain.getPassableSpeed(tile, foot, true, false) ||
                        game.map.getGroundObjectsOnTile(tile).some(o => !o.isSmudge())) return false;
                }
            }
            return true;
        };
        for (let r = 0; r <= 32; r++) {
            for (let dx = -r; dx <= r; dx++) {
                for (let dy = -r; dy <= r; dy++) {
                    if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
                    const rx = origin.rx + dx - 4, ry = origin.ry + dy - 4;
                    if (clear(rx, ry)) return { rx, ry };
                }
            }
        }
        throw new Error('No open ground for the barracks');
    });
    // Add the Vats last so earlier deliveries do not also spawn clones.
    const sites = [
        ['GAPILE', 'E1', 0, 0, 1, 2], ['NAHAND', 'E2', 5, 0, 2, 2],
        ['YABRCK', 'INIT', 0, 5, 2, 1], ['NACLON', 'INIT', 5, 5, 2, 1],
    ];
    const cast = [];
    const extraTiles = [{ rx: anchor.rx, ry: anchor.ry + 2 }];
    for (const [name, type, x, y, doorX, doorY] of sites) {
        section(name);
        await spawnCast(page, { [name]: [name, 2, x, y] }, { anchor, merge: cast.length > 0 });
        cast.push(name);
        extraTiles.push({ rx: anchor.rx + x + doorX, ry: anchor.ry + y + doorY });
        const revealed = await revealCast(page, cast, { extraTiles });
        const framed = await frameCast(page, cast, { extraTiles });
        expect(revealed.clear, 'Barracks and exits are out of the shroud', revealed);
        expect(framed.visible, 'Barracks and exits are on screen', framed);
        const line = name + ' - AC-1 AC-2 AC-6: watch the soldier leave (1,1) and stop at (' + doorX + ',' + doorY + ')';
        if (cast.length === 1) await markAction(page, { caption: line });
        else await caption(page, line);
        for (let i = 1; i <= (name === 'GAPILE' ? 4 : 1); i++) {
            const fourth = i === 4;
            if (fourth) {
                await captionOff(page);
                await caption(page, 'AC-4 AC-6: three GIs fill the door. The fourth stops at (0,2).');
            }
            const start = await page.evaluate(([key, unit]) => {
                const { game } = window.__ra2debug;
                const b = window.__e2eCast[key];
                const rules = game.rules.getObject(unit, 3);
                const factory = b.factoryTrait;
                if (factory.deliver(b, { rules }, game) !== 'placed') throw new Error(key + ' refused delivery');
                const man = window.__e2eCast.man = factory.deliveringUnit;
                return [man.tile.rx - b.tile.rx, man.tile.ry - b.tile.ry];
            }, [name, type]);
            expect(start[0] === (fourth ? 0 : 1) && start[1] === 1, (fourth ? 'AC-4 ' : 'AC-2 ') + name + ' #' + i + ' spawn cell', start);
            await page.waitForFunction(key => {
                const { man, [key]: b } = window.__e2eCast;
                return !b.factoryTrait.deliveringUnit && man.unitOrderTrait.isIdle() && !man.moveTrait.isMoving();
            }, name, { timeout: 10000 });
            const stop = await page.evaluate(key => {
                const { man, [key]: b } = window.__e2eCast;
                return [man.tile.rx - b.tile.rx, man.tile.ry - b.tile.ry];
            }, name);
            expect(stop[0] === (fourth ? 0 : doorX) && stop[1] === doorY,
                (fourth ? 'AC-4' : 'AC-1') + ' AC-6 ' + name + ' #' + i + ' stop cell', stop);
        }
        await captionOff(page);
    }
}
