import { pageUrl } from '../lib/config.mjs';
import { atMenu } from '../lib/browser.mjs';
import { caption, frameCast, markAction, OrderType, revealCast, spawnCast, spawnOnTile } from '../lib/game.mjs';

export const boot = 'menu';
export const description = 'Campaign save | ALL1 speed 6 | AC-20, AC-22 through AC-31, AC-33, AC-34, AC-36, AC-37, AC-40, AC-43, AC-55';

export async function saveMenu(page, expect, timeout) {
    const labels = await page.evaluate(() => {
        const { strings } = window.__ra2debug.gameScreen;
        return Object.fromEntries(['SaveGame', 'LoadGame', 'DeleteGame', 'Back', 'AbortMission', 'Restart',
            'SinglePlayer', 'LoadSavedGame', 'Continue', 'Leave', 'Quit'].map(key => [key, strings.get('GUI:' + key)]));
    });
    const click = key => page.getByText(labels[key], { exact: true }).last().click({ timeout });
    const answer = () => page.locator('.message-box .dialog-button').first().click({ timeout });
    const rows = page.locator('.campaign-saves [data-save-id]');
    const open = async () => {
        await page.evaluate(() => window.__ra2debug.gameScreen.menu.open());
        await page.waitForFunction(() => window.__ra2debug.game.speed.value === Number.EPSILON, null, { timeout });
    };
    const save = async name => {
        await click('SaveGame');
        const input = page.locator('.campaign-saves input');
        const mission = await input.inputValue({ timeout });
        const start = await page.evaluate(async () => {
            const { campaignStorage } = await import('/src/gui/save/SaveActions.ts');
            const { scenario } = window.__ra2debug.game.gameOpts.campaign;
            return (await (await campaignStorage()).list()).find(row => row.header.kind === 'start' &&
                row.header.entry.scenario === scenario)?.header.name;
        });
        expect(mission.length > 0 && !/\.map$/i.test(mission) && start === mission,
            'AC-37 AC-55 default mission name matches the start save');
        // The next start of the mission overwrites that file, so the save dialog must not offer it.
        expect(await rows.getByText('[' + mission + ']', { exact: true }).count() === 0,
            'AC-55 the save dialog hides the start save');
        await input.fill(name);
        await page.evaluate(() => {
            const screen = window.__ra2debug.gameScreen;
            const capture = screen.snapshotFile;
            window.__savingVisible = false;
            screen.snapshotFile = function (...args) {
                screen.snapshotFile = capture;
                const text = screen.strings.get('TXT_SAVING_GAME');
                window.__savingVisible = [...document.querySelectorAll('.message-box-content')]
                    .some(node => node.getClientRects().length && node.textContent.includes(text));
                return capture.apply(this, args);
            };
        });
        await click('SaveGame');
        await answer();
        expect(await page.evaluate(() => window.__savingVisible), 'Saving message visible at capture');
        await rows.first().getByText(name, { exact: true }).waitFor({ timeout });
        expect(!!await rows.first().locator('.replay-time').textContent(), 'AC-40 newest first with date and time');
        return rows.first().getAttribute('data-save-id');
    };
    return { click, answer, rows, open, save };
}

/** Notes the saves of the profile and returns the clean-up of the test saves. */
export async function keepSaves(page) {
    // Menu boot uses a persistent profile. Preserve prior files across the mission navigation.
    const before = await page.evaluate(async () => {
        const { campaignStorage } = await import('/src/gui/save/SaveActions.ts');
        const store = await campaignStorage();
        const ids = [], starts = [];
        if (store.dir) for await (const id of store.dir.keys()) {
            ids.push(id);
            if (/^auto-all0[123]umd[.]map[.]ra2save$/i.test(id)) {
                const file = await (await store.dir.getFileHandle(id)).getFile();
                starts.push([id, Array.from(new Uint8Array(await file.arrayBuffer()))]);
            }
        }
        return { ids, starts };
    });
    return () => page.evaluate(async ({ ids, starts }) => {
        const { campaignStorage } = await import('/src/gui/save/SaveActions.ts');
        const store = await campaignStorage();
        for (const row of await store.list()) {
            if (!ids.includes(row.name) && (row.header.name.startsWith('Test campaign save ') ||
                /^auto-all0[123]umd[.]map[.]ra2save$/i.test(row.name))) await store.delete(row.name);
        }
        for (const [id, bytes] of starts) await store.write(id, new Uint8Array(bytes));
    }, before);
}

