import { describe, expect, test } from 'bun:test';
// HarvesterTrait sits at the head of the task-module import cycle; importing it
// first reproduces the app's load order (see BuildingMindControl.test.ts).
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { NotifyUnspawn } from '@/game/gameobject/trait/interface/NotifyUnspawn';
import { DeployIntoTask } from '@/game/gameobject/task/morph/DeployIntoTask';
import { UndeployIntoTask } from '@/game/gameobject/task/morph/UndeployIntoTask';
import { DeployOrder } from '@/game/order/DeployOrder';
import { MoveOrder } from '@/game/order/MoveOrder';
import { LandType } from '@/game/type/LandType';

// Task yr-mind-controlled-deploy-keeps-ownership (yr-port 5.5bl). Retail does
// not carry mind control across a Construction Yard morph - it refuses the
// morph. TechnoClass::CanDeploy 0x700D50 (out/...0x700D50.c:38-41) lets a
// DeploysInto vehicle deploy only when `!DeploysInto->ConstructionYard
// (+0x16B9) || MindControlledBy (+0x2C0) == 0`; BuildingClass 0x449C30
// (:66-79, :311-315) undeploys a ConstructionYard only with MindControlledBy
// == 0. Every other morph (UnitClass::TryToDeploy 0x7393C0 :164, the reverse
// path 0x449C30 :335) builds the new object for the current owner - the captor
// - and copies none of +0x2C0/+0x2C4/+0x2C8.

// rulesmd.ini:6967 [AMCV], the keys the deploy reads.
const AMCV = `[AMCV]
Name=Allied Construction Vehicle
Armor=heavy
DeploysInto=GACNST
`;

// rulesmd.ini:11616 [GACNST], the keys the morph and the capture read.
const GACNST = `[GACNST]
Name=Allied Construction Yard
ConstructionYard=yes
Armor=concrete
Factory=BuildingType
UndeploysInto=AMCV
ImmuneToPsionics=no ; defaults to yes for buildings, no for others
`;

// rulesmd.ini:9038 [SMIN] / :13228 [YAREFN] write ImmuneToPsionics=yes, so on
// stock data no Slave Miner is ever captured. These excerpts flip the flag (a
// mod's data) to pin what a non-yard morph does with a captured object.
const SMIN = `[SMIN]
Name=Slave Miner
Armor=medium
DeploysInto=YAREFN
Enslaves=SLAV
ImmuneToPsionics=no
`;
const YAREFN = `[YAREFN]
Name=Yuri Ore Refinery
Armor=medium
UndeploysInto=SMIN
Enslaves=SLAV
ImmuneToPsionics=no
`;

function technoRules(type: ObjectType, ini: string, name: string): TechnoRules {
    return new TechnoRules(type, new IniFile(ini).getSection(name) as any, 0, {} as any);
}

const RULES: Record<string, TechnoRules> = {
    AMCV: technoRules(ObjectType.Vehicle, AMCV, 'AMCV'),
    GACNST: technoRules(ObjectType.Building, GACNST, 'GACNST'),
    SMIN: technoRules(ObjectType.Vehicle, SMIN, 'SMIN'),
    YAREFN: technoRules(ObjectType.Building, YAREFN, 'YAREFN'),
};

const fakeTile = { rx: 5, ry: 5, z: 0, rampType: 0, landType: LandType.Clear, onBridgeLandType: undefined };

/** A techno stand-in carrying the traits ObjectFactory would attach for these rules. */
function fakeTechno(rules: TechnoRules, owner: any) {
    const isBuilding = rules.type === ObjectType.Building;
    const obj: any = {
        name: rules.name,
        rules,
        owner,
        buildStatus: BuildStatus.Ready,
        limboData: undefined,
        isSpawned: true,
        isDisposed: false,
        isDestroyed: false,
        tile: fakeTile,
        onBridge: false,
        direction: 0,
        purchaseValue: 0,
        healthTrait: { health: 100 },
        moveTrait: {},
        art: { foundationCenter: { x: 0, y: 0 } },
        unitOrderTrait: { getTasks: () => [], addTask: () => undefined },
        isTechno: () => true,
        isBuilding: () => isBuilding,
        isVehicle: () => !isBuilding,
        isInfantry: () => false,
        isUnit: () => !isBuilding,
        dispose: () => { obj.isDisposed = true; },
    };
    if (!rules.immuneToPsionics) {
        obj.mindControllableTrait = new MindControllableTrait(obj);
    }
    return obj;
}

