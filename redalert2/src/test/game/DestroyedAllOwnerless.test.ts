import { describe, expect, test } from 'bun:test';
import { EventType } from '@/game/event/EventType';
import { ObjectType } from '@/engine/type/ObjectType';
import { DestroyedAllBuildingsCondition } from '@/game/trigger/condition/DestroyedAllBuildingsCondition';
import { DestroyedAllCondition } from '@/game/trigger/condition/DestroyedAllCondition';
import { DestroyedAllUnitsCondition } from '@/game/trigger/condition/DestroyedAllUnitsCondition';
import { DestroyedAllUnitsLandCondition } from '@/game/trigger/condition/DestroyedAllUnitsLandCondition';
import { DestroyedAllUnitsNavalCondition } from '@/game/trigger/condition/DestroyedAllUnitsNavalCondition';
import { lossGame } from './lossHarness';

// Task destroyed-buildings-ownerless. Retail's "all buildings of house H destroyed" (TEvent 10) reads
// HouseClass+0x2F0 OwnedBuildings, which counts a building only when its type has neither
// Insignificant nor DontScore (HouseClass tracking 0x4FF700 c:216195-216260, decrement 0x4FF550
// c:216118-216180; HasOccured 0x71E940 c:657755-657757). A building whose UndeploysInto unit has
// ResourceGatherer=yes (type+1032 -> type+1516, c:216243-216250, c:649582) goes to the unit counter
// instead: YAREFN -> SMIN. Debris with no owner never reaches a house.
// Row 1.4b-2c-1 (trigger-house-levels): the five events read the counters of the value house at every
// walk (0x71E940 c:657741-657773, SPEC-TRIG-119) and no longer read the destroy events of the tick, so
// an ownerless destroy event leaves the level as the house's objects set it, and a destroyed building
// is out of the count because Game.destroyObject takes it out of its house before the walk.

const HOUSE = 7;
const trigger = { id: 'T', name: 'T', houseName: 'Soviet' };
const params = [0, HOUSE];

type Rules = { insignificant?: boolean; dontScore?: boolean; undeploysInto?: string; naval?: boolean };
/** A building of a 2x2 foundation, so an UndeploysInto non-gatherer counts as a building (BuildingTypeClass::IsVehicle 0x465D40 is 1x1). */
const building = (rules: Rules = {}, isDestroyed = false): any => ({
    type: ObjectType.Building, rules, isDestroyed, isBuilding: () => true, art: { foundation: { width: 2, height: 2 } },
});
const unit = (type: ObjectType, rules: Rules = {}): any => ({ type, rules, isBuilding: () => false });

/** A stub house: `objects` is what its owned sets hold, by ObjectType. */
function house(objects: any[], id = HOUSE): any {
    return {
        country: { id },
        buildings: new Set(objects.filter((o) => o.type === ObjectType.Building)),
        getOwnedObjects: () => [...objects],
        getOwnedObjectsByType: (type: ObjectType) => objects.filter((o) => o.type === type),
    };
}

const destroy = (target: any) => [{ type: EventType.ObjectDestroy, target }];
const ownerless = (kind: 'building' | 'unit' | 'vehicle'): any => ({
    owner: undefined,
    isBuilding: () => kind === 'building',
    isUnit: () => kind !== 'building',
    isVehicle: () => kind === 'vehicle',
    isTechno: () => true,
});
const destroyed = (owner: any): any => ({ ...building({}, true), owner });

describe('AC-1 an object without an owner does not throw in the DestroyedAll* conditions', () => {
    const classes: Array<[string, any]> = [
        ['DestroyedAllBuildings', DestroyedAllBuildingsCondition],
        ['DestroyedAll', DestroyedAllCondition],
        ['DestroyedAllUnits', DestroyedAllUnitsCondition],
        ['DestroyedAllUnitsLand', DestroyedAllUnitsLandCondition],
        ['DestroyedAllUnitsNaval', DestroyedAllUnitsNavalCondition],
    ];
    for (const [name, Cls] of classes) {
        for (const kind of ['building', 'unit', 'vehicle'] as const) {
            test(`${name}: ownerless ${kind}`, () => {
                const condition = new Cls({ params }, trigger);
                // The value names house type 7; that house exists, so the event is tested, not the
                // null-house TRUE of SPEC-TRIG-25 (trigger-houses, row 1.4). It owns an object each event
                // counts, so the level is false and the ownerless destroy event must leave it false.
                const owned = [building(), unit(ObjectType.Vehicle), unit(ObjectType.Vehicle, { naval: true }), unit(ObjectType.Infantry)];
                condition.init({ getAllPlayers: () => [house(owned)] });
                expect(condition.check({ rules: {} }, destroy(ownerless(kind)))).toBe(false);
            });
        }
    }
});

