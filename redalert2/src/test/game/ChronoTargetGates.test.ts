import { describe, expect, test } from 'bun:test';
// Task-module import cycle: HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { TemporalTrait } from '@/game/gameobject/trait/TemporalTrait';
import { GattlingTrait } from '@/game/gameobject/trait/GattlingTrait';
import { ExitFactoryTask } from '@/game/gameobject/task/move/ExitFactoryTask';
import { ChronoSphereEffect } from '@/game/superweapon/ChronoSphereEffect';
import { Traits } from '@/game/Traits';
import { EventType } from '@/game/event/EventType';

const noTraits = new Traits();

function eraser(name = 'eraser') {
    const obj: any = { name, isDestroyed: false, traits: noTraits };
    obj.temporalTrait = new TemporalTrait(obj);
    return obj;
}

function factoryAt() {
    return { name: 'WEAP', rules: { weaponsFactory: true } };
}

function exitTask(factory: any) {
    const task: any = Object.create(ExitFactoryTask.prototype);
    task.factory = factory;
    return task;
}

function map(occupied: (tile: any, obj: any) => boolean) {
    return { tileOccupation: { isTileOccupiedBy: occupied } };
}

function victim(over: any = {}) {
    const state = { active: false, expired: 0 };
    const v: any = {
        name: 'victim', isDestroyed: false, isDisposed: false, isSpawned: true,
        isTechno: () => true, isVehicle: () => false, traits: noTraits, tile: { id: 't' },
        healthTrait: { maxHitPoints: 5 },
        rules: { warpable: true },
        invulnerableTrait: { isActive: () => false },
        warpedOutTrait: { setActive: () => { state.active = true; }, expire: () => { state.expired++; }, isActive: () => state.active },
        unitOrderTrait: { getCurrentTask: () => undefined },
        ...over,
    };
    v.temporalTrait = new TemporalTrait(v);
    v.state = state;
    return v;
}

const eraseTicks = (v: any) => v.temporalTrait.eraseTicks;
/** A world over `m` whose event bus records every dispatched event in `dispatched`. */
function worldOf(m: any): any {
    const dispatched: any[] = [];
    return { map: m, dispatched, events: { dispatch: (event: any) => dispatched.push(event) } };
}
const world: any = worldOf(map(() => false));
const weapon = { rules: { damage: 1 } };

