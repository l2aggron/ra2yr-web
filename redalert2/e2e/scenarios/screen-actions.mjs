// Row 3.2c, speed 6. Use one flat patch away from the camera limits.
import { ObjectType, LandType, revealCast, frameCast, markAction, caption } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description = 'Screen actions at speed 6 - camera jump, flashing power plant, theme and crater removal';

export async function run({ page, expect, log }) {
    const speed = await gameSpeedState(page);
    expect(speed.lobbySpeed === 6, 'Speed 6', speed);
    const anchor = await page.evaluate(async clear => {
        const { MapPanningHelper } = await import('/src/engine/util/MapPanningHelper.ts');
        const { game, worldScene } = window.__ra2debug;
        const helper = new MapPanningHelper(game.map);
        const limits = worldScene.cameraPan.getPanLimits();
        for (const { rx, ry, z } of game.map.tiles.getAll()) {
            const pan = helper.computeCameraPanFromTile(rx, ry);
            if (pan.x < limits.x + 100 || pan.x > limits.x + limits.width - 100 ||
                pan.y < limits.y + 100 || pan.y > limits.y + limits.height - 100) continue;
            const clearTile = (dx, dy) => {
                const tile = game.map.tiles.getByMapCoords(rx + dx, ry + dy);
                return tile && tile.z === z && tile.landType === clear && !game.map.getGroundObjectsOnTile(tile).length;
            };
            if ([0, 1, 2, 3, 4].every(x => [0, 1, 2].every(y => clearTile(x, y)))) return { rx, ry, pan };
        }
        throw Error('No clear patch for the power plant');
    }, LandType.Clear);
    // spawnCast makes units only; a building goes through the construction worker.
    await page.evaluate(([kind, at]) => {
        const { game, localPlayer } = window.__ra2debug;
        const site = game.map.tiles.getByMapCoords(at.rx, at.ry);
        const [plant] = game.getConstructionWorker(localPlayer).placeAt('GAPOWR', site, true);
        window.__e2eCast = { game, plant };
        const crater = game.createObject(kind, 'CRATER01');
        game.spawnObject(crater, game.map.tiles.getByMapCoords(at.rx + 4, at.ry));
        window.__e2eCast.crater = crater;
    }, [ObjectType.Smudge, anchor]);
    const reveal = await revealCast(page);
    const frame = await frameCast(page, null, { padding: 0.55 });
    expect(reveal.clear, 'Plant and crater out of shroud', reveal);
    expect(frame.visible, 'Plant and crater in view', frame);
    await markAction(page, { caption: 'AC-1, AC-2 - Jump to the power plant during a camera pan' });
    const jump = await page.evaluate(async at => {
        const { TriggerExecutorFactory } = await import('/src/game/trigger/TriggerExecutorFactory.ts');
        const { game, localPlayer, worldScene } = window.__ra2debug;
        const factory = new TriggerExecutorFactory();
        window.__fireScreen = (type, value = '0', last = 0) =>
            factory.create({ type, params: [0, value, 0, 0, 0, 0, last] }, {}).execute(game, [], { house: localPlayer });
        const camera = worldScene.cameraPan;
        camera.setPan({ x: at.pan.x, y: at.pan.y + 80 });
        const first = game.currentTick;
        const points = game.map.mapFile.waypoints;
        points.unshift({ number: 78, rx: at.rx, ry: at.ry });
        try {
            window.__fireScreen(48, '0', 78);
            window.__fireScreen(112, '0', 78);
            window.__fireScreen(18, '78');
        } finally {
            points.shift();
        }
        await new Promise(requestAnimationFrame);
        const next = camera.getPan();
        await new Promise(requestAnimationFrame);
        return { first, next, later: camera.getPan() };
    }, anchor);
    expect([jump.next, jump.later].every(p => p.x === anchor.pan.x && p.y === anchor.pan.y),
        'AC-1 AC-2 camera reaches the waypoint and stays there', { jump, anchor });
    await caption(page, 'AC-3, AC-5 - Flash the power plant for 120 ticks and queue DefendTheBase');
    const start = await page.evaluate(() => {
        const { game, plant } = window.__e2eCast;
        window.__fireScreen(131, plant.name, 120);
        window.__fireScreen(20, 'DefendTheBase');
        return { tick: game.currentTick, flash: plant.flashTicks };
    });
    expect(start.flash === 120, 'AC-3 flash starts at 120 ticks', start);
    await page.waitForFunction(tick => window.__ra2debug.game.currentTick >= tick + 120, start.tick);
    const track = await page.evaluate(() => {
        const music = window.__ra2debug.gameScreen.music;
        return { name: music.getCurrentPlaylistItem()?.name, wanted: music.musicSpecs.getSpec('DefendTheBase')?.name,
            playing: music.musicPlaying(), gain: window.__ra2debug.audioSystem.musicState.gain.value, flash: window.__e2eCast.plant.flashTicks };
    });
    expect(track.flash === 0, 'AC-3 flash expired', track);
    expect(track.playing && track.name && track.name === track.wanted, 'AC-5 DefendTheBase playing', track);
    expect(track.gain === 1, 'AC-5 full gain after fade', track);
    await caption(page, 'AC-6 - Remove the crater next to the power plant');
    const result = await page.evaluate(() => {
        const { game, crater } = window.__e2eCast;
        const before = game.world.getAllObjects().includes(crater);
        window.__fireScreen(118);
        delete window.__fireScreen;
        return { before, left: game.world.getAllObjects().filter(o => o.isSmudge()).length, tick: game.currentTick };
    });
    expect(result.before && !result.left, 'AC-6 all smudges removed', result);
    await page.waitForFunction(tick => window.__ra2debug.game.currentTick >= tick + 60, result.tick);
    log(track.name + ', flash 120 ticks (' + (120 / speed.ticksPerSecond).toFixed(2) + ' s), crater gone for 60 ticks (' +
        (60 / speed.ticksPerSecond).toFixed(2) + ' s)');
}
