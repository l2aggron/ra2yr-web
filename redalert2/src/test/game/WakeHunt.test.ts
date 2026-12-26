import '@/game/GameFactory';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { BerserkTrait } from '@/game/gameobject/trait/BerserkTrait';
import { Game } from '@/game/Game';
import { GarrisonTrait } from '@/game/gameobject/trait/GarrisonTrait';
import { expect, test } from 'bun:test';
import { TriggerManager } from '@/game/trigger/TriggerManager';
import { ObjectType } from '@/engine/type/ObjectType';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { queueAllToHunt } from '@/game/gameobject/task/StandingMissionTask';
import { Player } from '@/game/Player';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { StandingMissionTask, type StandingMission } from '@/game/gameobject/task/StandingMission';
import { currentMission } from '@/game/gameobject/unit/crush';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { Mission } from '@/game/type/Mission';
import { VhpScan } from '@/game/type/VhpScan';
import { encode, restore } from '@/game/snapshot';

function holder(id: number, mission: StandingMission) {
    const unitOrderTrait = new UnitOrderTrait({ resetGuardModeToIdle() {} } as any);
    unitOrderTrait.addTask(new StandingMissionTask(mission));
    return { id, guardMode: true, isBuilding: () => false, isSpawned: true, healthTrait: { health: 1 }, unitOrderTrait };
}

test('3.2b AC-10..12 wake only attached living sleepers and harmless units, preserving queued work', () => {
    const sleep = holder(1, Mission.Sleep);
    const harmless = holder(2, Mission.Harmless);
    const sticky = holder(3, Mission.Sticky);
    const other = holder(4, Mission.Sleep);
    const dead = holder(5, Mission.Sleep);
    dead.healthTrait.health = 0;
    const building = holder(6, Mission.Sleep);
    building.isBuilding = () => true;
    const absent = holder(7, Mission.Sleep);
    absent.isSpawned = false;
    const running = harmless.unitOrderTrait.getTasks()[0];
    running.status = TaskStatus.Running;
    const next = new StandingMissionTask(Mission.Sleep);
    sleep.unitOrderTrait.addTask(next);
    const manager = Object.assign(Object.create(TriggerManager.prototype), {
        tagInstances: new Map(), triggerInstances: new Map(), teamTags: [], executorFactory: new TriggerExecutorFactory(),
    });
    const first = { trigger: { events: [], actions: [] } };
    const wake = { trigger: { events: [], actions: [{ type: 81 }] }, difficultyAllowed: true };
    const shared = manager.registerTag({}, [first, wake]);
    for (const obj of [absent, building, dead, sticky, harmless, sleep]) shared.attached.add(obj);
    manager.registerTag({}, []).attached.add(other);
    manager.triggerInstances.set('wake', wake);
    manager.forceTrigger('wake', {});
    expect(sleep.unitOrderTrait.getTasks()).toEqual([next]);
    expect(currentMission(harmless as any)).toBe(Mission.Guard);
    expect(harmless.unitOrderTrait.getTasks()).toHaveLength(0);
    for (const obj of [sticky, other, dead, building, absent]) {
        expect(obj.unitOrderTrait.getTasks()).toHaveLength(1);
    }
});

test('3.2b AC-1/2 release and replace a Foot mission, including an unarmed campaign harvester', () => {
    const tile = { rx: 4, ry: 6 };
    const game = {
        currentTick: 0, isCampaign: true, getAllPlayers: () => [{ isAi: false }],
        houseProduction: { base: () => ({ tile }) }, rules: { missionControl: () => ({ rate: 1 }) },
        generateRandomInt: () => 0,
    };
    for (const type of [ObjectType.Infantry, ObjectType.Aircraft, ObjectType.Vehicle]) {
        const unit: any = {
            ...holder(1, Mission.Sleep), type, owner: { isAi: true }, guardMode: true,
            rules: {}, attackTrait: {}, team: { liberateMember(obj: any) { obj.team = undefined; } },
        };
        queueAllToHunt(unit, game);
        expect(unit.team).toBeUndefined();
        expect(unit.guardMode).toBe(false);
        expect(unit.unitOrderTrait.getCurrentTask()).toBeInstanceOf(HuntTask);
    }
    const miner: any = {
        ...holder(2, Mission.Sleep), type: ObjectType.Vehicle, owner: { isAi: true }, rules: { harvester: true },
    };
    queueAllToHunt(miner, game);
    const hunt = miner.unitOrderTrait.getCurrentTask();
    expect(hunt.onTick(miner)).toBe(true);
    expect(miner.unitOrderTrait.getTasks()[1]).toBeInstanceOf(MoveTask);
    expect(miner.unitOrderTrait.getTasks()[1].targetTile).toBe(tile);
});

