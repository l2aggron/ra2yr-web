import { describe, expect, test } from 'bun:test';
// Game sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { Game } from '@/game/Game';
import { GameApi } from '@/game/api/GameApi';
import { Alliances, AllianceStatus } from '@/game/Alliances';
import { Country } from '@/game/Country';
import { Player } from '@/game/Player';
import { PlayerList } from '@/game/PlayerList';
import { AiDifficulty } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID, OBS_COUNTRY_ID } from '@/game/gameopts/constants';

// Task yr-ai-team-alliance-missing. Retail MPGameModeClass::AllyTeams
// (gamemd.exe 0x5D74A0, decompile export "HouseClass_InitAlliances") walks
// every pair of houses whose HouseType is not MultiplayPassive (+0x34 -> +0x1A6)
// and whose lobby team (+0x1605C) is the same and not -1/-2, and calls
// HouseClass::MakeAlly (0x4F9B70) in BOTH directions with announce=0. A bot is
// a house like any other: the loop does not look at IsHumanPlayer, so two bots
// on one lobby team start allied. Game.createInitialTeams is the port of that
// loop, and every consumer reads the result through Alliances.areAllied.

const playable = new Country({
    id: 'Americans', side: 'GDI', name: 'Americans', multiplay: true, multiplayPassive: false,
    veteranAircraft: [], veteranInfantry: [], veteranUnits: [], getCountry: () => undefined as any,
});

interface Seat { teamId: number; countryId?: number }

/**
 * A Game with the real createInitialTeams / getAiPlayerName / getPlayerByName
 * / init, a real PlayerList and a real Alliances. `humans` and `bots` are the
 * lobby seats; the bots sit in aiPlayers[1..] like the skirmish lobby puts them.
 */
function makeGame(humans: Seat[], bots: Seat[], alliesAllowed = true, maxSlots = 4) {
    const playerList = new PlayerList();
    const alliances = new Alliances(playerList);
    const game: any = Object.create(Game.prototype);
    game.playerList = playerList;
    game.alliances = alliances;
    game.traits = { filter: () => [] };
    const allianceEvents: any[] = [];
    game.events = { dispatch: (e: any) => allianceEvents.push(e) };
    game.rules = { mpDialogSettings: { alliesAllowed } };
    game.gameOpts = {
        maxSlots,
        credits: 10000,
        humanPlayers: humans.map((h, i) => ({ name: `Human ${i + 1}`, countryId: h.countryId ?? 0, colorId: i, startPos: i, teamId: h.teamId })),
        aiPlayers: [undefined, ...bots.map((b, i) => ({ difficulty: AiDifficulty.Brutal, countryId: b.countryId ?? 0, colorId: 4 + i, startPos: 4 + i, teamId: b.teamId }))],
    };
    game.gameOpts.humanPlayers.forEach((h: any) => {
        playerList.addPlayer(new Player(h.name, h.countryId === OBS_COUNTRY_ID ? undefined : playable));
    });
    game.gameOpts.aiPlayers.forEach((ai: any) => {
        if (!ai) return;
        const p = new Player(game.getAiPlayerName(ai), playable);
        p.isAi = true;
        playerList.addPlayer(p);
    });
    const bot = (i: number) => playerList.getPlayerByName(`@@AI${i + 2}@@`);
    return { game, alliances, bot, allianceEvents, human: (i: number) => playerList.getPlayerByName(`Human ${i + 1}`) };
}

/** Game.init with the map/world steps stubbed: only the alliance gate is real. */
function runInit(game: any) {
    game.createMapObjects = () => undefined;
    game.assignSecretLabProduction = () => undefined;
    game.createPlayerInitialUnits = () => undefined;
    game.map = { terrain: { computeAllPassabilityGraphs: () => undefined } };
    game.mapShroudTrait = { init: () => undefined };
    game.crateGeneratorTrait = { init: () => undefined };
    Game.prototype.init.call(game, undefined);
}

