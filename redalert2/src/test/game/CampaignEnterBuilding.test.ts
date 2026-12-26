import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { HealthLevel } from '@/game/gameobject/unit/HealthLevel';
import { AbsorbIntoBuildingTask } from '@/game/gameobject/task/AbsorbIntoBuildingTask';
import { EnterRecyclerTask } from '@/game/gameobject/task/EnterRecyclerTask';
import { EnterBunkerTask } from '@/game/gameobject/task/EnterBunkerTask';
import { GarrisonBuildingTask } from '@/game/gameobject/task/GarrisonBuildingTask';
import { MoveOutsideTask } from '@/game/gameobject/task/move/MoveOutsideTask';
import { StandingMissionTask } from '@/game/gameobject/task/StandingMission';
import { Mission } from '@/game/type/Mission';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { createTeam } from '@/game/team/Team';
import { scriptActions } from '@/game/team/scriptActions';
import { building, centre, E1, fakeGame, house, inf, jet, MTNK, ORCA, tank, teamType } from './teamFakes';

function scene() {
    const own = house('ai'), ally = house('ally'), neutral = house('civilian', { isNeutral: true });
    const players = [own, ally, neutral];
    const type = teamType([E1(4), MTNK(4), ORCA(1)]);
    const game = fakeGame(players, { teamTypes: [type] });
    Object.assign(game, {
        world: { getAllObjects: () => players.flatMap(p => p.objects) },
        sellTrait: { computeRefundValue: () => 100 },
        areFriendly: () => true,
    });
    const team = createTeam(game, type, own)!;
    function add(make = inf) {
        const u = make(own, { x: centre(10), y: centre(10) });
        Object.assign(u, { isInfantry: () => u.type === ObjectType.Infantry, isVehicle: () => u.type === ObjectType.Vehicle });
        Object.assign(u.rules, { size: 1, occupier: true, turret: true, bunkerable: true, primary: 'gun' });
        expect(team.addMember(u)).toBe(true);
        u.unitOrderTrait.addTask(new StandingMissionTask(Mission.Sleep));
        return u;
    }
    function place(x: number, owner = own, action = 64) {
        const b: any = building(owner, x, 10);
        b.tile = game.tileAt(x, 10);
        b.buildStatus = BuildStatus.Ready;
        if (action === 60) b.rules.grinding = true;
        else if (action === 61) b.tankBunkerTrait = { isOccupied: () => false };
        else if (action === 62) {
            Object.assign(b.rules, { infantryAbsorb: true, sizeLimit: 1, passengers: 1 });
            b.absorbTrait = { units: [] };
        } else {
            b.rules.canBeOccupied = true;
            b.garrisonTrait = { units: [], maxOccupants: 1, canBeOccupied: () => true };
            b.healthTrait.level = HealthLevel.Green;
        }
        return b;
    }
    function run(action: number) {
        team.stepCompleted = false;
        scriptActions[action]?.(team, { action, argument: 0 }, true);
        expect(team.stepCompleted).toBe(true);
    }
    return { own, ally, neutral, game, team, add, place, run };
}

const task = (u: ReturnType<typeof inf>) => u.unitOrderTrait.tasks[0] as any;

for (const [action, Entry] of [[61, EnterBunkerTask], [62, AbsorbIntoBuildingTask], [63, GarrisonBuildingTask]] as const) {
    test(`entry regression AC-6,10 line ${action} blocks recruitment behind a cancelling scan`, () => {
        const { add, place, own, ally, game, team, run } = scene();
        const u = add(action === 61 ? tank : inf);
        const target = place(11, own, action);
        const enemy = place(12, ally);
        const scan = new AttackTask(game, { obj: enemy }, u.primaryWeapon, { passive: true });
        scan.status = TaskStatus.Running;
        u.unitOrderTrait.tasks.splice(0, 1, scan);
        u.attackTrait.currentTarget = { obj: enemy };
        game.rules.missionControl = () => ({ recruitable: true, zombie: false, noThreat: false, paralyzed: false });
        const other = createTeam(game, teamType([E1(1), MTNK(1)]), own)!;
        run(action);
        expect(u.team).toBeUndefined();
        expect(u.attackTrait.currentTarget).toBeUndefined();
        const queue = u.unitOrderTrait.getTasks();
        expect(queue.map(t => t.status)).toEqual([TaskStatus.Cancelling, TaskStatus.NotStarted]);
        expect(queue[0] === scan).toBe(true);
        expect(queue[1]).toBeInstanceOf(Entry);
        expect((queue[1] as InstanceType<typeof Entry>).target === target).toBe(true);
        expect(other.canJoin(u)).toBe(false);
        u.unitOrderTrait.cancelAllTasks();
        expect(other.canJoin(u)).toBe(true);
    });
}

