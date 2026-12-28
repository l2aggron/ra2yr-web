// Atomic: how long a building builds up, and that its strip ends with it (task building-buildup-time,
// spec kflow/specs/building-buildup.md SPEC-BUILDUP-1, -2; AC-5, and AC-3 in the running game).
//
// Six types whose strips differ in length are placed on one game tick, side by side. Every game update is
// counted, and every browser frame reads the strip that is on the screen.
//   AC-3  each type is Ready after the ticks that retail showed (oracle scene buildup-time, 2026-12-28)
//   AC-5  the strip on the screen runs at the simulation's rate, and gives way to the finished building
//         when the building becomes Ready. A strip starts with the first picture after the placement, so
//         it may trail the game by the longest pause between two pictures, and by that much only.
//
//   python scripts/e2e/e2e-laptop.py building-buildup-time -- bun run e2e building-buildup-time
import { AnimationType, ObjectType, sample, orFail, caption, markAction, revealCast, frameCast, frameOn, muteBots } from '../lib/game.mjs';
import { toSkirmish } from '../lib/browser.mjs';
import { BuildStatus } from '../../src/game/gameobject/BuildStatus.ts';

export const boot = 'menu';
export const map = 'bayopigs.map';
export const description = 'Build-up time: six building types are Ready after the ticks of their own strips, and the strips end with them';

const START_POS = 5;
const SEARCH_RINGS = 40;
/** The other five stand this close to the first, so that one frame holds all. */
const GATHER_RINGS = 10;
/** type -> [colour frames of its strip, observed ticks until Ready]. */
const OBSERVED = {
    NACNST: [31, 30], NAPOWR: [26, 50], GAPOWR: [25, 48], YAPOWR: [23, 44], NALASR: [12, 44], NAFLAK: [9, 40],
};
/** Every building is Ready well before this many updates; the old common time was 54. */
const WATCH_UPDATES = 120;

const findSites = (page, names) => page.evaluate(([types, rings, gather, buildingType]) => {
    const { game, localPlayer } = window.__ra2debug;
    const worker = game.getConstructionWorker(localPlayer);
    const mcv = localPlayer.getOwnedObjects().find((object) => object.isSpawned && object.isVehicle?.());
    if (!mcv) return { error: 'the local player has no vehicle at the start' };
    game.mapShroudTrait.getPlayerShroud(localPlayer).revealAround(mcv.tile, rings + 4);
    const size = (name) => game.art.getObject(name, buildingType).foundation;
    const canPlace = (name, rx, ry) => {
        const tile = game.map.tiles.getByMapCoords(rx, ry);
        return tile && worker.canPlaceAt(name, tile, { normalizedTile: true, ignoreAdjacent: true });
    };
    // The nearest cell to (cx, cy) that `accept` takes, ring by ring.
    const nearest = (cx, cy, from, to, accept) => {
        for (let ring = from; ring <= to; ring++) {
            for (let x = -ring; x <= ring; x++) {
                for (let y = -ring; y <= ring; y++) {
                    if (Math.max(Math.abs(x), Math.abs(y)) === ring && accept(cx + x, cy + y)) return { rx: cx + x, ry: cy + y };
                }
            }
        }
        return null;
    };
    // The first type stands anywhere near the MCV; the others gather round it, one free cell apart.
    const [first, ...others] = types;
    let sites = null;
    nearest(mcv.tile.rx, mcv.tile.ry, 3, rings, (x, y) => {
        if (!canPlace(first, x, y)) return false;
        const taken = [{ name: first, rx: x, ry: y }];
        for (const name of others) {
            const { width, height } = size(name);
            const at = nearest(x, y, 1, gather, (rx, ry) => canPlace(name, rx, ry) && taken.every((other) => {
                const { width: w, height: h } = size(other.name);
                return rx > other.rx + w || other.rx > rx + width || ry > other.ry + h || other.ry > ry + height;
            }));
            if (!at) return false;
            taken.push({ name, ...at });
        }
        sites = taken;
        return true;
    });
    if (sites) {
        return { sites, tiles: sites.flatMap(({ name, rx, ry }) => [
            { rx, ry }, { rx: rx + size(name).width - 1, ry: ry + size(name).height - 1 }]) };
    }
    return { error: `no block for ${types.join(', ')} within ${rings} cells of the MCV` };
}, [names, SEARCH_RINGS, GATHER_RINGS, ObjectType.Building]);

