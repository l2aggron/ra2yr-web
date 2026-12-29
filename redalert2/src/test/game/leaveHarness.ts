import '@/game/gameobject/trait/HarvesterTrait';
import { lossGame } from './lossHarness';
import { DropPlayerAction } from '@/game/action/DropPlayerAction';
import { AllianceStatus } from '@/game/Alliances';
import { Player } from '@/game/Player';
import { IniFile } from '@/data/IniFile';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import type { LeaveRule } from '@/game/gameopts/GameOpts';

function match() {
    const { game, soviet: lost, allied: first, spawn } = lossGame();
    lost.isAi = first.isAi = false;
    lost.credits = 101;
    game.playerList.addPlayer(new Player('Enemy', { id: 6, isPassive: () => false } as any, 6));
    game.rules.mpDialogSettings = { mustAlly: true, allyChangeAllowed: false };
    game.rules.combatDamage = { c4Warhead: 'Super' };
    const ini = new IniFile('[Super]\nVerses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%');
    game.rules.getWarhead = (name: string) => new WarheadRules(ini.getSection(name) as any);
    const ally = (player: Player) => game.alliances.setAlliance(lost, player, AllianceStatus.Formed);
    const action = new DropPlayerAction(game, first.name);
    action.player = lost;
    return { game, lost, first, spawn, ally, drop: () => action.process() };
}

export function fixedTeam(leaveRule: LeaveRule, leaveVote = false) {
    const setup = match();
    Object.assign(setup.game, {
        gameOpts: { leaveRule, leaveVote }, pendingDepartures: [], teams: [], afterTickCallbacks: [],
        botManager: { update() {} }, triggers: { update() {} }, countdownTimer: { update() {} },
        clearShroudedSelections() {}, checkGameEndConditions() {},
    });
    setup.game.rules.general.baseUnit = ['MTNK'];
    const best = new Player('Best', { id: 5, isPassive: () => false } as any, 5);
    best.isAi = false;
    best.score = 50;
    setup.game.playerList.addPlayer(best);
    setup.ally(setup.first);
    setup.ally(best);
    return { ...setup, best };
}

export const { dir } = locateGameRes();
export async function realTeam() {
    const mapFile = loadMapFile(await loadHeadlessEngine(dir!), 'xeb5.map');
    const gameOpts = {
        gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: false, superWeapons: false,
        buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
        multiEngineer: false, noDogEngiKills: false, mapName: 'xeb5.map', mapTitle: '', mapDigest: '',
        mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
        humanPlayers: ['Builder', 'Rich', 'Lost', 'Enemy'].map((name, i) =>
            ({ name, countryId: 0, teamId: i < 3 ? 0 : 1, colorId: i, startPos: i })),
        aiPlayers: [],
    };
    const game = await createHeadlessGame({ mapFile, gameOpts, gameId: 'leave', timestamp: 1765670400000, localPlayerName: 'Builder' });
    game.start();
    Object.assign(game.rules.mpDialogSettings, { mustAlly: true, allyChangeAllowed: false });
    return game;
}
