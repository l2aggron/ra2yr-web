// yr-port 1.6b-2a team-zone: the team centre CalcCenter 0x6EAEE0 (the zone +0x34 and the closest
// member +0x38), its callers, the threat sum +0x4C, a member that changes owner (0x4DBED0) and
// the pointer expiry 0x6EAE60 (kflow/tasks/ACTIVE/team-zone, AC-1..AC-25; spec
// kflow/specs/teams-scripts.md SPEC-TEAM-51..58). Addresses are gamemd.exe 1.001.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { createTeam, forgetTeamObject, pushTeamsHash, type Team } from '@/game/team/Team';
import { E1, house, inf, jet, MTNK, ORCA, setup, tank, teamType, type FakeObject } from '@/test/game/teamFakes';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

/** The lepton coordinate of the centre of cell `n`. */
const at = (n: number) => n * 256 + 128;

/** A team with no waypoint and `members` joined in order (the last one heads the list). */
function teamOf(type = teamType([E1(6)]), place: (owner: ReturnType<typeof house>) => FakeObject[]) {
    const s = setup(type);
    const members = place(s.owner);
    for (const member of members) {
        expect(s.team.addMember(member)).toBe(true);
    }
    return { ...s, members };
}

/** Every member counts in the centre (the initiated mark +0x689 on). */
function initiateAll(team: Team) {
    for (const member of team.members) {
        member.teamInitiated = true;
    }
}

describe('CalcCenter 0x6EAEE0: the centre (SPEC-TEAM-51)', () => {
    test('1.6b-2 AC-1 the first member of a team with no zone: the zone is its tile', () => {
        const { game, team, members: [first] } = teamOf(undefined, (o) => [inf(o, { x: 5 * 256 + 10, y: 7 * 256 + 20 })]);
        expect(team.zone).toBe(game.tileAt(5, 7));
        expect(team.closestMember).toBe(first);
    });

    test('1.6b-2 AC-2 members at x 300 and 901: the zone rx is trunc(600/256) = 2', () => {
        const { game, team } = teamOf(undefined, (o) => [inf(o, { x: 300, y: 128 }), inf(o, { x: 901, y: 128 })]);
        initiateAll(team);
        team.calcCenter();
        expect(team.zone).toBe(game.tileAt(2, 0));
    });

    test('1.6b-2 AC-3 a vehicle member with the initiated mark off is not in the centre', () => {
        const { game, team, members: [, second] } = teamOf(teamType([MTNK(3)]), (o) => [tank(o, { x: 300, y: 128 }), tank(o, { x: 2000, y: 128 })]);
        expect(second.teamInitiated).toBe(false);
        team.calcCenter();
        expect(team.zone).toBe(game.tileAt(1, 0));
        // Control: with the mark on, the centre is (300 + 2000) / 2 = 1150, cell 4.
        second.teamInitiated = true;
        team.calcCenter();
        expect(team.zone).toBe(game.tileAt(4, 0));
    });

    test('1.6b-2 AC-4 an aircraft member with the initiated mark off is in the centre (WhatAmI 2)', () => {
        const { game, team, members: [, aircraft] } = teamOf(teamType([E1(1), ORCA(1)]), (o) => [inf(o, { x: 300, y: 128 }), jet(o, { x: 2000, y: 128 })]);
        expect(aircraft.teamInitiated).toBe(false);
        team.calcCenter();
        expect(team.zone).toBe(game.tileAt(4, 0));
    });

    // FootClass 0x4DBFD0 (vtable +0x4E0, c:182912-182921). Its first test, `!GetWeapon(0)`, never
    // holds: TechnoClass::GetWeapon 0x70E140 returns 0 only for index -1 (asm:1347380), so a member
    // with no primary weapon is not doubled by it. The live tests are TechLevel -1, DeploysInto
    // and the Speed byte +0x678 <= 13.
    function weighted(guardSlower: boolean, rules: Partial<FakeObject['rules']>) {
        const { game, team } = teamOf(teamType([E1(2)], { guardSlower }), (o) => [inf(o, { x: at(0), y: 128, rules }), inf(o, { x: at(3), y: 128 })]);
        initiateAll(team);
        team.calcCenter();
        // Once: (128 + 896) / 2 = 512, cell 2. Twice: (2 * 128 + 896) / 3 = 384, cell 1.
        return team.zone === game.tileAt(1, 0) ? 2 : team.zone === game.tileAt(2, 0) ? 1 : NaN;
    }

    test('1.6b-2 AC-5 GuardSlower=yes weighs twice a member whose type passes 0x4DBFD0', () => {
        expect(weighted(true, { techLevel: -1 })).toBe(2);
        expect(weighted(true, { deploysInto: 'GACNST' })).toBe(2);
        expect(weighted(true, { speedByte: 13 })).toBe(2);
        // Speed=6 gives the byte 15: weighed once. No primary weapon alone: weighed once.
        expect(weighted(true, { speedByte: 15 })).toBe(1);
        expect(weighted(true, {})).toBe(1);
    });

    test('1.6b-2 AC-6 GuardSlower=no weighs that member once', () => {
        expect(weighted(false, { techLevel: -1 })).toBe(1);
        expect(weighted(false, { speedByte: 0 })).toBe(1);
    });

    test('a dead, a hit-point-less, a limbo and an unspawned member are not in the centre', () => {
        const { game, team, members } = teamOf(undefined, (o) => [inf(o, { x: at(2), y: 128 }), ...[0, 1, 2, 3].map(() => inf(o, { x: at(20), y: 128 }))]);
        initiateAll(team);
        const [dead, hurt, limbo, unspawned] = members.slice(1);
        dead.isDestroyed = true;
        hurt.hitPoints = 0;
        limbo.limboData = {};
        unspawned.isSpawned = false;
        team.calcCenter();
        expect(team.zone).toBe(game.tileAt(2, 0));
    });

    test('no eligible member: no zone and no closest member', () => {
        const { team, members: [only] } = teamOf(undefined, (o) => [inf(o, { x: at(2), y: 128 })]);
        only.hitPoints = 0;
        team.calcCenter();
        expect({ zone: team.zone, closest: team.closestMember }).toEqual({ zone: undefined, closest: undefined });
    });
});

