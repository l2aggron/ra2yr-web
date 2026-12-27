// Grouped, delay-3plus. Three real order streams, then two after a context closes.
import {
    LAN_PROFILES_3, captionBoth, closeLanPair, hashVerdict, lanMatchFacts, lanTap, pairedRoom,
    startLanGame, waitBothTick, waitFor,
} from '../lib/lan.mjs';
import { frameCast, OrderType, orderUnitsAtTile } from '../lib/game.mjs';
import { IsoCoords } from '../../src/engine/IsoCoords.ts';

export const description = 'Three browsers play with input delay and two continue after a drop (AC-4, AC-5)';
export const boot = 'self';
export const profiles = LAN_PROFILES_3;

const NAME = 'lan-three-browser-delay';
const MAP = 'xeb5.map'; // Four starts used in skirmish-save.
const time = (tick) => `${tick} ticks (${(tick / 60).toFixed(2)} s)`;
const readTaps = (sides) => Promise.all(sides.map(({ page }) => lanTap(page)));

// Pick two nearby starting units with room to move, clear of the MCV and the map edge.
const prepareMove = (page) => page.evaluate(() => {
    const { game, localPlayer } = window.__ra2debug;
    const { map } = game;
    const army = localPlayer.getOwnedObjects().filter((o) => o.isUnit?.() && o.isSpawned && o.tile
        && !game.rules.general.baseUnit.includes(o.name)).sort((a, b) => a.id - b.id);
    for (const lead of army) {
        for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
            const path = Array.from({ length: 5 }, (_, i) =>
                map.tiles.getByMapCoords(lead.tile.rx + dx * (i + 1), lead.tile.ry + dy * (i + 1)));
            if (path.some((t) => !t || !map.mapBounds.isWithinBounds(t) || map.getObjectsOnTile(t).length)) continue;
            const { rx, ry } = path.at(-1);
            const units = army.filter((o) => Math.hypot(o.tile.rx - lead.tile.rx, o.tile.ry - lead.tile.ry) <= 3
                && Math.hypot(o.tile.rx - rx, o.tile.ry - ry) >= 4
                && path.every((t) => map.terrain.getPassableSpeed(t, o.rules.speedType, false, false) > 0)).slice(0, 2);
            if (units.length < 2) continue;
            window.__e2eCast = { game, units };
            return { target: { rx, ry }, start: units.map((o) => ({ id: o.id, rx: o.tile.rx, ry: o.tile.ry })) };
        }
    }
    throw new Error(`AC-4: no open route for ${localPlayer.name}`);
});

// Check shroud and camera every tick. With a fixed camera only distinct positions need projecting.
const watchMove = (page, ids) => page.evaluate((watch) => {
    const rec = window.__e2eLan;
    const { game, localPlayer, worldScene: scene } = window.__ra2debug;
    const shroud = game.mapShroudTrait.getPlayerShroud(localPlayer);
    const { x, y } = scene.cameraPan.getPan();
    const zoom = scene.cameraZoom.getZoom();
    const { width, height } = scene.viewport;
    rec.watch = watch;
    rec.view = { x, y, width, height, zoom, positions: {}, missed: null };
    rec.observeTick = (tick) => {
        const pan = scene.cameraPan.getPan();
        if (pan.x !== x || pan.y !== y || zoom !== scene.cameraZoom.getZoom()
            || width !== scene.viewport.width || height !== scene.viewport.height) rec.view.missed ??= { tick, pan };
        for (const unit of window.__e2eCast.units) {
            if (!unit.isSpawned || !unit.tile || shroud.isShrouded(unit.tile, unit.tileElevation ?? 0)) {
                rec.view.missed ??= { tick, id: unit.id };
                continue;
            }
            const { rx, ry, z } = unit.tile;
            rec.view.positions[`${rx},${ry},${z}`] ??= { rx, ry, z, tick };
        }
    };
}, ids);

function allVisible(view) {
    IsoCoords.init({ x: 0, y: 0 });
    const positions = Object.values(view.positions);
    return !view.missed && positions.length > 0 && positions.every(({ rx, ry, z }) => {
        const point = IsoCoords.tile3dToScreen(rx + 0.5, ry + 0.5, z);
        return Math.abs(point.x - view.x) * view.zoom <= view.width / 2
            && Math.abs(point.y - view.y) * view.zoom <= view.height / 2;
    });
}

