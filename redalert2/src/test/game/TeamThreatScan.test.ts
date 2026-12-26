import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { TerrainType } from '@/engine/type/TerrainType';
import { ObjectType } from '@/engine/type/ObjectType';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { queueAllToHunt } from '@/game/gameobject/task/StandingMissionTask';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { movementRegion } from '@/game/map/movementRegion';
import { FactoryType } from '@/game/rules/TechnoRules';
import { createTeam, forgetTeamObject } from '@/game/team/Team';
import { greatestThreat, quarryThreatFlags } from '@/game/team/greatestThreat';
import { scriptActions } from '@/game/team/scriptActions';
import { LandType } from '@/game/type/LandType';
import { Mission } from '@/game/type/Mission';
import { MovementZone } from '@/game/type/MovementZone';
import { VhpScan } from '@/game/type/VhpScan';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { building, centre, entry, fakeGame, fakeTask, house, inf, jet, MTNK, tank, teamType } from './teamFakes';

function scene(kind = tank, passive = false) {
    const ai = house('YuriCountry'), enemy = house('British', { isNeutral: passive });
    const game = fakeGame([ai, enemy], { isCampaign: true });
    game.map.isWithinBounds = t => t.rx >= 0 && t.rx < 80 && t.ry >= 0 && t.ry < 4;
    const leader = kind(ai, { x: centre(0), y: centre(0) });
    const projectileRules = { isAntiGround: true, isAntiAir: false };
    const verses = new Map([[0, 1]]);
    leader.primaryWeapon = { projectileRules, warhead: { rules: { verses } } };
    Object.assign(leader.rules, { movementZone: MovementZone.Destroyer, vhpScan: VhpScan.None });
    let rolls = 0;
    Object.assign(game, { areFriendly: () => false, generateRandomInt: () => { rolls++; return 0; } });
    Object.assign(game.rules.general, { disabledDisguiseDetectionPercent: [100] });
    Object.assign(ai, { difficultyIndex: 0 });
    Object.assign(leader.attackTrait, {
        detectsFakeBlink: (AttackTrait.prototype as any).detectsFakeBlink,
        canAttackThroughDisguise: AttackTrait.prototype.canAttackThroughDisguise,
        computeThreat: (_c: unknown, _s: unknown, _w: unknown, d: number, _g: unknown, coords: boolean) =>
            100000 - 10 * (coords ? d : Math.trunc(d / 256)),
        vhpThreatScore: AttackTrait.prototype.vhpThreatScore,
    });
    const pick = (q = 1, onlyEnemy = false) => greatestThreat(leader, game, quarryThreatFlags(q), onlyEnemy)?.id;
    const plant = (x = 1) => building(enemy, x, 0);
    return { game, leader, ai, enemy, pick, plant, projectileRules, verses, rolls: () => rolls };
}

test('3.2b AC-8 greatestThreat switches from the near target to the distant house enemy', () => {
    const { ai, enemy, game, pick } = scene();
    const other = house('French');
    game.getAllPlayers = () => [ai, enemy, other];
    const near = tank(other, { x: centre(1), y: centre(0) });
    const far = tank(enemy, { x: centre(20), y: centre(0) });
    ai.enemyHouse = enemy;
    expect(pick()).toBe(near.id);
    Object.assign(ai, { allToHunt: true });
    expect(pick()).toBe(far.id);
});

test('3.2b AC-8 unarmed engineer prefers the distant enemy building under the flag', () => {
    const { ai, enemy, game, leader } = scene(inf);
    const other = house('French');
    game.getAllPlayers = () => [ai, enemy, other];
    Object.assign(leader.rules, { engineer: true });
    leader.primaryWeapon = undefined;
    const near = building(other, 1, 0);
    const far = building(enemy, 20, 0);
    for (const plant of [near, far]) Object.assign(plant.rules, { capturable: true });
    ai.enemyHouse = enemy;
    const pick = () => greatestThreat(leader, game, 0, false, true)?.id;
    expect(pick()).toBe(near.id);
    Object.assign(ai, { allToHunt: true });
    expect(pick()).toBe(far.id);
});

