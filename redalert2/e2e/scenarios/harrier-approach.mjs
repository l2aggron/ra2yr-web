// SPEC-AIR-49…51. One ordinary Attack order from a dock to missile release.
import {
    EventType, ObjectType, OrderType, spawnCast, castSelect, revealMap,
    frameCast, markAction, caption, orderUnits,
} from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const description = 'AC-8 Harrier approaches a building and fires from the near side';

export async function run({ page, expect, table, log, config }) {
    const speed = await gameSpeedState(page);
    expect(config.gameSpeed === 6 && speed.speed === 4, 'AC-8 game speed 6', speed);

    // Keep the whole lane inside the playable area whichever start the lobby gave us.
    const anchor = await page.evaluate(() => {
        const { game, localPlayer } = window.__ra2debug;
        const { rx, ry } = localPlayer.getOwnedObjects().find(o => o.isUnit?.() && o.isSpawned).tile;
        for (const dy of [8, -10, 12, -14]) {
            for (const dx of [-7, 3, -17]) {
                const fits = [[0, 0], [0, 4], [18, 0], [18, 4]].every(([x, y]) => {
                    const tile = game.map.tiles.getByMapCoords(rx + dx + x, ry + dy + y);
                    return tile && game.map.mapBounds.isWithinBounds(tile);
                });
                if (fits) return { rx: rx + dx, ry: ry + dy };
            }
        }
        throw new Error('AC-8 no room for the airfield and target');
    });
    const cast = await spawnCast(page, {
        field: ['GAAIRC', ObjectType.Building, 0, 0],
        target: ['NAPSYA', ObjectType.Building, 14, 0, 'enemy', 4],
    }, { anchor });
    const jet = await page.evaluate(type => {
        const actors = window.__e2eCast;
        const { game, field } = actors;
        const dock = field.dockTrait;
        const slot = dock.getFirstAvailableDockNumber();
        if (slot === undefined) throw new Error('AC-8 no free dock');
        const plane = actors.plane = game.createUnitForPlayer(game.rules.getObject('ORCA', type), field.owner);
        game.spawnObject(plane, dock.getDockTile(slot));
        dock.reserveDockAt(plane, slot);
        dock.dockUnitAt(plane, slot);
        plane.airportBoundTrait.preferredAirport = field;
        return plane.id;
    }, ObjectType.Aircraft);
    await revealMap(page);
    const frame = await frameCast(page, null, { padding: 0.7 });
    expect(frame.visible && !frame.shrouded.length, 'AC-8 both buildings and Harrier visible', frame);
    await castSelect(page, 'plane');
    await markAction(page, { caption: 'AC-8 Harrier leaves the airfield\nAttack the Psychic Amplifier' });

    // A browser poll can miss several simulation ticks at speed 6.
    await page.evaluate(fire => {
        const actors = window.__e2eCast;
        const { game, plane, target } = actors;
        const aim = target.centerTile;
        const rows = actors.rows = [];
        const update = game.update;
        const unsubscribe = game.events.subscribe(fire, event => {
            if (event.gameObject === plane) actors.shot = game.currentTick;
        });
        const moveOf = task => task.targetTile ? task : task.children.map(moveOf).find(Boolean);
        game.update = function () {
            const tick = game.currentTick;
            update.call(this);
            if (game.currentTick === tick || (actors.shot !== undefined && tick > actors.shot)) return;
            const dest = plane.unitOrderTrait.getTasks().map(moveOf).find(Boolean)?.targetTile;
            const { rx, ry } = plane.tile;
            rows.push({ tick, rx, ry, dx: dest?.rx ?? null, dy: dest?.ry ?? null,
                distance: Math.hypot(rx - aim.rx, ry - aim.ry) });
        };
        actors.stop = () => {
            game.update = update;
            unsubscribe();
            return { rows, shot: actors.shot, targetX: aim.rx };
        };
    }, EventType.WeaponFire);

    let trace;
    try {
        await orderUnits(page, [jet], OrderType.Attack, cast.target[0]);
        await page.waitForFunction(() => {
            const { rows, shot } = window.__e2eCast;
            return shot !== undefined || rows.length >= 600;
        }, null, { timeout: 30000 });
    } finally {
        trace = await page.evaluate(() => window.__e2eCast.stop());
    }
    const { rows, shot, targetX } = trace;
    table('AC-8 Harrier approach by tick', rows);
    const destinations = rows.filter(row => row.dx !== null);
    const count = new Set(destinations.map(row => [row.dx, row.dy].join(','))).size;
    log(`AC-8 distinct destinations: ${count}`);
    expect(shot !== undefined && rows.at(-1)?.tick === shot, 'AC-8 the Harrier fired', { shot });
    expect(count > 0 && destinations.every(row => row.dx <= targetX),
        'AC-8 no destination beyond the building', { count, targetX });
    let closest = Infinity;
    const grew = rows.find(row => {
        closest = Math.min(closest, row.distance);
        return row.distance > closest + 1;
    });
    expect(!grew, 'AC-8 distance never grows by more than one cell on approach', grew);
    await caption(page, `AC-8 Missile release\n${count} distinct destinations`);
}
