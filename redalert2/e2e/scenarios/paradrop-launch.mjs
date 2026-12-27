// house-map-edge AC-5 / AC-6. Speed 6, 60 ticks per second.
import { toSkirmish } from '../lib/browser.mjs';
import { EventType, ObjectType, spawnCast, revealCast, frameCast, markAction, caption } from '../lib/game.mjs';
import { arm, dropMode } from '../lib/superweapon.mjs';

export const boot = 'menu';
export const description = 'American paradrop from the house edge through landing and flight exit (AC-5 / AC-6)';

const findArea = page => page.evaluate(async ([infantry, aircraft]) => {
    const { game, localPlayer } = window.__ra2debug;
    const { map, rules } = game;
    const anchor = localPlayer.getOwnedObjects().find(o => o.isUnit?.() && o.isSpawned)?.tile;
    if (!anchor) throw new Error('Missing starting unit for the landing area search');
    const { SuperWeaponType } = await import('/src/game/type/SuperWeaponType.ts');
    const special = [...rules.superWeaponRules].find(([, rule]) => rule.type === SuperWeaponType.AmerParaDrop)?.[0];
    if (!special) throw new Error('Missing American paradrop superweapon');
    const drop = rules.general.paradrop;
    const squads = drop.amerParaDrop.filter(s => rules.hasObject(s.inf, infantry));
    if (!squads.length) throw new Error('No known infantry in AmerParaDropInf');
    const foot = rules.getObject('E1', infantry).speedType;
    const { Coords } = await import('/src/game/Coords.ts');
    const flight = rules.getObject('PDPLANE', aircraft).flightLevel ?? rules.general.flightLevel;
    // A level projects like half a cell along both map axes. Include the canopy.
    const lift = Math.ceil((Coords.worldToTileHeight(flight) + 2) / 2);
    const radius = drop.paradropRadius / 256;
    const half = Math.ceil(radius + 2);
    const areaAt = (rx, ry) => {
        const center = map.tiles.getByMapCoords(rx, ry);
        if (!center) return;
        const extraTiles = [];
        for (let x = rx - half; x <= rx + half; x++) {
            for (let y = ry - half; y <= ry + half; y++) {
                const tile = map.tiles.getByMapCoords(x, y);
                if (!tile || tile.z !== center.z || tile.onBridgeLandType !== undefined
                    || !map.isWithinBounds(tile) || map.getObjectsOnTile(tile).length
                    || !(map.terrain.getPassableSpeed(tile, foot, true, false) > 0)) return;
                extraTiles.push({ rx: x, ry: y });
            }
        }
        const top = { rx: rx - half - lift, ry: ry - half - lift };
        if (!map.tiles.getByMapCoords(top.rx, top.ry)) return;
        extraTiles.push(top);
        return { target: { rx, ry }, extraTiles, special, squads, radius };
    };
    for (let d = 1; d <= 90; d++) {
        for (let x = -d; x <= d; x++) {
            for (let y = -d; y <= d; y++) {
                if (Math.max(Math.abs(x), Math.abs(y)) !== d) continue;
                const found = areaAt(anchor.rx + x, anchor.ry + y);
                if (found) return found;
            }
        }
    }
    throw new Error(`No flat empty foot-passable square of side ${2 * half + 1} near the start`);
}, [ObjectType.Infantry, ObjectType.Aircraft]);

const launch = (page, target, special) => page.evaluate(async ([{ rx, ry }, name, spawnType]) => {
    const { SuperWeaponsTrait } = await import('/src/game/trait/SuperWeaponsTrait.ts');
    const { StanceType } = await import('/src/game/gameobject/infantry/StanceType.ts');
    const { game, localPlayer: player } = window.__ra2debug;
    const tile = game.map.tiles.getByMapCoords(rx, ry);
    const side = [0, 1, 2, 3].includes(player.edge) ? player.edge : player.baseEdge;
    const { x, y, width, height } = game.map.mapBounds.getLocalSize();
    // Alternating dx/dy parity puts the nearest exterior cell one or two rows out.
    const onEdge = ({ dx, dy }) => {
        const alongX = dx >= x && dx < x + width;
        const alongY = dy >= y && dy < y + height;
        return [
            alongX && [y - 1, y - 2].includes(dy),
            alongY && [x + width, x + width + 1].includes(dx),
            alongX && [y + height, y + height + 1].includes(dy),
            alongY && [x - 1, x - 2].includes(dx),
        ][side];
    };
    const planes = new Map();
    const men = new Map();
    const update = game.update;
    const unsubscribe = game.events.subscribe(spawnType, ({ gameObject: obj }) => {
        if (obj.owner === player && obj.name === 'PDPLANE') {
            const { dx, dy } = obj.tile;
            const cargo = [...obj.transportTrait.units];
            planes.set(obj, { id: obj.id, tick: game.currentTick, dx, dy, onEdge: onEdge(obj.tile),
                cargo: cargo.map(m => m.name) });
            for (const man of cargo) men.set(man, { name: man.name, plane: obj.id });
        }
        if (men.has(obj) && obj.stance === StanceType.Paradrop) men.get(obj).drop = game.currentTick;
    });
    // Game.update increments currentTick after the simulation work.
    game.update = function () {
        const tick = game.currentTick;
        update.call(this);
        for (const [plane, row] of planes) {
            row.destroyed = plane.isDestroyed || plane.healthTrait.health <= 0;
            row.gone = !plane.isSpawned && !game.world.hasObjectId(row.id);
            if (row.gone) row.exit ??= tick;
        }
        for (const [man, row] of men) {
            if (row.drop === undefined || row.landing !== undefined) continue;
            if (man.isSpawned && !man.isDestroyed && man.healthTrait.health > 0
                && man.stance !== StanceType.Paradrop && man.tileElevation === 0) {
                row.landing = tick;
                row.rx = man.tile.rx;
                row.ry = man.tile.ry;
                row.distance = Math.hypot(row.rx - rx, row.ry - ry);
            }
        }
    };
    window.__pdLaunch = {
        read: () => ({ tick: game.currentTick, planes: [...planes.values()], men: [...men.values()] }),
        stop() {
            unsubscribe();
            game.update = update;
            delete window.__pdLaunch;
        },
    };
    game.traits.get(SuperWeaponsTrait).activateSuperWeapon(game.rules.getSuperWeapon(name).type, player, game, tile);
    return { side, bounds: { x, y, width, height }, target: { rx, ry } };
}, [target, special, EventType.ObjectSpawn]);