test('3.2b AC-2 Hunt follows the real team release and idle order', () => {
    const { game, leader, team } = squad();
    leader.unitOrderTrait.calls.length = 0;
    leader.unitOrderTrait.addTask(fakeTask(TaskStatus.NotStarted, Mission.Attack));
    queueAllToHunt(leader as any, game);
    expect(team.members).not.toContain(leader);
    expect(leader.team).toBeUndefined();
    expect(leader.unitOrderTrait.calls).toEqual(['clear', 'cancel', 'clear', 'cancel']);
    expect(leader.unitOrderTrait.getTasks()[0]).toBeInstanceOf(HuntTask);
});

test('1.6d-3 AC-1 quarry flags', () => {
    expect(Array.from({ length: 13 }, (_, q) => quarryThreatFlags(q)))
        .toEqual([0, 0, 32, 64, 8, 16, 4096, 8192, 0, 2048, 32768, 65536, 0]);
});
test('1.6d-3 AC-2 AG sees all ground types', () => {
    const { enemy, pick, plant } = scene();
    const plane = jet(enemy);
    plane.zone = ZoneType.Air;
    expect(pick()).toBeUndefined();
    plane.zone = ZoneType.Ground;
    for (const obj of [plane, inf(enemy), tank(enemy), plant()]) {
        expect(pick()).toBe(obj.id);
        obj.isDestroyed = true;
    }
});
test('1.6d-3 AC-3 aircraft leader has no default flags', () => {
    const { pick, plant } = scene(jet);
    plant();
    expect(pick()).toBeUndefined();
});
test('1.6d-3 AC-4 AI C4 adds buildings to quarry 4', () => {
    const { leader, pick, plant } = scene(inf);
    Object.assign(leader.rules, { c4: true });
    const b = plant();
    expect(pick(4)).toBe(b.id);
});
test('1.6d-3 AC-5 powerless threat rating does not hide a plant', () => {
    const { pick, plant } = scene();
    const b = plant();
    Object.assign(b.rules, { power: 150, threatPosed: 0 });
    expect(pick(9)).toBe(b.id);
});
test('1.6d-3 AC-6 non-positive power', () => {
    const { pick, plant } = scene();
    for (const power of [0, -5]) Object.assign(plant().rules, { power });
    expect(pick(9)).toBeUndefined();
});
test('1.6d-3 AC-7 larger plant wins', () => {
    const { pick, plant } = scene();
    Object.assign(plant().rules, { power: 100 });
    const b = plant();
    Object.assign(b.rules, { power: 150 });
    expect(pick(9)).toBe(b.id);
});
test('1.6d-3 AC-8 Factory required', () => {
    const { pick, plant } = scene();
    Object.assign(plant().rules, { factory: FactoryType.None });
    expect(pick(6)).toBeUndefined();
});
test('1.6d-3 AC-9 unarmed defense', () => {
    const { pick, plant } = scene();
    Object.assign(plant().rules, { isBaseDefense: true, canBeOccupied: false });
    expect(pick(7)).toBeUndefined();
});
test('1.6d-3 AC-10 garrison requires an occupant', () => {
    const { pick, plant } = scene();
    const b = plant();
    Object.assign(b.rules, { canBeOccupied: true });
    b.primaryWeapon = {};
    const units: object[] = [];
    Object.assign(b, { garrisonTrait: { units } });
    expect(pick(7)).toBeUndefined();
    units.push({});
    expect(pick(7)).toBe(b.id);
});
test('1.6d-3 AC-11 infantry only', () => {
    const { pick, plant, enemy } = scene();
    tank(enemy);
    plant();
    expect(pick(4)).toBeUndefined();
});
test('1.6d-3 AC-12 vehicles exclude infantry', () => {
    const { pick, enemy } = scene();
    inf(enemy);
    expect(pick(5)).toBeUndefined();
});
test('1.6d-3 AC-13 passive campaign building', () => {
    const { pick, plant } = scene(tank, true);
    const b = plant();
    expect(pick()).toBe(b.id);
});
test('1.6d-3 AC-14 passive outside campaign', () => {
    const { game, pick, plant } = scene(tank, true);
    game.isCampaign = false;
    plant();
    expect(pick()).toBeUndefined();
});
test('1.6d-3 AC-15 insignificant building of active house', () => {
    const { pick, plant } = scene();
    const b = plant();
    Object.assign(b.rules, { insignificant: true });
    expect(pick()).toBe(b.id);
});
test('1.6d-3 AC-16 insignificant vehicle', () => {
    const { pick, enemy } = scene();
    const obj = tank(enemy);
    Object.assign(obj.rules, { insignificant: true });
    expect(pick()).toBeUndefined();
    Object.assign(obj, { mindControllableTrait: { isActive: () => true } });
    expect(pick()).toBe(obj.id);
    Object.assign(obj, { mindControllableTrait: { isActive: () => false, isPermanent: () => true } });
    expect(pick()).toBe(obj.id);
});
test('1.6d-3 AC-17 directed alliance', () => {
    const { game, pick, ai, plant } = scene();
    plant();
    game.isAlliedWithObject = a => a.owner === ai;
    expect(pick()).toBeUndefined();
});
test('1.6d-3 AC-18 only declared enemy', () => {
    const { ai, enemy, pick, plant } = scene();
    const b = plant();
    expect(pick(1, true)).toBeUndefined();
    ai.enemyHouse = house('other');
    expect(pick(1, true)).toBeUndefined();
    ai.enemyHouse = enemy;
    expect(pick(1, true)).toBe(b.id);
});
test('1.6d-3 AC-19 Verses cutoff', () => {
    const { pick, plant, verses } = scene();
    const b = plant();
    verses.set(0, .01);
    expect(pick()).toBeUndefined();
    verses.set(0, .02);
    expect(pick()).toBe(b.id);
});
test('1.6d-3 AC-20 NoThreat on Harmless and Selling', () => {
    const { pick, plant, enemy, game } = scene();
    tank(enemy).unitOrderTrait.tasks.push(fakeTask(TaskStatus.NotStarted, Mission.Harmless));
    Object.assign(plant(), { buildStatus: BuildStatus.BuildDown });
    expect(game.rules.missionControl(Mission.Guard).noThreat).toBe(false);
    expect(pick()).toBeUndefined();
});
test('1.6d-3 AC-21 airborne jumpjet', () => {
    const { pick, enemy, projectileRules } = scene();
    projectileRules.isAntiAir = true;
    inf(enemy).zone = ZoneType.Air;
    expect(pick()).toBeUndefined();
});
test('1.6d-3 AC-22 aircraft uses cells and competes with ground', () => {
    const { pick, enemy, projectileRules } = scene();
    projectileRules.isAntiAir = true;
    const plane = jet(enemy, { x: centre(50), y: centre(0) });
    plane.zone = ZoneType.Air;
    const target = tank(enemy, { x: centre(2), y: centre(0) });
    expect(pick()).toBe(plane.id);
    target.x = centre(0);
    expect(pick()).toBe(target.id);
});
test('1.6d-3 AC-23 lower id wins a tie', () => {
    const { pick, enemy, plant } = scene();
    const first = plant();
    plant();
    enemy.objects.reverse();
    expect(pick()).toBe(first.id);
});
test('1.6d-3 AC-24 negative scores tie at one', () => {
    const { pick, plant } = scene();
    const first = plant(70);
    plant(45);
    expect(pick()).toBe(first.id);
});
test('1.6d-3 score zero drops out before the floor', () => {
    const { plant, leader, pick } = scene();
    plant();
    leader.attackTrait.vhpThreatScore = () => 0;
    expect(pick()).toBeUndefined();
});
test('1.6d-3 quarry 10 requires capacity', () => {
    const { plant, pick } = scene();
    const b = plant();
    Object.assign(b.rules, { maxNumberOccupants: 0 });
    expect(pick(10)).toBeUndefined();
    Object.assign(b.rules, { maxNumberOccupants: 3 });
    expect(pick(10)).toBe(b.id);
});
test('1.6d-3 quarry 11 requires NeedsEngineer', () => {
    const { plant, pick } = scene();
    const b = plant();
    expect(pick(11)).toBeUndefined();
    Object.assign(b.rules, { needsEngineer: true });
    expect(pick(11)).toBe(b.id);
});
function disguised(blinking: boolean) {
    const s = scene();
    const obj = tank(s.enemy);
    Object.assign(obj, { disguiseTrait: { isDisguised: () => true, hasTerrainDisguise: () => true, isFakeBlinking: () => blinking } });
    return { ...s, obj };
}
test('1.6d-3 idle undisguised Mirage needs no roll', () => {
    const { pick, rolls, obj } = disguised(true);
    Object.assign(obj, { moveTrait: { isIdle: () => true }, disguiseTrait: {
        isDisguised: () => false, hasTerrainDisguise: () => false, isFakeBlinking: () => true,
    } });
    expect(pick()).toBe(obj.id);
    expect(rolls()).toBe(0);
});
test('1.6d-3 aircraft outside play is refused before the blink', () => {
    const { pick, rolls, enemy, projectileRules } = scene();
    projectileRules.isAntiAir = true;
    const plane = jet(enemy);
    Object.assign(plane, { zone: ZoneType.Air, inPlayfield: false, disguiseTrait: {
        isDisguised: () => true, hasTerrainDisguise: () => true, isFakeBlinking: () => true,
    } });
    expect([pick(), rolls()]).toEqual([undefined, 0]);
    Object.assign(plane, { inPlayfield: true });
    expect([pick(), rolls()]).toEqual([plane.id, 1]);
});
test('1.6d-3 enemy NAWALL is absent from the target list', () => {
    const { pick, enemy, plant } = scene();
    Object.assign(plant().rules, { name: 'NAWALL', wall: true });
    const target = tank(enemy, { x: centre(3), y: centre(0) });
    expect(pick()).toBe(target.id);
});
test('1.6d-3 flying leader refuses a target on the other bridge level', () => {
    const { game, leader, pick, enemy } = scene();
    Object.assign(game.map.tileOccupation, { getBridgeOnTile: () => ({ tileElevation: 4 }) });
    Object.assign(leader, { zone: ZoneType.Air, tile: game.tileAt(0, 0), onBridge: false });
    const target = tank(enemy, { x: centre(1), y: centre(0) });
    Object.assign(target, { tile: game.tileAt(1, 0), onBridge: true });
    expect(pick()).toBeUndefined();
    Object.assign(leader, { onBridge: true });
    expect(pick()).toBe(target.id);
});
test('1.6d-3 AC-25 no blink draws nothing', () => {
    const { pick, rolls } = disguised(false);
    pick();
    expect(rolls()).toBe(0);
});
test('1.6d-3 AC-26 one blink draws once', () => {
    const { pick, rolls, obj } = disguised(true);
    expect(pick()).toBe(obj.id);
    expect(rolls()).toBe(1);
});
test('1.6d-3 quarry 3 checks storage after the blink', () => {
    const { pick, rolls, obj } = disguised(true);
    expect(pick(3)).toBeUndefined();
    expect(rolls()).toBe(1);
    Object.assign(obj.rules, { storage: 1 });
    expect(pick(3)).toBe(obj.id);
});
test('1.6d-3 AC-27 early refusal draws nothing', () => {
    const { pick, rolls, obj } = disguised(true);
    Object.assign(obj.rules, { insignificant: true });
    pick();
    expect(rolls()).toBe(0);
});
test('1.6d-3 AC-33 other region', () => {
    const { game, pick, plant } = scene();
    plant(3);
    for (let y = 0; y < 4; y++) game.tileAt(2, y).z = 2;
    expect(pick()).toBeUndefined();
});

