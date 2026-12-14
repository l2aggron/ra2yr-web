// yr-port 1.6b-2b-3 team-idle-mission: the mission EnterIdleMode(0,1) (vtable +0x484) picks for a
// member that leaves its team (LiberateMember 0x6EA870) or arrives (UpdateMembers 0x6EBAD0), mapped
// onto the port's task queue (kflow/tasks/ACTIVE/team-idle-mission, AC-1..AC-31; spec
// kflow/specs/teams-scripts.md SPEC-TEAM-73..79). Vehicle 0x738970 (c:679272-679396), infantry
// 0x51CBA0 (c:239471-239548), aircraft 0x4176F0 (kflow/sources/gamemd-decompile/out/
// AircraftClass-EnterIdleMode-0x4176F0.c). Addresses are gamemd.exe 1.001.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { IqRules } from '@/game/rules/IqRules';
import { MissionControlRules } from '@/game/rules/MissionControlRules';
import { createTeam } from '@/game/team/Team';
import { LandType } from '@/game/type/LandType';
import { Mission, MISSION_INI_NAMES } from '@/game/type/Mission';
import {
    centre, entry, fakeTask, house, passiveAttack, setup, teamType, unit,
    type FakeGame, type FakeObject, type FakeRules,
} from '@/test/game/teamFakes';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

/** The order calls of the port's Stop: clearOrders, then cancelAllTasks. */
const STOP = ['clear', 'cancel'];

const NAMES: Partial<Record<ObjectType, string>> = {
    [ObjectType.Vehicle]: 'MTNK',
    [ObjectType.Infantry]: 'E1',
    [ObjectType.Aircraft]: 'ORCA',
};

/**
 * A member of a fresh team of an AI house of IQ `iq` (a human house with `human`). `armed` gives
 * it a primary weapon. The team's TaskForce takes five of its type.
 */
function joined(type: ObjectType, f: { iq?: number; human?: boolean; armed?: boolean; rules?: Partial<FakeRules> } = {}) {
    const owner = house(f.human ? 'human' : 'ai', { isAi: !f.human, iq: f.iq ?? 5 });
    const { game, team } = setup(teamType([entry(5, type, NAMES[type]!)]), owner);
    const obj = unit(owner, type, NAMES[type]!, { x: centre(10), y: centre(10), rules: f.rules });
    if (f.armed) {
        obj.primaryWeapon = { name: 'weapon' };
    }
    expect(team.addMember(obj)).toBe(true);
    return { game: game as FakeGame, team, obj };
}

/** A member on a mission the join test refuses or that the test sets after the join: a running task. */
function onMission(obj: FakeObject, mission: Mission) {
    obj.unitOrderTrait.addTask(fakeTask(TaskStatus.Running, mission));
}

/** The member arrives in UpdateMembers: initiated, Focus on its cell, a MoveTask to a cell 512 away. */
function arrive(game: FakeGame, team: ReturnType<typeof joined>['team'], obj: FakeObject) {
    obj.teamInitiated = true;
    team.focus = game.tileAt(10, 10);
    obj.unitOrderTrait.addTask(new MoveTask(game as any, game.tileAt(12, 10) as any, false));
    team.updateMembers();
}

// ---------------------------------------------------------------------------------------------
// The rules: [IQ] GuardArea, [MissionControl] Zombie and Paralyzed (SPEC-TEAM-79)
// ---------------------------------------------------------------------------------------------

describe('the rules EnterIdleMode reads (SPEC-TEAM-79)', () => {
    test('1.6b-2b-3 AC-1 IqRules defaults guardArea to 4 when [IQ] has no GuardArea key', () => {
        const read = new IqRules().readIni(new IniFile('[IQ]\nScatter=2\n').getSection('IQ'));
        expect({ fresh: new IqRules().guardArea, read: read.guardArea }).toEqual({ fresh: 4, read: 4 });
    });

    test('1.6b-2b-3 AC-3 MissionControlRules defaults zombie to false', () => {
        const read = new MissionControlRules().readIni(new IniFile('[Guard]\nRate=.016\n').getSection('Guard'));
        expect({ fresh: new MissionControlRules().zombie, read: read.zombie }).toEqual({ fresh: false, read: false });
    });

    test('1.6b-2b-3 AC-4 MissionControlRules defaults paralyzed to false', () => {
        const read = new MissionControlRules().readIni(new IniFile('[Guard]\nRate=.016\n').getSection('Guard'));
        expect({ fresh: new MissionControlRules().paralyzed, read: read.paralyzed }).toEqual({ fresh: false, read: false });
    });
});