describe('chrono target gates', () => {
    test('AC-1: a curtained target gets no erase counter', () => {
        const e = eraser();
        const v = victim({ invulnerableTrait: { isActive: () => true } });
        e.temporalTrait.updateTarget(v, weapon, world);
        expect(eraseTicks(v)).toBeUndefined();
        expect(e.temporalTrait.getTarget()).toBeUndefined();
    });

    test('AC-2: a refused shot lets go of the previous target', () => {
        const e = eraser();
        const old = victim({ name: 'old' });
        e.temporalTrait.updateTarget(old, weapon, world);
        expect(e.temporalTrait.getTarget()).toBe(old);
        const curtained = victim({ invulnerableTrait: { isActive: () => true } });
        e.temporalTrait.updateTarget(curtained, weapon, world);
        expect(e.temporalTrait.getTarget()).toBeUndefined();
        expect(old.state.expired).toBe(1);
        expect(eraseTicks(old)).toBeUndefined();
    });

    // The GattlingTrait sits in the victim's own traits container, as
    // ObjectFactory adds it, so the test exercises the real lookup.
    function gattlingVictim() {
        const g = new GattlingTrait();
        (g as any).value = 100;
        const traits = new Traits();
        traits.add(g);
        const gv = victim({
            isBuilding: () => false,
            armedTrait: { selectGattlingStage: () => undefined },
            attackTrait: {},
            traits,
            rules: { warpable: true, rateDown: 10, weaponStages: 3, weaponStage: [0, 50, 90], eliteStage: [0, 50, 90] },
            veteranLevel: 0,
        });
        return { gv, g };
    }

    test('AC-1 (Warpable): a non-warpable target is refused and the old target released', () => {
        const e = eraser();
        const old = victim({ name: 'old' });
        e.temporalTrait.updateTarget(old, weapon, world);
        const v = victim({ rules: { warpable: false } });
        e.temporalTrait.updateTarget(v, weapon, world);
        expect(eraseTicks(v)).toBeUndefined();
        expect(e.temporalTrait.getTarget()).toBeUndefined();
        expect(old.state.expired).toBe(1);
    });

    test('AC-3: linking an erase drops a gattling target by one RateDown', () => {
        const { gv, g } = gattlingVictim();
        eraser().temporalTrait.updateTarget(gv, weapon, world);
        expect(g.getValue()).toBe(90);
    });

    test('AC-3: crossing a threshold drops a stage', () => {
        const { gv, g } = gattlingVictim();
        (g as any).value = 55;
        (g as any).stage = 2;
        eraser().temporalTrait.updateTarget(gv, weapon, world);
        expect(g.getValue()).toBe(45);
        expect(g.getStage()).toBe(1);
    });

    test('AC-4: a second eraser joining drops it by one more RateDown', () => {
        const { gv, g } = gattlingVictim();
        eraser('a').temporalTrait.updateTarget(gv, weapon, world);
        eraser('b').temporalTrait.updateTarget(gv, weapon, world);
        expect(g.getValue()).toBe(80);
    });

    test('AC-5: linking an erase ends the target mind-control links', () => {
        let released = 0;
        const v = victim({ mindControllerTrait: { releaseAll: () => { released++; } } });
        eraser().temporalTrait.updateTarget(v, weapon, world);
        expect(released).toBe(1);
    });

    const onFactory = () => {
        const factory = factoryAt();
        const w: any = worldOf(map((tile, obj) => obj === factory && tile.id === 'on'));
        const car = (tileId: string, task: any) => victim({
            isVehicle: () => true, tile: { id: tileId },
            unitOrderTrait: { getCurrentTask: () => task },
        });
        return { factory, w, car };
    };

    test('AC-6: a vehicle leaving its factory on the factory cell is refused', () => {
        const { factory, w, car } = onFactory();
        const v = car('on', exitTask(factory));
        const e = eraser();
        e.temporalTrait.updateTarget(v, weapon, w);
        expect(eraseTicks(v)).toBeUndefined();
        expect(e.temporalTrait.getTarget()).toBeUndefined();
    });

    test('AC-8 (eraser): the same vehicle off the factory cells is erased', () => {
        const { factory, w, car } = onFactory();
        const v = car('off', exitTask(factory));
        eraser().temporalTrait.updateTarget(v, weapon, w);
        expect(eraseTicks(v)).toBe(50);
    });

    test('AC-6: a vehicle on a weapons-factory cell with no ExitFactoryTask is erased', () => {
        const { w, car } = onFactory();
        const v = car('on', undefined);
        eraser().temporalTrait.updateTarget(v, weapon, w);
        expect(eraseTicks(v)).toBe(50);
    });

    test('AC-6: a vehicle exiting a non-WeaponsFactory building on its cell is erased', () => {
        const other = { name: 'OTHER', rules: { weaponsFactory: false } };
        const w: any = worldOf(map((tile, obj) => obj === other && tile.id === 'on'));
        const v = victim({
            isVehicle: () => true, tile: { id: 'on' },
            unitOrderTrait: { getCurrentTask: () => exitTask(other) },
        });
        eraser().temporalTrait.updateTarget(v, weapon, w);
        expect(eraseTicks(v)).toBe(50);
    });

    function sphere(v: any, occupied: (tile: any, obj: any) => boolean, noDest = false) {
        const tile = { rx: 5, ry: 5 };
        const dest = { rx: 20, ry: 20 };
        const effect: any = new ChronoSphereEffect({}, {}, tile, dest);
        const destroyed: any[] = [];
        const game: any = {
            traits: { get: () => ({ addSuperweaponActivatedEvent: () => undefined }) },
            rules: { general: { chronoDelay: 5 } },
            map: {
                tiles: {
                    getByMapCoords: (x: number, y: number) =>
                        x === 5 && y === 5 ? tile : noDest && x >= 19 ? undefined : { rx: x, ry: y },
                },
                getGroundObjectsOnTile: (t: any) => (t === tile ? [v] : []),
                tileOccupation: { isTileOccupiedBy: occupied },
            },
            destroyObject: (o: any) => destroyed.push(o),
        };
        v.tile = tile;
        effect.onStart(game);
        return { effect, destroyed };
    }

    const sphereVictim = (task: any) => victim({
        isUnit: () => true, isInfantry: () => false, isVehicle: () => true,
        onBridge: false, rules: { warpable: true, organic: false, teleporter: false },
        unitOrderTrait: { getCurrentTask: () => task },
    });

    test('AC-7: the sphere neither queues nor destroys a vehicle on its factory cell', () => {
        const factory = factoryAt();
        const v = sphereVictim(exitTask(factory));
        const { effect, destroyed } = sphere(v, (_t, o) => o === factory);
        expect(effect.objectsToTeleport).toHaveLength(0);
        expect(destroyed).toHaveLength(0);
    });

    test('AC-8: the sphere warps the same vehicle off the factory cells', () => {
        const factory = factoryAt();
        const v = sphereVictim(exitTask(factory));
        const { effect } = sphere(v, () => false);
        expect(effect.objectsToTeleport).toHaveLength(1);
    });

    test('AC-7 (organic): an organic vehicle on its contact factory cell is still killed', () => {
        const factory = factoryAt();
        const v = sphereVictim(exitTask(factory));
        v.rules.organic = true;
        const { effect, destroyed } = sphere(v, (_t, o) => o === factory);
        expect(destroyed).toEqual([v]);
        expect(effect.objectsToTeleport).toHaveLength(0);
    });

    test('AC-7 (no destination): a vehicle on its contact factory cell is spared the no-destination kill', () => {
        const factory = factoryAt();
        const v = sphereVictim(exitTask(factory));
        const { effect, destroyed } = sphere(v, (_t, o) => o === factory, true);
        expect(destroyed).toHaveLength(0);
        expect(effect.objectsToTeleport).toHaveLength(0);
    });

    test('AC-8 (no destination): the same vehicle off the factory cells is killed', () => {
        const factory = factoryAt();
        const v = sphereVictim(exitTask(factory));
        const { destroyed } = sphere(v, () => false, true);
        expect(destroyed).toEqual([v]);
    });

    // yr-port row 1.4b-2c-3: TemporalClass::Fire 0x71AF20 calls HouseClass::NotifyUnderAttack at the first link, after
    // the CanWarpTarget gate and before the target is warped out (c:654454-654490, asm:1367509-1367548). The port
    // dispatches a TemporalWarpStartEvent there; the trigger code applies the building gates (SPEC-TRIG-124).
    const warpStarts = (w: any) => w.dispatched.filter((event: any) => event.type === EventType.TemporalWarpStart);

    test('1.4b-2c-3 AC-19 linking a target that no other temporal holds dispatches one TemporalWarpStartEvent, before the warp-out', () => {
        const w = worldOf(map(() => false));
        const owner = { name: 'a' };
        let activeAtDispatch: boolean | undefined;
        const v = victim({ owner });
        const dispatch = w.events.dispatch;
        w.events.dispatch = (event: any) => {
            activeAtDispatch = v.state.active;
            dispatch(event);
        };
        const e = eraser();
        e.temporalTrait.updateTarget(v, weapon, w);
        const starts = warpStarts(w);
        expect(starts.length).toBe(1);
        expect(starts[0].target).toBe(v);
        expect(starts[0].attacker).toBe(e);
        expect(starts[0].owner).toBe(owner);
        expect(activeAtDispatch).toBe(false);
        // The same eraser firing again at its linked target links nothing new.
        e.temporalTrait.updateTarget(v, weapon, w);
        expect(warpStarts(w).length).toBe(1);
    });

    test('1.4b-2c-3 AC-20 a second temporal linking a target that already has one dispatches no TemporalWarpStartEvent', () => {
        const w = worldOf(map(() => false));
        const v = victim();
        eraser('a').temporalTrait.updateTarget(v, weapon, w);
        eraser('b').temporalTrait.updateTarget(v, weapon, w);
        expect(warpStarts(w).length).toBe(1);
    });

    test('1.4b-2c-3 AC-21 a target that fails CanWarpTarget gets no TemporalWarpStartEvent', () => {
        const w = worldOf(map(() => false));
        eraser().temporalTrait.updateTarget(victim({ rules: { warpable: false } }), weapon, w);
        eraser().temporalTrait.updateTarget(victim({ invulnerableTrait: { isActive: () => true } }), weapon, w);
        expect(warpStarts(w)).toEqual([]);
        // Control: a warpable target in the same world gets one.
        eraser().temporalTrait.updateTarget(victim(), weapon, w);
        expect(warpStarts(w).length).toBe(1);
    });
});
