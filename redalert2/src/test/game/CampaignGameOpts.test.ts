// scenario-load plan step 10: the developer entry `?mission=<file>.map[&speed=N]`.
import { describe, expect, test } from 'bun:test';
import { createCampaignGameOpts, parseMissionEntry } from '@/game/gameopts/CampaignGameOpts';

describe('mission entry URL', () => {
    test('no mission parameter is no entry', () => {
        expect(parseMissionEntry('?mod=foo')).toBeUndefined();
    });

    test('the speed defaults to 6, the network speed', () => {
        expect(parseMissionEntry('?mission=sov06lmd.map')).toEqual({ scenario: 'sov06lmd.map', speed: 6 });
    });

    test('an explicit speed from 0 to 6 is kept, anything else takes 6', () => {
        expect(parseMissionEntry('?mission=sov06lmd.map&speed=4')?.speed).toBe(4);
        expect(parseMissionEntry('?mission=sov06lmd.map&speed=0')?.speed).toBe(0);
        expect(parseMissionEntry('?mission=sov06lmd.map&speed=9')?.speed).toBe(6);
        expect(parseMissionEntry('?mission=sov06lmd.map&speed=fast')?.speed).toBe(6);
    });

    test('a name that is not a plain .map file name is refused', () => {
        expect(() => parseMissionEntry('?mission=../secret.map')).toThrow();
        expect(() => parseMissionEntry('?mission=https://example.com/x.map')).toThrow();
        expect(() => parseMissionEntry('?mission=sov06lmd.mix')).toThrow();
    });

    test('campaign game options carry the scenario and no lobby player', () => {
        const opts = createCampaignGameOpts('sov06lmd.map', 6);
        expect(opts.campaign).toEqual({ scenario: 'sov06lmd.map' });
        expect(opts.mapName).toBe('sov06lmd.map');
        expect(opts.gameSpeed).toBe(6);
        expect(opts.humanPlayers).toEqual([]);
        expect(opts.aiPlayers).toEqual([]);
    });
});
