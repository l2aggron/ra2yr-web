// yr-port 1.6d-2 script-attack-orders, SPEC-TEAM-99..106.
import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { MoveToDockTask } from '@/game/gameobject/task/MoveToDockTask';
import { MoveInWeaponRangeTask } from '@/game/gameobject/task/move/MoveInWeaponRangeTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { TaskRunner } from '@/game/gameobject/task/system/TaskRunner';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { cellObject } from '@/game/team/cellObject';
import { houseCellThreat } from '@/game/team/enemyStructure';
import { createTeam, forgetTeamObject } from '@/game/team/Team';
import { scriptActions } from '@/game/team/scriptActions';
import { ScriptType } from '@/game/team/TeamTypes';
import { Mission } from '@/game/type/Mission';
import { building, centre, E1, fakeGame, fakeTask, house, inf, jet, MTNK, ORCA, passiveAttack, tank, teamType } from './teamFakes';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { GarrisonBuildingTask } from '@/game/gameobject/task/GarrisonBuildingTask';
import { GarrisonTrait } from '@/game/gameobject/trait/GarrisonTrait';
import { BuildingGarrisonEvent } from '@/game/event/BuildingGarrisonEvent';

import { CaptureBuildingTask } from '@/game/gameobject/task/CaptureBuildingTask';
import { RepairBuildingTask } from '@/game/gameobject/task/RepairBuildingTask';
import { InfiltrateBuildingTask } from '@/game/gameobject/task/InfiltrateBuildingTask';
import { PlantC4Task } from '@/game/gameobject/task/PlantC4Task';
import { RepairOrder } from '@/game/order/RepairOrder';
import { CaptureOrder } from '@/game/order/CaptureOrder';

function squad(air = false, vehicle = false, count = 1) {
    const owner = house('ai');
    const enemy = house('enemy');
    const cell = { rx: 20, ry: 10 };
    const game = fakeGame([owner, enemy], { waypoints: { 7: cell } });
    const team = createTeam(game, teamType([air ? ORCA(1) : vehicle ? MTNK(1) : E1(count)]), owner)!;
    const unit = (air ? jet : vehicle ? tank : inf)(owner, { x: centre(10), y: centre(10) });
    expect(team.addMember(unit)).toBe(true);
    unit.primaryWeapon = {};
    const orders = unit.unitOrderTrait;
    orders.calls.length = 0;
    team.stepCompleted = false;
    team.missionTarget = cell;
    function run(action: number, argument: number, first = true) {
        scriptActions[action]?.(team, { action, argument }, first);
    }
    function structure(selector: number, id = 13) {
        team.missionTarget = undefined;
        run(46, (selector << 16) | id);
        return team.missionTarget;
    }
    const attacks = () => orders.tasks.filter(t => t instanceof AttackTask).map(t => (t as any).target);
    return { team, unit, orders, attacks, game, owner, enemy, cell, run, structure };
}

