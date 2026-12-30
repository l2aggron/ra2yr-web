// Public README screenshot bursts, release-080-public AC-9. Run from redalert2:
// bun run e2e readme-shots
// E2E_SHOTS=skirmish-base,campaign-moon bun run e2e readme-shots
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { toMenu, toMission } from '../lib/browser.mjs';
import {
    ObjectType, captionOff, frameCast, revealCast, revealMap, selectUnits, shroudOnScreen, spawnCast,
} from '../lib/game.mjs';
import { resizeDevice } from '../lib/layout.mjs';
import { deployLocalMcv, matchTick, toMatch } from '../lib/match.mjs';
import { AiDifficulty } from '../../src/game/gameopts/GameOpts.ts';
import { SuperWeaponType } from '../../src/game/type/SuperWeaponType.ts';
import { SuperWeaponStatus } from '../../src/game/SuperWeapon.ts';

export const description = 'Public README bursts at 1920x1080, speed 6 (release-080-public AC-9)';
export const boot = 'menu';
export const freshOptions = true;

const names = ['skirmish-base', 'skirmish-battle', 'yuri-superweapon', 'campaign-moon'];

async function waitForBase(page) {
    await page.waitForFunction(() => {
        const { game, localPlayer } = window.__ra2debug;
        const bot = game.playerList.getCombatants().find(p => p !== localPlayer && p.isAi);
        const owned = bot.getOwnedObjects().filter(o => o.isSpawned && !o.isDestroyed && o.tile);
        const yard = owned.find(o => o.rules.constructionYard && o.isBuilding());
        if (!yard) return false;
        const nearby = owned.filter(o => Math.hypot(o.tile.rx - yard.tile.rx, o.tile.ry - yard.tile.ry) <= 12);
        const buildings = nearby.filter(o => o.isBuilding() && !o.rules.insignificant);
        const miners = nearby.filter(o => o.isVehicle?.() && (o.rules.harvester || o.rules.resourceGatherer));
        if (buildings.length < 9 || !buildings.some(o => o.rules.isBaseDefense) || !miners.length) return false;
        window.__e2eCast = { game, buildings, miners };
        return true;
    }, null, { polling: 250, timeout: 300000 });
}

function formation(rows, house, offset, gap = 1, depth = 1) {
    return rows.flatMap((row, i) => row.map((name, j) => [
        name, ['E1', 'E2', 'SHK'].includes(name) ? ObjectType.Infantry : ObjectType.Vehicle,
        offset + i * depth, Math.round((j - (row.length - 1) / 2) * gap), house, 5,
    ]));
}

// The clearing beside the base of the bot on RiverRam. Gaps keep the hulls apart on the picture.
async function stageBattle(page, seat) {
    const anchor = { rx: seat.bot.at.rx - 12, ry: seat.bot.at.ry - 3 };
    const allies = formation([
        ['SREF', 'SREF', 'BFRT', 'SREF', 'SREF'], ['MTNK', 'MTNK', 'MTNK', 'MTNK', 'MTNK'],
    ], 'local', -6, 2, 2);
    const defenders = formation([
        ['TTNK', 'HTNK', 'TTNK', 'HTNK', 'TTNK'], ['HTNK', 'APOC', 'SHK', 'APOC', 'HTNK'],
    ], 'enemy', 1, 2, 2);
    const infantry = [...formation([Array(8).fill('E1')], 'local', -3), ...formation([Array(6).fill('SHK')], 'enemy', 0)];
    await spawnCast(page, { allies, defenders, infantry }, { anchor });
}

async function fireDominator(page, target) {
    await page.evaluate(([tile, ready, type]) => {
        const { game, localPlayer, actionsApi } = window.__ra2debug;
        const weapon = game.createSuperWeapon('PsychicDominatorSpecial', localPlayer, true);
        localPlayer.superWeaponsTrait.add(weapon);
        if (weapon.status !== ready) throw new Error('Psychic Dominator is not ready');
        actionsApi.activateSuperWeapon(type, tile);
    }, [target, SuperWeaponStatus.Ready, SuperWeaponType.PsychicDominator]);
}

