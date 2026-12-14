import { describe, expect, test } from 'bun:test';
// KillCredit pulls AttackTrait in via the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { Traits } from '@/game/Traits';
import { MissileSpawnTrait } from '@/game/gameobject/trait/MissileSpawnTrait';
import { VeteranTrait } from '@/game/gameobject/trait/VeteranTrait';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { registerKillCredit } from '@/game/gameobject/KillCredit';
import { AirSpawnTrait } from '@/game/gameobject/trait/AirSpawnTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { SpawnLinkTrait } from '@/game/gameobject/trait/SpawnLinkTrait';
import { CallbackTask } from '@/game/gameobject/task/system/CallbackTask';
import { Vector3 } from '@/game/math/Vector3';
import { Game } from '@/game/Game';
import { ObjectType } from '@/engine/type/ObjectType';

// Task yr-spawner-kill-credit. Retail TechnoClass::RegisterDestruction @0x702D40:
// a Trainable killer keeps the kill, else a Spawned one (TechnoType+0xD68)
// credits SpawnOwner (+0x2D4) when that is set and Trainable. SpawnOwner is
// cleared by TechnoClass::PointerExpired @0x7077C0 when the launcher leaves.
// Our missile hands the blast to its launcher as the attacker (MissileSpawnTrait),
// so the missile never scores; a dead launcher must score nobody.

const veteranRules: any = {
    veteranRatio: 1,
    veteranCap: VeteranLevel.Elite,
    veteranSpeed: 1,
    veteranArmor: 1,
    veteranCombat: 1,
    veteranROF: 1,
    veteranSight: 1,
};

const world: any = {
    rules: { general: { cloakDelay: 0 } },
    events: { dispatch: () => undefined },
    areFriendly: () => false,
    createTarget: () => ({}),
    addObjectTrait: (obj: any, trait: any) => obj.traits.add(trait),
};

/** A Trainable techno with a live VeteranTrait, as ObjectFactory builds one. */
function trainable(name: string, cost: number): any {
    const obj: any = {
        name,
        rules: { cost, veteranAbilities: new Set(), eliteAbilities: new Set() },
        traits: new Traits(),
        unitOrderTrait: { isIdle: () => false },
        isDestroyed: false,
        isTechno: () => true,
        isInfantry: () => false,
        isUnit: () => true,
        resetGuardModeToIdle: () => undefined,
        get veteranLevel(): VeteranLevel {
            return this.veteranTrait ? this.veteranTrait.veteranLevel : VeteranLevel.None;
        },
    };
    obj.veteranTrait = new VeteranTrait(obj, veteranRules);
    obj.traits.add(obj.veteranTrait);
    return obj;
}

/** Trainable=no, Spawned=yes: DMISL, CMISL, V3ROCKET carry no VeteranTrait (ObjectFactory.ts:171). */
function missile(): any {
    return {
        name: 'V3ROCKET',
        rules: { cost: 0 },
        traits: new Traits(),
        isDestroyed: false,
        owner: { name: 'Owner' },
        tile: { rx: 1, ry: 1 },
        tileElevation: 0,
        position: { worldPosition: { clone: () => ({}) } },
        zone: 0,
        veteranLevel: VeteranLevel.None,
    };
}

function victim(): any {
    return {
        name: 'victim',
        rules: { cost: 500, dontScore: false, insignificant: false },
        veteranLevel: VeteranLevel.None,
        isTechno: () => true,
    };
}

/** Game.destroyObject (Game.ts:734-736): credit goes to killer.obj when there is one. */
function destroyVictimWith(killer: any): void {
    if (killer?.obj) {
        registerKillCredit(killer.obj, victim(), undefined, world);
    }
}

/** The missile reaches its target: MissileSpawnTrait detonates the warhead; returns the weaponInfo it handed over. */
function detonate(launcher: any, flying: any = missile()): any {
    const killers: any[] = [];
    const warhead = { detonate: (...args: any[]) => killers.push(args[8]) };
    const trait = new MissileSpawnTrait().setWarhead(warhead).setDamage(100).setLauncher(launcher);
    (trait as any)[NotifyDestroy.onDestroy](flying, world);
    expect(killers).toHaveLength(1);
    return killers[0];
}

/**
 * The missile reaches its target tile: AirSpawnTrait's tick queues MoveTask + CallbackTask
 * on the missile, and the CallbackTask detonates the warhead. Runs that real callback and
 * returns the weaponInfo it handed over.
 */