function fakeController(owner: any) {
    const controller: any = { name: 'YURIPR', owner, isDestroyed: false, isVehicle: () => false };
    controller.mindControllerTrait = new MindControllerTrait(controller, 1, false);
    return controller;
}

const yuri = { name: 'YuriCountry' };
const allies = { name: 'Allies' };

/**
 * A game stand-in whose morph hooks do what Game does: unspawn runs the
 * victim's NotifyUnspawn, the construction worker places a building for the
 * house it was asked for, and createUnitForPlayer builds for the given house.
 */
function fakeGame(opts: { mcvRepacks?: boolean } = {}) {
    const placed: any[] = [];
    const unspawned: any[] = [];
    const created: any[] = [];
    const world: any = {
        changeObjectOwner: (obj: any, newOwner: any) => { obj.owner = newOwner; },
    };
    const game: any = {
        ...world,
        gameOpts: { mcvRepacks: opts.mcvRepacks ?? true },
        rules: {
            general: { closeEnough: 2.25 },
            getObject: (name: string) => RULES[name],
        },
        map: {
            tiles: { getByMapCoords: () => fakeTile },
            terrain: { getPassableSpeed: () => 1 },
        },
        getUnitSelection: () => ({
            isSelected: () => false,
            getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => undefined }),
        }),
        getConstructionWorker: (owner: any) => ({
            canPlaceAt: () => true,
            placeAt: (name: string) => {
                const building = Object.assign(fakeTechno(RULES[name], owner), { startBuildup() {} });
                placed.push(building);
                return [building];
            },
        }),
        unspawnObject: (obj: any) => {
            obj.isSpawned = false;
            unspawned.push(obj);
            obj.mindControllableTrait?.[NotifyUnspawn.onUnspawn](obj, world);
        },
        createUnitForPlayer: (rules: TechnoRules, owner: any) => {
            const unit = fakeTechno(rules, owner);
            created.push(unit);
            return unit;
        },
        spawnObject: () => undefined,
        events: { dispatch: () => undefined },
    };
    return { game, world, placed, unspawned, created };
}

function captured(rulesName: string, world: any) {
    const victim = fakeTechno(RULES[rulesName], allies);
    const controller = fakeController(yuri);
    controller.mindControllerTrait.control(victim, world);
    expect(victim.owner).toBe(yuri);
    expect(victim.mindControllableTrait.isActive()).toBe(true);
    return { victim, controller };
}

const deployAllowed = (game: any, unit: any) => new DeployOrder(game, false).set(unit, undefined).isAllowed();

describe('SPEC-MC-46: a mind-controlled MCV cannot deploy (TechnoClass::CanDeploy 0x700D50)', () => {
    test('AC-2 the deploy order refuses an MCV whose DeploysInto is a ConstructionYard', () => {
        const { game, world } = fakeGame();
        expect(RULES.GACNST.constructionYard).toBe(true);
        const free = fakeTechno(RULES.AMCV, allies);
        expect(deployAllowed(game, free)).toBe(true);
        const { victim } = captured('AMCV', world);
        expect(deployAllowed(game, victim)).toBe(false);
    });

    test('AC-3 captured while turning to deploy, the MCV stays a vehicle and no yard goes up', () => {
        const { game, world, placed, unspawned } = fakeGame();
        const mcv = fakeTechno(RULES.AMCV, allies);
        const task: any = new DeployIntoTask(game);
        task.onStart(mcv);
        // The free MCV starts its turn: the gate reads the state at each tick.
        expect(task.children).toHaveLength(1);
        fakeController(yuri).mindControllerTrait.control(mcv, world);
        expect(task.onTick(mcv)).toBe(true);
        expect(unspawned).toEqual([]);
        expect(placed).toEqual([]);
        expect(mcv.isSpawned).toBe(true);
        expect(mcv.mindControllableTrait.isActive()).toBe(true);
    });

    test('AC-3 a deploy task started on an MCV already captured does not even turn', () => {
        const { game, world, placed, unspawned } = fakeGame();
        const { victim } = captured('AMCV', world);
        const task: any = new DeployIntoTask(game);
        task.onStart(victim);
        expect(task.children).toEqual([]);
        expect(task.onTick(victim)).toBe(true);
        expect(unspawned).toEqual([]);
        expect(placed).toEqual([]);
    });
});

