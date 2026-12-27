// Run once per E2E_DSF (1.25 and 1.5), E2E_GAME_SPEED=6.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Coords } from '../../src/game/Coords.ts';
import { ObjectType, spawnCast, revealCast, frameCast, markAction, caption } from '../lib/game.mjs';
import { setUiScale } from '../lib/layout.mjs';
import { probe, castInRect, coverMap, restoreShroud, canvasCentre, configureGrid } from '../lib/scroll-grid.mjs';

export const description = 'Compare direct grid zoom with exact zoom filtered from a clean render target';
export const frame = false;
export const shell = false;

export async function run({ page, config, expect, log }) {
    const dsf = await page.evaluate(() => devicePixelRatio);
    if (![1.25, 1.5].includes(dsf) || dsf !== Number(config.dsf) || config.gameSpeed !== 6) {
        throw new Error(`Expected E2E_DSF=1.25 or 1.5 and speed 6, got ${dsf} and ${config.gameSpeed}`);
    }
    const dir = join(config.outDir, 'scroll-zoom-pictures');
    await mkdir(dir, { recursive: true });
    const capture = options => page.evaluate(async args => {
        const { capture } = await import('/e2e/lib/zoom-pictures.mjs');
        return capture(args);
    }, options);
    let prefix;
    const json = (name, data) => writeFile(join(dir, `${prefix}-${name}.json`), JSON.stringify(data, null, 2) + '\n');
    async function pair(what, step, args) {
        const { png, A, B } = await capture(args);
        for (const way of ['A', 'B']) {
            const name = `${prefix}-${what}-${way}-${String(step).padStart(2, '0')}.png`;
            await writeFile(join(dir, name), Buffer.from(png[way], 'base64'));
        }
        return { step, A, B };
    }

    await spawnCast(page, {
        plant: ['GAPOWR', ObjectType.Building, -4, 0],
        anchorTank: ['MTNK', ObjectType.Vehicle, 0, 4],
        leftTank: ['MTNK', ObjectType.Vehicle, -2, 5],
        rightTank: ['MTNK', ObjectType.Vehicle, 2, 5],
    }, { freeze: ['anchorTank', 'leftTank', 'rightTank'] });
    const revealed = await revealCast(page);
    const framed = await frameCast(page, null, { padding: 0.6 });
    expect(revealed.clear && framed.visible, 'Plant and tanks visible', { revealed, framed });
    const { minRx, maxRx, minRy, maxRy } = framed.box;
    const centre = { rx: (minRx + maxRx) / 2, ry: (minRy + maxRy) / 2 };
    const pointer = await canvasCentre(page);
    await page.mouse.move(pointer.x, pointer.y);
    await markAction(page, { caption: 'Zoom comparison: A direct, B filtered\nPower plant and tanks at the shroud edge' });
    const ground = marginTiles => probe(page, { op: 'ground', marginTiles,
        leptonsPerTile: Coords.LEPTONS_PER_TILE, worldYPerLevel: Coords.tileHeightToWorld(1) });

    const tick = await page.evaluate(() => {
        const debug = window.__ra2debug;
        debug.unitSelection.deselectAll();
        debug.gameScreen.gameTurnMgr.doGameTurn = () => false;
        return debug.game.currentTick;
    });
    try {
        for (const mode of [0, 1]) {
            const label = mode ? 'scaled' : 'native-ui125';
            prefix = `${dsf}-${label}`;
            const zoom = await configureGrid(page, mode, mode ? 1 : 1.25, centre);
            const state = await probe(page, { op: 'state' });
            const tiles = await ground(0);
            const cast = await castInRect(page);
            expect(state.ratio === (mode ? dsf : 1.25) && state.pixelScaleMode === mode
                && state.uiScale === (mode ? 1 : 1.25), 'Display settings applied', state);
            expect(tiles.explored > 0 && tiles.shrouded > 0 && cast.length === 4 && cast.every(c => c.inside),
                'Cast and shroud edge in world rect', { tiles, cast });
            // Stop render-time animation too, leaving the real wheel handler active.
            await page.evaluate(() => {
                const world = window.__ra2debug.worldScene;
                world.update = () => world.updateCamera(world.cameraPan.getPan(), world.cameraZoom.getZoom());
            });
            try {
                await caption(page, `${label}: A and B at the same clean zoom ${zoom.toFixed(4)}`);
                log(`  identity ${JSON.stringify(await capture({ op: 'identity' }))}`);
                if (!mode) {
                    await caption(page, 'Native UI 125%: residue at the worst column\n16 positions, one device pixel right per step');
                    const scan = await capture({ op: 'scan' });
                    await json('residue', scan);
                    log(`  residue: ${scan.residue ? 'columns differ' : 'no column differs by more than one level in 15 steps'}`);
                    for (let step = 0; step < (scan.residue ? 16 : 1); step++) {
                        await pair('residue', step, { op: 'crop', step, crop: scan.crop });
                    }
                } else {
                    await caption(page, `Scaled ${dsf}: default view\nA ${zoom.toFixed(4)}, B 1.0000`);
                    const first = await pair('default', 0, { op: 'default' });
                    await caption(page, 'Scaled: default zoom cost, 120 frames per path');
                    const cost = await capture({ op: 'cost' });
                    await json('cost', cost);
                    log(JSON.stringify(cost));
                    const wheel = [first];
                    for (let step = 1; step <= 12; step++) {
                        const wanted = (16 - Math.abs(6 - step)) / 10;
                        await page.mouse.wheel(0, step <= 6 ? -120 : 120);
                        await page.waitForFunction(previous =>
                            window.__ra2debug.worldScene.cameraZoom.getZoom() !== previous, wheel.at(-1).A);
                        const actual = (await probe(page, { op: 'state' })).zoom;
                        await caption(page, `Scaled: wheel ${step}/12 (${step <= 6 ? 'in' : 'out'})\nA ${actual.toFixed(4)}, B ${wanted.toFixed(1)}`);
                        await page.waitForTimeout(300);
                        wheel.push(await pair('wheel', step, { op: 'wheel', wanted }));
                    }
                    await json('wheel', wheel);
                    expect(wheel.at(-1).A === zoom, 'Wheel returned to default', wheel);
                }
            } finally {
                await page.evaluate(() => { delete window.__ra2debug.worldScene.update; });
            }

            await caption(page, `${label}: covered map, B must be black`);
            try {
                await coverMap(page);
                const covered = await ground(2);
                expect(covered.inside > 0 && covered.explored === 0 && covered.tick === tick,
                    'Simulation held and entire rect shrouded', covered);
                const pixels = await capture({ op: 'covered' });
                expect(pixels.nonBlack === 0, 'B has no shroud leaks', pixels);
            } finally {
                await restoreShroud(page);
            }
        }
    } finally {
        await page.evaluate(() => {
            const debug = window.__ra2debug;
            delete debug.gameScreen.gameTurnMgr.doGameTurn;
            debug.generalOptions.graphics.pixelScale.value = 0;
        });
        await setUiScale(page, 1);
    }
}
