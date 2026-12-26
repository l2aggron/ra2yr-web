import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { Vector3 } from '@/game/math/Vector3';
import { IniFile } from '@/data/IniFile';
import { AiRules } from '@/game/rules/AiRules';
import { ObjectType } from '@/engine/type/ObjectType';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { createTeam } from '@/game/team/Team';
import { greatestThreat } from '@/game/team/greatestThreat';
import { scriptActions } from '@/game/team/scriptActions';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { centre, fakeGame, house, inf, MTNK, tank, teamType } from './teamFakes';

const gameRes = locateGameRes();
test.skipIf(!gameRes.dir)('1.6d-4 AC-16 sov06lmd patrol', async () => {
    const name = 'sov06lmd.map';
    const mapFile: any = loadMapFile(await loadHeadlessEngine(gameRes.dir!), name);
    const game: any = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'test-patrol-scan',
        timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
    });
    game.start();
    const type = game.teamData.teamTypes.find((t: any) => t.id === '099ADB7C');
    const ai = game.getPlayerByName('YuriCountry');
    const team = createTeam(game, type, ai)!;
    const waypoint = game.map.getTileAtWaypoint(21);
    const tile = (dx: number, dy: number) => game.map.tiles.getByMapCoords(waypoint.rx + dx, waypoint.ry + dy);
    for (const y of [-1, 0, 1]) {
        const tank = game.createUnitForPlayer(game.rules.getObject('LTNK', ObjectType.Vehicle), ai);
        game.spawnObject(tank, tile(10, y));
        expect(team.addMember(tank)).toBe(true);
    }
    const enemy = game.createUnitForPlayer(game.rules.getObject('E1', ObjectType.Infantry), game.getPlayerByName('Russians'));
    game.spawnObject(enemy, tile(5, 1));
    let acquired: number | undefined;
    let arrived: number | undefined;
    for (let i = 0; i < 500; i++) {
        const frame = game.currentTick;
        game.update();
        if (team.missionTarget === enemy && acquired === undefined) {
            acquired = frame;
            expect(team.members.some(member => member.unitOrderTrait?.getTasks().some(task =>
                task instanceof AttackTask && (task as any).target.obj === enemy))).toBe(true);
        }
        if (team.cursor === 0 && team.stepCompleted && team.focus === waypoint) {
            arrived = frame;
            break;
        }
    }
    console.info(type.name, 'target frame', acquired, 'waypoint 21 frame', arrived);
    expect(acquired).toBeDefined();
    expect(enemy.isDestroyed).toBe(true);
    expect(arrived!).toBeGreaterThan(acquired!);
    expect(game.rules.ai.patrolScan).toBe(Math.fround(.016));
}, 120000);

function patrol() {
    const ai = house('YuriCountry'), enemy = house('Russians');
    const waypoint = { rx: 30, ry: 10 };
    const game = fakeGame([ai, enemy], { waypoints: { 21: waypoint } });
    Object.assign(game.rules, { ai: { patrolScan: .016 } });
    game.map.isWithinBounds = t => t.rx >= 0 && t.rx < 40 && t.ry >= 0 && t.ry < 40;
    const type = teamType([MTNK(1)]);
    type.onlyTargetHouseEnemy = true;
    const team = createTeam(game, type, ai)!;
    const leader = tank(ai, { x: centre(10), y: centre(10) });
    const projectileRules = { isAntiGround: true, isAntiAir: false };
    const weapon = { range: 3, minRange: 0, projectileRules, rules: {}, warhead: { rules: { verses: new Map([[0, 1]]) } } };
    leader.primaryWeapon = weapon;
    const rules = Object.assign(leader.rules, { guardRange: 8, airRangeBonus: 0 });
    team.addMember(leader);
    leader.teamInitiated = true;
    const place = (obj: typeof leader) => {
        Object.assign(obj, { isUnit: () => true, isBuilding: () => false, tile: game.tileAt(obj.x >> 8, obj.y >> 8) });
        Object.defineProperty(obj.position, 'worldPosition', { value: new Vector3(obj.x, 0, obj.y) });
        return obj;
    };
    place(leader);
    const target = (x: number, y = 0) => place(inf(enemy, { x: centre(10 + x), y: centre(10 + y) }));
    const pick = () => greatestThreat(leader, game, 1, false)?.id;
    const run = (tick: number, first = false, argument = 21) => {
        game.currentTick = tick;
        scriptActions[16]!(team, { action: 16, argument }, first);
    };
    return { team, leader, rules, weapon, projectileRules, target, pick, run, waypoint, game };
}