test('3.2b AC-8 score after VHPScan, except for refused targets', () => {
    const attack = Object.create(AttackTrait.prototype);
    attack.computeThreat = () => 20;
    const owner = new Player('hunter');
    const enemy = new Player('enemy');
    const candidate = { owner: new Player('other'), healthTrait: { maxHitPoints: 10, getProjectedHitPoints: () => 4 } };
    const score = (vhpScan = VhpScan.Normal) =>
        attack.vhpThreatScore(candidate, { owner, rules: { vhpScan } }, {}, 0, {}, false);
    owner.enemyHouse = enemy;
    expect(score()).toBe(40);
    owner.allToHunt = true;
    owner.enemyHouse = undefined;
    expect(score()).toBe(40);
    owner.enemyHouse = enemy;
    expect(score()).toBe(1);
    candidate.healthTrait.getProjectedHitPoints = () => 0;
    expect(score(VhpScan.Strong)).toBe(-Infinity);
    candidate.owner = enemy;
    expect(score()).toBe(10);
});

test('3.2b AC-9 flag changes the house hash and survives restore', () => {
    const player = new Player('hunter');
    const original = player.getHash();
    expect(player.allToHunt).toBe(false);
    player.allToHunt = true;
    expect(player.getHash()).not.toBe(original);
    expect(player.debugGetFields().allToHunt).toBe(true);
    const fixture = (house: Player) => ({ rules: {}, gameOpts: {}, world: { house }, getHash() { return this.world.house.getHash(); } }) as any;
    const saved = encode(fixture(player));
    const fresh = fixture(new Player('hunter'));
    restore(fresh, saved);
    expect(fresh.world.house.allToHunt).toBe(true);
});
function huntScene() {
    const objects: any[] = [];
    const visits: number[] = [];
    const house = {
        country: { id: 3 }, isAi: true, allToHunt: false,
        getOwnedObjects: (limbo: boolean) => objects.filter(obj => limbo || !obj.limboData),
    };
    const game = Object.assign(Object.create(Game.prototype), {
        getAllPlayers: () => [house], events: { dispatch() {} },
        rules: { combatDamage: { c4Warhead: 'C4' }, getWarhead: (name: string) => ({ infDeath: name }) },
        unlimboObject(unit: any) { unit.isSpawned = true; unit.limboData = undefined; },
        destroyObject(unit: any) { unit.isDestroyed = true; },
    });
    function foot(id: number, type = ObjectType.Infantry): any {
        const unit = {
            ...holder(id, Mission.Sleep), type, owner: house, rules: {}, attackTrait: {},
            team: { liberateMember(obj: any) { visits.push(id); obj.team = undefined; } },
        };
        objects.push(unit);
        return unit;
    }
    function fire(value = 3) {
        const executor = new TriggerExecutorFactory().create({ type: 6, params: [0, value] }, {});
        executor.execute(game, [], { house: undefined, eventHouse: undefined });
    }
    return { house, game, foot, fire, visits };
}

for (const berserk of [false, true]) {
    test(`3.2b repeat Hunt preserves the running attack and scan draws (berserk=${berserk})`, () => {
        const { game, foot, fire } = huntScene();
        let draws = 0;
        game.generateRandomInt = () => draws++ % 3;
        game.map = {};
        game.rules.missionControl = () => ({ rate: 1 });
        const unit = foot(1);
        const target = { tile: {} };
        const shot = new AttackTask(game, { obj: target }, {});
        unit.attackTrait = {
            cancelOpportunityFire() {}, setCurrentTarget() {}, isDisabled: () => false,
            findGreatestThreat: () => ({ target, weapon: {} }), createAttackTask: () => shot,
        };
        if (berserk) {
            unit.berserkTrait = new BerserkTrait(unit);
            unit.berserkTrait.refresh(30, game);
        } else fire();
        const hunt = unit.unitOrderTrait.getCurrentTask();
        hunt.status = TaskStatus.Running;
        hunt.onTick(unit);
        shot.status = TaskStatus.Running;
        expect(hunt.children[0]).toBe(shot);
        expect(draws).toBe(2);
        fire();
        expect(unit.unitOrderTrait.getCurrentTask()).toBe(hunt);
        expect(hunt.status).toBe(TaskStatus.Running);
        expect(hunt.children[0]).toBe(shot);
        expect(shot.status).toBe(TaskStatus.Running);
        hunt.onTick(unit);
        expect(draws).toBe(2);
    });
}

test('3.2b repeat Hunt replaces a waiting order', () => {
    const { foot, fire } = huntScene();
    const orders = foot(1).unitOrderTrait;
    fire();
    const first = orders.getCurrentTask();
    orders.orders.push({ orderType: 1 });
    fire();
    expect(orders.orders).toHaveLength(0);
    expect(orders.getCurrentTask()).not.toBe(first);
    expect(orders.getCurrentTask()).toBeInstanceOf(HuntTask);
});

