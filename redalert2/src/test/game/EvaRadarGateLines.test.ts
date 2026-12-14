import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
// Game sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { RadarRules, RadarEventType } from '@/game/rules/general/RadarRules';
import { RadarTrait } from '@/game/trait/RadarTrait';
import { RadarEvent } from '@/game/event/RadarEvent';
import { EventType } from '@/game/event/EventType';
import { BridgeRepairEvent } from '@/game/event/BridgeRepairEvent';
import { UnitRepairTrait } from '@/game/gameobject/trait/UnitRepairTrait';
import { HospitalTrait } from '@/game/gameobject/trait/HospitalTrait';
import { GarrisonTrait } from '@/game/gameobject/trait/GarrisonTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { CaptureBuildingTask } from '@/game/gameobject/task/CaptureBuildingTask';
import { RepairBuildingTask } from '@/game/gameobject/task/RepairBuildingTask';
import { PingLocationAction } from '@/game/action/PingLocationAction';
import { CreateRadarEventExecutor } from '@/game/trigger/executor/CreateRadarEventExecutor';
import { Warhead } from '@/game/Warhead';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';
import { LastRadarEventCmd } from '@/gui/screen/game/worldInteraction/keyboard/command/LastRadarEventCmd';

// Task radar-gated-eva-lines (yr-port 1.8n): retail raises radar events 8, 10, 11, 14 and 15 through
// RadarEventClass::Create 0x65FA70 and plays the EVA line only when Create made one. The port routes
// each site through RadarTrait.addEventForPlayer (the 1.8j machinery) and SoundHandler plays the line.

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
const at = (rx: number, ry: number, z = 0): any => ({ rx, ry, z });
const house = (name: string, extra: any = {}): any => ({ name, radarTrait: { activeEvents: [] as any[] }, ...extra });
const radar = new RadarTrait();
// The base of every mock Game: the real RadarTrait behind game.traits.get, as the CreateRadarEventExecutor path.
function baseGame(extra: any = {}): any {
    const dispatched: any[] = [];
    const game: any = {
        currentTick: 100,
        rules: { general: { radar: iniRules() } },
        events: { dispatch: (e: any) => dispatched.push(e) },
        traits: { get: (c: any) => (c === RadarTrait ? radar : undefined), filter: () => [] },
        ...extra,
    };
    return { game, dispatched };
}
const eventsOf = (h: any) => h.radarTrait.activeEvents;

