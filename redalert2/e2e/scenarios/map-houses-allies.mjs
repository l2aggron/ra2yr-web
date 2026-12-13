// A campaign map's `Allies=` and `PlayerControl=` after load (task map-houses
// row 1.2b, spec houses-scenario SPEC-HSCN-7, SPEC-HSCN-10; research
// kflow/wiki/map-houses-research.md Q2, Q3).
//
// The page opens `/?mission=all01umd.map&speed=6`. all01umd (read from retail
// mapsmd03.mix, 2026-12-14): `Player=Americans`; `[Americans]`, `[Alliance]`
// and `[British]` have `PlayerControl=yes` and name each other and `Neutral`
// in `Allies=`; `[Neutral]` names neither of them.
//
// Phases, captioned:
//   A  the map loaded as a campaign at speed 6                            B-AC-21, B-AC-22
//   B  the edge Americans->Neutral holds, Neutral->Americans does not;
//      Americans, Alliance and British are mutual pairs                   B-AC-21
//   C  the local player's selection and cursor handlers (the predicate
//      WorldInteractionFactory wires, controlsHouse) answer true for the
//      local player and for `Alliance`, false for a house without the flag B-AC-22
//
// State only: the map's units of other houses come with row 1.3, so nothing
// here is a fight or a reveal to watch. Framing is scenario-load's: the
// opening view (`[Basic] HomeCell`) and every spawned object within
// HOME_RADIUS tiles of it; `revealCast.clear` and `frameCast.visible` are
// asserted before `markAction`.
//
// Env: none of its own. Speed comes from the harness (E2E_GAME_SPEED, 6).
import { markAction, caption, revealCast, frameCast } from '../lib/game.mjs';

export const description =
    'all01umd.map loads as a campaign: Allies= gives the one-way edge Americans->Neutral, and the local player controls the PlayerControl=yes house Alliance';
export const boot = 'mission';
export const mission = 'all01umd.map';

