// A campaign map starts through the developer entry `?mission=` (task 1.1
// scenario-load, spec houses-scenario SPEC-HSCN-10..14).
//
// The page opens `/?mission=sov06lmd.map&speed=6` (Gui.startMissionFromUrl):
// no lobby, a campaign game whose one combatant is the house `[Basic] Player=`
// names. sov06lmd: `Player=Russians`, `[Russians] Country=Russians`,
// `HomeCell=0`, no object of `Russians` in [Units]/[Infantry]/[Structures].
//
// Phases, captioned:
//   A  the map from mapsmd03.mix loaded and the game runs at speed 6   AC-10, AC-9
//   B  one combatant, human, `Russians`, country `Russians`, the local
//      player                                                           AC-2, AC-9
//   C  the player owns no object: no MCV, no starting units            AC-4
//   D  600 ticks later: still running, no result flagged, no page
//      error                                                            AC-6, AC-9
//
// Framing: the player owns nothing, so nothing of its own can be framed. What
// is asserted on the map is the opening view -- the `[Basic] HomeCell`
// waypoint the game centres on (GameMap.getStartViewLocation) -- so that tile
// is the scene, together with every spawned object within HOME_RADIUS tiles of
// it (neutral or enemy houses' objects, whatever stands there). They are
// revealed and framed; `revealCast.clear` and `frameCast.visible` are asserted.
// The reveal lifts the shroud around them for the local player, which no
// asserted number depends on.
//
// Env: none of its own. Speed comes from the harness (E2E_GAME_SPEED, 6).
import { markAction, caption, revealCast, frameCast } from '../lib/game.mjs';

export const description =
    'the ?mission= entry starts sov06lmd.map as a campaign: its 14 houses of [Houses], the Russians human with 70000 credits, no MCV, 600 ticks with no result';
export const boot = 'mission';
export const mission = 'sov06lmd.map';

const PLAYER = 'Russians';
// sov06lmd.map [Houses], key order (read from retail mapsmd03.mix, 2026-12-14).
const HOUSES = ['Americans', 'Alliance', 'French', 'Germans', 'British', 'Africans', 'Arabs', 'Confederation',
    'Russians', 'YuriCountry', 'GDI', 'Nod', 'Neutral', 'Special'];
const PLAYER_CREDITS = 70000;
const TICKS = 600;
const HOME_RADIUS = 5;