/** Place all types in one page call, so on one tick, and watch them. */
const placeAndWatch = (page, sites) => page.evaluate(([list, buildup, ready]) => {
    const debug = window.__ra2debug;
    const { game } = debug;
    const worker = game.getConstructionWorker(debug.localPlayer);
    const watch = window.__buildupWatch = { updates: 0, rows: {} };
    const buildings = list.map(({ name, rx, ry }) => {
        const [building] = worker.placeAt(name, game.map.tiles.getByMapCoords(rx, ry), true);
        watch.rows[name] = { readyAfter: null, frameCount: null, hiddenAt: null, seen: [] };
        return building;
    });
    const update = game.update;
    game.update = function (...args) {
        const result = update.apply(this, args);
        watch.updates++;
        for (const building of buildings) {
            if (building.buildStatus === ready) watch.rows[building.name].readyAfter ??= watch.updates;
        }
        return result;
    };
    const read = () => {
        for (const building of buildings) {
            const row = watch.rows[building.name];
            const renderable = debug.renderableManager.getRenderableByGameObject(building);
            const object = renderable?.animObjects?.get(buildup)?.[0];
            const animation = object && renderable.animations.get(object);
            if (!animation) continue;
            if (!object.get3DObject()?.visible) {
                if (row.seen.length) row.hiddenAt ??= watch.updates;
                continue;
            }
            if (row.readyAfter !== null) continue;
            row.frameCount = animation.props.frameCount;
            row.seen.push([watch.updates, animation.getCurrentFrame()]);
        }
        requestAnimationFrame(read);
    };
    requestAnimationFrame(read);
}, [sites, AnimationType.BUILDUP, BuildStatus.Ready]);

export async function run(ctx) {
    const { page, config, expect, table, log } = ctx;
    const speed = await toSkirmish(page, { map, startPos: START_POS });
    expect(config.gameSpeed === 6 && speed.ticksPerSecond === 60, 'the game runs at speed 6', speed);
    await muteBots(page);
    const names = Object.keys(OBSERVED);
    const { sites, tiles } = orFail(await findSites(page, names), 'find a block for the six buildings');
    await page.evaluate(() => { window.__e2eCast = { game: window.__ra2debug.game }; });
    await frameOn(page, sites[0]);
    const revealed = await revealCast(page, null, { extraTiles: tiles });
    expect(revealed.clear, 'the block is out of the shroud', revealed);
    const framed = await frameCast(page, null, { extraTiles: tiles });
    expect(framed.visible, 'the block is on screen', framed);
    await markAction(page, { caption: 'building-buildup-time - game speed 6\nAC-3, AC-5: each type builds up for the length of its own strip' });

    await placeAndWatch(page, sites);
    await sample(page, () => window.__buildupWatch.updates, { every: 100, times: 600, until: (updates) => updates >= WATCH_UPDATES });
    const { rows } = await page.evaluate(() => window.__buildupWatch);
    const lines = names.map((name) => {
        const [frames, ticks] = OBSERVED[name];
        const { readyAfter, frameCount, hiddenAt, seen } = rows[name];
        const perFrame = ticks / (frames - 1);
        // Positive: the strip is ahead of the game. A strip that already waits on its last frame says nothing.
        const leads = seen.filter(([, frame]) => frame < frames - 1).map(([updates, frame]) => frame - updates / perFrame);
        const pause = Math.max(...seen.slice(1).map(([updates], index) => updates - seen[index][0]));
        const round = (value) => Number(value.toFixed(2));
        return {
            name, expected: ticks, readyAfter, hiddenAt, frames: frameCount, reads: seen.length, last: seen.at(-1)?.[1],
            spread: round(Math.max(...leads) - Math.min(...leads)), leadTicks: round(leads.at(-1) * perFrame), pause,
        };
    });
    table('  build-up', lines, ['name', 'expected', 'readyAfter', 'hiddenAt', 'frames', 'reads', 'last', 'spread', 'leadTicks', 'pause']);
    for (const name of names) log(`  ${name} [update, frame]: ${rows[name].seen.map((read) => read.join(':')).join(' ')}`);
    for (const line of lines) {
        const [frames] = OBSERVED[line.name];
        expect(line.readyAfter === line.expected, `AC-3 ${line.name} is Ready after ${line.expected} ticks`, line);
        expect(line.frames === frames && line.reads >= 6, `AC-5 ${line.name} plays its strip of ${frames} frames`, line);
        // 1 for the whole-frame steps, and a quarter for the rounding of the update count.
        expect(line.spread <= 1.25, `AC-5 ${line.name}: the strip runs at the rate of the build-up`, line);
        expect(Math.abs(line.leadTicks) <= line.pause + line.expected / (frames - 1), `AC-5 ${line.name}: the strip is in step with the game`, line);
        expect(line.hiddenAt >= line.expected && line.hiddenAt <= line.expected + line.pause, `AC-5 ${line.name}: the strip gives way when the building is Ready`, line);
    }
    await caption(page, `building-buildup-time - AC-3, AC-5\n${lines.map((line) => `${line.name} ${line.readyAfter}`).join('  ')} ticks`);
    log(`  updates watched: ${WATCH_UPDATES}`);
    await page.waitForTimeout(3000);
}
