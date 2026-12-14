import { describe, expect, test } from 'bun:test';
// Game sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { Building } from '@/game/gameobject/Building';
import { RadarRules, RadarEventType } from '@/game/rules/general/RadarRules';
import { RadarTrait } from '@/game/trait/RadarTrait';
import { NotifyDestroy } from '@/game/trait/interface/NotifyDestroy';
import { NotifyProduceUnit } from '@/game/trait/interface/NotifyProduceUnit';
import { RadarEvent } from '@/game/event/RadarEvent';
import { EventType } from '@/game/event/EventType';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';
import { LastRadarEventCmd } from '@/gui/screen/game/worldInteraction/keyboard/command/LastRadarEventCmd';

// Task eva-radar-gate (yr-port 1.8j): retail FootClass::Destroyed 0x4D98C0 and CompleteProduction raise
// radar events 7 and 6 through RadarEventClass::Create 0x65FA70; EVA plays only when Create made one.

// Retail rulesmd.ini arrays hold six entries only; types 6 and 7 come from the table.
const iniRules = () => {
    const arrays: Record<string, number[]> = {
        RadarEventSuppressionDistances: [8, 8, 8, 8, 8, 6],
        RadarEventVisibilityDurations: [200, 200, 200, 200, 200, 200],
        RadarEventDurations: [400, 400, 400, 600, 400, 400],
    };
    const rules = new RadarRules();
    rules.readIni({ getNumberArray: (k: string) => arrays[k], getNumber: () => 1, getDouble: () => 1 });
    return rules;
};

function world() {
    const dispatched: any[] = [];
    const owner: any = { name: 'me', radarTrait: { activeEvents: [] as any[] } };
    const game: any = {
        currentTick: 100,
        rules: { general: { radar: iniRules() } },
        map: { tiles: { getByMapCoords: (rx: number, ry: number) => at(rx, ry) }, tileOccupation: { calculateTilesForGameObject: (t: any) => [t] } },
        events: { dispatch: (e: any) => dispatched.push(e) },
        getCombatants: () => [owner],
    };
    return { game, owner, dispatched, trait: new RadarTrait() };
}
const unit = (owner: any, tile: any, spawned = false, building = false): any => ({
    owner, tile, rules: { spawned },
    isUnit: () => !building, isBuilding: () => building, isTechno: () => true,
});
const at = (rx: number, ry: number): any => ({ rx, ry });
const lose = (t: RadarTrait, u: any, game: any) => t[NotifyDestroy.onDestroy](u, game, undefined);
const produce = (t: RadarTrait, u: any, game: any, factory?: any) => t[NotifyProduceUnit.onProduce](u, game, factory);
// A factory building at top-left (rx, ry) with a w x h foundation; retail's coordinate is BuildingClass::GetCoords.
const factoryAt = (rx: number, ry: number, w: number, h: number): any => ({
    tile: at(rx, ry), art: { foundation: { width: w, height: h } },
    getFoundation: Building.prototype.getFoundation,
    getFoundationCenterOffset: Building.prototype.getFoundationCenterOffset,
    getFoundationCenterSpot: Building.prototype.getFoundationCenterSpot,
});