test('1.6d-3 Fly crosses a double cliff ring to a plateau without a ramp', () => {
    const { game, leader, enemy, pick } = scene();
    game.map.isWithinBounds = t => t.rx >= 0 && t.rx < 7 && t.ry >= 0 && t.ry < 7;
    Object.assign(game.rules, { getLandRules: (land: LandType) => ({
        getSpeedModifier: () => land === LandType.Cliff ? 0 : 1,
    }) });
    for (let x = 1; x <= 5; x++) for (let y = 1; y <= 5; y++) {
        const radius = Math.max(Math.abs(x - 3), Math.abs(y - 3));
        const tile = game.tileAt(x, y);
        if (radius) tile.landType = LandType.Cliff;
        if (radius < 2) tile.z = 4;
    }
    const target = building(enemy, 3, 3);
    Object.assign(leader.rules, { movementZone: MovementZone.Normal });
    expect(pick()).toBeUndefined();
    Object.assign(leader.rules, { movementZone: MovementZone.Fly });
    expect(pick()).toBe(target.id);
});

function squad() {
    const s = scene();
    const team = createTeam(s.game, teamType([MTNK(1)]), s.ai)!;
    expect(team.addMember(s.leader)).toBe(true);
    team.stepCompleted = false;
    const run = () => scriptActions[0]!(team, { action: 0, argument: 2 }, false);
    return { ...s, team, run };
}
test('1.6d-3 AC-34 scan on an empty target', () => {
    const { team, plant, run } = squad();
    const b = plant();
    run();
    expect((team.missionTarget as any)?.id).toBe(b.id);
});
test('1.6d-3 AC-35 held target skips scan', () => {
    const { game, team, plant, run } = squad();
    team.missionTarget = plant();
    game.getAllPlayers = () => { throw new Error('unexpected scan'); };
    run();
});
test('1.6d-3 AC-36 reacquire after destruction', () => {
    const { game, team, plant } = squad();
    const first = plant(), second = plant(2);
    team.type.script!.lines = [{ action: 0, argument: 2 }];
    team.stepCompleted = true;
    team.update();
    team.update();
    expect(team.missionTarget === first).toBe(true);
    first.isDestroyed = true;
    forgetTeamObject(game, first);
    expect(team.missionTarget).toBeUndefined();
    team.update();
    expect(team.missionTarget === second).toBe(true);
});
test('1.6d-3 AC-37 empty scan completes', () => {
    const { team, run } = squad();
    team.coordinateAttack = () => { expect(team.stepCompleted).toBe(true); };
    run();
    expect(team.stepCompleted).toBe(true);
});
test('1.6d-3 AC-38 empty ammo still coordinates', () => {
    const { team, leader, run, plant } = squad();
    leader.rules.ammo = 1;
    leader.ammo = 0;
    const b = plant();
    let calls = 0;
    team.coordinateAttack = () => { calls++; };
    run();
    expect([team.stepCompleted, calls, team.missionTarget === b]).toEqual([true, 1, true]);
});