describe('UnitRepaired (type 8)', () => {
    function depot(opts: { helipad?: boolean; unitReload?: boolean } = {}) {
        const owner = house('me');
        const unit: any = { zone: 0, healthTrait: { health: 100 } };
        const docked = [unit];
        const building: any = {
            owner, tile: at(10, 10),
            rules: { unitRepair: !opts.unitReload, unitReload: opts.unitReload, needsEngineer: false },
            helipadTrait: opts.helipad ? {} : undefined,
            dockTrait: { hasDockedUnits: () => true, getDockedUnits: () => docked, undockUnit: () => undefined },
            rallyTrait: { findRallyNodeForUnit: () => undefined },
        };
        const { game, dispatched } = baseGame({
            rules: { general: { radar: iniRules(), repair: { uRepairRate: 0.1, reloadRate: 0.1 } } },
            areFriendly: () => true,
        });
        return { building, game, owner, dispatched, trait: new UnitRepairTrait() };
    }
    test('1.8n AC-1 a UnitRepair depot releasing a unit adds one UnitRepaired at the depot tile', () => {
        const { building, game, owner, trait } = depot();
        trait[NotifyTick.onTick](building, game);
        expect(eventsOf(owner)).toEqual([{ startTick: 100, tile: at(10, 10), type: RadarEventType.UnitRepaired }]);
    });
    test('1.8n AC-2 a helipad adds no UnitRepaired', () => {
        const { building, game, owner, trait } = depot({ helipad: true });
        trait[NotifyTick.onTick](building, game);
        expect(eventsOf(owner)).toEqual([]);
    });
    test('1.8n AC-2 a unitReload building adds no UnitRepaired', () => {
        const { building, game, owner, trait } = depot({ unitReload: true });
        trait[NotifyTick.onTick](building, game);
        expect(eventsOf(owner)).toEqual([]);
    });
    test('1.8n AC-3 a hospital releasing a healed unit adds one UnitRepaired at the hospital tile', () => {
        const owner = house('me');
        const unit: any = {
            isDestroyed: false, isCrashing: false, healthTrait: { healToFull: () => undefined },
            unitOrderTrait: { addTask: () => undefined }, rules: { speedType: 'Foot' }, isInfantry: () => true, owner,
        };
        const hospital: any = { owner, tile: at(20, 20), art: { foundation: { width: 2, height: 2 } } };
        const { game } = baseGame({
            map: {
                tiles: { getByMapCoords: (rx: number, ry: number) => at(rx, ry) },
                isWithinBounds: () => true,
                mapBounds: { isWithinBounds: () => true },
                terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
            },
            unlimboObject: () => undefined, destroyObject: () => undefined,
        });
        const trait = new HospitalTrait();
        trait.addToHealQueue(unit);
        trait.startHealing(unit);
        for (let i = 0; i < 2000 && !eventsOf(owner).length; i++) {
            trait[NotifyTick.onTick](hospital, game);
        }
        expect(eventsOf(owner)).toEqual([{ startTick: 100, tile: at(20, 20), type: RadarEventType.UnitRepaired }]);
    });
    function twice(dx: number, dy: number) {
        const owner = house('me');
        const { game, dispatched } = baseGame();
        radar.addEventForPlayer(RadarEventType.UnitRepaired, owner, at(10, 10), game);
        dispatched.length = 0;
        radar.addEventForPlayer(RadarEventType.UnitRepaired, owner, at(10 + dx, 10 + dy), game);
        return dispatched;
    }
    test('1.8n AC-4 a UnitRepaired at offset (1,1) suppresses a second', () => {
        expect(twice(1, 1).length).toBe(0);
    });
    test('1.8n AC-5 a UnitRepaired at offset (2,0) does not suppress', () => {
        expect(twice(2, 0).length).toBe(1);
    });
});

describe('BuildingCaptured (type 10)', () => {
    afterEach(() => mock.restore());
    function capture(opts: { needsEngineer?: boolean; multi?: boolean; newNeutral?: boolean } = {}) {
        const oldOwner = house('old');
        const newOwner = house('new', { buildingsCaptured: 0, isNeutral: !!opts.newNeutral });
        const building: any = {
            owner: oldOwner, tile: at(30, 30), isDestroyed: false,
            rules: { capturable: true, needsEngineer: !!opts.needsEngineer },
            healthTrait: { health: 100, getHitPoints: () => 1000, getMaxHitPoints: () => 1000 },
        };
        const { game, dispatched } = baseGame({
            gameOpts: { multiEngineer: !!opts.multi },
            rules: {
                general: { radar: iniRules() }, audioVisual: { conditionRed: 0.25 },
                combatDamage: { c4Warhead: 'C4' }, getWarhead: () => ({ name: 'C4', temporal: false, infDeath: 0 }),
            },
            unspawnObject: () => undefined,
            changeObjectOwner: (obj: any, owner: any) => { obj.owner = owner; },
        });
        new CaptureBuildingTask(game, building).onEnter({ owner: newOwner });
        return { oldOwner, newOwner, dispatched, game };
    }
    test('1.8n AC-6 a capture adds one BuildingCaptured at the building tile to the new owner', () => {
        const { newOwner } = capture();
        expect(eventsOf(newOwner)).toEqual([{ startTick: 100, tile: at(30, 30), type: RadarEventType.BuildingCaptured }]);
    });
    test('1.8n AC-7 a capture adds one BuildingCaptured at the building tile to the old owner', () => {
        const { oldOwner } = capture();
        expect(eventsOf(oldOwner)).toEqual([{ startTick: 100, tile: at(30, 30), type: RadarEventType.BuildingCaptured }]);
    });
    test('1.8n AC-8 a NeedsEngineer building adds none', () => {
        const { oldOwner, newOwner } = capture({ needsEngineer: true });
        expect(eventsOf(oldOwner)).toEqual([]);
        expect(eventsOf(newOwner)).toEqual([]);
    });
    test('1.8n AC-8 a capture by a neutral house adds none', () => {
        const { oldOwner, newOwner } = capture({ newNeutral: true });
        expect(eventsOf(oldOwner)).toEqual([]);
        expect(eventsOf(newOwner)).toEqual([]);
    });
    test('1.8n AC-9 the MultiEngineer damage branch adds none', () => {
        spyOn(Warhead.prototype, 'inflictDamage').mockImplementation(() => undefined as any);
        const { oldOwner, newOwner } = capture({ multi: true });
        expect(eventsOf(oldOwner)).toEqual([]);
        expect(eventsOf(newOwner)).toEqual([]);
    });
    test('1.8n AC-10 a BuildingCaptured at offset (0,0) of an earlier one still dispatches', () => {
        const owner = house('me');
        const { game, dispatched } = baseGame();
        radar.addEventForPlayer(RadarEventType.BuildingCaptured, owner, at(5, 5), game);
        radar.addEventForPlayer(RadarEventType.BuildingCaptured, owner, at(5, 5), game);
        expect(dispatched.filter((e: any) => e instanceof RadarEvent).length).toBe(2);
    });
});