test('entry regression AC-3 an earlier call holds the nearer bunker', () => {
    const { add, place, own, run } = scene();
    const near = place(11, own, 61), far = place(12, own, 61);
    const first = add(tank);
    run(61);
    const second = add(tank);
    run(61);
    expect(task(first).target === near && task(second).target === far).toBe(true);
});

for (const action of [62, 63]) {
    test(`entry regression AC-7 line ${action} keeps the order without a building`, () => {
        const { add, run, team } = scene();
        const u = add(), old = task(u);
        run(action);
        expect(u.team === team && task(u) === old).toBe(true);
    });
}

for (const reason of ['engineer', 'zero refund']) {
    test(`entry regression line 60 keeps ${reason} in the team`, () => {
        const { add, place, own, game, run, team } = scene();
        const u = add(), old = task(u);
        place(11, own, 60);
        if (reason === 'engineer') Object.assign(u.rules, { engineer: true });
        else Object.assign(game, { sellTrait: { computeRefundValue: () => 0 } });
        run(60);
        expect(u.team === team && task(u) === old).toBe(true);
    });
}

test('entry regression line 63 undeploys a GI only once it has a destination', () => {
    const { add, place, own, run } = scene();
    const u = add();
    let deployed = true;
    Object.assign(u, { deployerTrait: { isDeployed: () => deployed, setDeployed(value: boolean) { deployed = value; } } });
    Object.assign(u.moveTrait!, { isDisabled: () => deployed });
    run(63);
    expect(deployed).toBe(true);
    place(11, own, 63);
    run(63);
    expect(deployed).toBe(false);
    expect(u.team).toBeUndefined();
    expect(task(u)).toBeInstanceOf(GarrisonBuildingTask);
});

test('entry regression line 63 leaves a human-controlled GI deployed', () => {
    const { add, place, own, run, team } = scene();
    const u = add(), old = task(u);
    Object.assign(own, { isAi: false });
    Object.assign(u, { deployerTrait: { isDeployed: () => true, setDeployed() { throw new Error('undeploy'); } } });
    Object.assign(u.moveTrait!, { isDisabled: () => true });
    place(11, own, 63);
    run(63);
    expect(u.team === team && task(u) === old).toBe(true);
});

test('entry regression line 63 keeps a member that still cannot move', () => {
    const { add, place, own, run, team } = scene();
    const u = add(), old = task(u);
    Object.assign(u.moveTrait!, { isDisabled: () => true });
    place(11, own, 63);
    run(63);
    expect(u.team === team && task(u) === old).toBe(true);
});

test('entry AC-1,6,9 grinder skips ally, uses 3D and later equal distance, replaces Sleep quietly', () => {
    const { add, place, own, ally, run, team } = scene();
    const u = add(), plane = add(jet);
    place(11, ally, 60);
    place(11, own, 60).z = 1000;
    place(12, own, 60);
    const last = place(8, own, 60);
    last.z = 30; // sqrt(512² + 30²) chops to 512.
    place(14, own, 60);
    Object.assign(team, { enterIdleMode() { throw new Error('idle order'); } });
    run(60);
    expect(task(u)).toBeInstanceOf(EnterRecyclerTask);
    expect(task(u).target === last).toBe(true);
    expect(u.team).toBeUndefined();
    expect(plane.team === team).toBe(true);
});