export async function run({ page, config, expect, table, section, log }) {
    const errors = [];
    page.on('pageerror', (error) => errors.push(String(error?.message ?? error).slice(0, 300)));

    section('A: the mission loaded');
    const loaded = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const home = game.map.getStartViewLocation();
        return {
            mapName: game.gameOpts?.mapName ?? null,
            campaign: game.gameOpts?.campaign?.scenario ?? null,
            isCampaign: game.isCampaign,
            homeCell: game.map.mapFile?.basic?.homeCell ?? null,
            home: home ? { rx: home.x, ry: home.y } : null,
            tiles: game.map.tiles.getAll().length,
            tick: game.currentTick,
            status: game.status,
            speed: game.speed.value,
        };
    });
    table('mission', [loaded]);
    expect(loaded.mapName === mission && loaded.tiles > 0, `AC-10 the map ${mission} loaded`,
        `mapName ${loaded.mapName}, ${loaded.tiles} tiles`);
    expect(loaded.isCampaign === true, 'AC-9 the game is a campaign', `isCampaign ${loaded.isCampaign}`);
    expect(!!loaded.home, 'the [Basic] HomeCell waypoint exists (the opening view)',
        `HomeCell=${loaded.homeCell}, tile ${JSON.stringify(loaded.home)}`);

    // The scene: the HomeCell tile plus whatever stands near it.
    const scene = await page.evaluate(([radius]) => {
        const game = window.__ra2debug.game;
        const home = game.map.getStartViewLocation();
        const near = game.getAllPlayers()
            .flatMap((player) => player.getOwnedObjects())
            .filter((object) => object.isSpawned && object.tile
                && Math.max(Math.abs(object.tile.rx - home.x), Math.abs(object.tile.ry - home.y)) <= radius);
        window.__e2eCast = { scene: near };
        return near.map((object) => `${object.name}@${object.tile.rx},${object.tile.ry}(${object.owner?.name})`);
    }, [HOME_RADIUS]);
    log(`  scene near HomeCell (${scene.length}): ${scene.join(' ')}`);
    const extraTiles = [loaded.home];
    const keys = scene.length ? ['scene'] : [];
    const reveal = await revealCast(page, keys, { extraTiles });
    const framed = await frameCast(page, keys, { extraTiles });
    expect(reveal.clear, 'the opening view and its cast are out of the shroud', `shrouded ${reveal.shrouded.join(',')}`);
    expect(framed.visible, 'the opening view and its cast are on screen',
        `zoom ${framed.zoom.got}, box ${JSON.stringify(framed.box)}`);
    await markAction(page, {
        caption: `scenario-load: ${mission} via ?mission=, campaign game, speed ${config.gameSpeed}\nmap loaded, opening view on HomeCell (shroud lifted by the scenario)  AC-10 AC-9`,
    });

    section('B: the houses of [Houses]');
    const players = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const game = debug.game;
        return {
            houses: game.getAllPlayers().map((player) => ({
                name: player.name,
                country: player.country?.name ?? null,
                isAi: player.isAi,
                isLocal: player === debug.localPlayer,
                credits: player.credits,
                playerControl: player.isInPlayerControl ?? null,
            })),
            local: debug.localPlayer?.name ?? null,
        };
    });
    table('houses', players.houses);
    const player = players.houses.find((house) => house.name === PLAYER);
    await caption(page, `scenario-load: ${players.houses.length} houses from [Houses], ${player?.name}`
        + ` (${player?.country}), ${player?.isAi ? 'AI' : 'human'}, local, ${player?.credits} credits  1.2 AC-14`);
    expect(players.houses.map((house) => house.name).join(',') === HOUSES.join(','),
        `1.2 AC-14 the ${HOUSES.length} houses of [Houses], in key order`, players.houses.map((house) => house.name).join(','));
    expect(player?.country === PLAYER, `AC-3 the ${PLAYER} house has country ${PLAYER}`, `${player?.country}`);
    expect(player?.isAi === false && players.houses.filter((house) => !house.isAi).length === 1,
        `AC-2 ${PLAYER} is the one human house`, players.houses.filter((house) => !house.isAi).map((house) => house.name).join(','));
    expect(player?.isLocal === true && players.local === PLAYER, 'AC-9 it is the local player', `local ${players.local}`);
    expect(player?.credits === PLAYER_CREDITS, `1.2 AC-14 ${PLAYER} starts with Credits=700 x 100`, `${player?.credits}`);
    expect(player?.playerControl === true, `1.2 AC-14 ${PLAYER} has PlayerControl=yes`, `${player?.playerControl}`);

    section('C: no starting objects');
    const { owned, tick: ownedTick } = await page.evaluate(() => ({
        owned: window.__ra2debug.localPlayer.getOwnedObjects().map((object) => `${object.name}#${object.id}`),
        tick: window.__ra2debug.game.currentTick,
    }));
    await caption(page, `scenario-load: ${PLAYER} owns ${owned.length} objects at tick ${ownedTick}, no MCV  AC-4`);
    expect(owned.length === 0, 'AC-4 the player owns no object at the start (no MCV, no starting units)',
        `${owned.length}: ${owned.slice(0, 10).join(' ')}`);

    section(`D: ${TICKS} ticks`);
    const startTick = await page.evaluate(() => window.__ra2debug.game.currentTick);
    const startedAt = Date.now();
    await caption(page, `scenario-load: running ${TICKS} ticks at speed ${config.gameSpeed}, no result expected  AC-6 AC-9`);
    await page.waitForFunction((target) => window.__ra2debug.game.currentTick >= target,
        startTick + TICKS, { timeout: TICKS * 1000, polling: 250 });
    const seconds = (Date.now() - startedAt) / 1000;
    const end = await page.evaluate(() => {
        const debug = window.__ra2debug;
        const game = debug.game;
        return {
            tick: game.currentTick,
            status: game.status,
            localResult: game.localResult ?? null,
            savourEndTick: game.savourEndTick ?? null,
            defeated: debug.localPlayer.defeated,
            resultPopup: debug.resultPopupType ?? null,
        };
    });
    const ticks = end.tick - startTick;
    table('after', [{ ...end, startTick, ticks, seconds: Number(seconds.toFixed(1)),
        ticksPerSecond: Number((ticks / seconds).toFixed(1)), pageErrors: errors.length }]);
    await caption(page, `scenario-load: ${ticks} ticks in ${seconds.toFixed(1)} s, status ${end.status},`
        + ` result ${end.localResult ?? 'none'}, ${errors.length} page errors  AC-6 AC-9`);
    // GameStatus.Started = 1 (src/game/Game.ts).
    expect(end.status === 1, 'AC-9 the game is still running', `status ${end.status}`);
    expect(end.localResult === null && end.savourEndTick === null && end.resultPopup === null,
        'AC-6 no result flagged', JSON.stringify(end));
    expect(end.defeated === false, 'AC-6 the player is not defeated', `defeated ${end.defeated}`);
    expect(errors.length === 0, 'AC-9 no page error', errors.slice(0, 3).join(' || '));
    await page.waitForTimeout(1500);
}
