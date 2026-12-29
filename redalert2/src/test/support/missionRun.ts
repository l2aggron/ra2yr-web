import '@/game/gameobject/trait/HarvesterTrait';
import { EngineType } from '@/engine/EngineType';
import { walkMission } from './missionWalk';
import { ActionFactory } from '@/game/action/ActionFactory';
import { ActionFactoryReg } from '@/game/action/ActionFactoryReg';
import { ActionQueue } from '@/game/action/ActionQueue';
import { ActionsApi } from '@/game/api/ActionsApi';
import { SoloPlayTurnManager } from '@/network/gamestate/SoloPlayTurnManager';
import type { IdleResult, Step } from './missionSteps';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from './headlessGame';
export * from './missionWalk';

export async function openMission(map: string, gameId = 'seed1', edition = EngineType.YurisRevenge) {
    const { dir, searched } = locateGameRes();
    if (!dir) throw Error('Missing gameres-export in ' + searched.join(', '));
    const name = map + '.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(dir, edition), name);
    const game = await createHeadlessGame({ mapFile, gameOpts: createCampaignGameOpts(name, 6, 1),
        gameId, timestamp: 1765670400000, localPlayerName: mapFile.basic.player });
    game.start();
    return game;
}

export function runMission(game: any, path: Step[], goal: 'win' | 'lose', limitTicks = 4000, idleTicks = 0, idleResult?: IdleResult) {
    const factory = new ActionFactory();
    const name = game.localPlayer.name;
    new ActionFactoryReg().register(factory, game, name);
    const input = new ActionQueue();
    const turns = new SoloPlayTurnManager(game, game.localPlayer, input);
    const actions = new ActionsApi(game, factory, input, { name, getDebugMode: () => false });
    const walk = walkMission(game, actions, path, goal, limitTicks, idleTicks, idleResult);
    turns.init();
    try {
        while (true) {
            const step = walk.next();
            if (step.done) return step.value;
            turns.doGameTurn(0);
            if (game.currentTick % 200 === 0) Bun.gc(true);
        }
    } finally {
        walk.return(undefined!);
        turns.dispose();
    }
}
