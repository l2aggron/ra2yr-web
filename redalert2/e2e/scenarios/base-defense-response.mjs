// yr-port 3.4d. A normal Attack order against BadGuy1's refinery on sov03.
// Boris designates buildings for aircraft, so a Grizzly attacks. Its ThreatPosed 15 needs 45,
// which six defenders exceed. A Rhino needs 120, six give 80, and retail then starts no timer. Speed 6 gives 60 ticks/s, movies=0 via pageUrl.
import { EventType, LandType, ObjectType, OrderType, caption, castSelect, frameCast,
    markAction, orderUnits, revealCast } from '../lib/game.mjs';
import { Mission } from '../../src/game/type/Mission.ts';

export const description = 'BadGuy1 sends defenders to GAREFN, ignores repeat hits and releases Rescue after the attacker dies';
export const boot = 'mission';
export const mission = 'sov03umd.map';
export const gameId = 'seed1';
export const timestamp = 1765670400000;
const delay = 225; // 3.75 s
const settle = 300; // 5 s

export async function run({ page, config, expect, table, section, log }) {
    section('AC-1 control before the first shell');
    const scene = await page.evaluate(({ vehicle, infantry, land }) => {
        const { game, localPlayer } = window.__ra2debug;
        const house = game.getPlayerByName('BadGuy1');
        const refinery = house.getOwnedObjects().find(o => o.name === 'GAREFN'
            && o.tile.rx === 55 && o.tile.ry === 105);
        if (!refinery) throw new Error('AC-1 missing BadGuy1 GAREFN at 55,105');
        const units = () => house.getOwnedObjects().filter(u => u.isSpawned
            && (u.type === vehicle || u.type === infantry)).sort((a, b) => a.id - b.id);
        const free = () => units().filter(u => !u.team && u.recruitableA && u.recruitableB
            && !u.rules.harvester && (u.primaryWeapon || u.secondaryWeapon));
        const tiles = (a, b) => Math.hypot(a.rx - b.rx, a.ry - b.ry);
        const near = free().filter(u => tiles(u.tile, refinery.tile) <= 17);
        // Prefer a level firing cell clear of the defenders' initial guard scans.
        const tank = game.createUnitForPlayer(game.rules.getObject('MTNK', vehicle), localPlayer);
        const spots = [];
        for (let x = 50; x <= 60; x++) for (let y = 100; y <= 110; y++) {
            const tile = game.map.tiles.getByMapCoords(x, y);
            if (!tile || !land.includes(tile.landType) || !game.map.isWithinBounds(tile)
                || tile.z !== refinery.tile.z || game.map.tileOccupation.getObjectsOnTile(tile).length
                || tiles(tile, refinery.tile) > tank.primaryWeapon.range) continue;
            spots.push({ tile, gap: Math.min(...near.map(u => tiles(tile, u.tile))) });
        }
        const spot = spots.sort((a, b) => b.gap - a.gap)[0];
        if (!spot) throw new Error('AC-1 no clear firing cell in Grizzly range');
        game.spawnObject(tank, spot.tile);
        tank.healthTrait.maxHitPoints = 10000;
        tank.healthTrait.health = 100;
        tank.attackTrait.setDisabled(true);
        window.__e2eCast = { game, refinery, tank, near };
        window.__defense = { units, free };
        return { map: game.gameOpts.mapName, campaign: game.isCampaign, speed: game.gameOpts.gameSpeed,
            movies: new URLSearchParams(location.search).get('movies'), tank: tank.id, refinery: refinery.id,
            x: tank.tile.rx, y: tank.tile.ry, gap: spot.gap, near: near.length };
    }, { vehicle: ObjectType.Vehicle, infantry: ObjectType.Infantry, land: [LandType.Clear, LandType.Road] });
    table('scene', [scene]);
    expect(scene.campaign && scene.map === mission && scene.speed === 6 && config.gameSpeed === 6
        && scene.movies === '0' && scene.near > 0, 'AC-1 sov03 campaign at speed 6 with movies off and free defenders', scene);
    const keys = ['tank', 'refinery', 'near'];
    const reveal = await revealCast(page, keys);
    const framed = await frameCast(page, keys);
    expect(reveal.clear, 'AC-1 all participants clear of shroud', reveal.shrouded);
    expect(framed.visible, 'AC-1 tank, refinery and nearby defenders on screen', framed);
    await castSelect(page, ['tank', 'refinery']);
    await markAction(page, { caption: 'AC-1 AC-11 | sov03, speed 6 | Before the hit: no Rescue or timer\n'
        + 'Player Grizzly (probe: 10,000 HP) vs BadGuy1 refinery at 55,105' });

    const before = await page.evaluate(({ rescue, move, fire, damage, delay, settle }) => {
        const { game, tank, refinery, near } = window.__e2eCast;
        const state = window.__defense;
        const tasks = u => u.unitOrderTrait.getTasks();
        const rescueTask = u => tasks(u).find(t => t.getMission() === rescue && !t.isCancelling());
        const guard = u => u.guardArea?.housePost && u.guardArea.tile === refinery.tile;
        const cell = u => [u.tile.rx, u.tile.ry].join(',');
        const distance = u => u.position.worldPosition.distanceTo(tank.position.worldPosition) / 256;
        const info = u => ({ id: u.id, name: u.name, tile: cell(u), distance: distance(u),
            tasks: tasks(u).map(t => t.constructor.name).join(',') });
        const initial = state.free().map(info);
        const baseline = state.units().filter(u => rescueTask(u) || guard(u)).map(info);
        const result = state.result = { start: game.currentTick, hits: [], sent: [], incoming: [], extra: [] };
        const sent = new Map();
        const health = refinery.healthTrait;
        const inflict = health.inflictDamage;
        // Warhead calls HealthTrait after the building response. Read the orders
        // at entry so a response delayed until after damage fails AC-1.
        health.inflictDamage = function (amount, source, world) {
            if (source?.obj === tank && amount > 0 && result.first === undefined) {
                result.first = game.currentTick;
                result.until = tank.baseDefenseUntil;
                for (const u of state.units()) {
                    const task = rescueTask(u);
                    if (!(task && task.target === tank && task.victim === refinery) && !guard(u)) continue;
                    const row = { ...info(u), mission: task ? 'Rescue' : 'Area Guard',
                        framed: near.includes(u), closest: distance(u), shots: 0 };
                    sent.set(u, row);
                    result.sent.push(row);
                }
            }
            return inflict.call(this, amount, source, world);
        };
        const offFire = game.events.subscribe(fire, ({ gameObject: u }) => {
            if (sent.has(u) && u.attackTrait.currentTarget?.obj === tank) sent.get(u).shots++;
        });
        const offDamage = game.events.subscribe(damage, e => {
            const by = e.attacker?.obj;
            const hit = { tick: game.currentTick, by: by?.id, damage: e.damageHitPoints, hp: e.hitPoints };
            if (by === tank && e.target === refinery) result.hits.push(hit);
            if (e.target === tank && sent.has(by)) result.incoming.push(hit);
        });
        // Sample after each simulation tick, including those between browser polls.
        const update = game.update;
        game.update = function () {
            update.call(this);
            if (result.first === undefined) return;
            const tick = game.currentTick - 1;
            if (tick < result.first + delay) {
                for (const u of state.units()) {
                    if (!sent.has(u) && (guard(u) || rescueTask(u)?.target === tank)
                        && !result.extra.some(row => row.id === u.id)) result.extra.push({ tick, ...info(u) });
                }
                for (const [u, row] of sent) {
                    if (u.isSpawned && tank.isSpawned) row.closest = Math.min(row.closest, distance(u));
                }
                if (tick + 1 === result.first + delay) {
                    result.timerEnd = tank.baseDefenseUntil;
                    result.alive = tank.isSpawned && !tank.isDestroyed;
                    if (result.alive) game.destroyObject(tank, undefined, false);
                    result.removed = game.currentTick;
                    result.destroyed = tank.isDestroyed;
                }
                return;
            }
            for (const [u, row] of sent) {
                if (row.mission !== 'Rescue' || row.outcome || !u.isSpawned) continue;
                const task = rescueTask(u);
                const target = u.attackTrait.currentTarget?.obj;
                if (target === tank || task?.target === tank) continue;
                if (!task && u.guardArea?.housePost && u.guardMode) row.outcome = 'Area Guard';
                else if (task?.post && task.children.some(t => t.getMission() === move
                    && t.targetTile === task.post && !t.isCancelling())) row.outcome = 'Move to post';
                else if (target?.isSpawned && !game.areFriendly(u, target)
                    && Math.hypot(target.tile.rx - refinery.tile.rx, target.tile.ry - refinery.tile.ry)
                        < 1.5 * u.armedTrait.computeGuardScanRange()) row.outcome = 'Nearby enemy #' + target.id;
                if (row.outcome) row.after = tick - result.removed + 1;
            }
            if (tick + 1 >= result.removed + settle) result.done = true;
        };
        state.cleanup = () => {
            delete game.update;
            delete health.inflictDamage;
            offFire();
            offDamage();
            if (tank.isSpawned && !tank.isDestroyed) game.destroyObject(tank, undefined, false);
        };
        return { initial, baseline, until: tank.baseDefenseUntil, start: result.start };
    }, { rescue: Mission.Rescue, move: Mission.Move, fire: EventType.WeaponFire,
        damage: EventType.InflictDamage, delay, settle });

    try {
        table('free units before Attack (distance in tiles)', before.initial);
        expect(before.initial.length > 0 && !before.baseline.length, 'AC-1 no Rescue or refinery post before Attack', before.baseline);
        expect(before.until === undefined, 'AC-11 no timer before Attack', { until: before.until });
        await caption(page, 'AC-1 AC-9 AC-10 | Grizzly ordered to attack GAREFN\nWatch for up to six defenders');
        await page.evaluate(() => window.__e2eCast.tank.attackTrait.setDisabled(false));
        await orderUnits(page, [scene.tank], OrderType.Attack, scene.refinery);
        await page.waitForFunction(() => {
            const r = window.__defense.result;
            return r.hits.length || window.__ra2debug.game.currentTick >= r.start + 180;
        }, undefined, { timeout: 60000 });
        const first = await page.evaluate(() => window.__defense.result);
        table('first response', first.sent);
        expect(first.hits.length && first.first === first.hits[0].tick && first.sent.length > 0,
            'AC-1 orders already present before first damage within 180 ticks (3 s)', first);
        expect(first.sent.length >= 1 && first.sent.length <= 6 && first.sent.every(u => u.framed),
            'AC-9 one to six defenders in the framed group', first.sent);
        const rescue = first.sent.filter(u => u.mission === 'Rescue');
        expect(rescue.length > 0, 'AC-10 at least one Rescue in the draw of up to six defenders', first.sent);
        expect(first.until === first.first + delay, 'AC-11 timer equals response tick + 225 (3.75 s)', first);
        if (!first.hits.length) return;

        section('AC-11 AC-12 repeated hits and pursuit');
        await caption(page, `AC-9 AC-10 | Tick ${first.first}: ${rescue.length} Rescue, ${first.sent.length - rescue.length} Area Guard\n`
            + 'AC-11 AC-12 | Return fire, no reinforcements for 225 ticks (3.75 s)');
        await page.waitForFunction(() => window.__defense.result.removed !== undefined, undefined, { timeout: 60000 });
        const fight = await page.evaluate(() => window.__defense.result);
        table('refinery hits', fight.hits);
        table('defenders hitting the Grizzly', fight.incoming);
        table('pursuit through tick ' + fight.removed, fight.sent);
        expect(fight.hits.some(h => h.tick > fight.first && h.tick < fight.first + delay)
            && !fight.extra.length && fight.timerEnd === fight.until,
            'AC-11 further hits during 225 ticks (3.75 s) send nobody new and leave the timer unchanged', fight);
        const pursuit = fight.sent.filter(u => u.mission === 'Rescue');
        expect(pursuit.length > 0 && pursuit.every(u => u.closest < u.distance || u.shots > 0),
            'AC-12 every Rescue closes or fires at the Grizzly within 225 ticks (3.75 s)', pursuit);
        expect(fight.incoming.some(h => h.damage > 0 && h.tick < fight.first + delay),
            'AC-12 at least one responder hits the Grizzly within 225 ticks (3.75 s)', fight.incoming);

        section('AC-13 after destruction');
        await caption(page, 'AC-13 | Grizzly destroyed by probe\nRescue: guard, head to post or retarget within 300 ticks (5 s)');
        expect(fight.alive && fight.destroyed, 'AC-13 Grizzly survived until probe destruction', fight);
        await page.waitForFunction(() => window.__defense.result.done, undefined, { timeout: 60000 });
        const end = await page.evaluate(() => window.__defense.result);
        const exits = end.sent.filter(u => u.mission === 'Rescue');
        log(`  attack control ${before.start}, response ${end.first}, timer ${end.until}, destruction ${end.removed}`);
        table('after destruction (ticks)', exits);
        expect(exits.length > 0 && exits.every(u => u.outcome && u.after <= settle),
            'AC-13 all Rescue units guard, move to post or attack a nearby enemy within 300 ticks (5 s)', exits);
    } finally {
        await page.evaluate(() => window.__defense.cleanup());
    }
}
