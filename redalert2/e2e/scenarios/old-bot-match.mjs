// AC-15. A passive American yard against Supalosa Normal at speed 6 (60 ticks/s).
import { AiDifficulty } from '../../src/game/gameopts/GameOpts.ts';
import { caption, frameCast, markAction, revealCast, revealMap } from '../lib/game.mjs';
import { deployLocalMcv, toMatch } from '../lib/match.mjs';
import { botsOnScreen, pollBotState } from '../lib/botMatch.mjs';
import { MATRIX_CELLS } from '../lib/matchMatrix.mjs';

export const description = 'AC-15 Supalosa Normal builds a Soviet base and attacks a passive player';
export const boot = 'menu';
export const map = 'riverram.map';
export const wallLimitMinutes = 25;

const BASE = ['NACNST', 'NAREFN', 'NAHAND', 'NAWEAP'];
const buildLimit = 7200;
const attackLimit = 24000;
const customBotId = 'supalosa-normal';

export async function run({ page, config, expect, log }) {
    const cell = MATRIX_CELLS.find(c => c.player === 'Americans' && c.bot === 'Russians');
    const { seat, speed } = await toMatch(page, log, {
        ...cell, map: config.map ?? map, difficulty: AiDifficulty.Custom, customBotId,
    });
    expect(config.gameSpeed === 6 && speed.lobbySpeed === 6 && speed.speed === 4,
        'AC-15 Game speed 6 (60 ticks/s)', speed);
    expect(seat.ai.length === 1 && seat.ai[0].difficulty === AiDifficulty.Custom,
        'AC-15 One custom opponent', seat);
    const { cy } = await deployLocalMcv(page);
    const setup = await page.evaluate(() => {
        const { game } = window.__ra2debug;
        const house = game.getCombatants().find(p => p.isAi);
        const adapter = game.botManager.bots.get(house);
        window.__e2eCast.opponent = house.getOwnedObjects().filter(o => o.isSpawned && o.tile);
        const around = (x, y, r) => [-r, r].flatMap(dx => [-r, r].map(dy => ({ rx: x + dx, ry: y + dy })))
            .filter(({ rx, ry }) => game.map.tiles.getByMapCoords(rx, ry));
        const start = game.map.startingLocations[house.startLocation];
        const home = window.__e2eCast.home.tile;
        return {
            id: house.customBotId, adapter: adapter?.constructor.name,
            base: around(start.x, start.y, 13), yard: around(home.rx, home.ry, 12),
        };
    });
    expect(setup.id === customBotId && setup.adapter === 'BuiltInBotAdapter',
        'AC-15 Supalosa Normal uses the built-in adapter', setup);
    await revealMap(page);
    // Two bases do not fit one frame at the lowest zoom, so the shot follows the phase: first the bot's base,
    // then the passive yard. `seen` asks the engine's projection whether the asserted objects are on screen.
    // A `maxZoom` above 2 frees the camera from the map edge, where the bot's base stands (as `frameBots` does).
    const shoot = async (key, extraTiles, what) => {
        const revealed = await revealCast(page, [key], { extraTiles });
        const framed = await frameCast(page, [key], { extraTiles, maxZoom: 2.5 });
        expect(revealed.clear, `AC-15 ${what} is clear of shroud`, revealed.shrouded);
        expect(framed.visible, `AC-15 ${what} is visible`, framed);
    };
    const seen = async (ids, what) => {
        const view = await botsOnScreen(page);
        const hidden = view ? [...view.off, ...view.shrouded].filter(o => ids.includes(o.id)) : null;
        expect(hidden && !hidden.length, `AC-15 ${what} on screen`, hidden);
    };
    await shoot('opponent', setup.base, "The bot's base");
    const title = 'AC-15 Supalosa Normal at speed 6';
    await markAction(page, { caption: title + '\nBuild a yard, refinery, barracks and war factory' });

    const read = () => page.evaluate(home => {
        const game = window.__ra2debug?.game;
        if (!game) return null;
        const house = game.getCombatants().find(p => p.isAi);
        const units = house.getOwnedObjects().filter(o => o.isSpawned && !o.isDestroyed && o.tile);
        const buildings = units.filter(o => o.isBuilding()).map(o => ({ name: o.name, id: o.id }));
        const fighters = units.filter(o => {
            const r = o.rules;
            return (o.isInfantry?.() || o.isVehicle?.()) && (r.primary || r.secondary || r.weaponCount > 0)
                && !r.harvester && !r.resourceGatherer && !r.engineer && !r.agent && !o.limboData;
        });
        const near = fighters.filter(o => Math.hypot(o.tile.rx - home.rx, o.tile.ry - home.ry) <= 12)
            .map(o => ({ name: o.name, id: o.id }));
        const yard = window.__e2eCast.home;
        const yardHp = yard.isDestroyed ? 0 : yard.healthTrait.health;
        return { tick: game.currentTick, buildings, near, yardHp, plan: game.houseProduction.nodes.has(house) };
    }, cy);

    let built, attacked, state, tick = 0;
    for (;;) {
        state = await pollBotState(read, tick);
        tick = state.tick;
        if (state.plan) throw new Error(`AC-15 Retail base plan at tick ${tick}`);
        if (!built && tick <= buildLimit && BASE.every(b => state.buildings.some(o => o.name === b))) {
            built = state;
            await seen(state.buildings.filter(o => BASE.includes(o.name)).map(o => o.id), 'The four buildings are');
            await page.waitForTimeout(3000);
            await shoot('home', setup.yard, 'The passive yard');
            await caption(page, title + '\nThree or more fighters come and damage the passive yard');
        }
        // One dog or conscript near the yard can be a scout; an attack is a group that hits the yard.
        if (built && state.near.length >= 3 && state.yardHp < 100 && tick <= attackLimit) {
            attacked = state;
            await seen(state.near.map(o => o.id), 'The attackers are');
        }
        if (attacked || tick >= attackLimit || (!built && tick >= buildLimit)) break;
        await page.waitForTimeout(200);
    }
    expect(Boolean(built), `AC-15 Four Soviet buildings by tick ${buildLimit} (120 s)`, built ?? state);
    expect(Boolean(attacked), `AC-15 A group within 12 cells damages the yard by tick ${attackLimit} (400 s)`, attacked ?? state);
    if (attacked) await page.waitForTimeout(10000); // The recording shows the fight.
    log(`AC-15 No retail plan through tick ${tick} (${(tick / 60).toFixed(1)} s), base ${built?.tick}, attack ${attacked?.tick}`);
    return { built, attacked, tick };
}