function checkHashes(taps, ac, since, minimum, expect, log) {
    // The snapshots can be a few ticks apart. Compare complete trails through the last common update.
    const end = Math.min(...taps.map((tap) => tap.lastTick)) - 1;
    const trail = (tap) => tap.checkpoints.filter(({ tick }) => tick <= end);
    const reference = trail(taps[0]);
    for (const tap of taps) {
        const label = `${ac}: ${tap.localPlayer}`;
        const verdict = hashVerdict(taps[0], tap);
        expect(!verdict.guest.mismatches.length, `${label} judged no mismatches`, verdict.guest.mismatches.slice(0, 5));
        expect(reference.filter(({ tick }) => tick >= since).length >= minimum
            && JSON.stringify(trail(tap)) === JSON.stringify(reference),
        `${label} matches the checkpoint trail through ${time(end)}`, { end, differing: verdict.crossMismatches.slice(0, 5) });
        for (const other of taps) {
            if (other === tap) continue;
            const judged = new Set(tap.compares.filter((row) => row.peer === other.localPeerId && row.tick >= since)
                .map((row) => row.tick)).size;
            log(`  ${label} judged ${judged} checkpoints from ${other.localPlayer} since ${time(since)}`);
            expect(judged >= minimum, `${label} judged at least ${minimum} checkpoints from ${other.localPlayer}`, { judged });
        }
    }
}