describe('CalcCenter 0x6EAEE0: the closest member (SPEC-TEAM-52, -53)', () => {
    test('1.6b-2 AC-7 with no focus the closest member is the last eligible member in list order', () => {
        const { team, members: [a, b, c] } = teamOf(undefined, (o) => [inf(o, { x: at(10), y: 128 }), inf(o, { x: at(0), y: 128 }), inf(o, { x: at(4), y: 128 })]);
        expect(team.members).toEqual([c, b, a]);
        a.teamInitiated = false;
        b.teamInitiated = true;
        c.teamInitiated = true;
        team.calcCenter();
        expect(team.closestMember).toBe(b);
        // Control: with a eligible, the oldest member wins.
        a.teamInitiated = true;
        team.calcCenter();
        expect(team.closestMember).toBe(a);
    });

    test('1.6b-2 AC-8 a type with Passengers above 0 and Naval=yes is skipped by the closest search', () => {
        const navalTransport = { passengers: 4, naval: true };
        const { team, members: [a, b] } = teamOf(teamType([MTNK(3)]), (o) => [tank(o, { x: at(0), y: 128, rules: navalTransport }), tank(o, { x: at(4), y: 128 })]);
        initiateAll(team);
        team.calcCenter();
        expect(team.closestMember).toBe(b);
        // Control: a land transport (Naval=no) is a candidate, and as the last one it wins.
        a.rules.naval = false;
        team.calcCenter();
        expect(team.closestMember).toBe(a);
    });

    test('1.6b-2 AC-9 the closest search skips every member: the closest member is the list head', () => {
        const navalTransport = { passengers: 4, naval: true };
        const { team, members: [, b] } = teamOf(teamType([MTNK(3)]), (o) => [tank(o, { x: at(0), y: 128, rules: navalTransport }), tank(o, { x: at(4), y: 128, rules: navalTransport })]);
        initiateAll(team);
        team.calcCenter();
        expect(team.members[0]).toBe(b);
        expect(team.closestMember).toBe(b);
    });

    test('1.6b-2 AC-10 another ground object on the centre tile: the zone is the closest member', () => {
        const { game, team, members: [a] } = teamOf(undefined, (o) => [inf(o, { x: at(0), y: 128 }), inf(o, { x: at(4), y: 128 })]);
        initiateAll(team);
        team.calcCenter();
        expect(team.zone).toBe(game.tileAt(2, 0));
        game.occupants.push({ rx: 2, ry: 0, isTechno: () => true, isTerrain: () => false });
        team.calcCenter();
        expect(team.zone).toBe(a);
        expect(team.closestMember).toBe(a);
    });

    test('a tree on the centre tile blocks it; an object that is neither techno nor terrain does not', () => {
        const { game, team, members: [a] } = teamOf(undefined, (o) => [inf(o, { x: at(0), y: 128 }), inf(o, { x: at(4), y: 128 })]);
        initiateAll(team);
        game.occupants.push({ rx: 2, ry: 0, isTechno: () => false, isTerrain: () => false });
        team.calcCenter();
        expect(team.zone).toBe(game.tileAt(2, 0));
        game.occupants.push({ rx: 2, ry: 0, isTechno: () => false, isTerrain: () => true });
        team.calcCenter();
        expect(team.zone).toBe(a);
    });

    test('1.6b-2 AC-11 the centre tile is impassable for the closest member: the zone is that member', () => {
        const { game, team, members: [a] } = teamOf(undefined, (o) => [inf(o, { x: at(0), y: 128 }), inf(o, { x: at(4), y: 128 })]);
        initiateAll(team);
        game.impassable.add('2,0');
        team.calcCenter();
        expect(team.zone).toBe(a);
    });
});

