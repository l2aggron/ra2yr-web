// A campaign map for the headless tests of map houses (rows 1.2a, 1.2b): a
// stock Battle map, xeb5.map, loses its own [Houses] and house sections so a
// fixture owns the whole house set, and gets campaign game options.
import { MapFile } from '@/data/MapFile';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import type { CampaignDifficulty } from '@/game/gameopts/GameOpts';
import { createHeadlessGame, type HeadlessEngine } from '@/test/support/headlessGame';

export const CAMPAIGN_BASE_MAP = 'xeb5.map';

/** The house sections xeb5.map carries, dropped with its [Houses]. */
const XEB5_HOUSE_SECTIONS = new Set([
    'Houses', 'Countries', 'Americans', 'Alliance', 'French', 'Germans', 'British', 'Africans', 'Arabs',
    'Confederation', 'Russians', 'GDI', 'Nod', 'Neutral', 'Special',
]);

/**
 * xeb5.map with no house of its own, `basicKeys` in [Basic] and `extra` appended.
 * `alsoDrop` names more sections to cut (a fixture that appends its own [Units]).
 */
export function campaignMap(engine: HeadlessEngine, basicKeys: string, extra: string, alsoDrop: string[] = []): MapFile {
    const dropped = new Set([...XEB5_HOUSE_SECTIONS, ...alsoDrop]);
    const kept: string[] = [];
    let skip = false;
    for (const line of engine.vfs.openFile(CAMPAIGN_BASE_MAP).readAsString().split(/\r?\n/)) {
        const header = /^\[([^\]]+)\]/.exec(line);
        if (header) {
            skip = dropped.has(header[1]);
        }
        if (!skip) {
            kept.push(line);
        }
    }
    const text = kept.join('\n').replace(/^\[Basic\]\n/m, `[Basic]\n${basicKeys}\n`);
    return new MapFile(text + '\n' + extra + '\n');
}

/** A campaign game on `mapFile`, initialised for `localPlayerName`, not started; `difficulty` is the slider (0 Easy, 1 Normal, 2 Hard). */
export function campaignGame(mapFile: MapFile, localPlayerName: string, gameId: string, timestamp: number, difficulty: CampaignDifficulty = 1): Promise<any> {
    return createHeadlessGame({
        mapFile,
        gameOpts: createCampaignGameOpts(CAMPAIGN_BASE_MAP, 6, difficulty),
        gameId,
        timestamp,
        localPlayerName,
    });
}