// ---------------------------------------------------------------------------------------------
// Vehicle 0x738970 (SPEC-TEAM-75, -76)
// ---------------------------------------------------------------------------------------------

describe('UnitClass::EnterIdleMode 0x738970 (SPEC-TEAM-75, -76)', () => {
    test('1.6b-2b-3 AC-7 a vehicle with a live MoveTask leaves its team and the MoveTask is not cancelling', () => {
        const { game, team, obj } = joined(ObjectType.Vehicle, { armed: true });
        const move = new MoveTask(game as any, game.tileAt(20, 10) as any, false);
        obj.unitOrderTrait.addTask(move);
        team.liberateMember(obj);
        // c:679309-679312: a NavCom (+0x5A4) gives Move; LiberateMember leaves +0x5A4 (c:618674-618677).
        expect({ kept: obj.unitOrderTrait.tasks.includes(move), cancelling: move.isCancelling(), calls: obj.unitOrderTrait.calls })
            .toEqual({ kept: true, cancelling: false, calls: [] });
    });

    test('1.6b-2b-3 AC-8 an AI harvester with no radio contact leaves its team and gets a GatherOreTask', () => {
        const { team, obj } = joined(ObjectType.Vehicle, { rules: { harvester: true } });
        team.liberateMember(obj);
        const gather = obj.unitOrderTrait.tasks.find((task) => task instanceof GatherOreTask) as GatherOreTask | undefined;
        expect({ gather: gather !== undefined, cancelling: gather?.isCancelling() }).toEqual({ gather: true, cancelling: false });
    });

    test('1.6b-2b-3 AC-9 a leaving harvester with a radio contact gets no order call', () => {
        const { team, obj } = joined(ObjectType.Vehicle, { rules: { harvester: true } });
        // The join test refuses a radio contact (SPEC-TEAM-59), so the dock link comes after the join.
        obj.dockable.dock = { id: 950 };
        team.liberateMember(obj);
        expect(obj.unitOrderTrait.calls).toEqual([]);
    });

    test('1.6b-2b-3 AC-10 a human harvester off ore leaves its team and gets no GatherOreTask', () => {
        const { team, obj } = joined(ObjectType.Vehicle, { human: true, rules: { harvester: true } });
        obj.tile = { landType: LandType.Clear };
        team.liberateMember(obj);
        expect({ gather: obj.unitOrderTrait.tasks.some((task) => task instanceof GatherOreTask), guardMode: obj.guardMode })
            .toEqual({ gather: false, guardMode: false });
    });

    test('a human harvester on ore leaves its team and gets a GatherOreTask (c:679325-679333)', () => {
        const { team, obj } = joined(ObjectType.Vehicle, { human: true, rules: { harvester: true } });
        obj.tile = { landType: LandType.Tiberium };
        team.liberateMember(obj);
        const gather = obj.unitOrderTrait.tasks.find((task) => task instanceof GatherOreTask) as GatherOreTask | undefined;
        expect({ gather: gather !== undefined, cancelling: gather?.isCancelling() }).toEqual({ gather: true, cancelling: false });
    });

    test('an armed vehicle whose first task reports Sleep (Zombie) gets no order call (asm:1419916-1419924)', () => {
        const { team, obj } = joined(ObjectType.Vehicle, { armed: true });
        onMission(obj, Mission.Sleep);
        team.liberateMember(obj);
        expect(obj.unitOrderTrait.calls).toEqual([]);
    });

    test('1.6b-2b-3 AC-11 an armed AI vehicle at IQ >= GuardArea leaves on Area Guard', () => {
        const { team, obj } = joined(ObjectType.Vehicle, { armed: true, iq: 2 });
        onMission(obj, Mission.Attack);
        team.liberateMember(obj);
        expect({ calls: obj.unitOrderTrait.calls, guardMode: obj.guardMode }).toEqual({ calls: STOP, guardMode: true });
    });

    test('1.6b-2b-3 AC-12 an armed AI vehicle at IQ < GuardArea with DefaultToGuardArea off leaves on Guard', () => {
        const { team, obj } = joined(ObjectType.Vehicle, { armed: true, iq: 1 });
        obj.guardMode = true;
        onMission(obj, Mission.Attack);
        team.liberateMember(obj);
        expect({ calls: obj.unitOrderTrait.calls, guardMode: obj.guardMode }).toEqual({ calls: STOP, guardMode: false });
    });

    test('1.6b-2b-3 AC-13 an armed AI vehicle at IQ < GuardArea with DefaultToGuardArea on leaves on Area Guard', () => {
        const { team, obj } = joined(ObjectType.Vehicle, { armed: true, iq: 1 });
        obj.defaultToGuardArea = true;
        onMission(obj, Mission.Attack);
        team.liberateMember(obj);
        expect({ calls: obj.unitOrderTrait.calls, guardMode: obj.guardMode }).toEqual({ calls: STOP, guardMode: true });
    });

    test('1.6b-2b-3 AC-14 an armed vehicle whose first task is a passive AttackTask gets no order call', () => {
        const { team, obj } = joined(ObjectType.Vehicle, { armed: true });
        obj.unitOrderTrait.addTask(passiveAttack());
        team.liberateMember(obj);
        expect(obj.unitOrderTrait.calls).toEqual([]);
    });

    test('1.6b-2b-3 AC-15 an armed vehicle whose first task reports Sticky (Paralyzed) gets no order call', () => {
        const { team, obj } = joined(ObjectType.Vehicle, { armed: true });
        onMission(obj, Mission.Sticky);
        team.liberateMember(obj);
        expect(obj.unitOrderTrait.calls).toEqual([]);
    });

    test('1.6b-2b-3 AC-16 UpdateMembers gives an armed AI vehicle at IQ 5 its idle order on Guard', () => {
        const { game, team, obj } = joined(ObjectType.Vehicle, { armed: true, iq: 5 });
        obj.guardMode = true;
        arrive(game, team, obj);
        // The team is still set (+0x5D4), so c:679348-679357 gives Guard.
        expect({ calls: obj.unitOrderTrait.calls, guardMode: obj.guardMode }).toEqual({ calls: STOP, guardMode: false });
    });

    test('1.6b-2b-3 AC-17 an unarmed vehicle leaves its team with the calls of the Stop', () => {
        const { team, obj } = joined(ObjectType.Vehicle);
        team.liberateMember(obj);
        expect(obj.unitOrderTrait.calls).toEqual(STOP);
    });

    test('1.6b-2b-3 AC-18 an unarmed vehicle leaves its team on Guard', () => {
        const { team, obj } = joined(ObjectType.Vehicle);
        team.liberateMember(obj);
        expect(obj.guardMode).toBe(false);
    });

    test('1.6b-2b-3 AC-19 an unarmed vehicle on Unload whose type has DeploysInto gets no order call', () => {
        const { team, obj } = joined(ObjectType.Vehicle, { rules: { deploysInto: 'GACNST' } });
        onMission(obj, Mission.Unload);
        team.liberateMember(obj);
        expect(obj.unitOrderTrait.calls).toEqual([]);
    });
});