const gameRes = locateGameRes();
async function moon(tanks = false) {
    const name = 'sov06lmd.map';
    const mapFile: any = loadMapFile(await loadHeadlessEngine(gameRes.dir!), name);
    const game: any = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'test-threat-scan',
        timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
    });
    game.start();
    const ai = game.getPlayerByName('YuriCountry');
    const player = game.getPlayerByName('Russians');
    const { map } = game;
    const origin = map.tiles.getAll().find((t: any) => {
        for (let x = 0; x < 11; x++) for (let y = 0; y < 5; y++) {
            const cell = map.tiles.getByMapCoords(t.rx + x, t.ry + y);
            if (!cell || !map.isWithinBounds(cell) || cell.z !== t.z || cell.landType !== 0 ||
                map.tileOccupation.getGroundObjectsOnTile(cell).length) return false;
        }
        return true;
    });
    const tile = (x: number, y: number) => map.tiles.getByMapCoords(origin.rx + x, origin.ry + y);
    const type = tanks ? ObjectType.Vehicle : ObjectType.Infantry;
    const unit = tanks ? 'LTNK' : 'LUNR';
    const spec = teamType([entry(tanks ? 3 : 1, type, unit)]);
    spec.script!.lines = [{ action: 0, argument: 2 }];
    const team = createTeam(game, spec, ai)!;
    for (const y of tanks ? [1, 2, 3] : [2]) {
        const obj = game.createUnitForPlayer(game.rules.getObject(unit, type), ai);
        game.spawnObject(obj, tile(0, y));
        expect(team.addMember(obj)).toBe(true);
    }
    const spawn = (name: string, x: number) => {
        const b = game.createObject(ObjectType.Building, name);
        game.changeObjectOwner(b, player);
        game.spawnObject(b, tile(x, 1));
        return b;
    };
    const run = (argument: number) => {
        team.stepCompleted = false;
        team.assignMissionTarget(undefined);
        scriptActions[0]!(team, { action: 0, argument }, true);
        return team.missionTarget as any;
    };
    return { team, game, spawn, run, tile };
}
test.skipIf(!gameRes.dir)('1.6d-3 water continues under a real high bridge', async () => {
    const { game, tile } = await moon();
    const channel = [tile(4, 2), tile(5, 2), tile(6, 2)];
    for (const cell of channel) Object.assign(cell, { terrainType: TerrainType.Water, landType: LandType.Water });
    const bridge = game.createObject(ObjectType.Overlay, 'BRIDGE1');
    bridge.overlayId = 24;
    bridge.position.tileElevation = 4;
    game.spawnObject(bridge, channel[1]);
    expect(game.map.tileOccupation.getBridgeOnTile(channel[1]) === bridge).toBe(true);
    expect(channel[1].landType).toBe(LandType.Water);
    expect(bridge.rules.land).toBe(LandType.Clear);
    const map = { tiles: game.map.tiles, tileOccupation: game.map.tileOccupation,
        isWithinBounds: (cell: unknown) => channel.includes(cell), getTheaterType: () => game.map.getTheaterType() };
    expect([MovementZone.Water, MovementZone.Amphibious].map(zone =>
        movementRegion({ map, rules: game.rules }, zone, channel[0])(channel[2], false))).toEqual([true, true]);
}, 120000);
test.skipIf(!gameRes.dir)('1.6d-3 AC-39 (sov06lmd) British lunar buildings', async () => {
    const { team, game, run } = await moon();
    const leader: any = team.fetchLeader();
    const start = performance.now();
    movementRegion(game, leader.rules.movementZone, leader.tile);
    const elapsed = performance.now() - start;
    const target = greatestThreat(leader, game, quarryThreatFlags(1), false);
    console.info('measurement', elapsed, leader.tile.rx, leader.tile.ry, target?.name, target?.id, target?.owner?.name);
    const b = run(2);
    expect(['CALUNR01', 'CALUNR02']).toContain(b?.name);
    expect(b.owner.name).toBe('British');
}, 120000);
test.skipIf(!gameRes.dir)('1.6d-3 AC-40 (sov06lmd) no plants', async () => {
    const { run, team } = await moon();
    expect(run(9)?.name).toBeUndefined();
    expect(team.stepCompleted).toBe(true);
}, 120000);
test.skipIf(!gameRes.dir)('1.6d-3 AC-41 (sov06lmd) power, factory, weapon', async () => {
    const { run, spawn } = await moon();
    const buildings = [spawn('NAPOWR', 3), spawn('NAHAND', 6), spawn('TESLA', 9)];
    expect([9, 6, 7].map(q => run(q)?.id)).toEqual(buildings.map(b => b.id));
}, 120000);
test.skipIf(!gameRes.dir)('1.6d-3 AC-42 (real units) three LTNK damage a building', async () => {
    const { game, team, spawn } = await moon(true);
    const plant = spawn('NAPOWR', 4);
    const hp = plant.healthTrait.getHitPoints();
    team.update();
    team.update();
    expect(team.missionTarget === plant).toBe(true);
    for (let i = 0; i < 300 && plant.healthTrait.getHitPoints() === hp; i++) game.update();
    expect(plant.healthTrait.getHitPoints()).toBeLessThan(hp);
}, 120000);
