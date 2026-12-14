// yr-port 1.6b-2b part 1 team-member-orders: four of the five join tests of 0x6EA610 (the radio
// link, the drain, the Magnetron hold, the aircraft ammo), SetTarget(0) on the recruit (0x6EAA90)
// and the idle order a live member gets on leaving (LiberateMember 0x6EA870)
// (kflow/tasks/ACTIVE/team-member-orders, AC-1..AC-25; spec kflow/specs/teams-scripts.md
// SPEC-TEAM-15, -16, -59..-66). Addresses are gamemd.exe 1.001.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { DrainTrait } from '@/game/gameobject/trait/DrainTrait';
import { MagnetizedTrait } from '@/game/gameobject/trait/MagnetizedTrait';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { createTeam } from '@/game/team/Team';
import { Mission } from '@/game/type/Mission';
import { entry, fakeTask, house, jet, MTNK, ORCA, setup, tank, teamType, E1, inf, type FakeObject } from '@/test/game/teamFakes';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

/**
 * The order calls of an idle order that picks Guard or Area Guard: the port's Stop (clearOrders,
 * then cancelAllTasks), then `guardMode` (SPEC-TEAM-73).
 */
const IDLE = ['clear', 'cancel'];

/**
 * Since 1.6b-2b-3 the idle order is retail's choice (SPEC-TEAM-73..79). An infantryman already on
 * Guard keeps its queue (0x51CBA0 c:239503-239509), so the members of AC-13, AC-18 and AC-19 are
 * on an ordered attack with no target: they reach the choice, and the fake AI house (IQ 0, below
 * the stock GuardArea 2) gives Guard (c:239542).
 */
function onAttack(obj: FakeObject): void {
    obj.unitOrderTrait.addTask(fakeTask(TaskStatus.Running, Mission.Attack));
}

// ---------------------------------------------------------------------------------------------
// The join test 0x6EA610: the radio link (SPEC-TEAM-59)
// ---------------------------------------------------------------------------------------------

describe('the join test 0x6EA610: the radio link (SPEC-TEAM-59)', () => {
    test('1.6b-2b AC-1 a vehicle docked at a building is refused, before the entry search', () => {
        const { team, owner } = setup(teamType([MTNK(2)]));
        const t = tank(owner);
        expect(team.canJoin(t)).toBe(true);
        t.dockable.dock = { id: 900 };
        expect(team.canJoin(t)).toBe(false);
        // The refusal is in the first group (c:618531-618538), so no entry index is written back.
        expect((team as any).validate(t, false).entry).toBeUndefined();
    });

    test('1.6b-2b AC-2 a vehicle that holds a dock reservation is refused', () => {
        const { team, owner } = setup(teamType([MTNK(2)]));
        const t = tank(owner);
        t.dockable.reservedDock = { id: 901 };
        expect(team.canJoin(t)).toBe(false);
    });

    test('1.6b-2b AC-3 an AirportBound aircraft is accepted while it is docked', () => {
        const { team, owner } = setup(teamType([ORCA(2)]));
        const j = jet(owner, { rules: { airportBound: true } });
        j.dockable.dock = { id: 902 };
        expect(team.canJoin(j)).toBe(true);
    });

    test('1.6b-2b AC-4 a docked aircraft whose type is not AirportBound is refused', () => {
        const { team, owner } = setup(teamType([ORCA(2)]));
        const j = jet(owner, { rules: { airportBound: false } });
        j.dockable.dock = { id: 903 };
        expect(team.canJoin(j)).toBe(false);
    });
});

// ---------------------------------------------------------------------------------------------
// The join test 0x6EA610: drain, Magnetron, aircraft ammo (SPEC-TEAM-61, -63, -64)
// ---------------------------------------------------------------------------------------------

