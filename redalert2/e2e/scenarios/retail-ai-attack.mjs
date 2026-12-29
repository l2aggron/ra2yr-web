import { AiDifficulty } from '../../src/game/gameopts/GameOpts.ts';
import { ObjectType } from '../../src/engine/type/ObjectType.ts';
import { toMenu } from '../lib/browser.mjs';
import { EventType, caption, frameCast, markAction, revealCast, revealMap } from '../lib/game.mjs';
import { deployLocalMcv, installMatchTap, matchTick, toMatch } from '../lib/match.mjs';
import { tileInView } from '../lib/botMatch.mjs';
import { attackSides, observeAttack } from '../lib/retailAttack.mjs';
import { waitForEnd } from './skirmish-full-match.mjs';

export const description = 'AC-15: Brutal aimd.ini vehicle teams attack an idle American base at speed 6';
export const boot = 'menu';
export const wallLimitMinutes = 90;
export const map = 'xeb5.map';
// Eight headless Yuri seeds made contact between ticks 10270 and 35473 (2026-12-29); the run stops at the contact.
const budget = 40000;

async function stageBase(page) {
    const { mcv } = await deployLocalMcv(page);
    await revealMap(page);
    return page.evaluate(({ rx, ry }) => {
        const { game, localPlayer } = window.__ra2debug;
        const worker = game.getConstructionWorker(localPlayer);
        const yards = window.__e2eCast.yards = [];
        // Headless offsets first, then nearby alternatives for blocked foundations.
        const offsets = [[3, 0], [-5, 0], [0, 4], [0, -5], [4, 4]];
        for (let x = -6; x <= 6; x++) {
            for (let y = -6; y <= 6; y++) offsets.push([x, y]);
        }
        for (const [dx, dy] of offsets) {
            const tile = game.map.tiles.getByMapCoords(rx + dx, ry + dy);
            if (!tile || !worker.canPlaceAt('GACNST', tile, { normalizedTile: true })) continue;
            const [yard] = worker.placeAt('GACNST', tile, true);
            Object.assign(yard.healthTrait, { maxHitPoints: 200000, health: 100 });
            yards.push(yard);
            if (yards.length === 5) break;
        }
        const base = [window.__e2eCast.home, ...yards];
        const bounds = key => {
            const values = base.map(o => o.tile[key]);
            return [Math.min(...values), Math.max(...values) + 12];
        };
        // The base stands at the top edge of the map, where the camera clamps. The bot comes from the
        // south-east, so the whole margin goes there.
        const [[x0, x1], [y0, y1]] = [bounds('rx'), bounds('ry')];
        const extraTiles = [];
        for (let rx = x0; rx <= x1; rx++) for (let ry = y0; ry <= y1; ry++) {
            const tile = game.map.tiles.getByMapCoords(rx, ry);
            if (tile && game.map.isWithinBounds(tile)) extraTiles.push({ rx, ry });
        }
        return { extraTiles, count: yards.length };
    }, mcv);
}

export async function run({ page, expect, section, log }) {
    const sides = attackSides(process.env.E2E_AI_ATTACK_BOT);
    for (const [index, side] of sides.entries()) {
        const label = 'retail-ai-attack AC-15 ' + side;
        section(label);
        const check = (ok, what, detail) => expect(ok, label + ' ' + what, detail);
        if (index) await toMenu(page);
        const seed = { gameId: side === 'YuriCountry' ? 'retail-yuri' : 'retail-house', timestamp: 1765670400000 };
        const { seat, speed } = await toMatch(page, log, {
            map, player: 'Americans', bot: side, difficulty: AiDifficulty.Brutal, seed,
        });
        const actual = await page.evaluate(() => {
            const { id, startTimestamp } = window.__ra2debug.game;
            return { gameId: id, timestamp: startTimestamp };
        });
        log(label + ' seed ' + JSON.stringify(actual));
        check(actual.gameId === seed.gameId && actual.timestamp === seed.timestamp, 'requested seed', actual);
        check(speed.lobbySpeed === 6 && speed.speed === 4, 'speed 6', speed);
        check(seat.bot?.isAi && seat.bot.country === side && seat.player.country === 'Americans' &&
            seat.ai.length === 1 && seat.ai[0].difficulty === AiDifficulty.Brutal &&
            seat.player.startLocation === 0 && seat.bot.startLocation === 1, 'Brutal lobby seats', seat);
        const time = tick => tick + ' ticks (' + (tick / speed.ticksPerSecond).toFixed(2) + ' s)';
        await installMatchTap(page);
        await page.evaluate(observeAttack, { vehicle: ObjectType.Vehicle, damage: EventType.InflictDamage });
        if (process.env.E2E_AI_ATTACK_BREAK === 'quiet') {
            await page.waitForFunction(() => window.__ra2debug.game.getCombatants().find(p => p.isAi)
                .getOwnedObjects().some(o => o.isSpawned && o.rules.constructionYard));
            const count = await page.evaluate(() => window.__ra2debug.quietAi());
            check(count === 1, 'quietAi stopped one bot', count);
        }
        const { extraTiles, count } = await stageBase(page);
        check(count === 5, 'five extra yards', count);
        const keys = ['home', 'yards'];
        const revealed = await revealCast(page, keys, { extraTiles });
        const framed = await frameCast(page, keys, { extraTiles });
        check(revealed.clear, 'revealCast.clear', revealed.shrouded);
        check(framed.visible, 'frameCast.visible', framed);
        const waiting = label + '\nIdle base waiting for vehicles';
        if (index === 0) await markAction(page, { caption: waiting });
        else await caption(page, waiting);

        await waitForEnd(page, check, budget, () => page.evaluate(() => !!window.__e2eAttack.contact));
        const { contact, teams } = await page.evaluate(() => window.__e2eAttack);
        for (const row of teams) log(label + ' team at ' + time(row.tick) + ' ' + JSON.stringify(row));
        log(label + ' contact ' + JSON.stringify(contact ?? null) + ' at ' + time(contact?.tick ?? await matchTick(page)));
        check(!!contact && contact.tick <= budget, 'vehicle contact within ' + time(budget), contact);
        if (!contact) continue;
        check(contact.global, 'team name in aimd.ini', contact.team);
        check(contact.clear, 'vehicle out of shroud at contact', contact.tile);
        check(tileInView(contact.camera, contact.tile), 'vehicle on screen at contact', contact);
        await caption(page, label + '\nContact: ' + contact.team + ' / ' + contact.unit);
        await waitForEnd(page, check, contact.tick + 900, () => page.evaluate(() => !!window.__e2eAttack.vehicleDamage));
        const result = await page.evaluate(() => window.__e2eAttack);
        for (const row of result.teams.slice(teams.length)) log(label + ' team at ' + time(row.tick) + ' ' + JSON.stringify(row));
        for (const key of ['damage', 'vehicleDamage']) {
            const hit = result[key];
            log(label + ' ' + key + (hit ? ' at ' + time(hit.tick) + ' ' + JSON.stringify(hit) : ' none'));
        }
        log(label + ' finished at ' + time(await matchTick(page)));
    }
}