test('1.6d-4 AC-1 global frame and chopped minutes', () => {
    const { team, run, target, game } = patrol();
    const obj = target(1);
    for (const tick of [0, 5, 13, 14, 15, 27, 28]) {
        team.assignMissionTarget(undefined);
        run(tick, true);
        expect(team.missionTarget === obj).toBe(tick % 14 === 0);
    }
    Object.assign(game.rules, { ai: new AiRules().readIni(new IniFile('[AI]\nPatrolScan=.012\n').getSection('AI')) });
    run(10, true);
    expect(team.missionTarget === obj).toBe(true);
});
test('1.6d-4 AC-2 mission target', () => {
    const { team, run, target } = patrol();
    const obj = target(1);
    run(14, true);
    expect(team.missionTarget === obj).toBe(true);
});
test('1.6d-4 AC-3 miss clears object focus', () => {
    const { team, run, target } = patrol();
    team.assignMissionTarget(target(9));
    run(14);
    expect(team.focus === undefined).toBe(true);
});
test('1.6d-4 AC-4 restore waypoint on next call', () => {
    const { team, run, waypoint } = patrol();
    run(15);
    expect(team.focus === waypoint).toBe(true);
});
test('1.6d-4 AC-5 ignore house enemy restriction', () => {
    const { team, run, target } = patrol();
    const obj = target(1);
    run(0, true);
    expect(team.focus === obj).toBe(true);
});
test('1.6d-4 AC-6 stop at quarter and half rings', () => {
    for (const r of [2, 4]) {
        const { target, pick, leader } = patrol();
        const far = target(r + 1), near = target(r);
        Object.assign(leader.attackTrait, { vhpThreatScore: (obj: unknown) => obj === far ? 10 : 1 });
        expect(pick()).toBe(near.id);
    }
});
test('1.6d-4 AC-7 paired rows before paired columns, first tie wins', () => {
    const { target, pick } = patrol();
    const order = [target(-2, 1), target(2, 0), target(0, -2), target(-1, 2)].reverse();
    for (const obj of order) {
        expect(pick()).toBe(obj.id);
        obj.isDestroyed = true;
    }
});
test('1.6d-4 AC-8 airborne infantry wins a tie', () => {
    const { target, pick, projectileRules } = patrol();
    projectileRules.isAntiAir = true;
    target(1);
    const air = target(4);
    air.zone = ZoneType.Air;
    expect(pick()).toBe(air.id);
});
test('1.6d-4 AC-9 AA only skips grounded aircraft', () => {
    const { target, pick, projectileRules, game } = patrol();
    Object.assign(projectileRules, { isAntiAir: true, isAntiGround: false });
    const plane = Object.assign(target(1), { type: ObjectType.Aircraft, isTerrain: () => false, isOverlay: () => false });
    game.map.tileOccupation.getGroundObjectsOnTile = () => [plane];
    expect(pick()).toBeUndefined();
});
test('1.6d-4 AC-10 GuardRange replaces weapon range', () => {
    const { target, pick, rules } = patrol();
    const obj = target(5);
    rules.guardRange = 5;
    expect(pick()).toBeUndefined();
    rules.guardRange = 6;
    expect(pick()).toBe(obj.id);
});
test('1.6d-4 AC-10 GuardRange is a radius: a corner of the last ring is out, height does not count for a flyer', () => {
    const corner = patrol();
    corner.rules.guardRange = 6;
    corner.target(5, 5);
    expect(corner.pick()).toBeUndefined();
    const flyer = patrol();
    flyer.rules.guardRange = 6;
    flyer.projectileRules.isAntiAir = true;
    const air = flyer.target(5);
    air.zone = ZoneType.Air;
    air.position.worldPosition.y += 1000;
    expect(flyer.pick()).toBe(air.id);
});
test('mission-hangs AC-1 DEST scans nine rings with 155mm and ASWLauncher', () => {
    const { pick, rules, leader, weapon, game } = patrol();
    rules.guardRange = 0;
    weapon.range = 8;
    leader.secondaryWeapon = { ...weapon, range: Infinity };
    let last = 0;
    game.map.tileOccupation.getGroundObjectsOnTile = tile => {
        last = Math.max(last, Math.abs(tile.rx - 10), Math.abs(tile.ry - 10));
        if (last > 8) throw new Error('DEST scanned a tenth ring');
        return [];
    };
    pick();
    expect(last).toBe(8);
});

test('1.6d-4 AC-11 longest weapon plus air bonus plus one, check actual reach', () => {
    const { target, pick, rules, leader, weapon, game } = patrol();
    Object.assign(rules, { guardRange: 0, airRangeBonus: 2 });
    const second = { ...weapon, range: 5 };
    leader.secondaryWeapon = second;
    leader.attackTrait.chosenWeapon = () => second;
    const visited: number[] = [];
    const objects = game.map.tileOccupation.getGroundObjectsOnTile;
    game.map.tileOccupation.getGroundObjectsOnTile = tile => {
        visited.push(tile.rx);
        return objects(tile);
    };
    const obj = target(5);
    target(4, 4);
    expect(pick()).toBe(obj.id);
    expect(Math.max(...visited)).toBe(17);
    obj.isDestroyed = true;
    expect(pick()).toBeUndefined();
});
test('1.6d-4 AC-12 cell calls only UpdateMembers', () => {
    const { team, run } = patrol();
    const calls: string[] = [];
    team.updateMembers = () => { calls.push('move'); };
    team.coordinateAttack = () => { calls.push('attack'); };
    run(0, true);
    expect(calls).toEqual(['move']);
});
test('1.6d-4 AC-13 object coordinates attack between scans', () => {
    const { team, run, target } = patrol();
    team.assignMissionTarget(target(1));
    let calls = 0;
    team.coordinateAttack = () => { calls++; };
    run(1);
    expect(calls).toBe(1);
});
test('1.6d-4 AC-14 absent waypoint still scans', () => {
    const { team, run, target } = patrol();
    team.stepCompleted = false;
    run(1, true, 99);
    expect([team.focus, team.stepCompleted]).toEqual([undefined, false]);
    const obj = target(1);
    run(14, false, 99);
    expect(team.focus === obj).toBe(true);
});
test('1.6d-4 AC-15 first enemy on deck masks ground and later enemies', () => {
    const { target, pick } = patrol();
    target(1);
    const deck = Object.assign(target(1), { onBridge: true });
    Object.assign(target(1), { onBridge: true });
    expect(pick()).toBe(deck.id);
    Object.assign(deck.rules, { legalTarget: false });
    expect(pick()).toBeUndefined();
});