describe('the join test 0x6EA610: drain, Magnetron hold, aircraft ammo', () => {
    test('1.6b-2b AC-5 a candidate that drains a building is refused (0x70FEB0)', () => {
        const { team, owner } = setup(teamType([MTNK(2)]));
        const t = tank(owner) as any;
        t.drainTrait = new DrainTrait(t);
        expect(team.canJoin(t)).toBe(true);
        (t.drainTrait as any).target = { id: 904 };
        expect(t.drainTrait.isActive()).toBe(true);
        expect(team.canJoin(t)).toBe(false);
    });

    test('1.6b-2b AC-6 a candidate a Magnetron lifts is refused (+0x2B0)', () => {
        const { team, owner } = setup(teamType([MTNK(2)]));
        const t = tank(owner) as any;
        t.magnetizedTrait = new MagnetizedTrait();
        expect(team.canJoin(t)).toBe(true);
        (t.magnetizedTrait as any).active = true;
        (t.magnetizedTrait as any).falling = false;
        expect(team.canJoin(t)).toBe(false);
    });

    test('1.6b-2b AC-7 a released Magnetron victim is accepted while it falls', () => {
        const { team, owner } = setup(teamType([MTNK(2)]));
        const t = tank(owner) as any;
        t.magnetizedTrait = new MagnetizedTrait();
        (t.magnetizedTrait as any).active = true;
        (t.magnetizedTrait as any).falling = true;
        expect(t.magnetizedTrait.isLifted()).toBe(false);
        expect(team.canJoin(t)).toBe(true);
    });

    test('1.6b-2b AC-8 an aircraft with a primary weapon and 0 ammo is refused', () => {
        const { team, owner } = setup(teamType([ORCA(2)]));
        const j = jet(owner);
        j.primaryWeapon = { name: 'Maverick' };
        j.ammo = 1;
        expect(team.canJoin(j)).toBe(true);
        j.ammo = 0;
        expect(team.canJoin(j)).toBe(false);
    });

    test('1.6b-2b AC-9 an aircraft with no primary weapon is accepted at 0 ammo', () => {
        const { team, owner } = setup(teamType([ORCA(2)]));
        const j = jet(owner);
        j.primaryWeapon = undefined;
        j.ammo = 0;
        expect(team.canJoin(j)).toBe(true);
    });

    test('1.6b-2b AC-10 a vehicle at 0 ammo is accepted', () => {
        const { team, owner } = setup(teamType([MTNK(2)]));
        const t = tank(owner);
        t.primaryWeapon = { name: '120mm' };
        t.ammo = 0;
        expect(team.canJoin(t)).toBe(true);
    });

    test('an aircraft at Ammo -1 (unlimited) with a weapon is accepted', () => {
        const { team, owner } = setup(teamType([ORCA(2)]));
        const j = jet(owner);
        j.primaryWeapon = { name: 'Maverick' };
        j.ammo = -1;
        expect(team.canJoin(j)).toBe(true);
    });
});

// ---------------------------------------------------------------------------------------------
// SetTarget(0) on the recruit (SPEC-TEAM-65)
// ---------------------------------------------------------------------------------------------

describe('recruit 0x6EAA90: SetTarget(0) on the recruit (SPEC-TEAM-65)', () => {
    test('1.6b-2b AC-11 the recruit drops the candidate\'s target before the candidate joins', () => {
        const { team, owner } = setup(teamType([E1(1)]));
        const soldier = inf(owner);
        const enemy = { id: 905 };
        soldier.attackTrait.currentTarget = { obj: enemy };
        expect(team.recruit(0)).toBe(true);
        expect(soldier.team === team).toBe(true);
        expect(soldier.attackTrait.dropped.length).toBe(1);
        expect(soldier.attackTrait.dropped[0].target === enemy).toBe(true);
        expect(soldier.attackTrait.dropped[0].team).toBeUndefined();
    });

    test('a recruit with no target gets no dropTarget call', () => {
        const { team, owner } = setup(teamType([E1(1)]));
        const soldier = inf(owner);
        expect(team.recruit(0)).toBe(true);
        expect(soldier.attackTrait.dropped.length).toBe(0);
    });

    test('a recruited vehicle\'s passengers keep their targets (c:618828)', () => {
        const { team, owner } = setup(teamType([MTNK(1), E1(1)]));
        const t = tank(owner, { passengers: 5 });
        const passenger = inf(owner);
        passenger.limboData = undefined;
        passenger.attackTrait.currentTarget = { obj: { id: 906 } };
        t.transportTrait = { units: [passenger] };
        expect(team.recruit(0)).toBe(true);
        expect(passenger.team === team).toBe(true);
        expect(passenger.attackTrait.dropped.length).toBe(0);
    });

    test('1.6b-2b AC-12 addMember outside the recruit keeps the member\'s target', () => {
        const { team, owner } = setup(teamType([E1(1)]));
        const soldier = inf(owner);
        soldier.attackTrait.currentTarget = { obj: { id: 907 } };
        expect(team.addMember(soldier)).toBe(true);
        expect(soldier.attackTrait.dropped.length).toBe(0);
        expect(soldier.attackTrait.currentTarget !== undefined).toBe(true);
    });
});