// ---------------------------------------------------------------------------------------------
// Infantry 0x51CBA0 (SPEC-TEAM-77)
// ---------------------------------------------------------------------------------------------

describe('InfantryClass::EnterIdleMode 0x51CBA0 (SPEC-TEAM-77)', () => {
    test('1.6b-2b-3 AC-20 an infantryman with a current target leaves its team and gets no order call', () => {
        const { team, obj } = joined(ObjectType.Infantry, { armed: true });
        // On Hunt, not Guard: without the target return (c:239484-239492) the member would get the Stop.
        onMission(obj, Mission.Hunt);
        obj.attackTrait.currentTarget = { obj: { id: 951 } };
        team.liberateMember(obj);
        expect(obj.unitOrderTrait.calls).toEqual([]);
    });

    test('1.6b-2b-3 AC-21 an armed AI infantryman at IQ 5 leaves on Area Guard', () => {
        const { team, obj } = joined(ObjectType.Infantry, { armed: true, iq: 5 });
        onMission(obj, Mission.Attack);
        team.liberateMember(obj);
        expect({ calls: obj.unitOrderTrait.calls, guardMode: obj.guardMode }).toEqual({ calls: STOP, guardMode: true });
    });

    test('1.6b-2b-3 AC-22 an unarmed AI infantryman that is not an Engineer leaves on Guard at IQ 5', () => {
        const { team, obj } = joined(ObjectType.Infantry, { iq: 5 });
        obj.guardMode = true;
        onMission(obj, Mission.Attack);
        team.liberateMember(obj);
        expect({ calls: obj.unitOrderTrait.calls, guardMode: obj.guardMode }).toEqual({ calls: STOP, guardMode: false });
    });

    test('1.6b-2b-3 AC-23 an unarmed AI Engineer leaves on Area Guard at IQ 5', () => {
        const { team, obj } = joined(ObjectType.Infantry, { iq: 5, rules: { engineer: true } });
        onMission(obj, Mission.Attack);
        team.liberateMember(obj);
        expect({ calls: obj.unitOrderTrait.calls, guardMode: obj.guardMode }).toEqual({ calls: STOP, guardMode: true });
    });

    test('an infantryman already on Guard keeps its queue (c:239503-239509)', () => {
        const { team, obj } = joined(ObjectType.Infantry, { armed: true, iq: 5 });
        team.liberateMember(obj);
        expect({ calls: obj.unitOrderTrait.calls, guardMode: obj.guardMode }).toEqual({ calls: [], guardMode: undefined });
    });
});

