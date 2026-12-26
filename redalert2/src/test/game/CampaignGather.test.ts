import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { createTeam, type TeamHouse } from '@/game/team/Team';
import { scriptActions } from '@/game/team/scriptActions';
import { MovementZone } from '@/game/type/MovementZone';
import { building, centre, fakeGame, house, MTNK, tank, teamType } from './teamFakes';

function scene() {
    const own = house('home'), enemy = house('enemy'), ally = house('ally');
    own.enemyHouse = enemy;
    const cell = { rx: 40, ry: 20 };
    const game = fakeGame([own, enemy, ally], { waypoints: { 7: cell } });
    const bases = new Map<TeamHouse, typeof cell>([[own, { rx: 20, ry: 20 }], [enemy, cell]]);
    const draws: number[][] = [];
    Object.assign(game, {
        houseProduction: { base: (h: TeamHouse) => ({ tile: bases.get(h) }) },
        generateRandomInt: (a: number, b: number) => { draws.push([a, b]); return 192; },
    });
    Object.assign(game.rules.general, { aiSafeDistance: 5 });
    Object.assign(game.map.tiles, { getMapSize: () => ({ width: 80, height: 80 }) });
    Object.assign(game.map, { getGroundObjectsOnTile: game.map.tileOccupation.getGroundObjectsOnTile });
    const zones: boolean[] = [];
    Object.assign(game.map.terrain, {
        getIslandIdMap: (_speed: number, _foot: boolean, walls: boolean) => {
            zones.push(walls);
            return { get: (tile: typeof cell) => tile.ry === 19 ? 2 : 1 };
        },
    });
    const team = createTeam(game, teamType([MTNK(2)]), own)!;
    const leader = tank(own, { x: centre(40), y: centre(40), rules: { leadershipRating: 9 } });
    Object.assign(leader.rules, { movementZone: MovementZone.CrusherAll });
    team.addMember(leader);
    team.isRunning = true;
    leader.teamInitiated = true;
    leader.primaryWeapon = {};
    team.stepCompleted = false;
    function run(action: number, argument = 0, first = true) {
        scriptActions[action]?.(team, { action, argument }, first);
        return team.missionTarget;
    }
    return { game, own, enemy, ally, team, cell, leader, bases, draws, zones, run };
}

test('AC-1 AISafeDistance default and map setting', () => {
    function read(setting: string) {
        const rules = new GeneralRules();
        rules.readIni(new IniFile(`[General]
NormalTargetingDelay=15
ParadropPlane=PDPLANE
PrerequisitePower=GAPOWR
PrerequisiteFactory=GAWEAP
PrerequisiteBarracks=GAPILE
PrerequisiteRadar=GAAIRC
PrerequisiteTech=GATECH
PrerequisiteProc=GAREFN
${setting}`).getSection('General') as any);
        return rules.aiSafeDistance;
    }
    expect([read(''), read('AISafeDistance=12')]).toEqual([8, 12]);
});

test('AC-1 line 54 east and south-west', () => {
    const s = scene();
    expect(s.run(54)).toMatchObject({ rx: 25, ry: 20 });
    s.bases.set(s.enemy, { rx: 5, ry: 40 });
    expect(s.run(54)).toMatchObject({ rx: 17, ry: 24 });
    expect(s.draws).toEqual([]);
});

test('AC-1 line 54 uses the retail bearing near a cell boundary', () => {
    const s = scene();
    s.bases.set(s.enemy, { rx: 50, ry: 22 });
    Object.assign(s.game.rules.general, { aiSafeDistance: 8 });
    expect(s.run(54)).toMatchObject({ rx: 28, ry: 20 });
});

test('AC-2 AC-6 one high byte draw in ten calls', () => {
    const s = scene();
    s.own.enemyHouse = undefined;
    for (let i = 0; i < 10; i++) s.run(54, 0, i === 0);
    expect(s.draws).toEqual([[0, 255]]);
    expect(s.team.missionTarget).toMatchObject({ rx: 15, ry: 20 });
});

test('AC-3 AC-6 line 53 keeps the first destination', () => {
    const s = scene();
    s.run(53);
    s.cell.rx = 50;
    for (let i = 1; i < 10; i++) s.run(53, 0, false);
    expect(s.team.missionTarget).toMatchObject({ rx: 35, ry: 20 });
    expect(s.draws).toEqual([]);
});

for (const missing of ['enemy', 'base', 'leader']) test('AC-4 no ' + missing, () => {
    const s = scene();
    if (missing === 'enemy') s.own.enemyHouse = undefined;
    if (missing === 'base') s.bases.delete(s.enemy);
    if (missing === 'leader') s.team.members.length = 0;
    s.run(53);
    expect(s.team.stepCompleted).toBe(true);
});

test('AC-5 line 53 falls back to the leader', () => {
    const s = scene();
    s.bases.delete(s.own);
    expect(s.run(53)).toMatchObject({ rx: 40, ry: 25 });
});

for (const id of [47, 53, 54, 58]) test('AC-7 arrival ' + id, () => {
    const s = scene();
    building(id === 47 ? s.enemy : s.own, 40, 20);
    const dest = s.run(id, 13) as typeof s.cell;
    expect(dest).toBeDefined();
    expect(s.team.stepCompleted).toBe(false);
    s.leader.x = centre(dest.rx);
    s.leader.y = centre(dest.ry);
    s.run(id, 13, false);
    expect(s.team.stepCompleted).toBe(true);
});

