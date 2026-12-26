import type { Game } from '../Game';
import type { ActionQueue } from '../action/ActionQueue';
import type { MissionEntry } from '../gameopts/CampaignGameOpts';
import { encode, restore, type Snapshot } from './index';

export interface CampaignInput {
    gameId: string;
    timestamp: number;
    entry: Omit<MissionEntry, 'timestamp' | 'gameId'>;
    /** Runtime multiplier before the menu requested a pause. */
    speed: number;
}

export type CampaignSave = CampaignInput & { snapshot: Snapshot };

export function resumeSnapshot(game: Game, save: { snapshot: Snapshot; speed: number }): void {
    game.start();
    restore(game, save.snapshot);
    game.speed.value = game.desiredSpeed.value = save.speed;
}

/** The caller owns the fresh game and attaches the screen only after this returns. */
export function resumeCampaign(game: Game, save: CampaignSave): void {
    resumeSnapshot(game, save);
    const expected = save.entry;
    const actual = game.gameOpts.campaign;
    const globals = actual?.carryOver?.globals;
    const wanted = expected.carryOver?.globals;
    if (!actual || Object.keys(actual).some(key => !['scenario', 'difficulty', 'campaignId', 'carryOver'].includes(key)) ||
        (actual.carryOver !== undefined && (!Array.isArray(globals) ||
            Object.keys(actual.carryOver).some(key => key !== 'globals'))) ||
        actual.scenario !== expected.scenario || actual.difficulty !== expected.difficulty ||
        actual.campaignId !== expected.campaignId || globals?.length !== wanted?.length ||
        wanted?.some((value, index) => value !== globals?.[index])) {
        throw new Error('Snapshot differs from campaign input');
    }
}

export function pauseForSave(game: Game, queue: ActionQueue, turn: () => void) {
    const ready = () => game.speed.value === Number.EPSILON && !queue.getLast();
    if (!ready()) turn();
    if (!ready()) throw new Error('Campaign must pause and finish pending actions before saving');
}

export function captureCampaign(game: Game, input: CampaignInput, queue: ActionQueue, turn: () => void): CampaignSave {
    pauseForSave(game, queue, turn);
    return { ...input, snapshot: encode(game) };
}