test('1.6d-2 AC-1 empty Focus takes the mission target', () => {
    const { team, cell } = squad();
    team.coordinateAttack();
    expect(team.focus).toBe(cell);
});
test('1.6d-2 AC-2 ground leader resolves the cell', () => {
    const { team, enemy } = squad();
    const plant = building(enemy, 20, 10);
    team.coordinateAttack();
    expect(team.focus).toBe(plant);
});
test('1.6d-2 AC-3 resolving Focus preserves the mission cell', () => {
    const { team, enemy, cell } = squad();
    building(enemy, 20, 10);
    team.coordinateAttack();
    expect(team.missionTarget).toBe(cell);
});
test('1.6d-2 AC-4 aircraft leader keeps the cell', () => {
    const { team, enemy, cell } = squad(true);
    building(enemy, 20, 10);
    team.coordinateAttack();
    expect(team.focus).toBe(cell);
});
test('1.6d-2 AC-5 landed aircraft, nearest techno on the requested level, terrain', () => {
    const { game, enemy, cell } = squad();
    const plane = jet(enemy);
    const near = inf(enemy, { x: 20 * 256 + 5, y: centre(10) });
    const far = building(enemy, 20, 10);
    const deck = Object.assign(inf(enemy), { onBridge: true });
    const tree = { id: -1, position: near.position, isTerrain: () => true, isTechno: () => false };
    const objects = [plane, far, near, deck].map(o => Object.assign(o, { isTechno: () => true, isTerrain: () => false }));
    game.map.tileOccupation.getGroundObjectsOnTile = () => [tree, ...objects];
    expect(cellObject(game, cell, false)).toBe(plane);
    objects.shift();
    expect(cellObject(game, cell, false)).toBe(near);
    expect(cellObject(game, cell, true)).toBe(deck);
    objects.length = 0;
    expect(cellObject(game, cell, false)).toBe(tree);
});
for (const tick of [4, 5]) {
    test('1.6d-2 AC-' + (tick === 4 ? 6 : 7) + ' illegal fire at tick ' + tick, () => {
        const { team, unit, game } = squad();
        unit.attackTrait.illegal = true;
        game.currentTick = tick;
        team.coordinateAttack();
        expect(team.restartLine).toBe(tick === 4);
    });
}
function illegal(armed: boolean, legal: boolean, cloaked = false, verses = 1, cooldown = 0, ammo = -1, late = false, berserk = false) {
    const { game, unit, owner } = squad();
    const obj = Object.assign(inf(owner), { isTechno: () => true, cloakableTrait: { isCloaked: () => cloaked } });
    const trait = Object.create(AttackTrait.prototype);
    Object.assign(obj.rules, { armor: 0, berserkFriendly: berserk });
    Object.assign(unit, { berserkTrait: { isActive: () => berserk } });
    unit.ammo = ammo;
    unit.primaryWeapon = { getCooldownTicks: () => cooldown };
    trait.chosenWeapon = () => armed ? {
        warhead: { rules: { verses: new Map([[0, verses]]), mindControl: late } },
        targeting: { canTargetZone: () => legal || late, canTarget: (o: unknown, _t: unknown, g: unknown, force: boolean) =>
        o === obj && g === game && force && legal } } : undefined;
    Object.assign(game, { alliances: { haveSharedIntel: () => false } });
    return trait.isFireIllegal(unit, game.createTarget(obj, game.tileAt(0, 0)), game);
}
test('1.6d-2 AC-8 no weapon gives error 6', () => expect(illegal(false, false)).toBe(false));
test('1.6d-2 AC-9 alliance does not make fire illegal', () => {
    expect(illegal(true, true)).toBe(false);
    expect(illegal(true, false)).toBe(true);
    expect(illegal(true, false, true)).toBe(false);
});
test('1.6d-2 AC-6 zero Verses gives error 5', () => {
    expect(illegal(true, true, false, 0)).toBe(true);
    expect(illegal(true, true, false, 0.01)).toBe(false);
});
for (const [cooldown, ammo] of [[1, 1], [0, 0]]) {
    test(`1.6d-2 AC-6 cooldown ${cooldown} ammo ${ammo} precedes late rejection`, () => {
        expect(illegal(true, false, false, 1, cooldown, ammo, true)).toBe(false);
        expect(illegal(true, true, false, 0, cooldown, ammo)).toBe(false);
        expect(illegal(true, false, false, 1, cooldown, ammo)).toBe(true);
    });
}
test('1.6d-2 AC-6 berserk shooter gets error 5 before the cloak check', () => {
    expect(illegal(true, true, true, 1, 0, -1, false, true)).toBe(true);
});
test('1.6d-2 AC-11 limbo Focus adds no orders', () => {
    const { team, unit, orders, enemy } = squad();
    const focus = building(enemy, 20, 10);
    team.missionTarget = focus;
    focus.isSpawned = false;
    for (let i = 0; i < 20; i++) team.coordinateAttack();
    expect(orders.tasks).toHaveLength(0);
    expect(orders.calls).toHaveLength(0);
});
function answeringTank() {
    const state = squad(false, true);
    const { team, unit, orders, attacks } = state;
    team.coordinateAttack();
    orders.tasks[0].status = TaskStatus.Running;
    unit.attackTrait.currentTarget = attacks()[0];
    unit.teamInitiated = false;
    return state;
}
test('1.6d-2 AC-16 answering tank inside stray joins and keeps the line open', () => {
    const { team, unit } = answeringTank();
    team.zone = { rx: 11, ry: 10 };
    team.coordinateAttack();
    expect(unit.teamInitiated).toBe(true);
    expect(team.stepCompleted).toBe(false);
});
test('1.6d-2 AC-15 tank outside stray keeps its approach to a live target', () => {
    const { team, game, orders, unit, cell } = answeringTank();
    team.zone = { rx: 18, ry: 10 };
    const attack = orders.tasks[0] as AttackTask;
    const move = new MoveInWeaponRangeTask(game, cell, unit, {});
    move.status = TaskStatus.Running;
    attack.children.push(move);
    team.coordinateAttack();
    expect(attack.status).toBe(TaskStatus.Running);
    expect(orders.tasks).toHaveLength(1);
});
test('1.6d-2 AC-15 stationary firing tank outside stray gets a move to the zone', () => {
    const { team, orders } = answeringTank();
    team.zone = { rx: 18, ry: 10 };
    team.coordinateAttack();
    expect(orders.tasks.at(-1) instanceof MoveTask).toBe(true);
    expect((orders.tasks.at(-1) as any).targetTile).toBe(team.zone);
});
test('1.6d-2 AC-11 stale pending attack behind a running answer is removed alone', () => {
    const { team, orders, enemy, unit, cell } = squad();
    const dead = building(enemy, 16, 10);
    const answer = unit.attackTrait.createAttackTask(team.game, inf(enemy), cell, {}, { force: false });
    answer.status = TaskStatus.Running;
    orders.tasks.push(answer, unit.attackTrait.createAttackTask(team.game, dead, cell, {}, { force: false }));
    unit.attackTrait.currentTarget = (answer as any).target;
    dead.isSpawned = false;
    team.coordinateAttack();
    expect(orders.tasks.length).toBe(1);
    expect(orders.tasks[0] === answer).toBe(true);
    expect(answer.status).toBe(TaskStatus.Running);
});
test('1.6d-2 AC-11 changing target leaves the running answer ahead of a pending attack alone', () => {
    const { team, orders, enemy, unit } = squad();
    team.coordinateAttack();
    const answer = unit.attackTrait.createAttackTask(team.game, inf(enemy), unit.tile, {}, { force: false });
    answer.status = TaskStatus.Running;
    orders.tasks.unshift(answer);
    unit.attackTrait.currentTarget = (answer as any).target;
    team.assignMissionTarget(building(enemy, 16, 10));
    expect(answer.status).toBe(TaskStatus.Running);
    expect(orders.tasks).toEqual([answer]);
});
test('1.6d-2 AC-10 Guard gets Stop and one attack', () => {
    const { team, enemy, orders, attacks } = squad();
    const plant = building(enemy, 20, 10);
    team.coordinateAttack();
    expect(orders.calls).toEqual(['clear', 'cancel']);
    expect(attacks().map(t => t.obj.id)).toEqual([plant.id]);
});
test('1.6d-2 AC-11 pending and running orders survive twenty updates', () => {
    const { team, orders, attacks, unit } = squad();
    team.coordinateAttack();
    const first = orders.tasks[0];
    for (let i = 0; i < 20; i++) {
        if (i === 10) {
            first.status = TaskStatus.Running;
            unit.attackTrait.currentTarget = attacks()[0];
        }
        team.coordinateAttack();
    }
    expect(orders.calls).toHaveLength(2);
    expect(orders.tasks).toHaveLength(1);
    expect(orders.tasks[0]).toBe(first);
});
test('1.6d-2 AC-11 an attack waiting behind a task that cannot cancel is not replaced', () => {
    const { team, orders } = squad();
    orders.tasks.push(fakeTask(TaskStatus.Running));
    team.coordinateAttack();
    const pending = orders.tasks[1];
    expect(pending).toBeInstanceOf(AttackTask);
    for (let i = 0; i < 20; i++) team.coordinateAttack();
    expect(orders.calls).toHaveLength(2);
    expect(orders.tasks[1]).toBe(pending);
});
test('1.6d-2 AC-11 uninitiated aircraft outside stray keeps its attack', () => {
    const { team, unit, orders } = squad(true);
    unit.teamInitiated = false;
    team.zone = { rx: 18, ry: 10 };
    team.coordinateAttack();
    const attack = orders.tasks[0];
    expect(attack).toBeInstanceOf(AttackTask);
    team.coordinateAttack();
    expect(orders.tasks[0] === attack).toBe(true);
});
test('1.6d-2 AC-11 changing mission target removes the pending order', () => {
    const { team, orders, enemy } = squad();
    team.coordinateAttack();
    team.assignMissionTarget(building(enemy, 16, 10));
    expect(orders.tasks).toHaveLength(0);
});
test('1.6d-2 AC-12 ordered attack keeps another target', () => {
    const { team, orders, unit, enemy } = squad();
    const other = inf(enemy);
    unit.attackTrait.currentTarget = { obj: other };
    orders.tasks.push(fakeTask(TaskStatus.Running, Mission.Attack));
    team.coordinateAttack();
    expect(orders.calls).toEqual([]);
    expect(orders.tasks).toHaveLength(1);
    expect(unit.attackTrait.currentTarget.obj).toBe(other);
});
test('1.6d-2 AC-13 replace passive guard attack', () => {
    const { team, orders, unit, enemy, attacks, cell } = squad();
    orders.tasks.push(passiveAttack());
    unit.attackTrait.currentTarget = { obj: inf(enemy) };
    team.coordinateAttack();
    expect(orders.calls).toEqual(['clear', 'cancel']);
    expect(attacks()[0].tile).toBe(cell);
});
for (const mission of [Mission.Enter, Mission.Capture, Mission.Sabotage]) {
    test('1.6d-2 AC-14 keep ' + Mission[mission], () => {
        const { team, orders } = squad();
        const task = fakeTask(TaskStatus.Running, mission);
        orders.tasks.push(task);
        team.coordinateAttack();
        expect(orders.calls).toEqual([]);
        expect(orders.tasks[0]).toBe(task);
    });
}
test('1.6d-2 AC-15 outside stray gets only the move', () => {
    const { team, unit, orders } = squad();
    team.zone = { rx: 15, ry: 10 };
    unit.teamInitiated = false;
    team.coordinateAttack();
    expect(orders.tasks).toHaveLength(1);
    expect(orders.tasks[0]).toBeInstanceOf(MoveTask);
    expect((orders.tasks[0] as any).targetTile).toBe(team.zone);
});
test('1.6d-2 AC-16 inside stray attacks immediately', () => {
    const { team, unit, attacks } = squad();
    team.zone = { rx: 11, ry: 10 };
    unit.teamInitiated = false;
    team.coordinateAttack();
    expect(unit.teamInitiated).toBe(true);
    expect(attacks()).toHaveLength(1);
});
test('1.6d-2 AC-17 force attack a bare cell', () => {
    const { team, cell, attacks, orders } = squad();
    team.coordinateAttack();
    expect(attacks()[0].tile).toBe(cell);
    expect((orders.tasks[0] as any).options.force).toBe(true);
});
test('1.6d-2 AC-18 no Focus completes', () => {
    const { team } = squad();
    team.missionTarget = undefined;
    team.coordinateAttack();
    expect(team.stepCompleted).toBe(true);
});
test('1.6d-2 AC-19 armed aircraft with empty or unlimited ammo finish', () => {
    for (const ammo of [0, -1]) {
        const { team, unit } = squad(true);
        unit.ammo = ammo;
        team.coordinateAttack();
        expect(team.stepCompleted).toBe(true);
    }
});
test('1.6d-2 AC-19 armed aircraft with ammo keeps fighting', () => {
    const { team, unit } = squad(true);
    unit.ammo = 1;
    team.coordinateAttack();
    expect(team.stepCompleted).toBe(false);
});
test('1.6d-2 AC-20 unarmed ground member keeps the line open', () => {
    const { team, unit } = squad();
    unit.primaryWeapon = undefined;
    team.coordinateAttack();
    expect(team.stepCompleted).toBe(false);
});
test('1.6d-2 AC-21 limbo keeps a Droppod team fighting', () => {
    const { team, unit } = squad();
    team.type.droppod = true;
    unit.limboData = {};
    team.coordinateAttack();
    expect(team.stepCompleted).toBe(false);
});
test('1.6d-2 AC-22 only positive capacities with depleted ammo count', () => {
    const { team, unit, owner } = squad();
    unit.rules.ammo = 2;
    unit.ammo = 0;
    expect(team.allOutOfAmmo()).toBe(true);
    const second = inf(owner);
    team.members.push(second);
    expect(team.allOutOfAmmo()).toBe(false);
    second.rules.ammo = 1;
    second.ammo = 1;
    expect(team.allOutOfAmmo()).toBe(false);
    second.ammo = -1;
    expect(team.allOutOfAmmo()).toBe(true);
    team.members.length = 0;
    expect(team.allOutOfAmmo()).toBe(true);
});
test('1.6d-2 AC-23 waypoint building', () => {
    const { team, enemy, run } = squad();
    const plant = building(enemy, 20, 10);
    run(1, 7);
    expect(team.missionTarget).toBe(plant);
});
test('1.6d-2 AC-24 empty waypoint stays a cell', () => {
    const { team, cell, run } = squad();
    team.missionTarget = undefined;
    run(1, 7);
    expect(team.missionTarget).toBe(cell);
    expect(team.stepCompleted).toBe(false);
});
test('1.6d-2 AC-25 expired waypoint building ends line', () => {
    const { team, game, enemy, run } = squad();
    const plant = building(enemy, 20, 10);
    run(1, 7);
    forgetTeamObject(game, plant);
    run(1, 7, false);
    expect(team.stepCompleted).toBe(true);
});
test('1.6d-2 AC-26 undefined waypoint completes', () => {
    const { team, run } = squad();
    run(1, 8);
    expect(team.stepCompleted).toBe(true);
});
test('1.6d-2 AC-27 nearest by Location, first tie wins', () => {
    const { structure, enemy } = squad();
    const near = building(enemy, 11, 10);
    Object.assign(near, { tile: { rx: 11, ry: 10 } });
    near.x = centre(14);
    building(enemy, 12, 10);
    building(enemy, 11, 10);
    expect(structure(2)).toBe(near);
});
test('1.6d-2 AC-27 next action 46 replaces a target destroyed during approach', () => {
    const owner = house('ai');
    const enemy = house('enemy');
    const game = fakeGame([owner, enemy]);
    const unit = tank(owner);
    unit.primaryWeapon = {};
    const team = createTeam(game, teamType([MTNK(1)]), owner)!;
    expect(team.addMember(unit)).toBe(true);
    const first = building(enemy, 20, 10);
    const next = building(enemy, 30, 10);
    const line = { action: 46, argument: (2 << 16) | 13 };
    scriptActions[46]!(team, line, true);
    const tasks = unit.unitOrderTrait.tasks;
    expect(tasks[0]).toBeInstanceOf(AttackTask);
    tasks[0].status = TaskStatus.Running;
    unit.attackTrait.currentTarget = (tasks[0] as any).target;
    expect(unit.attackTrait.currentTarget!.obj === first).toBe(true);
    const approach = tasks[0] as AttackTask;
    const move = new MoveInWeaponRangeTask(game, { rx: 20, ry: 10 }, unit, {});
    move.status = TaskStatus.Running;
    approach.children.push(move);
    first.isSpawned = false;
    unit.attackTrait.currentTarget = { tile: { rx: 20, ry: 10 } };
    enemy.objects.splice(enemy.objects.indexOf(first), 1);
    forgetTeamObject(game, first);
    scriptActions[46]!(team, line, false);
    expect(team.stepCompleted).toBe(true);
    scriptActions[46]!(team, line, true);
    expect(team.missionTarget === next).toBe(true);
    expect(approach.status).toBe(TaskStatus.Cancelling);
    expect(unit.unitOrderTrait.tasks.filter(t => t instanceof AttackTask &&
        (t.status === TaskStatus.Running || t.status === TaskStatus.NotStarted))).toHaveLength(1);
    expect((unit.unitOrderTrait.tasks.at(-1) as any).target.obj === next).toBe(true);
});
test('1.6d-2 AC-28 farthest includes height', () => {
    const { structure, enemy } = squad();
    building(enemy, 12, 10);
    const high = building(enemy, 11, 10, { z: 600 });
    expect(structure(3)).toBe(high);
});
test('1.6d-2 AC-29 least and most threat', () => {
    const { structure, enemy } = squad();
    const guarded = building(enemy, 12, 10);
    const safe = building(enemy, 30, 10);
    inf(enemy, { x: centre(13), y: centre(10), rules: { threatPosed: 40 } });
    expect(structure(0)).toBe(safe);
    expect(structure(1)).toBe(guarded);
});
test('1.6d-2 AC-30 skip non-passive allies', () => {
    const { structure, enemy, owner } = squad();
    building(owner, 11, 10);
    const hostile = building(enemy, 15, 10);
    expect(structure(2)).toBe(hostile);
});
test('1.6d-2 AC-30 alliance runs from the head to the building', () => {
    const { game, structure, owner, enemy } = squad();
    const ally = house('ally');
    game.players.push(ally);
    building(ally, 11, 10);
    const hostile = building(enemy, 15, 10);
    game.isAlliedWithObject = (a, b) => a.owner === owner && b.owner === ally;
    expect(structure(2) === hostile).toBe(true);
});
test('1.6d-2 AC-31 restrict to declared enemy', () => {
    const { structure, enemy, owner, team, game } = squad();
    const other = house('other');
    game.players.push(other);
    building(other, 11, 10);
    const plant = building(enemy, 15, 10);
    owner.enemyHouse = enemy;
    team.type.onlyTargetHouseEnemy = true;
    expect(structure(2)).toBe(plant);
    owner.enemyHouse = undefined;
    expect(structure(2)).toBeUndefined();
});
test('1.6d-2 AC-32 missing type completes', () => {
    const { structure, team } = squad();
    structure(2, 65535);
    expect(team.stepCompleted).toBe(true);
});
test('1.6d-2 AC-34 threat falls by one shift per block axis', () => {
    const { game, owner, enemy } = squad();
    inf(enemy, { x: centre(8), y: centre(8), rules: { threatPosed: 40 } });
    inf(owner, { x: centre(8), y: centre(8), rules: { threatPosed: 80 } });
    expect([ [11, 11], [12, 8], [7, 7], [16, 8] ].map(([rx, ry]) =>
        houseCellThreat(game, owner, { rx, ry }))).toEqual([40, 20, 10, 0]);
});
test('1.6d-2 AC-35 subtract foundation and clamp', () => {
    const { team, unit, enemy } = squad();
    const plant = building(enemy, 13, 10);
    Object.assign(plant, { getFoundation: () => ({ width: 2, height: 3 }) });
    team.zone = plant;
    expect(team.memberView(unit).zoneDistance).toBe(448);
    plant.x = centre(11);
    expect(team.memberView(unit).zoneDistance).toBe(0);
});

