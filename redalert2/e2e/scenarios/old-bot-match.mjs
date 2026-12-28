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
        const extraTiles = [];
        for (const p of game.getCombatants()) {
            const start = game.map.startingLocations[p.startLocation];
            for (const dx of [-14, 14]) for (const dy of [-14, 14]) {
                const tile = game.map.tiles.getByMapCoords(start.x + dx, start.y + dy);
                if (tile) extraTiles.push({ rx: tile.rx, ry: tile.ry });
            }
        }
        return { id: house.customBotId, adapter: adapter?.constructor.name, extraTiles };
    });
    expect(setup.id === customBotId && setup.adapter === 'BuiltInBotAdapter',
        'AC-15 Supalosa Normal uses the built-in adapter', setup);
    await revealMap(page);
    const revealed = await revealCast(page, null, setup);
    const framed = await frameCast(page, null, setup);
    expect(revealed.clear, 'AC-15 Both bases are clear of shroud', revealed.shrouded);
    expect(framed.visible, 'AC-15 Both bases and their approaches are visible', framed);
    const title = 'AC-15 Supalosa Normal at speed 6';
    await markAction(page, { caption: title + '\nBuild a yard, refinery, barracks and war factory' });

    const read = () => page.evaluate(home => {
        const game = window.__ra2debug?.game;
        if (!game) return null;
        const house = game.getCombatants().find(p => p.isAi);
        const units = house.getOwnedObjects().filter(o => o.isSpawned && !o.isDestroyed && o.tile);
        const buildings = units.filter(o => o.isBuilding()).map(o => o.name);
        const fighters = units.filter(o => {
            const r = o.rules;
            return (o.isInfantry?.() || o.isVehicle?.()) && (r.primary || r.secondary || r.weaponCount > 0)
                && !r.harvester && !r.resourceGatherer && !r.engineer && !r.agent && !o.limboData;
        });
        const distance = fighters.reduce((min, o) =>
            Math.min(min, Math.hypot(o.tile.rx - home.rx, o.tile.ry - home.ry)), Infinity);
        return { tick: game.currentTick, buildings, distance, plan: game.houseProduction.nodes.has(house) };
    }, cy);

    let built, attacked, state, tick = 0;
    for (;;) {
        state = await pollBotState(read, tick);
        tick = state.tick;
        if (state.plan) throw new Error(`AC-15 Retail base plan at tick ${tick}`);
        if (!built && tick <= buildLimit && ['NACNST', 'NAREFN', 'NAHAND', 'NAWEAP'].every(b => state.buildings.includes(b))) {
            built = state;
            await caption(page, title + '\nArmed units approach the passive player within 12 cells');
        }
        if (built && state.distance <= 12 && tick <= attackLimit) attacked = state;
        if (attacked || tick >= attackLimit || (!built && tick >= buildLimit)) break;
        await page.waitForTimeout(200);
    }
    const view = await botsOnScreen(page);
    expect(view && !view.off.length && !view.shrouded.length, 'AC-15 Supalosa units remain visible', view);
    expect(Boolean(built), `AC-15 Four Soviet buildings by tick ${buildLimit} (120 s)`, built ?? state);
    expect(Boolean(attacked), `AC-15 Fighters within 12 cells by tick ${attackLimit} (400 s)`, attacked ?? state);
    log(`AC-15 No retail plan through tick ${tick} (${(tick / 60).toFixed(1)} s), base ${built?.tick}, attack ${attacked?.tick}`);
    return { built, attacked, tick };
}
