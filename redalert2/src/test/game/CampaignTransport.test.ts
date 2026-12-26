import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { expect, test } from 'bun:test';
import { Mission } from '@/game/type/Mission';
import { MoveState } from '@/game/gameobject/trait/MoveTrait';
import { EnterTransportTask } from '@/game/gameobject/task/EnterTransportTask';
import { DeployIntoTask } from '@/game/gameobject/task/morph/DeployIntoTask';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { scriptActions } from '@/game/team/scriptActions';
import { centre, E1, inf, jet, MTNK, ORCA, setup, tank, teamType, type FakeObject } from './teamFakes';

const at = { x: centre(10), y: centre(10) };

function convoy(air = false) {
    const { team, game, owner } = setup(teamType([MTNK(2), E1(2), ...(air ? [ORCA(1)] : [])],
        { transportsReturnOnUnload: true }));
    const home = game.tileAt(10, 10);
    team.zone = home;
    const carrier = (unit: FakeObject) => Object.assign(unit, {
        transportTrait: { units: [] as FakeObject[], unitFitsInside: () => true },
        warpedOutTrait: { isActive: () => false },
        moveTrait: { ...unit.moveTrait, moveState: MoveState.Idle },
    });
    const first = carrier(tank(owner, { ...at, passengers: 1 }));
    const second = carrier(tank(owner, { ...at, passengers: 1 }));
    const plane = carrier(jet(owner, { ...at, rules: { passengers: 1 } }));
    Object.assign(game.rules, { getObject: () => plane.rules });
    Object.assign(game, { areFriendly: () => true });
    const a = inf(owner, at), b = inf(owner, at);
    const join = (...members: FakeObject[]) => {
        for (const unit of members) {
            expect(team.addMember(unit)).toBe(true);
            unit.teamInitiated = true;
        }
    };
    team.stepCompleted = false;
    const run = (action = 14) => scriptActions[action]?.(team, { action, argument: 0 }, false);
    return { team, game, owner, home, first, second, plane, a, b, join, run };
}

for (const air of [false, true]) {
    test('AC-1/6 pick the first free ' + (air ? 'air' : 'ground') + ' carrier in head order', () => {
        const { join, run, first, second, plane, a, b } = convoy(air);
        join(...(air ? [plane] : []), second, first, b, a);
        run();
        expect((a.unitOrderTrait.tasks[0] as EnterTransportTask)?.target === (air ? plane : first)).toBe(true);
        if (!air) {
            first.transportTrait.units.push(a);
            a.isSpawned = false;
            run();
            expect((b.unitOrderTrait.tasks[0] as EnterTransportTask)?.target === second).toBe(true);
        }
    });
}

test('AC-2 full carrier completes immediately', () => {
    const { join, run, first, a, b, team } = convoy();
    join(first, a);
    first.transportTrait.units.push(b);
    run();
    expect(team.stepCompleted).toBe(true);
    expect(a.unitOrderTrait.tasks).toHaveLength(0);
});

test('AC-3/4 wait through radio contact, movement and refusal, then issue one Enter per call', () => {
    const { join, run, first, a, b, team, game } = convoy();
    join(first, b, a);
    Object.assign(first.dockable, { dock: {} });
    run();
    Object.assign(first.dockable, { dock: undefined });
    first.moveTrait.moveState = MoveState.Moving;
    run();
    first.moveTrait.moveState = MoveState.Idle;
    Object.assign(game, { areFriendly: () => false });
    run();
    expect(team.stepCompleted).toBe(false);
    expect(a.unitOrderTrait.tasks).toHaveLength(0);
    Object.assign(game, { areFriendly: () => true });
    run();
    const task = a.unitOrderTrait.tasks[0];
    expect(task).toBeInstanceOf(EnterTransportTask);
    expect(b.unitOrderTrait.tasks).toHaveLength(0);
    run();
    run();
    expect(a.unitOrderTrait.tasks[0]).toBe(task);
    expect(b.unitOrderTrait.tasks[0]).toBeInstanceOf(EnterTransportTask);
    expect(team.stepCompleted).toBe(false);
});

test('AC-5/7 gather a straggler without waiting and return to the saved embarkation cell', () => {
    const { team, first, join, run, owner, home } = convoy();
    const far = inf(owner, { x: centre(50), y: centre(50) });
    join(first, far);
    far.teamInitiated = false;
    run();
    expect(team.memberView(far).navCom).toBe(home);
    expect(team.stepCompleted).toBe(true);
    first.x = centre(20);
    team.stepCompleted = false;
    run(8);
    expect(first.team).toBeUndefined();
    expect(team.memberView(first).navCom).toBe(home);
    expect(first.transportReturnCell).toBeUndefined();
});

test('AC-8/9/10 scatter a blocker, retry, then wait for the deploying vehicle to leave', () => {
    const { join, run, team, game, home, owner, a } = convoy();
    const mcv = tank(owner, { ...at, rules: { deploysInto: 'GACNST' } });
    Object.assign(mcv, { tile: home, isVehicle: () => true, isInfantry: () => false });
    join(mcv);
    let blocked = true;
    Object.assign(game, { getConstructionWorker: () => ({
        canPlaceAt: () => !blocked,
        getPlacementPreview: () => [{ rx: 11, ry: 10, buildable: false }],
    }) });
    Object.assign(game.map.tileOccupation, { getGroundObjectsOnTile: () => [a] });
    run(9);
    expect(a.unitOrderTrait.tasks[0]).toBeInstanceOf(ScatterTask);
    expect(mcv.unitOrderTrait.tasks).toHaveLength(0);
    expect(team.stepCompleted).toBe(false);
    blocked = false;
    run(9);
    const task = mcv.unitOrderTrait.tasks[0];
    expect(task).toBeInstanceOf(DeployIntoTask);
    run(9);
    expect(mcv.unitOrderTrait.tasks[0]).toBe(task);
    expect(team.stepCompleted).toBe(false);
    team.liberateMember(mcv);
    run(9);
    expect(team.stepCompleted).toBe(true);
});

for (const infantry of [false, true]) {
    test('AC-11 deploy once without waiting or toggling back ' + (infantry ? 'infantry' : 'vehicle'), () => {
        const { join, run, team, owner, a, game } = convoy();
        const unit = infantry ? a : tank(owner, at);
        let deployed = false;
        Object.assign(unit.rules, { isSimpleDeployer: !infantry, deployer: infantry });
        Object.assign(game, { events: { dispatch() {} } });
        Object.assign(unit, {
            isVehicle: () => !infantry, isInfantry: () => infantry,
            deployerTrait: {
                isDeployed: () => deployed, isTransitioning: () => false, isDescending: () => false,
                canToggle: () => true, toggleDeployed: () => { deployed = !deployed; },
            },
        });
        join(unit);
        run(9);
        expect(team.stepCompleted).toBe(true);
        const task = unit.unitOrderTrait.tasks[0];
        expect(task.getMission()).toBe(Mission.Unload);
        run(9);
        expect(unit.unitOrderTrait.tasks[0]).toBe(task);
        (task as any).onTick(unit);
        expect(deployed).toBe(true);
        unit.unitOrderTrait.tasks.length = 0;
        run(9);
        expect(unit.unitOrderTrait.tasks).toHaveLength(0);
    });
}