export async function run({ launch, expect, log }) {
    const holder = {};
    let markAt = null;
    try {
        const reveal = { revealAt: 60 };
        const opened = await pairedRoom({ launch, log }, NAME, holder, {
            third: true, room: { map: MAP, speed: 6, unitCount: 10, shortGame: true },
            taps: { host: reveal, guest: reveal, third: reveal },
        });
        markAt = opened.markAt;
        const { pair } = opened;
        const { host, guest, third } = pair;
        const sides = [host, guest, third];
        await startLanGame(host, guest, third);
        await captionBoth(pair, NAME, 'AC-4: speed 6, turn 5 ticks, delay 15 ticks');
        const facts = await Promise.all(sides.map(({ page }) => lanMatchFacts(page)));
        for (const [i, f] of facts.entries()) {
            const label = `AC-4: ${sides[i].role}`;
            expect(f.gameId && f.gameId === facts[0].gameId && f.turnTicks === 5 && f.inputDelayTicks === 15,
                `${label} has the same game and schedule (5, 15)`, f);
            expect(f.gameSpeed === 6 && f.ticksPerSecond === 60 && f.unitCount === 10 && f.shortGame
                && f.mapOfficial && f.map.toLowerCase() === MAP && !f.aiPlayers && f.localPlayer === sides[i].name
                && f.players.length === 3 && sides.every((side) => f.players.some((p) => p.name === side.name)),
            `${label} runs the three-human room at 60 ticks/s`, f);
        }

        await waitBothTick(host, guest, 90, { third });
        const moves = await Promise.all(sides.map(({ page }) => prepareMove(page)));
        const ids = moves.flatMap((move) => move.start.map((o) => o.id));
        await Promise.all(sides.map(async ({ page, role }, i) => {
            const frame = await frameCast(page, null, { padding: 0.55, maxZoom: 2.5, extraTiles: [moves[i].target] });
            expect(frame.visible && !frame.shrouded.length && frame.cast === moves[i].start.length,
                `AC-4: ${role} frames the units and destination in clear view`, frame);
            await watchMove(page, ids);
        }));
        let lastOrder = 0;
        for (const [i, { page, role }] of sides.entries()) {
            const { target, start } = moves[i];
            await captionBoth(pair, NAME, `AC-4: ${role} moves to ${target.rx},${target.ry}`);
            await waitBothTick(host, guest, lastOrder + 60, { third });
            const before = await page.evaluate(() => window.__ra2debug.game.currentTick);
            await orderUnitsAtTile(page, start.map((o) => o.id), OrderType.Move, target);
            expect(before > lastOrder, `AC-4: ${role} orders on a distinct tick`, { before, lastOrder });
            lastOrder = await page.evaluate(() => window.__ra2debug.game.currentTick);
            log(`  ${role} move at ${time(before)}.. ${time(lastOrder)}: ${JSON.stringify(moves[i])}`);
        }
        await waitBothTick(host, guest, lastOrder + 90, { third });
        await captionBoth(pair, NAME, 'AC-4: check movement and peer hashes');
        await waitBothTick(host, guest, Math.max(901, lastOrder + 601), { third });
        const taps = await readTaps(sides);
        checkHashes(taps, 'AC-4', 0, 20, expect, log);
        const tick = Math.min(...taps.map((tap) => tap.watchLog.at(-1).tick));
        const rows = taps.map((tap) => tap.watchLog.find((row) => row.tick === tick)?.objects);
        for (const [i, tap] of taps.entries()) {
            const { start, target } = moves[i];
            const distance = (o) => Math.hypot(o.rx - target.rx, o.ry - target.ry);
            const label = `AC-4: ${tap.localPlayer}`;
            expect(tap.installTick === 0 && tap.lastTick > 900 && !tap.drops.length,
                `${label} passed 900 ticks (15 s) with all peers`, { tick: tap.lastTick, drops: tap.drops });
            expect(allVisible(tap.view), `${label} kept every ordered unit visible throughout`, tap.view);
            expect(start.every((unit) => {
                const at = rows[i]?.find((o) => o.id === unit.id);
                return at && !at.gone && distance(at) < distance(unit);
            }), `${label} moved each unit closer at ${time(tick)}`, { start, target, positions: rows[i] });
            expect(rows[i]?.length === ids.length && JSON.stringify(rows[i]) === JSON.stringify(rows[0]),
                `${label} sees all units on the same cells at ${time(tick)}`, { host: rows[0], page: rows[i] });
        }

        const survivors = [host, guest];
        await captionBoth(pair, NAME, 'AC-5: third browser closes, watch the drop');
        // Measure gaps between updates on each page, including time spent closing and saving the third recording.
        await Promise.all(survivors.map(({ page }) => page.evaluate(() => {
            const rec = window.__e2eLan;
            let previous = performance.now();
            rec.pause = { ms: 0, tick: null };
            rec.observeTick = (tick) => {
                const now = performance.now();
                if (now - previous > rec.pause.ms) rec.pause = { ms: now - previous, tick };
                previous = now;
                if (rec.drops.length) delete rec.observeTick;
            };
        })));
        const closing = Date.now();
        const saved = await closeLanPair({ third }, NAME, { markAt, log });
        for (const file of saved) log(`  recording: ${file}`);
        expect(third.page.isClosed(), 'AC-5: the third browser closed');
        if (third.video) expect(saved.length === 1, 'AC-5: saved the third recording', saved);
        await Promise.all(survivors.map(({ page, role }) => waitFor(page, () => window.__e2eLan.drops.length > 0,
            null, 90_000, `AC-5: ${role} did not drop a peer`)));
        const drop = (await lanTap(host.page)).drops[0].tick;
        await captionBoth({ host, guest }, NAME, 'AC-5: two players continue for 600 ticks (10 s)');
        await waitBothTick(host, guest, drop + 601);
        const after = await readTaps(survivors);
        for (const [i, tap] of after.entries()) {
            const objects = await survivors[i].page.evaluate((name) =>
                window.__ra2debug.game.getAllPlayers().find((p) => p.name === name)?.getOwnedObjects().length, third.name);
            const label = `AC-5: ${tap.localPlayer}`;
            log(`  ${label} drop at ${time(drop)}, longest wait at ${time(tap.pause.tick)}`
                + ` for ${(tap.pause.ms / 1000).toFixed(3)} wall s, played ${time(tap.lastTick - drop - 1)} more`
                + ` in ${((Date.now() - closing) / 1000).toFixed(2)} wall s since close request`);
            const [event] = tap.drops;
            expect(tap.drops.length === 1 && event.peers.length === 1 && event.peers[0] === taps[2].localPeerId
                && event.tick === drop && drop % 5 === 0, `${label} dropped only the third peer on the shared turn`, tap.drops);
            expect(objects === 0, `${label} has no third-player objects left`, { objects });
            expect(!tap.ended && tap.lastTick > drop + 600, `${label} ran 600 more ticks (10 s)`, { drop, tick: tap.lastTick });
        }
        checkHashes(after, 'AC-5', drop + 1, 18, expect, log);
    } finally {
        const saved = await closeLanPair(holder.pair, NAME, { markAt, endAt: Date.now(), log });
        for (const file of saved) log(`  recording: ${file}`);
    }
}