function arrive(launcher: any, flying: any = missile()): any {
    const killers: any[] = [];
    const warhead: any = { detonate: (...args: any[]) => killers.push(args[8]) };
    const queued: any[] = [];
    flying.pitch = 0;
    flying.direction = 0;
    flying.unitOrderTrait = { addTask: (task: any) => queued.push(task) };
    flying.dispose = () => undefined;
    flying.missileSpawnTrait = new MissileSpawnTrait();
    const missileRules = { pauseFrames: 0, pitchInitial: 0, pitchFinal: 0, tiltFrames: 0 };
    const tickWorld: any = {
        rules: { general: { getMissileRules: () => missileRules, cMisl: {} } },
        map: { getTileZone: () => 0 },
        unspawnObject: () => undefined,
        events: { dispatch: () => undefined },
    };
    launcher.rules.spawnsNumber = 1;
    const spawner = new AirSpawnTrait();
    (spawner as any).spawns = [flying];
    (spawner as any).missileLaunches = [{
        missile: flying,
        targetTile: { rx: 2, ry: 2 },
        targetBridge: undefined,
        targetWorldPos: new Vector3(0, 0, 0),
        target: {},
        warhead,
        damage: 100,
    }];
    spawner[NotifyTick.onTick](launcher, tickWorld);
    expect(queued).toHaveLength(1);
    const callback = queued[0].children.find((t: any) => t instanceof CallbackTask);
    callback.onTick(flying);
    expect(killers).toHaveLength(1);
    return killers[0];
}

// Victim cost 500, VeteranRatio 1: a 400-cost scorer crosses its threshold (400) and rises to Veteran.
describe('AC-1 / AC-2 a missile kill scores the launcher, not the missile', () => {
    test('the launcher gains the kill score and the missile gets none', () => {
        const launcher = trainable('V3', 400);
        const flying = missile();
        flying.veteranTrait = new VeteranTrait(flying, veteranRules);
        flying.rules.cost = 400;
        flying.traits.add(flying.veteranTrait);

        const killer = detonate(launcher, flying);
        destroyVictimWith(killer);

        expect(killer.obj).toBe(launcher);
        expect(launcher.veteranLevel).toBe(VeteranLevel.Veteran);
        expect(flying.veteranTrait.veteranLevel).toBe(VeteranLevel.None);
    });

    test('arrival path (AirSpawnTrait CallbackTask): the live launcher is the attacker and gains the score', () => {
        const launcher = trainable('V3', 400);

        const killer = arrive(launcher);
        destroyVictimWith(killer);

        expect(killer.obj).toBe(launcher);
        expect(launcher.veteranLevel).toBe(VeteranLevel.Veteran);
    });
});

describe('AC-3 / AC-4 a launched aircraft keeps its own kill', () => {
    test('HORNET (Trainable by default) scores itself and its carrier gets nothing', () => {
        const carrier = trainable('CARRIER', 400);
        const hornet = trainable('HORNET', 400);
        // Linked to its carrier as AirSpawnTrait.prepareLaunch does for a non-missile spawn.
        hornet.spawnLinkTrait = new SpawnLinkTrait();
        hornet.spawnLinkTrait.setParent(carrier);
        expect(hornet.spawnLinkTrait.getParent()).toBe(carrier);

        // The hornet fires its own weapon: the attacker is the hornet.
        registerKillCredit(hornet, victim(), undefined, world);

        expect(hornet.veteranLevel).toBe(VeteranLevel.Veteran);
        expect(carrier.veteranLevel).toBe(VeteranLevel.None);
    });
});

describe('AC-5 the launcher died while its missile flies', () => {
    test('retail PointerExpired @0x7077C0 cleared SpawnOwner: the blast has no scorer', () => {
        const launcher = trainable('V3', 400);
        launcher.isDestroyed = true;

        const killer = detonate(launcher);
        destroyVictimWith(killer);

        expect(killer.obj).toBeUndefined();
        expect(launcher.veteranLevel).toBe(VeteranLevel.None);
    });

    test('the blast still carries the missile owner, so the damage and the player stats stand', () => {
        const launcher = trainable('V3', 400);
        launcher.isDestroyed = true;
        const flying = missile();

        expect(detonate(launcher, flying).player).toBe(flying.owner);
    });

    test('arrival path (AirSpawnTrait CallbackTask): a dead launcher is no attacker and nobody scores', () => {
        const launcher = trainable('V3', 400);
        launcher.isDestroyed = true;
        const flying = missile();

        const killer = arrive(launcher, flying);
        destroyVictimWith(killer);

        expect(killer.obj).toBeUndefined();
        expect(killer.player).toBe(flying.owner);
        expect(launcher.veteranLevel).toBe(VeteranLevel.None);
    });
});

// Task destroyer-info-producers (1.9f). Retail rocket explode 0x663030 (c:509047) hands
// DamageArea the missile itself as the source techno and a null house: the loss counters take
// the techno path. The attacker info names the missile as `destroyer`; `obj` stays the scorer.
describe('1.9f the missile is the destroyer of its own blast', () => {
    test('1.9f AC-8 arrival path: a live launcher, the destroyer is the flying missile', () => {
        const launcher = trainable('V3', 400);
        const flying = missile();
        const killer = arrive(launcher, flying);
        expect(killer.destroyer).toBe(flying);
        expect(killer.obj).toBe(launcher);
        expect(killer.player).toBe(flying.owner);
    });

    test('1.9f AC-8 arrival path: a dead launcher, the destroyer is still the flying missile', () => {
        const launcher = trainable('V3', 400);
        launcher.isDestroyed = true;
        const flying = missile();
        const killer = arrive(launcher, flying);
        expect(killer.destroyer).toBe(flying);
        expect(killer.obj).toBeUndefined();
    });

    test('1.9f AC-9 destroyed in flight: a live launcher, the destroyer is the missile', () => {
        const launcher = trainable('V3', 400);
        const flying = missile();
        const killer = detonate(launcher, flying);
        expect(killer.destroyer).toBe(flying);
        expect(killer.obj).toBe(launcher);
    });

    test('1.9f AC-9 destroyed in flight: a dead launcher, the destroyer is the missile', () => {
        const launcher = trainable('V3', 400);
        launcher.isDestroyed = true;
        const flying = missile();
        const killer = detonate(launcher, flying);
        expect(killer.destroyer).toBe(flying);
        expect(killer.obj).toBeUndefined();
        expect(killer.player).toBe(flying.owner);
    });
});