describe('RadarTrait unit events', () => {
    test('1.8j AC-1 a destroyed non-Spawned unit adds one UnitLost at its tile', () => {
        const { game, owner, trait } = world();
        lose(trait, unit(owner, at(20, 20)), game);
        expect(owner.radarTrait.activeEvents).toEqual([{ startTick: 100, tile: at(20, 20), type: RadarEventType.UnitLost }]);
    });
    test('1.8j AC-2 a Spawned unit adds none', () => {
        const { game, owner, trait } = world();
        lose(trait, unit(owner, at(20, 20), true), game);
        expect(owner.radarTrait.activeEvents.length).toBe(0);
    });
    test('1.8j AC-3 a building adds no UnitLost', () => {
        const { game, owner, trait } = world();
        lose(trait, unit(owner, at(20, 20), false, true), game);
        expect(owner.radarTrait.activeEvents.length).toBe(0);
    });
    test('1.8j AC-4 onProduce adds one UnitProduced at the unit tile', () => {
        const { game, owner, trait } = world();
        produce(trait, unit(owner, at(5, 6)), game);
        expect(owner.radarTrait.activeEvents).toEqual([{ startTick: 100, tile: at(5, 6), type: RadarEventType.UnitProduced }]);
    });
    test('1.8j AC-4 fix: UnitProduced lies at the factory centre, not at the unit tile', () => {
        const { game, owner, trait } = world();
        // A 4x3 shipyard at (10,10): GetCoords = origin + (2,1.5) tiles -> cell (12,11).
        produce(trait, unit(owner, at(30, 30)), game, factoryAt(10, 10, 4, 3));
        expect(owner.radarTrait.activeEvents).toEqual([{ startTick: 100, tile: at(12, 11), type: RadarEventType.UnitProduced }]);
    });
    test('1.8j AC-4 fix: two shipyards whose ships share one rally point raise two events within 200 ticks', () => {
        const { game, owner, dispatched, trait } = world();
        produce(trait, unit(owner, at(30, 30)), game, factoryAt(10, 10, 4, 3));
        game.currentTick = 250;
        produce(trait, unit(owner, at(30, 30)), game, factoryAt(20, 10, 4, 3));
        expect(dispatched.filter((e: any) => e instanceof RadarEvent).length).toBe(2);
    });
    test('1.8j AC-5 a UnitLost at offset (7,2) (rounded distance 7 < 8) suppresses a second', () => {
        const { game, owner, dispatched, trait } = world();
        lose(trait, unit(owner, at(20, 20)), game);
        dispatched.length = 0;
        lose(trait, unit(owner, at(27, 22)), game);
        expect(dispatched.length).toBe(0);
    });
    test('1.8j AC-6 a UnitLost at offset (7,3) (rounded distance 8) does not suppress', () => {
        const { game, owner, dispatched, trait } = world();
        lose(trait, unit(owner, at(20, 20)), game);
        dispatched.length = 0;
        lose(trait, unit(owner, at(27, 23)), game);
        expect(dispatched.length).toBe(1);
        expect(dispatched[0]).toBeInstanceOf(RadarEvent);
    });
    test('1.8j AC-7 a UnitProduced at offset (2,0) (distance 2, not < 2) dispatches', () => {
        const { game, owner, dispatched, trait } = world();
        produce(trait, unit(owner, at(5, 6)), game);
        dispatched.length = 0;
        produce(trait, unit(owner, at(7, 6)), game);
        expect(dispatched.length).toBe(1);
    });
    test('1.8j AC-8 a UnitLost event 200 ticks old no longer suppresses', () => {
        const { game, owner, dispatched, trait } = world();
        lose(trait, unit(owner, at(20, 20)), game);
        game.currentTick = 300;
        dispatched.length = 0;
        lose(trait, unit(owner, at(20, 20)), game);
        expect(dispatched.length).toBe(1);
    });
});

describe('SoundHandler EVA from radar events', () => {
    const me: any = { name: 'me' };
    const other: any = { name: 'other' };
    function sound() {
        const plays: string[] = [];
        const eva: any = { play: (n: string) => plays.push(n), silence: () => undefined };
        const game: any = { rules: { colors: new Map() } };
        const worldSound: any = { playEffect: () => undefined };
        const handler: any = new SoundHandler(game, worldSound, eva, { play: () => undefined } as any, undefined, { addSystemMessage: () => undefined } as any, { get: (k: string) => k } as any, me);
        return { handler, plays };
    }
    test('1.8j AC-9 a UnitLost RadarEvent for the local player plays EVA_UnitLost', () => {
        const { handler, plays } = sound();
        handler.handleGameEvent(new RadarEvent(me, RadarEventType.UnitLost, at(1, 1), true));
        expect(plays).toEqual(['EVA_UnitLost']);
    });
    test('1.8j AC-10 a UnitLost RadarEvent for another player plays nothing', () => {
        const { handler, plays } = sound();
        handler.handleGameEvent(new RadarEvent(other, RadarEventType.UnitLost, at(1, 1), true));
        expect(plays).toEqual([]);
    });
    test('1.8j AC-11 an ObjectDestroy of a local unit plays no EVA', () => {
        const { handler, plays } = sound();
        const target: any = {
            owner: me, rules: { spawned: false, dieSound: undefined }, limboData: undefined,
            position: { worldPosition: {} }, isUnit: () => true, isBuilding: () => false, isTechno: () => true,
        };
        handler.handleGameEvent({ type: EventType.ObjectDestroy, target, attackerInfo: undefined });
        expect(plays).toEqual([]);
    });
    test('1.8j AC-12 a UnitProduced RadarEvent for the local player plays EVA_UnitReady', () => {
        const { handler, plays } = sound();
        handler.handleGameEvent(new RadarEvent(me, RadarEventType.UnitProduced, at(1, 1), true));
        expect(plays).toEqual(['EVA_UnitReady']);
    });
});

describe('LastRadarEventCmd', () => {
    test('1.8j AC-13 a unit RadarEvent and its ObjectDestroy record the tile once', () => {
        const me: any = { name: 'me' };
        const cmd: any = new LastRadarEventCmd(me, {} as any, {} as any);
        const tile = at(3, 4);
        cmd.handleGameEvent(new RadarEvent(me, RadarEventType.UnitLost, tile));
        cmd.handleGameEvent({
            type: EventType.ObjectDestroy,
            target: { owner: me, tile, isUnit: () => true, isProjectile: () => false },
        });
        expect(cmd.eventHistory.length).toBe(1);
    });
});