export async function run({ page, config, expect, log }) {
    const cleanUp = await keepSaves(page);
    try {
        await page.goto(pageUrl('?campaign=ALL1&speed=6&movies=0'), { waitUntil: 'domcontentloaded' });
        await page.waitForFunction(() => window.__ra2debug?.game ||
            [...document.querySelectorAll('.dialog-button')].some(b => /^OK$/i.test(b.textContent.trim())),
            null, { timeout: config.bootTimeoutMs });
        const ok = page.getByRole('button', { name: /^OK$/i });
        if (await ok.isVisible()) await ok.click();
        await page.waitForFunction(() => window.__ra2debug?.gameScreen?.gameAnimationLoop, null,
            { timeout: config.bootTimeoutMs });
        // Time a second, warm entry through the same controller as the load.
        const freshMs = await page.evaluate(async () => {
            const { gameScreen: { controller }, game } = window.__ra2debug;
            const params = { create: true, singlePlayer: true, playerName: 'Player',
                gameId: game.id, timestamp: game.startTimestamp, gameOpts: structuredClone(game.gameOpts) };
            const start = performance.now();
            await controller.goToScreenBlocking(controller.getCurrentScreenType(), params);
            return performance.now() - start;
        });
        await page.waitForFunction(() => {
            const d = window.__ra2debug;
            return d?.game?.currentTick >= 909 && !d.worldInteraction.inputLocked;
        }, null, { timeout: config.bootTimeoutMs });
        const stage = await page.evaluate(async () => {
            const { ObjectType } = await import('/src/engine/type/ObjectType.ts');
            const { game } = window.__ra2debug;
            const home = game.map.getStartViewLocation();
            const rules = game.rules.getObject('ENGINEER', ObjectType.Infantry);
            // The nearest rings first: ALL1 has no such patch within 8 cells of HomeCell.
            for (let ring = 0; ring <= 60; ring++) {
                for (let n = 0; n < Math.max(1, 8 * ring); n++) {
                    const side = Math.floor(n / (2 * ring || 1)), step = n % (2 * ring || 1) - ring;
                    const [dx, dy] = [[step, -ring], [ring, step], [-step, ring], [-ring, -step]][side];
                    const rx = home.x + dx, ry = home.y + dy;
                    // Keep the movement lane clear beside a power plant, barracks and construction yard.
                    const clear = Array.from({ length: 40 }, (_, n) => n).every(n => {
                        const tile = game.map.tiles.getByMapCoords(rx + n % 8, ry + Math.floor(n / 8));
                        return tile && !game.map.tileOccupation.getObjectsOnTile(tile).length &&
                            game.map.terrain.getPassableSpeed(tile, rules.speedType, false, false) > 0;
                    });
                    if (clear) return { anchor: { rx, ry }, type: ObjectType.Infantry, building: ObjectType.Building };
                }
            }
            throw Error('No open path near HomeCell');
        });
        await spawnCast(page, { unit: ['ENGINEER', stage.type, 0, 0] }, { anchor: stage.anchor });
        const dest = { rx: stage.anchor.rx + 3, ry: stage.anchor.ry };
        const buildings = [];
        for (const [name, dx] of [['GAPOWR', 0], ['GAPILE', 3], ['GACNST', 5]]) {
            const result = await spawnOnTile(page, name, stage.building,
                { rx: stage.anchor.rx + dx, ry: stage.anchor.ry + 2 });
            if (result.error) throw Error(result.error);
            buildings.push(result.id);
        }
        const cast = ['unit', 'plant', 'barracks', 'yard'];
        const id = await page.evaluate(([plant, barracks, yard]) => {
            const d = window.__ra2debug;
            const { unit } = window.__e2eCast;
            window.__e2eCast.plant = d.localPlayer.getOwnedObjectById(plant);
            window.__e2eCast.barracks = d.localPlayer.getOwnedObjectById(barracks);
            window.__e2eCast.yard = d.localPlayer.getOwnedObjectById(yard);
            delete window.__e2eCast.game;
            d.unitSelection.deselectAll();
            d.unitSelection.addToSelection(unit);
            d.unitSelection.createGroup(7);
            d.gameScreen.menu.open();
            window.__campaignRate = 1000 / d.gameScreen.gameTurnMgr.getTurnMillis();
            d.gameScreen.gameTurnMgr.doGameTurn(0);
            window.__campaignView = () => {
                const { gameScreen, worldScene, localPlayer, unitSelection } = window.__ra2debug;
                const sidebar = gameScreen.sidebarModel;
                return {
                    timerMs: gameScreen.missionTimer.elapsed(), camera: worldScene.cameraPan.getPan(),
                    zoom: worldScene.cameraZoom.getZoom(), tab: sidebar.activeTabId,
                    power: sidebar.powerGenerated, drain: sidebar.powerDrained,
                    housePower: localPlayer.powerTrait.power, houseDrain: localPlayer.powerTrait.drain,
                    group: unitSelection.getGroupUnits(7).map(u => u.id),
                    rate: 1000 / gameScreen.gameTurnMgr.getTurnMillis(),
                };
            };
            return unit.id;
        }, buildings);
        async function frame(extraTiles = []) {
            const reveal = await revealCast(page, cast, { extraTiles });
            const frame = await frameCast(page, cast, { extraTiles });
            expect(reveal.clear && frame.visible, 'engineer, buildings and destination visible and clear');
        }
        await frame([dest]);
        await markAction(page, { caption: 'ALL1 speed 6 | AC-20 AC-22 | Save with screen listeners and compare hashes' });
        const saved = await page.evaluate(async () => {
            const d = window.__ra2debug;
            const sidebar = d.gameScreen.sidebarModel;
            if (sidebar.tabs[0].disabled) throw Error('Need a structures tab to distinguish the default');
            sidebar.selectTab(2);
            const view = window.__campaignView();
            view.rate = window.__campaignRate;
            const tick = d.game.currentTick, hash = d.game.getHash();
            window.__campaignBytes = await d.saveCampaign();
            return { tick, hash, view, after: d.game.getHash(), bytes: window.__campaignBytes.byteLength };
        });
        expect(saved.bytes > 0 && saved.hash === saved.after, 'AC-20 AC-22 live save preserves hash');
        const menu = await saveMenu(page, expect, config.bootTimeoutMs);
        await caption(page, 'ALL1 | AC-37 AC-40 AC-55 | Save from the paused mission');
        const manual = await menu.save('Test campaign save ALL01');
        expect(await page.evaluate(() => window.__ra2debug.game.currentTick) === saved.tick, 'AC-22 paused during save');
        await menu.click('Back');
        await page.getByText(await page.evaluate(() => window.__ra2debug.gameScreen.strings.get('GUI:ResumeMission')),
            { exact: true }).last().waitFor();
        await caption(page, 'ALL1 | AC-25 | Run the original for 600 ticks (10 game seconds)');
        const original = await page.evaluate(() => {
            const { game, gameScreen } = window.__ra2debug;
            const target = game.currentTick + 600;
            gameScreen.menu.close();
            for (let i = 0; i < 600 && game.currentTick < target; i++) gameScreen.gameTurnMgr.doGameTurn(0);
            gameScreen.gameTurnMgr.setMoviePlaying('campaign-save', true);
            return { tick: game.currentTick, hash: game.getHash() };
        });
        // The hash does not cover the picture: hold both games on one tick, in one frame, for the eye.
        await frame([dest]);
        await caption(page, 'ALL1 | Original game at tick ' + original.tick + ', compare the picture');
        await page.waitForTimeout(3000);
        await page.evaluate(() => window.__ra2debug.gameScreen.gameTurnMgr.setMoviePlaying('campaign-save', false));
        await caption(page, 'ALL1 | AC-23 AC-24 | Load and check tick, hash and elapsed time before rendering');
        await menu.open();
        await menu.click('LoadGame');
        await page.locator('[data-save-id="' + manual + '"]').click();
        await menu.click('LoadGame');
        // Time the file read too. It now runs between confirmation and navigation.
        await page.locator('.message-box .dialog-button').first().waitFor({ timeout: config.bootTimeoutMs });
        await page.evaluate(() => {
            const { controller } = window.__ra2debug.gameScreen;
            const enter = controller.goToScreenBlocking;
            let start;
            document.querySelector('.message-box .dialog-button').addEventListener('click', () => {
                start = performance.now();
            }, { capture: true, once: true });
            controller.goToScreenBlocking = async function (...args) {
                controller.goToScreenBlocking = enter;
                await enter.apply(this, args);
                window.__ra2debug.gameScreen.gameTurnMgr.setMoviePlaying('campaign-save', true);
                window.__loadMs = performance.now() - start;
            };
        });
        await menu.answer();
        await page.waitForFunction(() => window.__loadMs, null, { timeout: config.bootTimeoutMs });
        const loaded = await page.evaluate(([id, plant, barracks, yard]) => {
            const ms = window.__loadMs;
            const { game, gameScreen, localPlayer } = window.__ra2debug;
            // Keep rendering captions while the scenario owns the simulation clock.
            gameScreen.gameTurnMgr.setMoviePlaying('campaign-save', true);
            window.__e2eCast = { unit: localPlayer.getOwnedObjectById(id),
                plant: localPlayer.getOwnedObjectById(plant), barracks: localPlayer.getOwnedObjectById(barracks),
                yard: localPlayer.getOwnedObjectById(yard) };
            return { ms, view: window.__campaignView(), tick: game.currentTick, hash: game.getHash(), speed: game.speed.value };
        }, [id, ...buildings]);
        log(JSON.stringify({ saved, loaded, freshMs, overheadMs: loaded.ms - freshMs }));
        expect(loaded.tick === saved.tick && loaded.hash === saved.hash && loaded.speed === 4, 'AC-23 loaded state at speed 6');
        // Measured 1748 ms on 2026-12-26; the limit leaves room for a busy machine.
        expect(loaded.ms - freshMs <= 4000, 'AC-24 load overhead ' + Math.round(loaded.ms - freshMs) + ' ms within 4000 ms');
        await caption(page, 'ALL1 | AC-28 to AC-31, AC-33, AC-34, AC-36 | Clock, view, power, speed and group 7');
        const a = saved.view, b = loaded.view;
        expect(a.timerMs > 0 && b.timerMs >= a.timerMs && b.timerMs - a.timerMs <= loaded.ms,
            'AC-28 mission clock resumes at the saved milliseconds');
        expect(a.camera.x === b.camera.x && a.camera.y === b.camera.y, 'AC-29 camera before reframing');
        expect(a.zoom !== 1 && a.zoom === b.zoom, 'AC-30 zoom before reframing');
        expect(a.tab === 2 && b.tab === a.tab, 'AC-31 infantry tab');
        expect(a.power > 0 && a.drain > 0 && a.power === b.power && a.drain === b.drain &&
            b.power === b.housePower && b.drain === b.houseDrain, 'AC-33 first power bar matches loaded house');
        expect(a.rate === b.rate && Math.round(b.rate) === 60, 'AC-34 turn manager schedules 60 ticks per second');
        expect([a, b].every(v => v.group.length === 1 && v.group[0] === id), 'AC-36 group 7 holds the engineer');
        await page.waitForTimeout(1000);
        expect(await page.evaluate(ms => window.__campaignView().timerMs > ms, b.timerMs), 'AC-28 clock advances');
        const restoredFrame = await frameCast(page, cast, { extraTiles: [dest] });
        expect(restoredFrame.visible, 'restored selection and destination visible');
        await caption(page, 'ALL1 | AC-25 | Compare after 600 more ticks (10 game seconds)');
        const continued = await page.evaluate(() => {
            const { game, gameScreen } = window.__ra2debug;
            gameScreen.gameTurnMgr.setMoviePlaying('campaign-save', false);
            for (let i = 0; i < 600; i++) gameScreen.gameTurnMgr.doGameTurn(0);
            gameScreen.gameTurnMgr.setMoviePlaying('campaign-save', true);
            return { tick: game.currentTick, hash: game.getHash() };
        });
        expect(continued.tick === saved.tick + 600 && original.tick === continued.tick &&
            original.hash === continued.hash, 'AC-25 continued hash');
        await frame([dest]);
        await caption(page, 'ALL1 | AC-25 | Loaded game at tick ' + continued.tick + ', compare the picture');
        await page.waitForTimeout(3000);
        await caption(page, 'ALL1 | AC-26 | Move the restored infantry without selecting again');
        const start = await page.evaluate(([dest, move, id]) => {
            const { game, gameScreen, unitSelection } = window.__ra2debug;
            if (unitSelection.getSelectedUnits()[0]?.id !== id) throw Error('Lost saved selection');
            const tile = game.map.tiles.getByMapCoords(dest.rx, dest.ry);
            gameScreen.gameTurnMgr.setMoviePlaying('campaign-save', false);
            gameScreen.playerUi.pushOrder(move, game.createTarget(undefined, tile));
            return game.currentTick;
        }, [dest, OrderType.Move, id]);
        await page.waitForFunction(({ start, dest }) => {
            const { tile } = window.__e2eCast.unit;
            return (tile.rx === dest.rx && tile.ry === dest.ry) || window.__ra2debug.game.currentTick >= start + 180;
        }, { start, dest });
        const result = await page.evaluate(({ start, dest }) => {
            const { tile } = window.__e2eCast.unit;
            return { reached: tile.rx === dest.rx && tile.ry === dest.ry, ticks: window.__ra2debug.game.currentTick - start };
        }, { start, dest });
        log('Move took ' + result.ticks + ' ticks (' + result.ticks / 60 + ' s)');
        expect(result.reached, 'AC-26 restored engineer reaches the order destination');
        await frame([dest]);

        await caption(page, 'ALL1 | AC-34 | Close the menu and check the turn interval');
        await page.evaluate(() => window.__ra2debug.gameScreen.menu.open());
        await page.waitForFunction(() => window.__ra2debug.game.speed.value === Number.EPSILON);
        const rate = await page.evaluate(() => {
            const d = window.__ra2debug;
            d.gameScreen.menu.close();
            return window.__campaignView().rate;
        });
        expect(rate === a.rate, 'AC-34 after menu close ' + rate + ' ticks/s');

        await caption(page, 'ALL1 | AC-43 | Delete the manual save and keep the mission start');
        await menu.open();
        await menu.click('LoadGame');
        const row = page.locator('[data-save-id="' + manual + '"]');
        await row.click();
        await menu.click('DeleteGame');
        await menu.answer();
        await row.waitFor({ state: 'detached' });
        await menu.rows.first().waitFor();
        expect(await row.count() === 0 && await page.locator('[data-save-id="auto-all01umd.map.ra2save" i]').count() === 1,
            'AC-43 the start save remains');
        await page.evaluate(() => window.__ra2debug.gameScreen.menu.close());
        await caption(page, 'ALL1 | AC-27 | Load a damaged save and return to the main menu');
        await page.waitForTimeout(1000);
        const { message, errors } = await page.evaluate(async () => {
            const debug = window.__ra2debug;
            const expected = debug.gameScreen.strings.get('TXT_ERROR_LOADING_GAME');
            // The restore itself must fail, not the byte check in front of it.
            const errors = [], log = console.error;
            console.error = (...args) => { errors.push(args.map(String).join(' ')); log(...args); };
            try {
                await debug.loadCampaign(window.__campaignBytes, 'invalid-reference');
            } finally {
                console.error = log;
                delete window.__campaignBytes;
                delete window.__campaignView;
                delete window.__campaignRate;
            }
            return { message: expected, errors };
        });
        expect(errors.some(e => e.includes('Invalid snapshot value ref')), 'AC-27 the restore refuses the bad reference');
        await page.getByText(message, { exact: true }).waitFor({ state: 'visible', timeout: config.bootTimeoutMs });
        await ok.click();
        await atMenu(page, config.bootTimeoutMs);
        expect(await page.evaluate(() => !window.__ra2debug?.game), 'AC-27 damaged save returns to menu without a game');
    } finally {
        await cleanUp();
    }
}