describe('AC-2 DestroyedAllBuildings counts what retail OwnedBuildings counts', () => {
    /** Game rules stub: SMIN gathers (rulesmd.ini:13283-13286), AMCV does not. */
    const vehicles: Record<string, { resourceGatherer: boolean }> = {
        SMIN: { resourceGatherer: true },
        AMCV: { resourceGatherer: false },
    };
    const context = {
        rules: {
            hasObject: (name: string, type: ObjectType) => type === ObjectType.Vehicle && name in vehicles,
            getObject: (name: string, type: ObjectType) => {
                if (type !== ObjectType.Vehicle || !(name in vehicles)) throw new Error(`no ${name}`);
                return vehicles[name];
            },
        },
    };
    const run = (left: any[], target?: any) => {
        const condition = new DestroyedAllBuildingsCondition({ params }, trigger);
        const own = house(left);
        const t = target ?? destroyed(own);
        t.owner = t.owner ?? own;
        // The value's house is the first house of type 7 (trigger-houses, row 1.4): the target's
        // owner when it is of that type, else a separate house of type 7 listed first.
        const players = t.owner.country.id === HOUSE ? [t.owner] : [own, t.owner];
        condition.init({ getAllPlayers: () => players });
        return condition.check(context, destroy(t));
    };
    // Game.destroyObject removes the destroyed building from its house (Game.ts, removeOwnedObject /
    // unspawnObject) before the trigger walk, so the house of each case below holds only `left`.

    test('true when the house has no building left', () => {
        expect(run([])).toBe(true);
    });
    test('false while a significant building stands', () => {
        expect(run([building()])).toBe(false);
    });
    test('Insignificant buildings are not counted', () => {
        expect(run([building({ insignificant: true })])).toBe(true);
    });
    test('DontScore buildings are not counted', () => {
        expect(run([building({ dontScore: true })])).toBe(true);
    });
    test('a significant building among insignificant ones keeps it false', () => {
        expect(run([building({ insignificant: true }), building()])).toBe(false);
    });
    test('1.4b-2c-1 review 1 the destroyed building itself is not counted: Game.destroyObject takes it out of its house before the walk', () => {
        // The real Game.destroyObject (lossHarness.ts): the house's last counted building (GAPOWR) dies beside an
        // Insignificant wall (GAWALL), and the next walk reads the house's owned sets with the dead building gone.
        const g = lossGame();
        const dispatched: any[] = [];
        g.game.events = { dispatch: (event: any) => dispatched.push(event) };
        const plant = g.spawn('GAPOWR', g.soviet);
        g.spawn('GAWALL', g.soviet);
        const condition = new DestroyedAllBuildingsCondition({ params: [0, 3] }, trigger);
        condition.init(g.game);
        expect(condition.check(g.game, [])).toBe(false);
        g.game.destroyObject(plant);
        expect(dispatched.some((event) => event.type === EventType.ObjectDestroy && event.target === plant)).toBe(true);
        expect(condition.check(g.game, dispatched)).toBe(true);
    });
    test('a building of another house does not trigger it', () => {
        const other = { ...building(), owner: house([], HOUSE + 1) };
        expect(run([building()], other)).toBe(false);
    });
    test('a deployed slave miner (UndeploysInto a ResourceGatherer) is not counted', () => {
        expect(run([building({ undeploysInto: 'SMIN' })])).toBe(true);
    });
    test('a building that undeploys into a non-gatherer (a Construction Yard) is counted', () => {
        expect(run([building({ undeploysInto: 'AMCV' })])).toBe(false);
    });
    test('an insignificant building of the house being destroyed last still completes it', () => {
        const dead = building({ insignificant: true }, true);
        expect(run([], { ...dead, owner: house([]) })).toBe(true);
    });
});
