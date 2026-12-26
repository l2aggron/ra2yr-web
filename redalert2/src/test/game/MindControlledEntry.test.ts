import { describe, expect, test } from 'bun:test';
// HarvesterTrait heads the task-module import cycle; load it first (see MindControlledDeploy.test.ts).
import '@/game/gameobject/trait/HarvesterTrait';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { NotifyUnspawn } from '@/game/gameobject/trait/interface/NotifyUnspawn';
import { EnterTransportTask } from '@/game/gameobject/task/EnterTransportTask';
import { GarrisonBuildingTask } from '@/game/gameobject/task/GarrisonBuildingTask';
import { AbsorbIntoBuildingTask } from '@/game/gameobject/task/AbsorbIntoBuildingTask';
import { EnterRecyclerTask } from '@/game/gameobject/task/EnterRecyclerTask';
import { EnterTransportOrder } from '@/game/order/EnterTransportOrder';
import { SellTrait } from '@/game/trait/SellTrait';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { MovementZone } from '@/game/type/MovementZone';

// Task yr-mind-control-retail-gaps (5.5m), SPEC-MC-30/31. Retail refuses a
// captured unit in a transport (UnitClass::ReceiveCommand case 0xF -> IsMindControlled
// 0x7105E0, 0x7375F1) and in a garrison (BuildingClass::CanBeOccupiedBy 0x457CE0);
// FreeUnit 0x471FF0 runs only on the absorb branches (InfantryAbsorb 0x519630,
// UnitAbsorb 0x739EC0), where the victim goes back to its previous owner. The
// Grinder deletes the unit, pays the grinder's house and frees the slot.

const yuri = { name: 'Yuri', credits: 0, isAi: false, isNeutral: false };
const allies = { name: 'Allies', credits: 0, isAi: false, isNeutral: false };

const world: any = { events: { dispatch: () => undefined }, changeObjectOwner: (obj: any, owner: any) => { obj.owner = owner; } };

function unit(kind: 'infantry' | 'vehicle', owner: any = allies): any {
    const obj: any = {
        name: kind,
        owner,
        zone: 0,
        tile: {},
        onBridge: false,
        isDestroyed: false,
        isDisposed: false,
        isSpawned: true,
        limboData: undefined,
        purchaseValue: 100,
        traits: { filter: () => [] },
        rules: { size: 1, cost: 100, soylent: 0, movementZone: MovementZone.Normal, locomotor: 0, engineer: false, occupier: true },
        isInfantry: () => kind === 'infantry',
        isVehicle: () => kind === 'vehicle',
        isBuilding: () => false,
        dispose: () => { obj.isDisposed = true; },
    };
    obj.mindControllableTrait = new MindControllableTrait(obj);
    return obj;
}

function controllerOf(owner: any = yuri) {
    const c: any = { name: 'MIND', owner, isDestroyed: false, isVehicle: () => true, isInfantry: () => false };
    c.mindControllerTrait = new MindControllerTrait(c, 3, false);
    return c;
}

const game: any = {
    areFriendly: () => true,
    map: { tileOccupation: { isTileOccupiedBy: () => false } },
};

const transport: any = {
    isDestroyed: false,
    isCrashing: false,
    zone: 0,
    onBridge: false,
    isVehicle: () => true,
    transportTrait: { unitFitsInside: () => true },
    moveTrait: { moveState: 0 },
    warpedOutTrait: { isActive: () => false },
};

const enterAllowed = (u: any) => new EnterTransportTask(game, transport).isAllowed(u);
const orderAllowed = (u: any) => (new EnterTransportOrder(game).set(u, { obj: transport }) as EnterTransportOrder).isAllowed();

