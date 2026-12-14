// trigger-tag-objects 1.3c: a tag's targets are the objects its map lines created,
// one per line, in creation order (SPEC-TRIG-44). Three tagged lines on one cell
// used to register the first object three times (lookup by name and cell).
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { TriggerManager } from '@/game/trigger/TriggerManager';
import { loadHeadlessEngine, locateGameRes, type HeadlessEngine } from '@/test/support/headlessGame';
import { CAMPAIGN_BASE_MAP, campaignGame, campaignMap } from '@/test/support/campaignMap';

const TIMEOUT_MS = 120_000;
const gameRes = locateGameRes();
let engine: Promise<HeadlessEngine> | undefined;
const getEngine = () => (engine ??= loadHeadlessEngine(gameRes.dir!));

const HOUSES = [
    '[Countries]', '0=Americans',
    '[Houses]', '0=Americans', '1=Neutral',
    '[Americans]', 'Country=Americans', 'Color=Gold',
    '[Neutral]', 'Country=Neutral', 'Color=Grey',
    '[Tags]', 'T1=0,tag one,TRG1', 'T2=0,tag two,TRG1',
].join('\n');

/** An [Infantry] line: owner,type,health,x,y,sub,mission,facing,TAG,veterancy,... */
const line = (owner: string, health: number, x: number, y: number, sub: number, tag: string) =>
    `${owner},E1,${health},${x},${y},${sub},Guard,64,${tag},0,-1,0,0,1,1`;

async function targetsOf(lines: (x: number, y: number) => string[]) {
    const loaded = await getEngine();
    const base = campaignMap(loaded, 'Player=Americans', HOUSES, ['Infantry']);
    const wp = base.waypoints[0];
    const sect = '[Infantry]\n' + lines(wp.rx, wp.ry).map((l, i) => `${i}=${l}`).join('\n');
    const mapFile = campaignMap(loaded, 'Player=Americans', HOUSES + '\n' + sect, ['Infantry']);
    const game = await campaignGame(mapFile, 'Americans', 'trigger-tag-objects', 1_765_670_400_000);
    const manager: any = new TriggerManager();
    manager.init(game);
    const byTag = (id: string): any[] => manager.targetsByTag.get(id) ?? [];
    return { game, byTag, CAMPAIGN_BASE_MAP };
}

describe.skipIf(!gameRes.dir)('trigger targets are the objects their map lines created (SPEC-TRIG-44)', () => {
    test('AC-1 three tagged infantrymen on one cell are three distinct targets', async () => {
        const { byTag } = await targetsOf((x, y) => [
            line('Americans', 256, x, y, 2, 'T1'), line('Americans', 256, x, y, 3, 'T1'), line('Americans', 256, x, y, 4, 'T1'),
        ]);
        const targets = byTag('T1');
        expect(targets.length).toBe(3);
        expect(new Set(targets.map(o => o.id)).size).toBe(3);
        expect(targets.map(o => o.position.subCell)).toEqual([2, 3, 4]);
    }, TIMEOUT_MS);

    test('AC-2 a single tagged object is its own created object', async () => {
        const { game, byTag } = await targetsOf((x, y) => [line('Americans', 256, x, y, 2, 'T2')]);
        const created = game.world.getAllObjects().filter((o: any) => o.tag?.id === 'T2');
        expect(created.length).toBe(1);
        expect(byTag('T2')).toEqual(created);
    }, TIMEOUT_MS);

    test('AC-3 a line the game skips (unknown owner) is no target; a campaign gives HEALTH 0 one hit point, so it is not skipped', async () => {
        const { byTag } = await targetsOf((x, y) => [
            line('NoSuchHouse', 256, x, y, 2, 'T1'), // unknown owner
            line('NoSuchHouse', 256, x, y, 3, 'T1'),
            line('Americans', 256, x, y, 4, 'T1'),
        ]);
        const targets = byTag('T1');
        expect(targets.length).toBe(1);
        expect(targets[0].position.subCell).toBe(4);
    }, TIMEOUT_MS);
});