// ---------------------------------------------------------------------------------------------
// The idle order on leaving (SPEC-TEAM-66, SPEC-TEAM-62)
// ---------------------------------------------------------------------------------------------

describe('LiberateMember 0x6EA870: the idle order (SPEC-TEAM-66)', () => {
    function member() {
        const { team, owner, game } = setup(teamType([E1(2)]));
        const soldier = inf(owner);
        expect(team.addMember(soldier)).toBe(true);
        return { team, soldier, owner, game };
    }

    test('1.6b-2b AC-13 a live member that leaves gets one idle order', () => {
        const { team, soldier } = member();
        onAttack(soldier);
        soldier.guardMode = true;
        team.liberateMember(soldier);
        expect(soldier.team).toBeUndefined();
        expect({ calls: soldier.unitOrderTrait.calls, guardMode: soldier.guardMode }).toEqual({ calls: IDLE, guardMode: false });
    });

    test('1.6b-2b AC-14 a destroyed member gets no idle order', () => {
        const { team, soldier } = member();
        soldier.isDestroyed = true;
        team.liberateMember(soldier);
        expect(soldier.team).toBeUndefined();
        expect(soldier.unitOrderTrait.calls).toEqual([]);
    });

    test('1.6b-2b AC-15 a member in limbo gets no idle order', () => {
        const { team, soldier } = member();
        soldier.limboData = { inTransport: true };
        team.liberateMember(soldier);
        expect(soldier.team).toBeUndefined();
        expect(soldier.unitOrderTrait.calls).toEqual([]);
    });

    test('1.6b-2b AC-16 a crashing member gets no idle order', () => {
        const { team, soldier } = member();
        soldier.isCrashing = true;
        team.liberateMember(soldier);
        expect(soldier.team).toBeUndefined();
        expect(soldier.unitOrderTrait.calls).toEqual([]);
    });

    test('1.6b-2b AC-17 liberateMember with quiet gives no idle order', () => {
        const { team, soldier } = member();
        team.liberateMember(soldier, true);
        expect(soldier.team).toBeUndefined();
        expect(soldier.unitOrderTrait.calls).toEqual([]);
    });

    test('an object that is not a member gets no idle order', () => {
        const { team, owner } = member();
        const stranger = inf(owner);
        team.liberateMember(stranger);
        expect(stranger.unitOrderTrait.calls).toEqual([]);
    });

    test('1.6b-2b AC-18 the destroyed team gives every live member one idle order', () => {
        const { team, soldier, owner } = member();
        const second = inf(owner);
        expect(team.addMember(second)).toBe(true);
        onAttack(soldier);
        onAttack(second);
        team.destroy();
        expect([soldier.unitOrderTrait.calls, second.unitOrderTrait.calls, soldier.guardMode, second.guardMode])
            .toEqual([IDLE, IDLE, false, false]);
    });

    test('1.6b-2b AC-19 a member that joins a team of higher priority gets one idle order from its old team', () => {
        const owner = house('ai');
        const low = teamType([E1(1)], { priority: 1 });
        const high = teamType([E1(1)], { priority: 5 });
        const game = setup(low, owner).game;
        const lowTeam = game.teams[0];
        const highTeam = createTeam(game, high, owner)!;
        const soldier = inf(owner);
        expect(lowTeam.addMember(soldier)).toBe(true);
        onAttack(soldier);
        expect(highTeam.addMember(soldier)).toBe(true);
        expect(soldier.team === highTeam).toBe(true);
        expect({ calls: soldier.unitOrderTrait.calls, guardMode: soldier.guardMode }).toEqual({ calls: IDLE, guardMode: false });
    });
});

// ---------------------------------------------------------------------------------------------
// The real game (AC-20..AC-25)
// ---------------------------------------------------------------------------------------------