test('3.2b AC-2 release keeps an enslaved worker at the ore until its miner dies', () => {
    const { game, foot, fire } = huntScene();
    game.map = {};
    game.rules.general = {};
    const slave = foot(1);
    slave.rules.slaved = true;
    slave.slaveOwnerMiner = { isSpawned: true };
    const work = new GatherOreTask(game);
    slave.unitOrderTrait.cancelAllTasks();
    slave.unitOrderTrait.addTask(work);
    fire();
    expect(slave.team).toBeUndefined();
    expect(slave.unitOrderTrait.getCurrentTask()).toBe(work);
    slave.slaveOwnerMiner.isDestroyed = true;
    fire();
    expect(slave.unitOrderTrait.getCurrentTask()).toBeInstanceOf(HuntTask);
});

test('3.2b AC-1/2/5/7 action 6 visits live Foot by descending initial id and current owner', () => {
    const { house, foot, fire, visits } = huntScene();
    const vehicle = foot(3, ObjectType.Vehicle);
    const air = foot(8, ObjectType.Aircraft);
    const man = foot(1);
    const other = Object.assign(foot(2), { owner: {} });
    const passenger = Object.assign(foot(4), { limboData: {} });
    const absent = Object.assign(foot(5), { isSpawned: false });
    const dead = Object.assign(foot(6), { isDestroyed: true });
    const lost = foot(7);
    let born: any;
    const release = air.team.liberateMember;
    air.team.liberateMember = (obj: any) => {
        release(obj);
        lost.owner = {};
        born = foot(9);
    };
    fire();
    expect(visits).toEqual([8, 3, 1]);
    for (const obj of [vehicle, air, man]) {
        expect(obj.team).toBeUndefined();
        expect(obj.unitOrderTrait.getCurrentTask()).toBeInstanceOf(HuntTask);
    }
    for (const obj of [other, passenger, absent, dead, lost, born]) {
        expect(obj.unitOrderTrait.getCurrentTask()).toBeInstanceOf(StandingMissionTask);
    }
    expect(house.allToHunt).toBe(true);
});

test('3.2b AC-3/4 action 6 replaces evacuation scatter on both sides of the building id', () => {
    for (const exit of [true, false]) {
        const { foot, fire, visits } = huntScene();
        const older = foot(1);
        const newer = foot(3);
        const building = foot(2);
        building.isBuilding = () => true;
        for (const unit of [older, newer]) {
            unit.isSpawned = false;
            unit.limboData = {};
        }
        const trait = building.garrisonTrait = Object.assign(Object.create(GarrisonTrait.prototype), {
            building, units: [older, newer], findExitTile: () => exit ? {} : undefined, updateOccupantWeapons() {},
        });
        fire();
        expect(trait.units).toHaveLength(0);
        expect(visits).toEqual(exit ? [3, 1] : []);
        for (const unit of [older, newer]) {
            if (exit) {
                expect(unit.isSpawned).toBe(true);
                expect(unit.unitOrderTrait.getTasks()).toHaveLength(1);
                expect(unit.unitOrderTrait.getCurrentTask()).toBeInstanceOf(HuntTask);
            } else {
                expect(unit.isDestroyed).toBe(true);
            }
        }
    }
});

test('3.2b AC-6 action 6 hits only permanent insignificant AI captives with Strength and C4', () => {
    const hits: unknown[] = [];
    for (const [ai, permanent, insignificant] of [
        [true, true, true], [false, true, true], [true, false, true], [true, true, false],
    ]) {
        const { house, foot, fire, visits } = huntScene();
        house.isAi = ai;
        const unit = foot(1);
        unit.isInfantry = unit.isUnit = () => true;
        unit.rules = { strength: 100, insignificant };
        unit.healthTrait = { getHitPoints: () => 23, inflictDamage: (amount: number) => hits.push(amount) };
        unit.mindControllableTrait = { isPermanent: () => permanent, getOriginalOwner: () => ({}) };
        unit.mindControllerTrait = { releaseAll: () => hits.push('release') };
        fire();
        if (ai && permanent && insignificant) {
            expect(unit.isDestroyed).toBe(true);
            expect(unit.infDeathType).toBe('C4');
            expect(visits).toEqual([]);
        } else {
            expect(unit.unitOrderTrait.getCurrentTask()).toBeInstanceOf(HuntTask);
        }
    }
    expect(hits).toEqual([100]);
});

test('3.2b action 6 flags an empty house only when resolved', () => {
    const { house, fire } = huntScene();
    fire(-1);
    expect(house.allToHunt).toBe(false);
    fire();
    expect(house.allToHunt).toBe(true);
});