export async function run({ page, config, expect, log }) {
    const shots = new Set(process.env.E2E_SHOTS?.split(',').map(s => s.trim()) ?? names);
    for (const name of shots) expect(names.includes(name), 'AC-9 known frame name', name);
    await mkdir(config.outDir, { recursive: true });
    // The menu redraws itself after a resize; a click before that ends on a half-open screen.
    await resizeDevice(page, 1920, 1080);

    async function burst(name, stage, fire, count = 8) {
        await page.mouse.move(1800, 150);
        await captionOff(page);
        await selectUnits(page, []);
        await page.evaluate(() => {
            const { runtimeVars, gameScreen } = window.__ra2debug;
            runtimeVars.debugText.value = false;
            runtimeVars.fps.value = false;
            gameScreen.pointer.setVisible(false);
        });
        await revealMap(page);
        // Keep the first volley until the whole formation has been checked.
        if (stage) await page.evaluate(() => {
            const turns = window.__ra2debug.gameScreen.gameTurnMgr;
            window.__resumeTurn = turns.doGameTurn;
            turns.doGameTurn = () => true;
        });
        try {
            if (stage) await stage();
            const reveal = await revealCast(page);
            const frame = await frameCast(page, null, { maxZoom: 1, padding: 1 });
            const screen = await shroudOnScreen(page);
            expect(reveal.clear && screen.onScreen > 0 && !screen.shrouded, 'AC-9 clear cast and viewport', screen);
            // On this window the interface is drawn at 150%, so 100% of the map is the camera's own factor.
            const native = await page.evaluate(() => window.__ra2debug.worldScene.cameraZoom.factor);
            expect(frame.zoom.got === native, 'AC-9 the map at 100%', { native, ...frame.zoom });
            // The base of the bot stands at the map edge, where the camera cannot centre it. The eye picks the frame.
            log(`${name} | whole cast visible: ${frame.visible}, clamp ${JSON.stringify(frame.clampOffset)}`);
            expect(await page.evaluate(() => innerWidth === 1920 && innerHeight === 1080
                && devicePixelRatio === 1 && window.__ra2debug.game.speed.value === 4),
            'AC-9 1920x1080 at DPR 1 and speed 6');
            log(`AC-9 ${name} | ${reveal.members.length} visible, no shroud, zoom 100%, speed 6, overlays off`);
        } finally {
            if (stage) await page.evaluate(() => {
                window.__ra2debug.gameScreen.gameTurnMgr.doGameTurn = window.__resumeTurn;
                delete window.__resumeTurn;
            });
        }
        const start = await matchTick(page);
        const time = Date.now();
        if (fire) await fire();
        for (let i = 1; i <= count; i++) {
            await page.waitForTimeout(Math.max(0, time + i * 300 - Date.now()));
            await page.screenshot({ path: join(config.outDir, `${name}-${i}.png`) });
        }
        log(`${name} | ${start} to ${await matchTick(page)} ticks in ${(Date.now() - time) / 1000}s`);
    }

    const match = { map: 'riverram.map', bot: 'Russians', difficulty: AiDifficulty.Brutal, speed: 6 };
    const skirmish = shots.has('skirmish-base') || shots.has('skirmish-battle');
    if (skirmish) {
        const { seat } = await toMatch(page, log, { ...match, player: 'Americans' });
        await deployLocalMcv(page);
        await waitForBase(page);
        if (shots.has('skirmish-base')) await burst('skirmish-base');
        if (shots.has('skirmish-battle')) await burst('skirmish-battle', () => stageBattle(page, seat), null, 14);
    }
    if (shots.has('yuri-superweapon')) {
        if (skirmish) await toMenu(page);
        const { seat } = await toMatch(page, log, { ...match, player: 'YuriCountry' });
        await deployLocalMcv(page);
        const { rx, ry } = seat.player.at;
        const target = { rx: rx + 6 * Math.sign(seat.bot.at.rx - rx), ry: ry + 6 * Math.sign(seat.bot.at.ry - ry) };
        const targets = formation([Array(5).fill('HTNK'), Array(5).fill('E2'), Array(5).fill('HTNK')], 'enemy', -1);
        await burst('yuri-superweapon', () => spawnCast(page, { targets }, { anchor: target, freeze: ['targets'] }),
            () => fireDominator(page, target));
    }
    if (shots.has('campaign-moon')) {
        await toMission(page, { mission: 'sov06lmd.map', speed: 6, frame: false });
        await page.waitForFunction(() => {
            const { game, localPlayer } = window.__ra2debug;
            const convoy = localPlayer.getOwnedObjects().filter(o => o.isSpawned && game.map.isWithinBounds(o.tile)
                && ['HTNK', 'LUNR', 'SMCV'].includes(o.name));
            if (game.currentTick < 1000 || convoy.length < 7) return false;
            window.__e2eCast = { game, convoy };
            return true;
        }, null, { timeout: 120000 });
        await burst('campaign-moon');
    }
}