const TIMEOUT_MS = 120_000;
const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[TeamMemberOrders] gameres-export not found; AC-20..AC-25 skipped. Searched: ${gameRes.searched.join(', ')}`);
}

describe.skipIf(!gameRes.dir)('team-member-orders in a real game (xeb5 skirmish)', () => {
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
                gameId: 'team-member-orders', timestamp: 1_765_670_400_000, localPlayerName: 'Human',
            });
            game.start();
            return game;
        })();
        return shared;
    }

    const ai = (game: any) => game.getCombatants().find((p: any) => p.isAi);
    const human = (game: any) => game.getCombatants().find((p: any) => !p.isAi);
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
    function spawnBuilding(game: any, player: any, name: string, tile: any) {
        const obj = game.createObject(ObjectType.Building, name);
        game.changeObjectOwner(obj, player);
        game.spawnObject(obj, tile);
        return obj;
    }

    test('1.6b-2b AC-20 a destroyed team leaves its moving vehicle on Move: the MoveTask still runs after one tick', async () => {
        const game = await xeb5Game();
        const { MoveTask } = await import('@/game/gameobject/task/move/MoveTask');
        const owner = ai(game);
        const vehicle = spawnUnit(game, owner, 'HTNK', ObjectType.Vehicle, near(game, owner, 4, 4));
        const team = createTeam(game, teamType([entry(1, ObjectType.Vehicle, 'HTNK')]), owner)!;
        expect(team.addMember(vehicle)).toBe(true);
        // 1.6c (SPEC-TEAM-89, -90): the first update starts the full team, and its running gate runs
        // the regroup form, which gives a member within the stray QueueMission(Guard) (c:619477-619478).
        // The Move order is given after that update, so the team holds a member on Move when it dies.
        game.update();
        vehicle.unitOrderTrait.addTask(new MoveTask(game, near(game, owner, 12, 12), false));
        game.update();
        expect(vehicle.unitOrderTrait.isIdle()).toBe(false);
        const move = vehicle.unitOrderTrait.getTasks().find((task: any) => task instanceof MoveTask);
        team.destroy();
        game.update();
        // 1.6b-2b-3 (SPEC-TEAM-75): the NavCom (+0x5A4) gives Move (0x738970 c:679309-679312), and
        // LiberateMember does not clear +0x5A4 (c:618674-618677), so the vehicle drives on.
        // Before 1.6b-2b-3 the port's Stop cancelled the MoveTask here.
        const tasks = vehicle.unitOrderTrait.getTasks();
        expect({ team: vehicle.team === undefined, running: move !== undefined && tasks.includes(move), cancelling: move?.isCancelling() })
            .toEqual({ team: true, running: true, cancelling: false });
    }, TIMEOUT_MS);

    test('1.6b-2b AC-21 a real ORCA at 0 ammo cannot join', async () => {
        const game = await xeb5Game();
        const owner = ai(game);
        const orca = spawnUnit(game, owner, 'ORCA', ObjectType.Aircraft, near(game, owner, 5, -4));
        const team = createTeam(game, teamType([ORCA(1)]), owner)!;
        expect({ weapon: orca.primaryWeapon !== undefined, ammo: orca.ammo > 0 }).toEqual({ weapon: true, ammo: true });
        expect(team.canJoin(orca)).toBe(true);
        orca.ammoTrait.ammo = 0;
        expect(team.canJoin(orca)).toBe(false);
    }, TIMEOUT_MS);

    test('1.6b-2b AC-22 a real vehicle that holds a reservation at a real dock cannot join', async () => {
        const game = await xeb5Game();
        const owner = ai(game);
        const refinery = spawnBuilding(game, owner, 'NAREFN', near(game, owner, -8, 4));
        const vehicle = spawnUnit(game, owner, 'HTNK', ObjectType.Vehicle, near(game, owner, -4, 9));
        const team = createTeam(game, teamType([entry(1, ObjectType.Vehicle, 'HTNK')]), owner)!;
        expect(team.canJoin(vehicle)).toBe(true);
        refinery.dockTrait.reserveDockAt(vehicle, 0);
        expect(team.canJoin(vehicle)).toBe(false);
    }, TIMEOUT_MS);

    test('1.6b-2b AC-23 Game.unspawnObject removes a member with no idle order', async () => {
        const game = await xeb5Game();
        const owner = ai(game);
        const soldier = spawnUnit(game, owner, 'E1', ObjectType.Infantry, near(game, owner, 3, -6));
        const team = createTeam(game, teamType([E1(1)]), owner)!;
        expect(team.addMember(soldier)).toBe(true);
        let cancels = 0;
        const cancelAllTasks = soldier.unitOrderTrait.cancelAllTasks.bind(soldier.unitOrderTrait);
        soldier.unitOrderTrait.cancelAllTasks = () => {
            cancels++;
            cancelAllTasks();
        };
        game.unspawnObject(soldier);
        expect({ team: soldier.team === undefined, cancels }).toEqual({ team: true, cancels: 0 });
    }, TIMEOUT_MS);

    test('1.6b-2b AC-13 a member that Game.changeObjectOwner gives to a human house leaves its team, and on Guard keeps its queue', async () => {
        const game = await xeb5Game();
        const owner = ai(game);
        const soldier = spawnUnit(game, owner, 'E1', ObjectType.Infantry, near(game, owner, 3, -6));
        const loner = spawnUnit(game, owner, 'E1', ObjectType.Infantry, near(game, owner, 4, -6));
        const team = createTeam(game, teamType([E1(1)]), owner)!;
        expect(team.addMember(soldier)).toBe(true);
        const count = (unit: any) => {
            const box = { n: 0 };
            const cancelAllTasks = unit.unitOrderTrait.cancelAllTasks.bind(unit.unitOrderTrait);
            unit.unitOrderTrait.cancelAllTasks = () => {
                box.n++;
                cancelAllTasks();
            };
            return box;
        };
        const member = count(soldier);
        const baseline = count(loner);
        // 0x4DBED0 c:182885-182886: LiberateMember(-1, 0) after ProcessCapture, for a human house.
        // The port's owner change cancels tasks by itself, so a unit with no team is the baseline.
        // 1.6b-2b-3: the soldier is idle, so on Guard, and EnterIdleMode 0x51CBA0 returns before
        // any order (c:239503-239509): no cancel beyond the baseline. Before 1.6b-2b-3 the port's
        // Stop added one.
        game.changeObjectOwner(loner, human(game));
        game.changeObjectOwner(soldier, human(game));
        expect({ team: soldier.team === undefined, extra: member.n - baseline.n }).toEqual({ team: true, extra: 0 });
    }, TIMEOUT_MS);

    /** A Floating Disc member of the computer house over a drainable building of the human. */
    async function discOverBuilding(dx: number, dy: number) {
        const game = await xeb5Game();
        const owner = ai(game);
        const victim = human(game);
        const name = ['NAPOWR', 'GAPOWR', 'NAREFN', 'GAREFN'].find((n) => game.rules.getBuilding(n).drainable)!;
        const building = spawnBuilding(game, victim, name, near(game, victim, dx, dy));
        const disc = spawnUnit(game, owner, 'DISK', ObjectType.Vehicle, building.tile);
        const weapon = [disc.primaryWeapon, disc.secondaryWeapon].find((w: any) => w?.rules.drainWeapon);
        const team = createTeam(game, teamType([entry(1, ObjectType.Vehicle, 'DISK')]), owner)!;
        expect(team.addMember(disc)).toBe(true);
        expect({ name: name !== undefined, weapon: weapon !== undefined }).toEqual({ name: true, weapon: true });
        return { game, disc, building, weapon, team };
    }

    test('1.6b-2b AC-24 a Floating Disc member that starts a drain holds no team', async () => {
        const { game, disc, building, weapon, team } = await discOverBuilding(-9, -9);
        // 0x70FD70 liberates with a4 = 1 (c:645964): the drainer gets no idle order, so its own
        // AttackTask, which starts the drain from Weapon.fire, is not cancelled (SPEC-TEAM-62).
        let cancels = 0;
        const cancelAllTasks = disc.unitOrderTrait.cancelAllTasks.bind(disc.unitOrderTrait);
        disc.unitOrderTrait.cancelAllTasks = () => {
            cancels++;
            cancelAllTasks();
        };
        disc.drainTrait.startDrain(building, weapon, game);
        expect({ draining: disc.drainTrait.isActive(), team: disc.team === undefined, total: team.total, cancels })
            .toEqual({ draining: true, team: true, total: 0, cancels: 0 });
    }, TIMEOUT_MS);

    test('1.6b-2b AC-25 the drain of a Floating Disc member holds after one tick', async () => {
        const { game, disc, building, weapon } = await discOverBuilding(-9, 6);
        disc.drainTrait.startDrain(building, weapon, game);
        game.update();
        expect(disc.drainTrait.isActive()).toBe(true);
    }, TIMEOUT_MS);
});