async function until(page, missing, ready) {
    const deadline = Date.now() + 90000;
    let sample;
    do {
        sample = await page.evaluate(() => window.__pdLaunch.read());
        if (ready(sample)) return sample;
        if (sample.planes.some(p => p.destroyed)) break;
        await page.waitForTimeout(80);
    } while (Date.now() < deadline);
    throw new Error(`Missing ${missing}: ${JSON.stringify(sample)}`);
}

export async function run({ page, expect, section, log }) {
    const speed = await toSkirmish(page, { map: 'bayopigs.map', speed: 6, startPos: 1 });
    expect(speed.ticksPerSecond === 60, 'Speed 6 runs at 60 ticks/s', speed);
    const { target, extraTiles, special, squads, radius } = await findArea(page);
    await spawnCast(page, {}, { anchor: target });
    const revealed = await revealCast(page, [], { extraTiles });
    expect(revealed.clear, 'Landing area is clear of shroud', revealed);
    const framed = await frameCast(page, [], { extraTiles, padding: 0.75 });
    expect(framed.visible, 'Landing area and parachute height fit on screen', framed);
    const armed = await arm(page, special);
    expect(armed.armed, 'American paradrop is armed', armed);
    await dropMode(page);
    section('AC-5 American paradrop launch');
    const title = 'paradrop-launch AC-5 / AC-6\n';
    await markAction(page, { caption: title + 'Planes launch together from the house edge and enter from off-screen.' });
    try {
        const edge = await launch(page, target, special);
        const first = await until(page, 'PDPLANE launch', s => s.planes.length);
        const launchTick = first.planes[0].tick;
        const expected = squads.map(s => Array(s.num).fill(s.inf).join(',')).sort();
        const checkLaunch = planes => planes.length === squads.length
            && planes.every(p => p.tick === launchTick && p.onEdge)
            && planes.map(p => p.cargo.join(',')).sort().every((load, i) => load === expected[i]);
        expect(checkLaunch(first.planes), 'AC-5 One loaded plane per known entry on the same tick at the house edge',
            { ...edge, squads, count: first.planes.length, planes: first.planes });

        section('AC-6 Drop and departure');
        const count = squads.reduce((n, s) => n + s.num, 0);
        await until(page, 'first parachutist', s => s.men.some(m => m.drop !== undefined));
        await caption(page, title + `Dropping ${count} troops within ${radius + 2} cells of the target.`);
        await until(page, `all ${count} parachute drops`, s => s.men.length === count && s.men.every(m => m.drop !== undefined));
        await caption(page, title + 'The planes leave the map as the troops land.');
        const { planes, men } = await until(page, 'all live landings and plane exits',
            s => s.men.every(m => m.landing !== undefined) && s.planes.every(p => p.gone));
        const timing = Object.entries({
            launch: launchTick, firstDrop: Math.min(...men.map(m => m.drop)),
            lastLanding: Math.max(...men.map(m => m.landing)), lastPlaneGone: Math.max(...planes.map(p => p.exit)),
        }).map(([event, tick]) => ({ event, tick, seconds: tick / 60, secondsSinceLaunch: (tick - launchTick) / 60 }));
        log(JSON.stringify(timing));
        expect(checkLaunch(planes), 'AC-5 No additional planes launched', { planes, timing });
        expect(men.length === count && men.every(m => m.distance <= radius + 2),
            'AC-6 Every passenger landed alive on the ground within range', { target, radius, count, men, timing });
        expect(planes.every(p => p.gone && !p.destroyed && men.filter(m => m.plane === p.id).every(m => m.drop <= p.exit)),
            'AC-6 Every plane left the world after dropping its passengers without being destroyed', { planes, timing });
    } finally {
        await page.evaluate(() => window.__pdLaunch?.stop());
    }
}