const gameRes = locateGameRes();
async function battle() {
    const { Engine } = await import('@/engine/Engine');
    const { Rules } = await import('@/game/rules/Rules');
    const { NO_TEAM_ID } = await import('@/game/gameopts/constants');
    const { AiDifficulty } = await import('@/game/gameopts/GameOpts');
    const engine = await loadHeadlessEngine(gameRes.dir!);
    const mapFile = loadMapFile(engine, 'xeb5.map');
    const countries = new Rules(Engine.rules!).getMultiplayerCountries().map((country: any) => country.name);
    const game = await createHeadlessGame({
        mapFile,
        gameOpts: {
            gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
            buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
            multiEngineer: false, noDogEngiKills: false, mapName: 'xeb5.map', mapTitle: 'xeb5.map', mapDigest: '',
            mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
            humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
            aiPlayers: [{ difficulty: AiDifficulty.Brutal, countryId: countries.indexOf('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }, undefined, undefined],
        } as any,
        gameId: 'team-attack-orders', timestamp: 1_765_670_400_000, localPlayerName: 'Human',
    });
    game.start();
    const near = (game: any, player: any, dx: number, dy: number) => {
        const starts: { x: number; y: number }[] = game.map.startingLocations;
        const start = starts[player.startLocation];
        const mx = starts.reduce((sum, s) => sum + s.x, 0) / starts.length;
        const my = starts.reduce((sum, s) => sum + s.y, 0) / starts.length;
        const tile = game.map.tiles.getByMapCoords(start.x + (mx >= start.x ? dx : -dx), start.y + (my >= start.y ? dy : -dy));
        if (!tile) {
            throw new Error(`no tile at ${dx},${dy} from start location ${player.startLocation}`);
        }
        return tile;
    };

    const owner = game.getCombatants().find((p: any) => p.isAi);
    const enemy = game.getCombatants().find((p: any) => !p.isAi);
    const plant = game.createObject(ObjectType.Building, 'NAPOWR');
    game.changeObjectOwner(plant, enemy);
    game.spawnObject(plant, near(game, owner, 14, 4));
    return { game, owner, plant, near };
}
test.skipIf(!gameRes.dir)('1.6d-2 AC-14 empty ORCA keeps its docking order', async () => {
    const { game, owner, plant, near } = await battle();
    const plane = game.createUnitForPlayer(game.rules.getObject('ORCA', ObjectType.Aircraft), owner);
    game.spawnObject(plane, near(game, owner, 10, 4));
    const team = createTeam(game, teamType([ORCA(1)]), owner)!;
    expect(team.addMember(plane)).toBe(true);
    plane.ammoTrait.ammo = 0;
    const pad = game.createObject(ObjectType.Building, 'GAAIRC');
    game.changeObjectOwner(pad, owner);
    game.spawnObject(pad, near(game, owner, 6, 4));
    const dock = new MoveToDockTask(game, pad);
    plane.unitOrderTrait.addTask(dock);
    team.missionTarget = plant;
    team.coordinateAttack();
    expect(plane.unitOrderTrait.getTasks()[0] === dock).toBe(true);
}, 30000);
test.skipIf(!gameRes.dir)('1.6d-2 AC-14 second member ORCA keeps its docking order', async () => {
    const { game, owner, plant, near } = await battle();
    const plane = game.createUnitForPlayer(game.rules.getObject('ORCA', ObjectType.Aircraft), owner);
    game.spawnObject(plane, near(game, owner, 10, 4));
    const lead = game.createUnitForPlayer(game.rules.getObject('MTNK', ObjectType.Vehicle), owner);
    game.spawnObject(lead, near(game, owner, 2, 4));
    const team = createTeam(game, teamType([MTNK(1), ORCA(1)]), owner)!;
    expect(team.addMember(lead)).toBe(true);
    team.zone = lead.tile;
    expect(team.addMember(plane)).toBe(true);
    plane.ammoTrait.ammo = 0;
    const pad = game.createObject(ObjectType.Building, 'GAAIRC');
    game.changeObjectOwner(pad, owner);
    game.spawnObject(pad, near(game, owner, 6, 4));
    const dock = new MoveToDockTask(game, pad);
    plane.unitOrderTrait.addTask(dock);
    team.missionTarget = plant;
    expect(plane.teamInitiated).toBe(false);
    for (let i = 0; i < 20; i++) team.coordinateAttack();
    expect(plane.teamInitiated).toBe(false);
    expect(plane.unitOrderTrait.getTasks().filter((t: unknown) => t instanceof AttackTask).length).toBeLessThanOrEqual(1);
    expect(plane.unitOrderTrait.getTasks()[0] === dock).toBe(true);
}, 30000);
test.skipIf(!gameRes.dir)('1.6d-2 AC-33 (real units) three tanks damage the selected plant within 300 ticks', async () => {
    const { game, owner, plant, near } = await battle();
    const script = new ScriptType('TEST-ATTACK');
    const [id] = [...game.rules.buildingTypes].find(([, name]) => name === 'NAPOWR');
    script.lines = [{ action: 46, argument: id }];
    const team = createTeam(game, teamType([MTNK(3)], { script }), owner)!;
    for (const dy of [3, 4, 5]) {
        const tank = game.createUnitForPlayer(game.rules.getObject('MTNK', ObjectType.Vehicle), owner);
        game.spawnObject(tank, near(game, owner, 10, dy));
        expect(team.addMember(tank)).toBe(true);
    }
    const hp = plant.healthTrait.getHitPoints();
    team.update();
    team.update();
    expect(team.missionTarget === plant).toBe(true);
    for (let i = 0; i < 300 && plant.healthTrait.getHitPoints() === hp; i++) game.update();
    expect(plant.healthTrait.getHitPoints()).toBeLessThan(hp);
}, 30000);

function entrySquad(own = true) {
    const s = squad();
    const b = building(own ? s.owner : s.enemy, 20, 10);
    Object.assign(s.enemy, { isNeutral: true });
    Object.assign(s.game, { areFriendly: s.game.isAlliedWithObject });
    Object.assign(s.unit.rules, { occupier: true });
    Object.assign(b.rules, { canBeOccupied: true });
    const garrison = new GarrisonTrait(b as any, 0.25, 1, {} as any);
    const health = { health: 100 };
    Object.assign(b, { buildStatus: BuildStatus.Ready, healthTrait: health, garrisonTrait: garrison });
    s.team.missionTarget = b;
    return { ...s, b, garrison, health };
}

for (const mission of [Mission.Enter, Mission.Capture, Mission.Sabotage]) {
    for (const occupier of [false, true]) {
        test('entry AC-14 keep ' + Mission[mission] + ', occupier=' + occupier, () => {
            const { team, orders, unit } = entrySquad();
            Object.assign(unit.rules, { occupier });
            const task = fakeTask(TaskStatus.Running, mission);
            orders.tasks.push(task);
            team.coordinateAttack();
            expect(orders.calls).toEqual([]);
            expect(orders.tasks[0]).toBe(task);
            task.status = TaskStatus.Finished;
            team.coordinateAttack();
            expect(orders.tasks.some(t => t instanceof GarrisonBuildingTask)).toBe(occupier);
        });
    }
}

for (const restart of [false, true]) {
    test('entry SPEC-TEAM-94 change target while walking, restart=' + restart, () => {
        const { team, orders, enemy, attacks } = entrySquad();
        team.coordinateAttack();
        const entry = orders.tasks[0];
        entry.status = TaskStatus.Running;
        if (restart) {
            team.restartLine = true;
            team['step']();
            expect(team.missionTarget).toBeUndefined();
        }
        const next = building(enemy, 24, 10);
        team.assignMissionTarget(next);
        expect(entry.status).not.toBe(TaskStatus.Running);
        team.coordinateAttack();
        expect(attacks()[0]?.obj === next).toBe(true);
    });
}

for (const own of [true, false]) {
    test('entry AC-1,2,7 one order until limbo, own=' + own, () => {
        const { team, orders, unit, b } = entrySquad(own);
        let deployed = true;
        Object.assign(unit, { deployerTrait: { isDeployed: () => deployed, setDeployed: (v: boolean) => deployed = v } });
        if (own) unit.primaryWeapon = undefined;
        team.coordinateAttack();
        const task = orders.tasks[0];
        expect(task).toBeInstanceOf(GarrisonBuildingTask);
        expect((task as GarrisonBuildingTask).target === b).toBe(true);
        expect(deployed).toBe(false);
        for (let i = 0; i < 20; i++) {
            if (i === 10) task.status = TaskStatus.Running;
            team.coordinateAttack();
        }
        expect(orders.tasks.length).toBe(1);
        expect(orders.tasks[0] === task).toBe(true);
        expect(team.stepCompleted).toBe(false);
        unit.limboData = {};
        team.coordinateAttack();
        expect(team.stepCompleted).toBe(true);
    });

    test('entry AC-4,5 reconsider after the last place fills, own=' + own, () => {
        const { team, orders, garrison, attacks, unit } = entrySquad(own);
        team.coordinateAttack();
        expect(orders.tasks.shift()).toBeInstanceOf(GarrisonBuildingTask);
        garrison.units.push(unit as any);
        team.coordinateAttack();
        expect(attacks().length).toBe(own ? 0 : 1);
        expect(orders.tasks.length).toBe(own ? 0 : 1);
        if (!own) expect((orders.tasks[0] as any).options.force).toBe(false);
    });

    test('entry AC-8 capture credit and event, own=' + own, () => {
        const { game, owner, unit, b, garrison } = entrySquad(own);
        Object.assign(owner, { isNeutral: own, isAi: own, buildingsCaptured: 0 });
        const events: BuildingGarrisonEvent[] = [];
        let changes = 0;
        Object.assign(game, {
            limboObject() {},
            getUnitSelection: () => ({ getOrCreateSelectionModel: () => ({ getControlGroupNumber: () => 0 }) }),
            changeObjectOwner(target: typeof b, house: typeof owner) { changes++; target.owner = house; },
            events: { dispatch: (event: BuildingGarrisonEvent) => events.push(event) },
        });
        garrison.updateOccupantWeapons = () => {};
        new GarrisonBuildingTask(game, b).onEnter(unit);
        expect(garrison.units.length).toBe(1);
        expect(b.owner === owner).toBe(true);
        expect((owner as any).buildingsCaptured).toBe(own ? 0 : 1);
        expect(changes).toBe(own ? 0 : 1);
        expect(events.length).toBe(changes);
        if (!own) {
            expect(events[0]).toBeInstanceOf(BuildingGarrisonEvent);
            expect(events[0].target === b).toBe(true);
        }
    });
}

test('entry AC-3 drop an attack on a new ally and stay idle even without a weapon', () => {
    const { team, unit, game, orders, b } = entrySquad(false);
    Object.assign(unit.rules, { occupier: false });
    team.coordinateAttack();
    unit.attackTrait.currentTarget = { obj: b };
    game.isAlliedWithObject = () => true;
    team.coordinateAttack();
    expect(orders.tasks.length).toBe(0);
    expect(unit.attackTrait.currentTarget).toBeUndefined();
    unit.primaryWeapon = undefined;
    const count = orders.calls.length;
    team.coordinateAttack();
    expect(orders.tasks.length).toBe(0);
    expect(orders.calls.length).toBe(count);
});

test('entry AC-6 red health and human control each block entry', () => {
    const { team, health, owner, orders, game } = entrySquad();
    health.health = 25;
    team.coordinateAttack();
    expect(orders.tasks.length).toBe(0);
    health.health = 26;
    game.isCampaign = true;
    owner.isInPlayerControl = true;
    team.coordinateAttack();
    expect((orders.tasks[0] as any)?.options.force).toBe(true);
    owner.isInPlayerControl = false;
    team.coordinateAttack();
    expect(orders.tasks[0]).toBeInstanceOf(GarrisonBuildingTask);
});

for (const berserk of [true, false]) {
    test('entry AC-3 allied exception without force, berserk=' + berserk, () => {
        const { team, unit, b, orders } = entrySquad();
        Object.assign(unit.rules, { occupier: false });
        if (berserk) Object.assign(unit, { berserkTrait: { isActive: () => true } });
        else {
            Object.assign(b.rules, { overpowerable: true });
            unit.secondaryWeapon = { warhead: { rules: { electricAssault: true } } };
        }
        team.coordinateAttack();
        expect((orders.tasks[0] as any).options.force).toBe(false);
    });
}

test.skipIf(!gameRes.dir)('entry AC-3 real weapons accept only the exceptional allied targets', async () => {
    const { game, owner, near } = await battle();
    try {
        const coil = game.createObject(ObjectType.Building, 'TESLA');
        const ally = game.getCombatants().find((p: any) => !p.isAi);
        game.alliances.makeAlly(owner, ally);
        game.alliances.makeAlly(ally, owner);
        game.changeObjectOwner(coil, ally);
        game.spawnObject(coil, near(game, owner, 9, 5));
        const unit = game.createUnitForPlayer(game.rules.getObject('SHK', ObjectType.Infantry), owner);
        game.spawnObject(unit, near(game, owner, 5, 5));
        const target = game.createTarget(coil, coil.tile);
        const select = () => unit.attackTrait.selectWeaponVersus(unit, target, game, false, false, true);
        expect(select()).toBeUndefined();
        Object.assign(unit, { team: { focus: coil } });
        expect(select()?.rules.name).toBe('AssaultBolt');
        const gi = game.createUnitForPlayer(game.rules.getObject('E1', ObjectType.Infantry), owner);
        game.spawnObject(gi, near(game, owner, 6, 5));
        Object.assign(gi, { team: { focus: coil }, berserkTrait: { isActive: () => true } });
        expect(gi.attackTrait.selectWeaponVersus(gi, target, game, false, false, true)?.rules.name).toBe('M60');
        expect(unit.attackTrait.selectWeaponVersus(unit, target, game, false, true, true)).toBeUndefined();
        expect(gi.attackTrait.selectWeaponVersus(gi, target, game, false, true, true)).toBeUndefined();
        unit.team = gi.team = undefined;
    } finally {
        game.dispose();
    }
});

test('entry AC-3 stop a passive shot at the allied building', () => {
    const { team, orders, unit, b } = entrySquad();
    unit.rules.occupier = false;
    orders.tasks.push(passiveAttack());
    unit.attackTrait.currentTarget = { obj: b };
    team.coordinateAttack();
    expect(orders.calls).toEqual(['clear', 'cancel']);
    expect(unit.attackTrait.currentTarget).toBeUndefined();
});

test('entry AC-5 after loss of ownership a finished entry yields to attack', () => {
    const { team, orders, b, enemy, attacks } = entrySquad();
    team.coordinateAttack();
    expect(orders.tasks[0]).toBeInstanceOf(GarrisonBuildingTask);
    orders.tasks[0].status = TaskStatus.Finished;
    Object.assign(enemy, { isNeutral: false });
    b.owner = enemy;
    team.coordinateAttack();
    expect(attacks()[0]?.obj === b).toBe(true);
});

function specialist(role: string, side = 'enemy', count = 1) {
    const s = squad(false, false, count);
    const { game, team, owner, enemy, unit } = s;
    const b = building(side === 'own' ? owner : enemy, 20, 10);
    Object.assign(enemy, { isNeutral: side === 'neutral', isCombatant: () => side !== 'neutral' });
    Object.assign(owner, { buildingsCaptured: 0, isCombatant: () => true });
    if (side === 'ally') game.isAlliedWithObject = () => true;
    const events: unknown[] = [];
    Object.assign(game, {
        areFriendly: game.isAlliedWithObject,
        gameOpts: { multiEngineer: false },
        unspawnObject: (u: any) => u.isSpawned = false,
        events: { dispatch: (e: unknown) => events.push(e) },
        traits: { get: () => ({ addEventForPlayer() {} }) },
    });
    Object.assign(unit.rules, { [role]: true });
    Object.assign(unit, { c4: role === 'veteran', isInfantry: () => true });
    if (role === 'engineer' || role === 'agent') unit.primaryWeapon = undefined;
    Object.assign(b.rules, { capturable: true, spyable: true, repairable: true });
    Object.assign(b, { healthTrait: { health: 70 }, c4ChargeTrait: {}, buildStatus: BuildStatus.Ready });
    team.missionTarget = b;
    return { ...s, b, events };
}

for (const [role, side, Task] of [
    ['engineer', 'enemy', CaptureBuildingTask], ['engineer', 'neutral', CaptureBuildingTask],
    ['engineer', 'own', RepairBuildingTask], ['engineer', 'ally', RepairBuildingTask],
    ['agent', 'enemy', InfiltrateBuildingTask], ['c4', 'enemy', PlantC4Task],
    ['veteran', 'enemy', PlantC4Task],
] as const) {
    test('specialist AC-1,2,6,8,11,12 ' + role + ' ' + side, () => {
        const { team, orders, b, enemy } = specialist(role, side);
        team.coordinateAttack();
        const task = orders.tasks[0];
        expect(task).toBeInstanceOf(Task);
        expect((task as any).target === b).toBe(true);
        task.status = TaskStatus.Running;
        for (let i = 0; i < 20; i++) team.coordinateAttack();
        expect(orders.tasks.length).toBe(1);
        expect(orders.tasks[0] === task).toBe(true);
        team.assignMissionTarget(building(enemy, 24, 10));
        expect(task.status).not.toBe(TaskStatus.Running);
    });
}
for (const side of ['own', 'ally']) {
    for (const role of ['agent', 'c4']) {
        test('specialist AC-7,9 ' + role + ' ' + side, () => {
            const { team, orders } = specialist(role, side);
            team.coordinateAttack();
            expect(orders.tasks.length).toBe(0);
        });
    }
}
for (const side of ['ally', 'enemy']) {
    test('specialist AC-5 hut ' + side, () => {
        const { team, orders, b } = specialist('engineer', side);
        Object.assign(b, { cabHutTrait: {} });
        team.coordinateAttack();
        expect(orders.tasks[0]).toBeInstanceOf(RepairBuildingTask);
    });
}
test('specialist AC-10 C4 before guest', () => {
    const { team, orders, unit, b } = entrySquad(false);
    Object.assign(unit.rules, { c4: true });
    Object.assign(b, { c4ChargeTrait: {} });
    team.coordinateAttack();
    expect(orders.tasks[0]).toBeInstanceOf(PlantC4Task);
});
test('specialist AC-14 bomber remains able after planting', () => {
    const { team, game, unit, orders, b } = specialist('c4');
    Object.assign(game.rules, { combatDamage: { c4Delay: 0.03 } });
    let delay = 0;
    Object.assign(b, { c4ChargeTrait: { setCharge: (ticks: number) => delay = ticks } });
    team.coordinateAttack();
    const task = orders.tasks[0] as PlantC4Task;
    expect(task).toBeInstanceOf(PlantC4Task);
    expect(task.onEnter(unit)).toBe(false);
    expect(delay).toBe(27);
    task.status = TaskStatus.Finished;
    team.coordinateAttack();
    expect(team.stepCompleted).toBe(false);
});
test('specialist AC-15 human engineer', () => {
    const { team, owner, orders } = specialist('engineer');
    owner.isAi = false;
    team.coordinateAttack();
    expect(orders.tasks.some(t => t instanceof CaptureBuildingTask)).toBe(false);
});
test('specialist AC-16 intact bridge consumes a scripted engineer only', () => {
    const { game, unit, b } = specialist('engineer');
    Object.assign(b, { cabHutTrait: { canRepairBridge: () => false, findClosestBridgeBounds: () => ({}), repairBridge() {} } });
    unit.owner!.isAi = false;
    expect(new RepairOrder(game).set(unit, { obj: b }).isAllowed()).toBe(false);
    unit.owner!.isAi = true;
    const task = new RepairBuildingTask(game, b);
    expect(task.isAllowed(unit)).toBe(true);
    task.onEnter(unit);
    expect(unit.isSpawned).toBe(false);
});
test('specialist AC-13,17 failed capture consumes the last engineer without a capture event', () => {
    const { game, team, unit, b, enemy, orders, events } = specialist('engineer');
    Object.assign(b.rules, { capturable: false });
    unit.owner!.isAi = false;
    expect(new CaptureOrder(game).set(unit, { obj: b }).isValid()).toBe(false);
    unit.owner!.isAi = true;
    team.coordinateAttack();
    const task = orders.tasks[0] as CaptureBuildingTask;
    expect(task).toBeInstanceOf(CaptureBuildingTask);
    expect(task.isAllowed(unit)).toBe(true);
    task.onEnter(unit);
    expect(unit.isSpawned).toBe(false);
    expect(b.owner === enemy).toBe(true);
    expect((unit.owner as any).buildingsCaptured).toBe(0);
    expect(events).toEqual([]);
    team.coordinateAttack();
    expect(team.stepCompleted).toBe(true);
});
test('specialist DefuseKit cannot restart a repair every eight ticks', () => {
    const { team, unit, game } = specialist('engineer', 'own');
    team.type.script = new ScriptType('REPAIR');
    team.type.script.lines = [{ action: 1, argument: 7 }];
    team.cursor = 0;
    Object.assign(team.missionTarget, { healthTrait: { health: 100, maxHealth: 100 } });
    unit.primaryWeapon = {};
    unit.attackTrait.illegal = true;
    game.currentTick = 4;
    team.coordinateAttack();
    expect(team.restartLine).toBe(false);
});

for (const count of [1, 2]) {
    test('specialist line 46 moves on after capture by ' + (count === 1 ? 'an ally' : 'the first engineer'), () => {
        const { team, unit, game, owner, enemy, b } = specialist('engineer', 'enemy', count);
        const remaining = count === 1 ? unit : inf(owner, { x: centre(10), y: centre(10) });
        if (count === 2) {
            Object.assign(remaining.rules, { engineer: true });
            expect(team.addMember(remaining)).toBe(true);
        }
        for (const member of [unit, remaining]) {
            member.primaryWeapon = {};
            member.attackTrait.illegal = true;
        }
        const next = building(enemy, 30, 10);
        team.type.script = new ScriptType('CAPTURE');
        team.type.script.lines = [{ action: 46, argument: (2 << 16) | 13 }];
        team.stepCompleted = true;
        game.currentTick = 4;
        const step = () => (team as any).step();
        step();
        expect(team.focus === b).toBe(true);
        expect(team.restartLine).toBe(false);
        expect(remaining.unitOrderTrait.tasks[0]).toBeInstanceOf(CaptureBuildingTask);
        const ally = house('ally');
        game.isAlliedWithObject = (a, target) => a.owner === target.owner || target.owner === ally;
        b.owner = count === 1 ? ally : owner;
        if (count === 2) {
            unit.isSpawned = false;
            team.liberateMember(unit);
        }
        game.currentTick = 12;
        step();
        game.currentTick++;
        step();
        expect(team.focus === next).toBe(true);
        expect(remaining.unitOrderTrait.tasks.some(task => task instanceof CaptureBuildingTask && task.target === next)).toBe(true);
    });
}

test('specialist cancel before the retry wait starts ends entry on the next tick', () => {
    const { game, unit, b, team } = specialist('engineer');
    team.focus = b;
    Object.assign(game.map, { mapBounds: { isWithinBounds: () => true } });
    Object.assign(unit.moveTrait, { isDisabled: () => false });
    Object.assign(game.map.tileOccupation, { isTileOccupiedBy: () => false });
    Object.assign(game.rules, { missionControl: () => ({ rate: 0.015 }) });
    const task = new CaptureBuildingTask(game, b);
    const runner = new TaskRunner();
    runner.startTask(task, unit);
    runner.tickTask(task, unit);
    task.children.length = 0; // The approach finished outside the foundation.
    runner.tickTask(task, unit);
    expect(task.children[0]).toBeInstanceOf(WaitTicksTask);
    expect(task.children[0].status).toBe(TaskStatus.NotStarted);
    task.cancel();
    expect(runner.tickTask(task, unit)).toBe(true);
    expect(task.status).toBe(TaskStatus.Cancelled);
});