// Task sub-bullet-kill-credit (1.9g). Game.destroyObject falls back to `destroyer` when the
// attacker info has no `obj`, so a dead launcher's missile is now the scorer passed to
// registerKillCredit. The real Game.prototype.destroyObject runs here on the attacker info of
// both producers. Retail RegisterDestruction 0x702D40: a Trainable source keeps the kill
// (c:636197-636203); stock missiles are Trainable=no and carry no VeteranTrait, so nobody gains XP.
describe('1.9g AC-11 a dead launcher\'s missile blast through the real Game.destroyObject', () => {
    function house(): any {
        return { name: 'Americans', score: 0, killed: 0, addUnitsKilled() { this.killed++; } };
    }

    /** Runs Game.prototype.destroyObject on a cost-50 enemy infantry; returns the victim's house. */
    function destroyThroughGame(killer: any): any {
        const russians: any = { name: 'Russians', lost: 0, addUnitsLost() { this.lost++; } };
        const target: any = {
            ...victim(),
            id: 7,
            type: ObjectType.Infantry,
            rules: { cost: 50, dontScore: false, insignificant: false },
            owner: russians,
            isDestroyed: false,
            isSpawned: true,
            healthTrait: { health: 100 },
            isBuilding: () => false,
            onDestroy: () => undefined,
            dispose: () => undefined,
        };
        const game: any = Object.create(Game.prototype);
        Object.assign(game, {
            updatableObjects: new Set(),
            sellTrait: { computePurchaseValue: (rules: any) => rules.cost },
            alliances: { areAllied: () => false },
            traits: { filter: () => [] },
            events: { dispatch: () => undefined },
            rules: world.rules,
            addObjectTrait: world.addObjectTrait,
            unspawnObject: (obj: any) => { obj.isSpawned = false; },
        });
        game.destroyObject(target, killer);
        expect(target.isDestroyed).toBe(true);
        return russians;
    }

    /** A missile given a VeteranTrait, as a Trainable=yes missile type would get one. */
    function trainableMissile(owner: any): any {
        const flying = missile();
        const shape = trainable('V3ROCKET', 100);
        Object.assign(flying, {
            owner,
            rules: shape.rules,
            unitOrderTrait: shape.unitOrderTrait,
            isTechno: shape.isTechno,
            isInfantry: shape.isInfantry,
            isUnit: shape.isUnit,
            resetGuardModeToIdle: shape.resetGuardModeToIdle,
        });
        Object.defineProperty(flying, 'veteranLevel', { get() { return this.veteranTrait.veteranLevel; } });
        flying.veteranTrait = new VeteranTrait(flying, veteranRules);
        flying.traits.add(flying.veteranTrait);
        return flying;
    }

    for (const [path, produce] of [['detonate (destroyed in flight)', detonate], ['arrive (AirSpawnTrait CallbackTask)', arrive]] as const) {
        test(`${path}: a stock missile scores nobody, the house score goes to the missile owner`, () => {
            const launcher = trainable('V3', 100);
            launcher.isDestroyed = true;
            const flying = missile();
            const americans = house();
            flying.owner = americans;

            const killer = produce(launcher, flying);
            expect(killer.obj).toBeUndefined();
            expect(killer.destroyer).toBe(flying);
            const russians = destroyThroughGame(killer);

            expect(launcher.veteranTrait.debugGetState().xp).toBe(0);
            expect(flying.veteranTrait).toBeUndefined();
            expect(americans.score).toBe(50);
            expect(americans.killed).toBe(1);
            expect(russians.lost).toBe(1);
        });

        test(`${path}: the missile is the scorer, so a Trainable missile keeps the kill (c:636197-636203)`, () => {
            const launcher = trainable('V3', 100);
            launcher.isDestroyed = true;
            const americans = house();
            const flying = trainableMissile(americans);

            const killer = produce(launcher, flying);
            destroyThroughGame(killer);

            // Cost 50 against a scorer of cost 100 at VeteranRatio 1: half a rank, no promotion.
            expect(flying.veteranTrait.debugGetState()).toEqual({ veteranLevel: VeteranLevel.None, xp: 50, poisoned: false });
            expect(launcher.veteranTrait.debugGetState().xp).toBe(0);
            expect(americans.score).toBe(50);
        });
    }
});