describe('initial team alliances (yr-ai-team-alliance-missing)', () => {
    test('AC-1: two bots on one lobby team start allied, the third team does not', () => {
        // Local player observes; bots: team 0, team 0, team 1 (the owner's setup).
        const { game, alliances, bot, allianceEvents } = makeGame(
            [{ teamId: 1, countryId: OBS_COUNTRY_ID }],
            [{ teamId: 0 }, { teamId: 0 }, { teamId: 1 }]);
        runInit(game);
        expect(alliances.areAllied(bot(0), bot(1))).toBe(true);
        expect(alliances.areAllied(bot(1), bot(0))).toBe(true);
        expect(alliances.areAllied(bot(0), bot(2))).toBe(false);
        expect(alliances.areAllied(bot(1), bot(2))).toBe(false);
        // Exactly one alliance, announced once as formed.
        expect(alliances.debugGetState().length).toBe(1);
        expect(allianceEvents.length).toBe(1);
    });

    test('AC-1: the team letter does not depend on the map size (team D on a 3-player map)', () => {
        // The lobby always offers teams A-D (PregameController maxTeams: 4), and
        // retail AllyTeams compares the team ids of every house pair with no
        // bound from the map. On Break / Killer / YuriPlot (MaxPlayers=3) an
        // observer can seat three bots; two of them on team D (id 3) and one
        // on team A must give one alliance, D-D.
        const { game, alliances, bot } = makeGame(
            [{ teamId: NO_TEAM_ID, countryId: OBS_COUNTRY_ID }],
            [{ teamId: 3 }, { teamId: 3 }, { teamId: 0 }],
            true, 3);
        runInit(game);
        expect(alliances.areAllied(bot(0), bot(1))).toBe(true);
        expect(alliances.areAllied(bot(0), bot(2))).toBe(false);
        expect(alliances.areAllied(bot(1), bot(2))).toBe(false);
        expect(alliances.debugGetState().length).toBe(1);
    });

    test('AC-1: the alliance list keeps the old creation order (ascending team, seat order), so the sync hash is unchanged', () => {
        // Seats A0, B1, A2, B3 on a 4-player map. The pre-fix loop walked
        // teamId 0..maxSlots-1 and paired members in seat order, giving
        // [AI2-AI4, AI3-AI5], each pair (earlier seat, later seat). Every team
        // id here is below maxSlots, so the fix must reproduce that list exactly:
        // Alliances.getHash hashes it in order, and a different order desyncs
        // clients and replays.
        const { game, alliances, bot } = makeGame(
            [{ teamId: NO_TEAM_ID, countryId: OBS_COUNTRY_ID }],
            [{ teamId: 0 }, { teamId: 1 }, { teamId: 0 }, { teamId: 1 }]);
        runInit(game);
        expect(alliances.debugGetState().map((a) => [a.first.name, a.second.name])).toEqual([
            [bot(0).name, bot(2).name],
            [bot(1).name, bot(3).name],
        ]);
        const reference = new Alliances(game.playerList);
        reference.setAlliance(bot(0), bot(2), AllianceStatus.Formed);
        reference.setAlliance(bot(1), bot(3), AllianceStatus.Formed);
        expect(alliances.getHash()).toBe(reference.getHash());
    });

    test('AC-1: a human and a bot on one team ally the same way, NO_TEAM_ID allies nobody', () => {
        const { game, alliances, bot, human } = makeGame(
            [{ teamId: 2 }],
            [{ teamId: 2 }, { teamId: NO_TEAM_ID }, { teamId: NO_TEAM_ID }]);
        runInit(game);
        expect(alliances.areAllied(human(0), bot(0))).toBe(true);
        expect(alliances.areAllied(bot(1), bot(2))).toBe(false);
        expect(alliances.debugGetState().length).toBe(1);
    });

    test('AC-2: the bot API hostile sets exclude the ally and keep the enemy', () => {
        const { game, bot } = makeGame(
            [{ teamId: 1, countryId: OBS_COUNTRY_ID }],
            [{ teamId: 0 }, { teamId: 0 }, { teamId: 1 }]);
        runInit(game);
        let nextId = 1;
        const objects: any[] = [];
        const own = (owner: Player, name: string) => {
            const obj: any = {
                id: nextId++, name, owner, rules: { name }, tile: { rx: 0, ry: 0 }, tileElevation: 0,
                isSpawned: true, isDestroyed: false, isTechno: () => true,
            };
            objects.push(obj);
            return obj;
        };
        const allyTank = own(bot(1), 'MTNK');
        const allyYard = own(bot(1), 'GACNST');
        const enemyTank = own(bot(2), 'HTNK');
        const ownTank = own(bot(0), 'MTNK');
        game.world = { getAllObjects: () => objects };
        game.getWorld = () => game.world;
        // Everything is in plain view: only the alliance filter can drop an object.
        game.mapShroudTrait = { getPlayerShroud: () => ({ isShrouded: () => false }) };
        game.map = { tileOccupation: { calculateTilesForGameObject: (tile: any) => [tile] } };
        const api = new GameApi(game, false);
        for (const kind of ['enemy', 'hostile'] as const) {
            const ids = api.getVisibleUnits(bot(0).name, kind);
            expect(ids).toContain(enemyTank.id);
            expect(ids).not.toContain(allyTank.id);
            expect(ids).not.toContain(allyYard.id);
            expect(ids).not.toContain(ownTank.id);
        }
        expect(api.areAlliedPlayers(bot(0).name, bot(1).name)).toBe(true);
        expect(api.areAlliedPlayers(bot(0).name, bot(2).name)).toBe(false);
        // The engine-side predicate every auto-target / retaliate / crush test reads.
        expect(game.areFriendly(ownTank, allyTank)).toBe(true);
        expect(game.areFriendly(ownTank, enemyTank)).toBe(false);
    });

    test('AC-4: with AlliesAllowed=no the same lobby teams form no alliance', () => {
        const { game, alliances, bot } = makeGame(
            [{ teamId: 1, countryId: OBS_COUNTRY_ID }],
            [{ teamId: 0 }, { teamId: 0 }, { teamId: 1 }],
            false);
        runInit(game);
        expect(alliances.areAllied(bot(0), bot(1))).toBe(false);
        expect(alliances.debugGetState().length).toBe(0);
    });
});