describe('the callers of CalcCenter (SPEC-TEAM-54)', () => {
    test('1.6b-2 AC-12 a member joins a team that has a zone: the zone stays', () => {
        const { game, team, owner } = teamOf(undefined, (o) => [inf(o, { x: at(3), y: 128 })]);
        const zone = team.zone;
        expect(zone).toBe(game.tileAt(3, 0));
        const late = inf(owner, { x: at(30), y: 128 });
        late.teamInitiated = true;
        team.addMember(late);
        expect(team.zone).toBe(zone);
    });

    test('1.6b-2 AC-13 a running team: the update recomputes the zone', () => {
        const { game, team, members } = teamOf(teamType([E1(2)]), (o) => [inf(o, { x: at(0), y: 128 }), inf(o, { x: at(2), y: 128 })]);
        team.update();
        expect(team.isRunning).toBe(true);
        expect(team.zone).toBe(game.tileAt(1, 0));
        team.isReforming = false;
        for (const member of members) {
            member.x += 10 * 256;
        }
        team.update();
        expect(team.zone).toBe(game.tileAt(11, 0));
    });

    test('1.6b-2 AC-14 a team that neither runs nor reforms and has a zone and a closest member keeps the zone', () => {
        const { game, team, members: [only] } = teamOf(teamType([E1(3)]), (o) => [inf(o, { x: at(3), y: 128 })]);
        only.x = at(9);
        team.update();
        expect({ running: team.isRunning, reforming: team.isReforming }).toEqual({ running: false, reforming: false });
        expect(team.zone).toBe(game.tileAt(3, 0));
        // Control: an empty zone is recomputed.
        team.zone = undefined;
        team.update();
        expect(team.zone).toBe(game.tileAt(9, 0));
    });

    test('a team with no member loses its zone at an update: CalcCenter clears it first (c:617618-617619)', () => {
        const { game, team } = setup(teamType([E1(3)]));
        team.zone = game.tileAt(4, 4);
        team.update();
        expect({ zone: team.zone, closest: team.closestMember }).toEqual({ zone: undefined, closest: undefined });
    });

    test('1.6b-2 AC-15 a team with members stops: the stop recomputes the zone', () => {
        const { game, team, members } = teamOf(teamType([E1(2)]), (o) => [inf(o, { x: at(0), y: 128 }), inf(o, { x: at(2), y: 128 })]);
        initiateAll(team);
        for (const member of members) {
            member.x += 6 * 256;
        }
        (team as any).stop();
        expect(team.zone).toBe(game.tileAt(7, 0));
        // Control: with no member the stop empties the zone.
        for (const member of [...team.members]) {
            team.liberateMember(member);
        }
        team.zone = game.tileAt(7, 0);
        (team as any).stop();
        expect(team.zone).toBeUndefined();
    });

    test('1.6b-2 AC-16 the zone is a member and no waypoint is set: the recruit measures from that member', () => {
        const { game, team, owner, members: [m] } = teamOf(teamType([E1(2)]), (o) => [inf(o, { x: 20 * 256 + 10, y: 128 })]);
        game.occupants.push({ rx: 20, ry: 0, isTechno: () => true, isTerrain: () => false });
        team.zone = undefined;
        team.calcCenter();
        expect(team.zone).toBe(m);
        // 100 leptons from the member, 218 from the cell centre 5248; 238 from the member, 120 from the centre.
        const nearMember = inf(owner, { x: 5030, y: 128 });
        const nearCellCentre = inf(owner, { x: 5368, y: 128 });
        expect(team.recruit(0)).toBe(true);
        expect([nearMember.team, nearCellCentre.team]).toEqual([team, undefined]);
    });
});

