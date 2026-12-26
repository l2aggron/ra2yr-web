import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { SuperWeapon, SuperWeaponStatus } from '@/game/SuperWeapon';
import { SuperWeaponType as SW } from '@/game/type/SuperWeaponType';
import { createTeam } from '@/game/team/Team';
import { scriptActions } from '@/game/team/scriptActions';
import { MovementZone } from '@/game/type/MovementZone';
import { VhpScan } from '@/game/type/VhpScan';
import { building, centre, fakeGame, house, MTNK, tank, teamType } from './teamFakes';

function scene(action: number) {
    const ai = house('British'), enemy = house('Russians');
    ai.enemyHouse = enemy;
    const game = fakeGame([ai, enemy], { isCampaign: true });
    const team = createTeam(game, teamType([MTNK(3)], { onlyTargetHouseEnemy: true }), ai, true)!;
    const leader = tank(ai, { x: centre(1), y: centre(0) });
    leader.teamInitiated = true;
    team.members.push(leader);
    team.zone = game.tileAt(2, 0);
    team.focus = game.tileAt(33, 0);
    team.stepCompleted = false;
    const type = action === 55 ? SW.IronCurtain : SW.ChronoSphere;
    const sw = new SuperWeapon('test', { type, rechargeTime: 1 }, ai);
    sw.status = SuperWeaponStatus.Ready;
    sw.chargeTicks = 0;
    sw.rechargeTicks = 100;
    const granted = [sw];
    const powerTrait = { power: 10, drain: 10 };
    Object.assign(ai, { powerTrait, superWeaponsTrait: { getAll: () => granted } });
    const types = new Map([[1, { type: SW.ChronoWarp }]]);
    Object.assign(game.rules, { superWeaponRules: types });
    Object.assign(game.rules.general, { aiMinorSuperReadyPercent: 0.75 });
    const launches: unknown[][] = [];
    const effects = { activateSuperWeapon: (kind: SW, owner: unknown, world: unknown, from: unknown, to: unknown) => {
        launches.push([kind, owner === ai, world === game, from, to]);
        sw.resetTimer();
    }};
    Object.assign(game, { traits: { get: () => effects } });
    const run = (argument = 0) => scriptActions[action]!(team, { action, argument }, false);
    return { team, game, enemy, leader, launches, run, sw, powerTrait, granted, types };
}

test('3.3e AC-1 AC-10 use the first highest eligible member and the zone member cell', () => {
    const { team, run, launches, game, leader } = scene(55);
    const other = house('French');
    const head = tank(other, { rules: { leadershipRating: 99 } });
    const tie = tank(other);
    tie.teamInitiated = true;
    team.members.unshift(head);
    team.members.push(tie);
    team.zone = leader;
    run();
    expect(launches).toEqual([[SW.IronCurtain, true, true, game.tileAt(1, 0), undefined]]);
    expect(team.stepCompleted).toBe(true);
});

for (const selector of [0, 1, 2, 3]) {
    test(`3.3e AC-2 AC-4 building selector ${selector}`, () => {
        const { team, game, enemy, launches, run } = scene(56);
        const near = building(enemy, 4, 0), far = building(enemy, 20, 0);
        near.rules.threatPosed = 40;
        const target = [far, near, near, far][selector];
        run((selector << 16) | 13);
        expect(team.missionTarget).toBe(target);
        expect(launches).toEqual([[SW.ChronoSphere, true, true, team.zone, game.tileAt(target === near ? 4 : 20, 0)]]);
        expect(team.stepCompleted).toBe(true);
    });
}

for (const action of [56, 57]) {
    test(`3.3e AC-5 no destination for ${action} leaves the charge intact`, () => {
        const { team, sw, run, launches } = scene(action);
        run(13);
        expect(team.stepCompleted).toBe(true);
        expect(sw.canFire()).toBe(true);
        expect(launches).toHaveLength(0);
    });
}

test('3.3e AC-3 AC-4 quarry selects a vehicle past a nearer building', () => {
    const { game, leader, team, enemy, run, launches } = scene(57);
    game.map.isWithinBounds = t => t.rx >= 0 && t.rx < 16 && t.ry >= 0 && t.ry < 4;
    Object.assign(game, { areFriendly: () => false, generateRandomInt: () => 0 });
    Object.assign(leader.rules, { movementZone: MovementZone.Destroyer, vhpScan: VhpScan.None });
    leader.primaryWeapon = { projectileRules: { isAntiGround: true }, warhead: { rules: { verses: new Map([[0, 1]]) } } };
    Object.assign(leader.attackTrait, { computeThreat: () => 100, canAttackThroughDisguise: () => true });
    building(enemy, 2, 0);
    const target = tank(enemy, { x: centre(6), y: centre(0) });
    run(5);
    expect(team.missionTarget).toBe(target);
    expect(launches).toEqual([[SW.ChronoSphere, true, true, team.zone, game.tileAt(6, 0)]]);
    expect(team.stepCompleted).toBe(true);
});

for (const action of [55, 56, 57]) {
    test(`3.3e AC-6 AC-7 AC-9 stopped timer and low power on ${action}`, () => {
        const { team, run, sw, powerTrait, launches, enemy } = scene(action);
        building(enemy, 4, 0);
        const focus = team.focus;
        sw.status = SuperWeaponStatus.Paused;
        sw.chargeTicks = 25;
        run(13);
        expect(team.stepCompleted).toBe(false);
        expect(team.focus).toBe(focus);
        sw.chargeTicks = 0;
        run(13);
        expect(team.stepCompleted).toBe(false);
        sw.status = SuperWeaponStatus.Ready;
        powerTrait.power--;
        run(13);
        expect(team.stepCompleted).toBe(false);
        expect(launches).toHaveLength(0);
        expect(team.missionTarget).toBeUndefined();
        sw.status = SuperWeaponStatus.Paused;
        sw.chargeTicks = 26;
        run(13);
        expect(team.stepCompleted).toBe(true);
        expect(launches).toHaveLength(0);
    });
    test(`3.3e AC-8 ungranted weapon completes ${action}`, () => {
        const { team, run, granted } = scene(action);
        granted.length = 0;
        run();
        expect(team.stepCompleted).toBe(true);
    });
}

test('3.3e AC-8 missing warp type prevents the first click', () => {
    const { team, types, run, enemy, launches } = scene(56);
    building(enemy, 4, 0);
    types.clear();
    run(13);
    expect(team.stepCompleted).toBe(true);
    expect(launches).toHaveLength(0);
});