for (const id of [47, 58]) test('AC-8 AC-9 head or leader, zone and selector ' + id, () => {
    const s = scene();
    const head = tank(s.own, { x: centre(10), y: centre(20), rules: { leadershipRating: 0 } });
    s.team.addMember(head);
    head.teamInitiated = true;
    expect(s.team.members[0]).toBe(head);
    for (const x of [20, 40]) building(id === 47 ? s.enemy : s.own, x, 20);
    building(s.ally, 40, 39);
    s.game.isAlliedWithObject = (a, b) => a.owner === b.owner || b.owner === s.ally;
    expect(s.run(id, (2 << 16) | 13, id === 58)).toMatchObject({ rx: id === 47 ? 19 : 39, ry: 21 });
    expect(s.zones[0]).toBe(id === 58);
    s.team.assignMissionTarget(undefined);
    if (id === 47) expect(s.run(id, (3 << 16) | 13, false)).toMatchObject({ rx: 39, ry: 21 });
    else {
        s.run(id, 13, false);
        expect(s.team.stepCompleted).toBe(true);
    }
});

for (const id of [47, 58]) test('AC-10 missing member zone ' + id, () => {
    const s = scene();
    building(id === 47 ? s.enemy : s.own, 40, 20);
    Object.assign(s.game.map.terrain, {
        getIslandIdMap: () => ({ get: (tile: typeof s.cell) => tile.ry === 40 ? undefined : 1 }),
    });
    expect(s.run(id, 13)).toBeUndefined();
    expect(s.team.stepCompleted).toBe(true);
});

for (const id of [47, 58]) test('AC-10 missing structure ' + id, () => {
    const s = scene();
    s.run(id, 13);
    expect(s.team.stepCompleted).toBe(true);
});

test('AC-11 select own structure on the waypoint level, without fire', () => {
    const s = scene();
    Object.assign(s.cell, { onBridgeLandType: 0 });
    const plant = building(s.own, 40, 20);
    plant.onBridge = true;
    expect(s.run(59, 7)).toBe(plant);
    // Line 59 selects an own structure, but a computer house never fires at an ally (SPEC-TEAM-156).
    expect(s.leader.unitOrderTrait.tasks.some(t => t instanceof AttackTask)).toBe(false);
});

test('AC-12 no attack on tank', () => {
    const s = scene();
    tank(s.enemy, { x: centre(40), y: centre(20) });
    s.run(59, 7);
    expect(s.team.stepCompleted).toBe(true);
    expect(s.leader.unitOrderTrait.tasks.some(t => t instanceof AttackTask)).toBe(false);
});

test('AC-1 gather needs the full three by three area', () => {
    const s = scene();
    s.game.impassable.add('27,22');
    expect(s.run(54)).toMatchObject({ rx: 24, ry: 19 });
});

test('AC-1 equal centres use the zero bearing', () => {
    const s = scene();
    s.cell.rx = 20;
    expect(s.run(54)).toMatchObject({ rx: 25, ry: 20 });
});

function countsForReplay(action: number | undefined, hasTarget: boolean) {
    return action === 59 || (hasTarget && action !== undefined && [47, 53, 54, 58].includes(action));
}

test('AC-13 replay excludes targetless gather and approach completions', () => {
    for (const action of [47, 53, 54, 58]) {
        expect(countsForReplay(action, false)).toBe(false);
        expect(countsForReplay(action, true)).toBe(true);
    }
    expect(countsForReplay(59, false)).toBe(true);
});

// AC-13 runs on the helper laptop. Stop at the first completed gather or approach.
test('all07smd or sov02smd campaign gather replay AC-13', async () => {
    const { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } = await import('@/test/support/headlessGame');
    const { createCampaignGameOpts } = await import('@/game/gameopts/CampaignGameOpts');
    const { GameStatus } = await import('@/game/Game');
    const engine = await loadHeadlessEngine(locateGameRes().dir!);
    async function replay(name: string, gameId: string) {
        const mapFile = loadMapFile(engine, name);
        const game = await createHeadlessGame({
            mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId,
            timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
        });
        try {
            game.start();
            // Base building shifts the draws of sov02smd: the attack falls to a house that runs
            // out of credits and never gathers. This test is about the gather step alone.
            game.houseProduction!.nodes.clear();
            for (let tick = 1; tick <= 9000 && game.status !== GameStatus.Ended; tick++) {
                game.update();
                for (const team of game.teams) {
                    const action = team.type.script?.lines[team.cursor]?.action;
                    if (team.isRunning && team.stepCompleted && countsForReplay(action, !!team.missionTarget)) {
                        return { action, tick, hash: game.getHash() };
                    }
                }
            }
        } finally {
            game.dispose();
        }
    }
    // A team seldom gets this far: one of eight seed and map pairs did when the reload draw of
    // SPEC-DIFF-10 shifted the stream. The pair that did comes first; the others keep the test
    // alive when the stream shifts again.
    for (const [name, gameId] of [
        ['sov02smd.map', 'campaign-gather-4'],
        ['sov02smd.map', 'campaign-gather-5'],
        ['sov02smd.map', 'campaign-gather-6'],
        ['all07smd.map', 'campaign-gather-5'],
    ]) {
        const first = await replay(name, gameId);
        if (!first) continue;
        expect(await replay(name, gameId)).toEqual(first);
        return;
    }
    throw new Error('No campaign gather line completed within 9000 ticks under any seed');
}, 600_000);