test('entry AC-2 reactor asks before entry and keeps a matching order', () => {
    const { add, place, own, ally, run } = scene();
    const u = add(), v = add();
    place(11, ally, 62);
    place(11, own, 62).absorbTrait.units.push({});
    const target = place(12, own, 62);
    place(14, own, 62);
    const existing = new AbsorbIntoBuildingTask({}, target);
    v.unitOrderTrait.tasks.splice(0, 1, existing);
    run(62);
    expect(task(u)).toBeInstanceOf(AbsorbIntoBuildingTask);
    expect(task(u).target === target).toBe(true);
    expect(task(v) === existing).toBe(true);
    expect(v.team).toBeUndefined();
});

test('entry AC-3 tanks take free bunkers in member order', () => {
    const { add, place, own, ally, run, team } = scene();
    const a = add(tank), b = add(tank), c = add(tank);
    Object.assign(c.rules, { bunkerable: false });
    place(11, ally, 61);
    place(11, own, 61).tankBunkerTrait.isOccupied = () => true;
    const near = place(12, own, 61), far = place(13, own, 61);
    run(61);
    expect(task(b)).toBeInstanceOf(EnterBunkerTask);
    expect(task(b).target === near && task(a).target === far).toBe(true);
    expect(c.team === team).toBe(true);
});

for (const action of [62, 63, 64]) {
    test(`entry AC-4,5,9,10 line ${action} picks later tie and blocks recruitment only during entry`, () => {
        const { add, place, own, neutral, run, team, game } = scene();
        const u = add();
        place(11, neutral, action);
        place(12, own, action);
        const last = place(action === 64 ? 9 : 8, own, action);
        game.rules.missionControl = () => ({ recruitable: true, zombie: false, noThreat: false, paralyzed: false });
        run(action);
        expect(task(u).target === last).toBe(true);
        expect(u.team).toBeUndefined();
        expect(team.canJoin(u)).toBe(false);
        u.unitOrderTrait.cancelAllTasks();
        expect(team.canJoin(u)).toBe(true);
    });
}

for (const reason of ['vehicle', 'non-occupier', 'flag', 'construction', 'sale', 'bounds', 'warp', 'ally', 'full', 'red', 'controlled', 'assault']) {
    test(`entry AC-5,7 line 64 skips ${reason} without replacing Sleep`, () => {
        const { add, place, neutral, ally, game, team, run } = scene();
        const u = add(reason === 'vehicle' ? tank : inf);
        const old = task(u);
        const b = place(11, reason === 'ally' ? ally : neutral);
        switch (reason) {
            case 'non-occupier': Object.assign(u.rules, { occupier: false }); break;
            case 'flag': b.rules.canBeOccupied = false; break;
            case 'construction': b.buildStatus = BuildStatus.BuildUp; break;
            case 'sale': b.buildStatus = BuildStatus.BuildDown; break;
            case 'bounds': game.offMap.add('11,10'); break;
            case 'warp': b.warpedOutTrait = { isActive: () => true }; break;
            case 'full': b.garrisonTrait.units.push({ owner: u.owner }); break;
            case 'red': b.healthTrait.level = HealthLevel.Red; break;
            case 'controlled': Object.assign(u, { mindControllableTrait: { isActive: () => true } }); break;
            case 'assault':
                Object.assign(u.rules, { occupier: false, assaulter: true });
                b.owner = house('enemy');
                b.garrisonTrait.units.push({ owner: b.owner });
                break;
        }
        run(64);
        expect(u.team === team && task(u) === old).toBe(true);
    });
}

test('entry AC-5 two approach a neutral last slot and the late member exits', () => {
    const { add, place, own, neutral, game, run } = scene();
    const a = add(), b = add(), target = place(11, neutral);
    place(14);
    run(64);
    expect(task(a)).toBeInstanceOf(GarrisonBuildingTask);
    expect(task(a).target === target && task(b).target === target).toBe(true);
    target.owner = own;
    target.garrisonTrait.units.push(a);
    Object.assign(b.moveTrait!, { isDisabled: () => false });
    Object.assign(game.map.tileOccupation, { isTileOccupiedBy: () => true });
    const late = task(b);
    expect(late.onTick(b)).toBe(false);
    expect(late.children.pop()).toBeInstanceOf(MoveOutsideTask);
    expect(late.onTick(b)).toBe(true);
});

test('entry AC-8 all five lines complete with no members', () => {
    const { run } = scene();
    for (let id = 60; id <= 64; id++) run(id);
});