describe('the threat sum +0x4C (SPEC-TEAM-55)', () => {
    test('1.6b-2 AC-17 a member joins: the threat rises by its ThreatPosed', () => {
        const { team, owner } = setup(teamType([E1(3)]));
        expect(team.threat).toBe(0);
        team.addMember(inf(owner, { rules: { threatPosed: 7 } }));
        team.addMember(inf(owner, { rules: { threatPosed: 11 } }));
        expect(team.threat).toBe(18);
    });

    test('1.6b-2 AC-18 a member leaves: the threat drops by its ThreatPosed', () => {
        const { team, owner } = setup(teamType([E1(3)]));
        const a = inf(owner, { rules: { threatPosed: 7 } });
        team.addMember(a);
        team.addMember(inf(owner, { rules: { threatPosed: 11 } }));
        team.liberateMember(a);
        expect(team.threat).toBe(11);
    });
});

describe('PointerExpired 0x6EAE60 (SPEC-TEAM-58)', () => {
    test('forgetTeamObject clears the zone and the closest member that are the object', () => {
        const { game, team, members: [a, b] } = teamOf(undefined, (o) => [inf(o, { x: at(0), y: 128 }), inf(o, { x: at(0), y: 128 })]);
        expect(team.zone).toBe(a);
        expect(team.closestMember).toBe(a);
        forgetTeamObject(game, b);
        expect(team.zone).toBe(a);
        forgetTeamObject(game, a);
        expect({ zone: team.zone, closest: team.closestMember }).toEqual({ zone: undefined, closest: undefined });
    });
});

describe('pushTeamsHash with the zone, the threat and the closest member (SPEC-TEAM-50)', () => {
    // Layout with no tag: count, TeamType, house, tick, flags, six counts, total, cursor, tag -1,
    // then the zone from index 14.
    const ZONE = 14;

    test('1.6b-2 AC-24 the zone is a member: the hash writes -2 then the member id', () => {
        const { game, team, members: [a] } = teamOf(undefined, (o) => [inf(o, { x: at(0), y: 128 }), inf(o, { x: at(0), y: 128 })]);
        expect(team.zone).toBe(a);
        const out: number[] = [];
        pushTeamsHash(out, game);
        expect(out.slice(ZONE, ZONE + 2)).toEqual([-2, a.id]);
        // Then the threat and the closest member's id.
        expect(out.slice(ZONE + 2, ZONE + 4)).toEqual([0, a.id]);
    });

    test('the zone is a tile: rx, ry; no zone: -1; no closest member: -1', () => {
        const { game, team } = setup(teamType([E1(3)]));
        const empty: number[] = [];
        pushTeamsHash(empty, game);
        expect(empty.slice(ZONE, ZONE + 3)).toEqual([-1, 0, -1]);
        team.zone = game.tileAt(5, 6);
        const tile: number[] = [];
        pushTeamsHash(tile, game);
        expect(tile.slice(ZONE, ZONE + 4)).toEqual([5, 6, 0, -1]);
    });

    test('1.6b-2 AC-25 the hash changes when the threat changes', () => {
        const { game, team } = setup(teamType([E1(3)]));
        const before: number[] = [];
        pushTeamsHash(before, game);
        team.threat += 5;
        const after: number[] = [];
        pushTeamsHash(after, game);
        expect(after).not.toEqual(before);
    });
});

// ---------------------------------------------------------------------------------------------
// The real game (AC-19..AC-23)
// ---------------------------------------------------------------------------------------------

const TIMEOUT_MS = 120_000;
const gameRes = locateGameRes();
if (!gameRes.dir) {
    console.warn(`[TeamZone] gameres-export not found; AC-19..AC-23 in a real game skipped. Searched: ${gameRes.searched.join(', ')}`);
}