describe('BeaconPlaced (type 11)', () => {
    function ping() {
        const placer = house('placer');
        const ally = house('ally');
        const { game, dispatched } = baseGame({
            map: { tiles: { getByMapCoords: (rx: number, ry: number) => at(rx, ry) } },
            alliances: { getAllies: () => [ally] },
        });
        const action: any = new PingLocationAction(game);
        action.player = placer;
        action.unserialize(new Uint8Array([40, 0, 41, 0]));
        return { action, placer, ally, game, dispatched };
    }
    test('1.8n AC-11 a ping adds one BeaconPlaced at the tile to each ally', () => {
        const { action, ally } = ping();
        action.process();
        expect(eventsOf(ally)).toEqual([{ startTick: 100, tile: at(40, 41), type: RadarEventType.BeaconPlaced }]);
    });
    test('1.8n AC-12 a ping adds no BeaconPlaced to the placer', () => {
        const { action, placer } = ping();
        action.process();
        expect(eventsOf(placer).filter((e: any) => e.type === RadarEventType.BeaconPlaced)).toEqual([]);
    });
    test('1.8n AC-13 a BeaconPlaced at offset (7,0) suppresses a second ping for that ally', () => {
        const { action, ally, game, dispatched } = ping();
        radar.addEventForPlayer(RadarEventType.BeaconPlaced, ally, at(33, 41), game);
        dispatched.length = 0;
        action.process();
        expect(dispatched.filter((e: any) => e instanceof RadarEvent && e.target === ally).length).toBe(0);
    });
});

describe('BridgeRepaired (type 14)', () => {
    test('1.8n AC-14 an engineer entering a bridge repair hut adds one BridgeRepaired at the hut tile', () => {
        const owner = house('me');
        const hut: any = { tile: at(50, 50), centerTile: at(51, 51), cabHutTrait: { repairBridge: () => undefined } };
        const { game, dispatched } = baseGame({ unspawnObject: () => undefined });
        new RepairBuildingTask(game, hut).onEnter({ owner });
        expect(eventsOf(owner)).toEqual([{ startTick: 100, tile: at(50, 50), type: RadarEventType.BridgeRepaired }]);
        expect(dispatched.some((e: any) => e instanceof BridgeRepairEvent)).toBe(true);
    });
});