// ---------------------------------------------------------------------------------------------
// Aircraft 0x4176F0 (SPEC-TEAM-78)
// ---------------------------------------------------------------------------------------------

describe('AircraftClass::EnterIdleMode 0x4176F0 (SPEC-TEAM-78)', () => {
    test('1.6b-2b-3 AC-24 an airborne armed aircraft with ammo on an AttackTask with a target gets no order call', () => {
        const { team, obj } = joined(ObjectType.Aircraft, { armed: true });
        obj.zone = ZoneType.Air;
        obj.ammo = 2;
        obj.attackTrait.currentTarget = { obj: { id: 952 } };
        onMission(obj, Mission.Attack);
        team.liberateMember(obj);
        expect(obj.unitOrderTrait.calls).toEqual([]);
    });

    test('1.6b-2b-3 AC-25 an aircraft with a radio contact gets no order call', () => {
        const { team, obj } = joined(ObjectType.Aircraft, { armed: true });
        obj.dockable.dock = { id: 953 };
        team.liberateMember(obj);
        expect(obj.unitOrderTrait.calls).toEqual([]);
    });

    test('1.6b-2b-3 AC-26 an armed AI aircraft on the ground leaves on Area Guard', () => {
        const { team, obj } = joined(ObjectType.Aircraft, { armed: true });
        obj.zone = ZoneType.Ground;
        team.liberateMember(obj);
        expect({ calls: obj.unitOrderTrait.calls, guardMode: obj.guardMode }).toEqual({ calls: STOP, guardMode: true });
    });

    test('1.6b-2b-3 AC-27 UpdateMembers gives an airborne unarmed aircraft its idle order, and it gets no order call', () => {
        const { game, team, obj } = joined(ObjectType.Aircraft);
        obj.zone = ZoneType.Air;
        arrive(game, team, obj);
        expect(obj.unitOrderTrait.calls).toEqual([]);
    });
});

// ---------------------------------------------------------------------------------------------
// The real game (AC-2, AC-5, AC-6, AC-30, AC-31)
// ---------------------------------------------------------------------------------------------