describe('SPEC-MC-30: a captured unit does not enter a transport or a garrison', () => {
    test('AC-1 a mind-controlled infantry or vehicle is refused by the transport task and order', () => {
        for (const kind of ['infantry', 'vehicle'] as const) {
            const free = unit(kind);
            expect(enterAllowed(free)).toBe(true);
            expect(orderAllowed(free)).toBe(true);
            const victim = unit(kind);
            controllerOf().mindControllerTrait.control(victim, world);
            expect(enterAllowed(victim)).toBe(false);
            expect(orderAllowed(victim)).toBe(false);
        }
    });

    test('AC-2 a unit that holds a victim is refused by the transport task and order', () => {
        const holder = unit('vehicle', yuri);
        holder.mindControllerTrait = new MindControllerTrait(holder, 1, false);
        expect(enterAllowed(holder)).toBe(true);
        holder.mindControllerTrait.control(unit('infantry'), world);
        expect(enterAllowed(holder)).toBe(false);
        expect(orderAllowed(holder)).toBe(false);
    });

    test('AC-3 a mind-controlled infantry is refused by the garrison task', () => {
        const bunker: any = {
            isDestroyed: false,
            owner: { isNeutral: true },
            garrisonTrait: { canBeOccupied: () => true, units: [], maxOccupants: 5 },
        };
        const task: any = new GarrisonBuildingTask(game, bunker);
        const free = unit('infantry');
        expect(task.isAllowed(free)).toBe(true);
        const victim = unit('infantry');
        controllerOf().mindControllerTrait.control(victim, world);
        expect(task.isAllowed(victim)).toBe(false);
    });
});

describe('SPEC-MC-31: absorb and grind end the capture', () => {
    test('AC-4 an InfantryAbsorb building hands a captured infantry back to its previous owner', () => {
        const victim = unit('infantry');
        const controller = controllerOf();
        controller.mindControllerTrait.control(victim, world);
        expect(victim.owner).toBe(yuri);
        const reactor: any = {
            isDestroyed: false,
            owner: yuri,
            buildStatus: BuildStatus.Ready,
            absorbTrait: { units: [] as any[], store: (e: any) => reactor.absorbTrait.units.push(e) },
            rules: { infantryAbsorb: true, unitAbsorb: false, passengers: 5, sizeLimit: 15 },
        };
        const absorbGame: any = {
            ...game,
            getUnitSelection: () => ({ getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }) }),
            limboObject: (obj: any, data: any) => {
                obj.limboData = data;
                obj.mindControllableTrait[NotifyUnspawn.onUnspawn](obj, world);
            },
            events: { dispatch: () => undefined },
        };
        const task: any = new AbsorbIntoBuildingTask(absorbGame, reactor);
        expect(task.isAllowed(victim)).toBe(true);
        task.onEnter(victim);
        expect(victim.owner).toBe(allies);
        expect(controller.mindControllerTrait.getTargets()).toEqual([]);
        expect(reactor.absorbTrait.units).toEqual([victim]);
    });

    test('AC-5 / AC-6 a Grinder pays the controller house and the controller loses the slot', () => {
        const victim = unit('vehicle');
        const controller = controllerOf();
        controller.mindControllerTrait.control(victim, world);
        const grinder: any = {
            isDestroyed: false,
            owner: yuri,
            buildStatus: BuildStatus.Ready,
            rules: { grinding: true, cloning: false },
            grinderTrait: { notifyUnitGround: () => undefined },
        };
        const grindGame: any = {
            ...game,
            events: { dispatch: () => undefined },
            unspawnObject: (obj: any) => { obj.mindControllableTrait[NotifyUnspawn.onUnspawn](obj, world); },
        };
        grindGame.sellTrait = new SellTrait(grindGame, { refundPercent: 0.5 });
        const task: any = new EnterRecyclerTask(grindGame, grinder);
        expect(task.isAllowed(victim)).toBe(true);
        const alliesBefore = allies.credits;
        const yuriBefore = yuri.credits;
        task.onEnter(victim);
        expect(yuri.credits).toBe(yuriBefore + 50);
        expect(allies.credits).toBe(alliesBefore);
        expect(controller.mindControllerTrait.getTargets()).toEqual([]);
    });
});