describe('StructureAbandoned (type 15)', () => {
    function evacuate(ownerIsCivilian: boolean) {
        const civilian = house('civ');
        const former = ownerIsCivilian ? civilian : house('me');
        const building: any = {
            tile: at(60, 60), art: { foundation: { width: 2, height: 2 } },
            rules: { techLevel: -1 }, owner: former, isDestroyed: false,
        };
        const placed: any[] = [];
        const { game } = baseGame({
            map: {
                tiles: { getByMapCoords: (rx: number, ry: number) => at(rx, ry) },
                mapBounds: { isWithinBounds: () => true },
                terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
            },
            unlimboObject: (u: any) => placed.push(u),
            destroyObject: () => undefined,
            getCivilianPlayer: () => civilian,
            changeObjectOwner: (b: any, o: any) => { b.owner = o; },
        });
        const trait: any = new GarrisonTrait(building, 0.25, 5, {} as any);
        trait.updateOccupantWeapons = () => undefined;
        trait.units.push({ rules: { speedType: 'Foot' }, owner: former, unitOrderTrait: { addTask: () => undefined } });
        trait.evacuate(game);
        return { former, civilian, building };
    }
    test('1.8n AC-15 an emptied garrison reverting to civilian adds one StructureAbandoned for the former owner', () => {
        const { former, building } = evacuate(false);
        expect(eventsOf(former)).toEqual([{ startTick: 100, tile: at(60, 60), type: RadarEventType.GarrisonAbandoned }]);
        expect(building.owner.name).toBe('civ');
    });
    test('1.8n AC-16 a garrison owned by the civilian house adds none', () => {
        const { civilian } = evacuate(true);
        expect(eventsOf(civilian)).toEqual([]);
    });
});

describe('SoundHandler EVA lines of the new radar events', () => {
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
    const cases: Array<[RadarEventType, string]> = [
        [RadarEventType.UnitRepaired, 'EVA_UnitRepaired'],
        [RadarEventType.BuildingCaptured, 'EVA_BuildingCaptured'],
        [RadarEventType.BeaconPlaced, 'EVA_BeaconDetected'],
        [RadarEventType.BridgeRepaired, 'EVA_BridgeRepaired'],
        [RadarEventType.GarrisonAbandoned, 'EVA_StructureAbandoned'],
    ];
    test.each(cases)('1.8n AC-17 RadarEvent type %p for the local player plays %p', (type, line) => {
        const { handler, plays } = sound();
        handler.handleGameEvent(new RadarEvent(me, type, at(1, 1), true));
        expect(plays).toEqual([line]);
    });
    test.each(cases)('1.8n AC-18 RadarEvent type %p for another player plays nothing', (type) => {
        const { handler, plays } = sound();
        handler.handleGameEvent(new RadarEvent(other, type, at(1, 1), true));
        expect(plays).toEqual([]);
    });
});

describe('LastRadarEventCmd', () => {
    test('1.8n AC-19 a BridgeRepair event and its RadarEvent record the tile once', () => {
        const me: any = { name: 'me' };
        const cmd: any = new LastRadarEventCmd(me, {} as any, {} as any);
        const tile = at(3, 4);
        cmd.handleGameEvent(new RadarEvent(me, RadarEventType.BridgeRepaired, tile));
        cmd.handleGameEvent(new BridgeRepairEvent(me, tile));
        expect(cmd.eventHistory.length).toBe(1);
    });
});

describe('CreateRadarEvent trigger action (TAction 55)', () => {
    // Retail TAction 55 (c:610277-610281) calls RadarEventClass::Create and plays no EVA line;
    // only the game sites voice the event they create.
    const me: any = { name: 'me', radarTrait: { activeEvents: [] as any[] } };
    test.each([
        [RadarEventType.UnitRepaired],
        [RadarEventType.UnitProduced],
        [RadarEventType.UnitLost],
        [RadarEventType.BaseUnderAttack],
        [RadarEventType.HarvesterUnderAttack],
        [RadarEventType.EnemyObjectSensed],
    ])('1.8n a type %p event made by CreateRadarEventExecutor for the local player plays no line', (type) => {
        me.radarTrait.activeEvents = [];
        const { game, dispatched } = baseGame({
            map: { getTileAtWaypoint: () => at(7, 7) },
            getCombatants: () => [me],
        });
        new CreateRadarEventExecutor({ params: [0, String(type + 1), 0, 0, 0, 0, '0'] }, { name: 't' }).execute(game);
        const created = dispatched.filter((e: any) => e instanceof RadarEvent);
        expect(created.length).toBe(1);
        const plays: string[] = [];
        const eva: any = { play: (n: string) => plays.push(n), silence: () => undefined };
        const handler: any = new SoundHandler({ rules: { colors: new Map() } } as any, { playEffect: () => undefined } as any, eva, { play: () => undefined } as any, undefined, { addSystemMessage: () => undefined } as any, { get: (k: string) => k } as any, me);
        handler.handleGameEvent(created[0]);
        expect(plays).toEqual([]);
    });
});