const TIMEOUT_MS = 120_000;
const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[TeamIdleMission] gameres-export not found; the real-game tests are skipped. Searched: ${gameRes.searched.join(', ')}`);
}

describe.skipIf(!gameRes.dir)('team-idle-mission in a real game (xeb5 skirmish)', () => {
    // The assertions compare ids and booleans: a failing match on a game object makes bun print
    // the object graph of the whole game (TeamZone.test.ts).

    /** One game for the block: a human and one computer house. */
    let shared: Promise<any> | undefined;
    function xeb5Game(): Promise<any> {
        shared ??= (async () => {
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
                gameId: 'team-idle-mission', timestamp: 1_765_670_400_000, localPlayerName: 'Human',
            });
            game.start();
            return game;
        })();
        return shared;
    }

    const ai = (game: any) => game.getCombatants().find((p: any) => p.isAi);
    /**
     * The tile `dx`, `dy` from the start location of `player`, with both offsets turned toward the
     * mean of the start locations, so the tile is inside the map.
     */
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
    function spawnUnit(game: any, player: any, name: string, type: ObjectType, tile: any) {
        const obj = game.createUnitForPlayer(game.rules.getObject(name, type), player);
        game.spawnObject(obj, tile);
        return obj;
    }
    /** The missions whose [MissionControl] record has `key` on. */
    const missionsWith = (game: any, key: 'zombie' | 'paralyzed') =>
        MISSION_INI_NAMES.filter((_, mission) => game.rules.missionControl(mission)[key]);

    test('1.6b-2b-3 AC-2 the stock rules give iq.guardArea 2', async () => {
        const game = await xeb5Game();
        expect(game.rules.iq.guardArea).toBe(2);
    }, TIMEOUT_MS);

    test('1.6b-2b-3 AC-5 the stock rules give zombie true for Sleep only', async () => {
        const game = await xeb5Game();
        expect(missionsWith(game, 'zombie')).toEqual(['Sleep']);
    }, TIMEOUT_MS);

    test('1.6b-2b-3 AC-6 the stock rules give paralyzed true for Sticky only', async () => {
        const game = await xeb5Game();
        expect(missionsWith(game, 'paralyzed')).toEqual(['Sticky']);
    }, TIMEOUT_MS);

    test('1.6b-2b-3 AC-30 a destroyed team gives its AI War Miner a GatherOreTask', async () => {
        const game = await xeb5Game();
        const owner = ai(game);
        const miner = spawnUnit(game, owner, 'HARV', ObjectType.Vehicle, near(game, owner, 6, -8));
        const team = createTeam(game, teamType([entry(1, ObjectType.Vehicle, 'HARV')]), owner)!;
        expect({ joined: team.addMember(miner), human: !owner.isAi }).toEqual({ joined: true, human: false });
        team.destroy();
        const gather = miner.unitOrderTrait.getTasks().find((task: any) => task instanceof GatherOreTask);
        expect({ team: miner.team === undefined, gather: gather !== undefined, cancelling: gather?.isCancelling() })
            .toEqual({ team: true, gather: true, cancelling: false });
    }, TIMEOUT_MS);

    test('1.6b-2b-3 AC-31 a destroyed team leaves its AI E1 on Area Guard', async () => {
        const game = await xeb5Game();
        const { HuntTask } = await import('@/game/gameobject/task/HuntTask');
        const owner = ai(game);
        const soldier = spawnUnit(game, owner, 'E1', ObjectType.Infantry, near(game, owner, 3, 7));
        const team = createTeam(game, teamType([entry(1, ObjectType.Infantry, 'E1')]), owner)!;
        expect(team.addMember(soldier)).toBe(true);
        // A team script's Hunt (Recruitable=no, so after the join): the member is on a mission that
        // is neither Guard nor Area Guard, with no target yet (c:239503-239509 return on those two).
        soldier.unitOrderTrait.addTask(new HuntTask(game));
        expect({ defaultArea: soldier.defaultToGuardArea, guardMode: soldier.guardMode, iq: owner.iq >= game.rules.iq.guardArea })
            .toEqual({ defaultArea: false, guardMode: false, iq: true });
        team.destroy();
        expect({ team: soldier.team === undefined, guardMode: soldier.guardMode }).toEqual({ team: true, guardMode: true });
    }, TIMEOUT_MS);
});