describe('SPEC-MC-47: a mind-controlled Construction Yard cannot undeploy (0x449C30)', () => {
    const moveOrder = (game: any, source: any) => new MoveOrder(game, game.map, { isSelected: () => false })
        .set(source, { obj: undefined, tile: fakeTile, getBridgeFor: () => undefined });

    test('AC-4 the move order (the undeploy click) is invalid for a captured ConYard with no rally point', () => {
        const { game, world } = fakeGame({ mcvRepacks: true });
        const free = fakeTechno(RULES.GACNST, allies);
        expect(moveOrder(game, free).isValid()).toBe(true);
        const { victim } = captured('GACNST', world);
        expect(moveOrder(game, victim).isValid()).toBe(false);
    });

    test('AC-5 an UndeployIntoTask on a captured ConYard leaves the controlled yard standing', () => {
        const { game, world, unspawned, created } = fakeGame();
        const { victim, controller } = captured('GACNST', world);
        const task: any = new UndeployIntoTask(game);
        task.onStart(victim);
        // No PackBuildingTask: the yard does not even start to fold up.
        expect(task.children).toEqual([]);
        expect(task.onTick(victim)).toBe(true);
        expect(unspawned).toEqual([]);
        expect(created).toEqual([]);
        expect(victim.isSpawned).toBe(true);
        expect(victim.owner).toBe(yuri);
        expect(victim.mindControllableTrait.isActive()).toBe(true);
        expect(controller.mindControllerTrait.getTargets()).toEqual([victim]);
    });
});

describe('SPEC-MC-48: other morphs go through for the captor; a dominated MCV still deploys', () => {
    test('AC-6 / AC-7 / AC-8 a captured SMIN deploys into a YAREFN of the captor, with no ring and no node', () => {
        const { game, world, placed, unspawned } = fakeGame();
        const { victim, controller } = captured('SMIN', world);
        expect(deployAllowed(game, victim)).toBe(true);
        const task: any = new DeployIntoTask(game);
        task.onStart(victim);
        expect(task.onTick(victim)).toBe(true);
        expect(unspawned).toEqual([victim]);
        expect(placed).toHaveLength(1);
        const refinery = placed[0];
        expect(refinery.name).toBe('YAREFN');
        // AC-6: built by the captor's construction worker (0x7393C0 :164).
        expect(refinery.owner).toBe(yuri);
        // AC-7: +0x2C0 is not copied, so no MINDANIM ring.
        expect(refinery.mindControllableTrait.isActive()).toBe(false);
        // AC-8: the old node is dropped (RemoveNode 0x471F90) without a restore.
        expect(controller.mindControllerTrait.getTargets()).not.toContain(victim);
        expect(controller.mindControllerTrait.getTargets()).toEqual([]);
    });

    test('a captured YAREFN undeploys into an SMIN of the captor, with no ring and no node', () => {
        const { game, world, created, unspawned } = fakeGame();
        const { victim, controller } = captured('YAREFN', world);
        const task: any = new UndeployIntoTask(game);
        task.onStart = function (unit: any) {
            // Skip the PackBuildingTask child: the fold animation is not under test.
            this.morphInto = game.rules.getObject(unit.rules.undeploysInto, ObjectType.Vehicle);
        };
        task.onStart(victim);
        expect(task.onTick(victim)).toBe(true);
        expect(unspawned).toEqual([victim]);
        expect(created).toHaveLength(1);
        expect(created[0].owner).toBe(yuri);
        expect(created[0].mindControllableTrait.isActive()).toBe(false);
        expect(controller.mindControllerTrait.getTargets()).toEqual([]);
    });

    test('AC-9 a permanently dominated MCV keeps its deploy', () => {
        const { game, world, placed } = fakeGame();
        const { victim, controller } = captured('AMCV', world);
        // PsychicDominatorEffect.captureUnits: drop the node, make permanent;
        // retail leaves MindControlledBy (+0x2C0) null for a dominated unit.
        controller.mindControllerTrait.cleanTarget(victim);
        victim.mindControllableTrait.makePermanent();
        expect(victim.mindControllableTrait.isActive()).toBe(false);
        expect(deployAllowed(game, victim)).toBe(true);
        const task: any = new DeployIntoTask(game);
        task.onStart(victim);
        expect(task.onTick(victim)).toBe(true);
        expect(placed).toHaveLength(1);
        expect(placed[0].owner).toBe(yuri);
    });
});