describe.skipIf(!gameRes.dir)('team-zone in a real game (xeb5 skirmish)', () => {
    // The assertions compare ids and booleans: a failing match on a game object makes bun print
    // the object graph of the whole game (measured: a 64 GB allocation and a crash).

    /** One game for the block: a human and two computer houses. */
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
            const ai = (startPos: number, colorId: number) => ({ difficulty: AiDifficulty.Brutal, countryId: countries.indexOf('Russians'), colorId, startPos, teamId: NO_TEAM_ID });
            return createHeadlessGame({
                mapFile,
                gameOpts: {
                    gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
                    buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
                    multiEngineer: false, noDogEngiKills: false, mapName: 'xeb5.map', mapTitle: 'xeb5.map', mapDigest: '',
                    mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
                    humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
                    aiPlayers: [ai(1, 1), ai(2, 2), undefined],
                } as any,
                gameId: 'team-zone', timestamp: 1_765_670_400_000, localPlayerName: 'Human',
            });
        })();
        return shared;
    }

    /** `n` spawned E1 of the first computer house on one tile, in a fresh team that holds them. */
    function membersAndTeam(game: any, n: number, dx = 3) {
        const owner = game.getCombatants().find((p: any) => p.isAi);
        const rules = game.rules.getObject('E1', ObjectType.Infantry);
        const start = game.map.startingLocations[owner.startLocation];
        const tile = game.map.tiles.getByMapCoords(start.x + dx, start.y + 3);
        const soldiers: any[] = [];
        for (let i = 0; i < n; i++) {
            const soldier = game.createUnitForPlayer(rules, owner);
            game.spawnObject(soldier, tile);
            soldiers.push(soldier);
        }
        const team = createTeam(game, teamType([E1(n)]), owner)!;
        for (const soldier of soldiers) {
            expect(team.addMember(soldier)).toBe(true);
        }
        return { soldiers, team, owner };
    }

    test('1.6b-2 AC-19 Game.changeObjectOwner gives a member to a human house: the member leaves its team', async () => {
        const game = await xeb5Game();
        const { soldiers: [soldier], team } = membersAndTeam(game, 1, 3);
        const human = game.getCombatants().find((p: any) => !p.isAi);
        game.changeObjectOwner(soldier, human);
        expect({ inTeam: soldier.team !== undefined, total: team.total, members: team.members.length }).toEqual({ inTeam: false, total: 0, members: 0 });
    }, TIMEOUT_MS);

    test('1.6b-2 AC-20 Game.changeObjectOwner gives a member to a computer house: the member stays', async () => {
        const game = await xeb5Game();
        const { soldiers: [soldier], team, owner } = membersAndTeam(game, 1, 4);
        const other = game.getCombatants().find((p: any) => p.isAi && p !== owner);
        expect(other).toBeDefined();
        game.changeObjectOwner(soldier, other);
        expect({ team: soldier.team === team, total: team.total }).toEqual({ team: true, total: 1 });
    }, TIMEOUT_MS);

    test('1.6b-2 AC-21 Game.changeObjectOwner gives a member to the neutral house: the member stays', async () => {
        const game = await xeb5Game();
        const { soldiers: [soldier], team } = membersAndTeam(game, 1, 5);
        const neutral = game.getCivilianPlayer();
        expect({ isAi: neutral.isAi, isNeutral: neutral.isNeutral }).toEqual({ isAi: false, isNeutral: true });
        game.changeObjectOwner(soldier, neutral);
        expect({ team: soldier.team === team, total: team.total }).toEqual({ team: true, total: 1 });
    }, TIMEOUT_MS);

    test('1.6b-2 AC-22 the object that is a team zone is destroyed: the team holds no zone', async () => {
        const game = await xeb5Game();
        // Two soldiers on one tile: the centre is that tile, the other soldier stands on it, so the
        // zone is the closest member, the first soldier (the only initiated one).
        const { soldiers: [first, second], team } = membersAndTeam(game, 2, 6);
        // Initiated, so LiberateMember does not empty the zone itself (SPEC-TEAM-21).
        second.teamInitiated = true;
        team.zone = undefined;
        team.calcCenter();
        expect(team.zone === first).toBe(true);
        game.destroyObject(first, undefined, true);
        expect({ zone: team.zone === undefined, members: team.members.map((m: any) => m.id) }).toEqual({ zone: true, members: [second.id] });
    }, TIMEOUT_MS);

    test('1.6b-2 AC-23 the object that is a team closest member is destroyed: the team holds no closest member', async () => {
        const game = await xeb5Game();
        const { soldiers: [only], team } = membersAndTeam(game, 1, 7);
        expect(team.closestMember === only).toBe(true);
        const zone = team.zone;
        expect(zone !== undefined).toBe(true);
        game.destroyObject(only, undefined, true);
        // A zone tile is not the object, so it stays; a zone that is the object goes.
        expect({ closest: team.closestMember === undefined, zone: team.zone === (zone === only ? undefined : zone) }).toEqual({ closest: true, zone: true });
    }, TIMEOUT_MS);
});
