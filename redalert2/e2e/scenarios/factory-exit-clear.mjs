// SPEC-PROD-54. Run at game speed 6.
import { markAction, revealCast, frameCast, caption, captionOff, despawnOwned, spawnCast } from '../lib/game.mjs';
import { gameSpeedState } from '../lib/browser.mjs';

export const staging = { free: 'The blocked gate test requires a Grizzly and a GI on the gate cell, inside the factory foundation.' };
export const description = 'GAWEAP leaves a neighbour alone, then waits for a tank and a GI to clear its gate';

export async function run({ page, config, expect, section, log }) {
    const speed = await gameSpeedState(page);
    expect(speed.speed === 4 && config.gameSpeed === 6, 'Game speed 6', speed);

    section('One Allied war factory and a clear exit lane');
    const anchor = await page.evaluate(() => {
        const { game, localPlayer } = window.__ra2debug;
        const origin = localPlayer.getOwnedObjects().find(o => o.isSpawned && o.tile).tile;
        const map = game.map;
        const speedType = game.rules.getObject('MTNK', 7).speedType;
        // Leave room north of the factory for the power plant and yard.
        const clear = (rx, ry) => {
            for (let x = rx; x <= rx + 8; x++) {
                for (let y = ry - 4; y <= ry + 3; y++) {
                    const t = map.tiles.getByMapCoords(x, y);
                    if (!t || !map.mapBounds.isWithinBounds(t) || t.z !== origin.z
                        || map.terrain.getPassableSpeed(t, speedType, false, false) <= 0
                        || map.getGroundObjectsOnTile(t).some(o => !o.isSmudge())) return false;
                }
            }
            return true;
        };
        const spots = [];
        for (let x = -24; x <= 24; x++) {
            for (let y = -24; y <= 24; y++) spots.push([x, y]);
        }
        for (const [x, y] of spots.sort((a, b) => Math.hypot(...a) - Math.hypot(...b))) {
            const rx = origin.rx + x;
            const ry = origin.ry + y;
            if (clear(rx, ry)) return { rx, ry };
        }
        throw new Error('No open factory lane near the start');
    });
    await spawnCast(page, {
        yard: ['GACNST', 2, 0, -4], power: ['GAPOWR', 2, 5, -4],
        plant: ['GAWEAP', 2, 0, 0], idle: ['MTNK', 7, 5, 2],
    }, { anchor });
    await page.waitForFunction(() => ['plant', 'power', 'yard'].every(k => window.__e2eCast[k].buildStatus === 1));
    const count = await page.evaluate(() => {
        const { localPlayer, actionsApi } = window.__ra2debug;
        const { plant } = window.__e2eCast;
        if (localPlayer.production.getPrimaryFactory(plant.rules.factory) !== plant) {
            actionsApi.orderUnits([plant.id], 10);
        }
        return [...localPlayer.buildings].filter(b => b.rules.factory === plant.rules.factory).length;
    });
    expect(count === 1, 'Only one war factory can deliver', { count });
    await page.waitForFunction(() => {
        const { plant } = window.__e2eCast;
        return plant.owner.production.getPrimaryFactory(plant.rules.factory) === plant;
    });
    const extraTiles = [4, 5, 8].map(dx => ({ rx: anchor.rx + dx, ry: anchor.ry + 1 }));
    const shown = await revealCast(page, null, { extraTiles });
    const framed = await frameCast(page, null, { extraTiles });
    expect(shown.clear && framed.visible, 'Factory, gate and lane visible and out of shroud', { shown, framed });

    for (const blocked of [false, true]) {
        if (!blocked) {
            await markAction(page, { caption: 'AC-4  Empty gate. Watch the parked tank beside the exit.' });
        } else {
            await captionOff(page);
            await caption(page, 'AC-1 AC-2 AC-5  The new tank waits until the enemy tank and GI leave the gate.');
        }
        const result = await page.evaluate(async blocked => {
            const { game, localPlayer, actionsApi } = window.__ra2debug;
            const { plant, idle } = window.__e2eCast;
            const factory = plant.factoryTrait;
            const gate = game.map.tiles.getByMapCoords(plant.tile.rx + 4, plant.tile.ry + 1);
            const beside = game.map.tiles.getByMapCoords(plant.tile.rx + 5, plant.tile.ry + 2);
            const enemy = game.playerList.getCombatants().find(p => p !== localPlayer && !p.isObserver
                && !game.alliances.areAllied(p, localPlayer));
            if (blocked && !enemy) throw new Error('No enemy house for the gate blockers');
            const where = u => {
                const p = u.position.getMapPosition();
                return [p.x, p.y].join();
            };
            const polls = [];
            const blockers = [];
            const events = { left: [], moved: null, out: null, idleMoved: null };
            const parked = blocked ? null : where(idle);
            let unit, start, giTicks;
            const poll = factory.pollDoorMission;
            const tick = factory.tickDoorMission;
            factory.pollDoorMission = function (...args) {
                const from = this.doorStage;
                if (from === 0) {
                    unit = this.deliveringUnit;
                    start = where(unit);
                    if (blocked) {
                        unit.attackTrait.setDisabled(true);
                        for (const [name, type] of [['MTNK', 7], ['E1', 3]]) {
                            const obj = game.createUnitForPlayer(game.rules.getObject(name, type), enemy);
                            game.spawnObject(obj, gate);
                            obj.attackTrait.setDisabled(true);
                            // IdleActionTrait independently scatters an idle GI on a building.
                            // Isolate the factory order for this delivery.
                            if (obj.isInfantry()) {
                                giTicks = obj.cachedTraits.tick;
                                obj.cachedTraits.tick = giTicks.filter(t => t !== obj.idleActionTrait);
                            }
                            blockers.push(obj);
                        }
                    }
                }
                const onGate = game.map.getGroundObjectsOnTile(gate).filter(o =>
                    o !== plant && o.tile === gate && !o.onBridge && (o.isInfantry() || o.isVehicle()));
                const value = poll.apply(this, args);
                polls.push({ tick: game.currentTick, from, to: this.doorStage, occupants: onGate.length });
                return value;
            };
            factory.tickDoorMission = function (...args) {
                const now = game.currentTick;
                if (!blocked && (idle.tile !== beside || where(idle) !== parked)) events.idleMoved ??= now;
                blockers.forEach((o, i) => {
                    if (o.tile !== gate && o.isSpawned && !o.isDestroyed) events.left[i] ??= now;
                });
                if (where(unit) !== start) events.moved ??= now;
                if (!game.map.tileOccupation.isTileOccupiedBy(unit.tile, plant)) events.out ??= now;
                return tick.apply(this, args);
            };
            const asked = game.currentTick;
            try {
                actionsApi.queueForProduction(3, 7, 'MTNK', 1);
                while (!unit || factory.isDoorMissionRunning()) {
                    if (game.currentTick - (polls[0]?.tick ?? asked) > (unit ? 540 : 2400)) break;
                    await new Promise(requestAnimationFrame);
                }
                return { polls, ...events, id: unit?.id, closed: !!unit && !factory.isDoorMissionRunning() };
            } finally {
                if (giTicks) blockers[1].cachedTraits.tick = giTicks;
                delete factory.pollDoorMission;
                delete factory.tickDoorMission;
            }
        }, blocked);
        section(blocked ? 'Blocked gate' : 'Empty gate');
        log('  ticks ' + JSON.stringify(result));
        const checks = result.polls.filter(p => p.from === 1);
        const release = checks.find(p => p.occupants === 0);
        const move = result.polls.find(p => p.from === 2 && p.to === 3);
        expect(result.closed && result.out !== null, 'AC-5 The Grizzly left the footprint and the door closed', result);
        if (!blocked) {
            expect(checks.length === 1 && release?.to === 2 && result.idleMoved === null,
                'AC-4 The gate was clear and the tank at (5,2) stayed put', result);
            if (result.id) await despawnOwned(page, [result.id, await page.evaluate(() => window.__e2eCast.idle.id)]);
            continue;
        }
        expect(result.polls[0]?.from === 0 && result.polls[0].occupants === 2 && checks[0]?.occupants === 2
            && checks.every(p => p.to === (p.occupants ? 1 : 2)),
            'AC-1 Both blockers stood at the gate on delivery and ClearExit waited on each occupied poll', result);
        expect(result.left[0] > checks[0]?.tick && result.left[1] > checks[0]?.tick,
            'AC-2 Both the enemy tank and GI left the gate alive', result);
        expect(release?.to === 2 && Math.max(...result.left) <= release.tick
            && move?.tick > release.tick && move.occupants === 0 && result.moved >= move.tick && result.out >= result.moved,
            'AC-5 The first empty poll advanced to Release before the move order and the drive out', result);
    }
}