const PLAYER = 'Americans';
const ONE_WAY_TARGET = 'Neutral';
const CONTROLLED = 'Alliance';
// A house of all01umd with `PlayerControl=no`.
const FOREIGN = 'French';
const HOME_RADIUS = 5;
const TICKS = 150;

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
            gameSpeed: game.gameOpts?.gameSpeed ?? null,
            isCampaign: game.isCampaign,
            local: debug.localPlayer?.name ?? null,
            home: home ? { rx: home.x, ry: home.y } : null,
            tick: game.currentTick,
            speed: game.speed.value,
        };
    });
    table('mission', [loaded]);
    expect(loaded.mapName === mission && loaded.isCampaign === true, `the campaign ${mission} loaded`,
        `mapName ${loaded.mapName}, isCampaign ${loaded.isCampaign}`);
    expect(loaded.gameSpeed === config.gameSpeed && config.gameSpeed === 6, 'the mission runs at game speed 6 (gameOpts.gameSpeed)',
        `gameOpts.gameSpeed ${loaded.gameSpeed}, config.gameSpeed ${config.gameSpeed}`);
    expect(loaded.local === PLAYER, `the local player is ${PLAYER}`, `local ${loaded.local}`);
    expect(!!loaded.home, 'the [Basic] HomeCell waypoint exists (the opening view)', JSON.stringify(loaded.home));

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
        caption: `map-houses-allies: ${mission} via ?mission=, campaign game, speed ${config.gameSpeed}\nhouse alliances and PlayerControl after load  B-AC-21 B-AC-22`,
    });

    section('B: Allies= edges');
    const edges = await page.evaluate(([player, target, controlled]) => {
        const game = window.__ra2debug.game;
        const house = (name) => game.getPlayerByName(name);
        const alliances = game.alliances;
        return {
            playerToTarget: alliances.isAlliedWith(house(player), house(target)),
            targetToPlayer: alliances.isAlliedWith(house(target), house(player)),
            mutualPlayerTarget: alliances.areAllied(house(player), house(target)),
            mutualPlayerControlled: alliances.areAllied(house(player), house(controlled)),
            alliesOfPlayer: alliances.getAlliesOf(house(player)).map((p) => p.name),
            alliedToTarget: alliances.getHousesAlliedTo(house(target)).map((p) => p.name),
            hash: alliances.getHash(),
        };
    }, [PLAYER, ONE_WAY_TARGET, CONTROLLED]);
    table('edges', [{ ...edges, alliesOfPlayer: edges.alliesOfPlayer.join(','), alliedToTarget: edges.alliedToTarget.join(',') }]);
    await caption(page, `map-houses-allies: ${PLAYER}->${ONE_WAY_TARGET} ${edges.playerToTarget},`
        + ` ${ONE_WAY_TARGET}->${PLAYER} ${edges.targetToPlayer}  B-AC-21`);
    expect(edges.playerToTarget === true, `B-AC-21 ${PLAYER} treats ${ONE_WAY_TARGET} as an ally (its Allies= names it)`,
        `${edges.playerToTarget}`);
    expect(edges.targetToPlayer === false, `B-AC-21 ${ONE_WAY_TARGET} does not treat ${PLAYER} as an ally (one-way)`,
        `${edges.targetToPlayer}`);
    expect(edges.mutualPlayerTarget === false, `B-AC-21 the one-way edge is not a mutual pair`, `${edges.mutualPlayerTarget}`);
    expect(edges.mutualPlayerControlled === true, `${PLAYER} and ${CONTROLLED} name each other: a mutual pair`,
        `${edges.mutualPlayerControlled}`);

    section('C: PlayerControl');
    const control = await page.evaluate(([player, controlled, foreign]) => {
        const debug = window.__ra2debug;
        const game = debug.game;
        const house = (name) => game.getPlayerByName(name);
        // The predicates WorldInteractionFactory and DefaultActionHandler.factory
        // built from controlsHouse for the local player.
        const selection = debug.worldInteraction.unitSelectionHandler.controlsOwner;
        const cursor = debug.worldInteraction.defaultActionHandler.controlsOwner;
        const ask = (name) => ({ selection: selection(house(name)), cursor: cursor(house(name)) });
        return {
            flags: game.getAllPlayers().filter((p) => p.isInPlayerControl).map((p) => p.name),
            [player]: ask(player),
            [controlled]: ask(controlled),
            [foreign]: ask(foreign),
        };
    }, [PLAYER, CONTROLLED, FOREIGN]);
    table('controlsHouse', [PLAYER, CONTROLLED, FOREIGN].map((name) => ({ house: name, ...control[name] })));
    log(`  PlayerControl houses: ${control.flags.join(',')}`);
    await caption(page, `map-houses-allies: the local player controls ${PLAYER} and ${CONTROLLED}`
        + ` (PlayerControl=yes), not ${FOREIGN}  B-AC-22`);
    expect(control[PLAYER].selection && control[PLAYER].cursor, `B-AC-22 the predicate answers true for the local player ${PLAYER}`,
        JSON.stringify(control[PLAYER]));
    expect(control[CONTROLLED].selection && control[CONTROLLED].cursor, `B-AC-22 the predicate answers true for ${CONTROLLED}`,
        JSON.stringify(control[CONTROLLED]));
    expect(!control[FOREIGN].selection && !control[FOREIGN].cursor, `the predicate answers false for ${FOREIGN} (PlayerControl=no)`,
        JSON.stringify(control[FOREIGN]));

    section(`D: ${TICKS} ticks`);
    const startTick = await page.evaluate(() => window.__ra2debug.game.currentTick);
    const startedAt = Date.now();
    await caption(page, `map-houses-allies: running ${TICKS} ticks at speed ${config.gameSpeed}, no page error expected`);
    await page.waitForFunction((target) => window.__ra2debug.game.currentTick >= target,
        startTick + TICKS, { timeout: TICKS * 1000, polling: 250 });
    const seconds = (Date.now() - startedAt) / 1000;
    const endTick = await page.evaluate(() => window.__ra2debug.game.currentTick);
    table('after', [{ startTick, endTick, ticks: endTick - startTick, seconds: Number(seconds.toFixed(1)), pageErrors: errors.length }]);
    expect(errors.length === 0, 'no page error', errors.slice(0, 3).join(' || '));
    await page.waitForTimeout(1500);
}
