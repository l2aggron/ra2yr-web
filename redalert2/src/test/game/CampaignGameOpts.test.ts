// scenario-load plan step 10: the developer entry `?mission=<file>.map[&speed=N]`.
import { describe, expect, test } from 'bun:test';
import { createCampaignGameOpts, parseMissionEntry } from '@/game/gameopts/CampaignGameOpts';

describe('mission entry URL', () => {
    test('no mission parameter is no entry', () => {
        expect(parseMissionEntry('?mod=foo')).toBeUndefined();
    });

    test('the speed defaults to 6, the network speed', () => {
        expect(parseMissionEntry('?mission=sov06lmd.map')).toEqual({ scenario: 'sov06lmd.map', speed: 6, difficulty: 1 });
    });

    test('an explicit speed from 0 to 6 is kept, anything else takes 6', () => {
        expect(parseMissionEntry('?mission=sov06lmd.map&speed=4')?.speed).toBe(4);
        expect(parseMissionEntry('?mission=sov06lmd.map&speed=0')?.speed).toBe(0);
        expect(parseMissionEntry('?mission=sov06lmd.map&speed=9')?.speed).toBe(6);
        expect(parseMissionEntry('?mission=sov06lmd.map&speed=fast')?.speed).toBe(6);
    });

    test('the mission accepts both seed inputs independently', () => {
        const url = '?mission=sov06lmd.map';
        expect(parseMissionEntry(url + '&timestamp=1765670400000&gameId=seed1')).toMatchObject({
            timestamp: 1765670400000, gameId: 'seed1',
        });
        expect(parseMissionEntry(url + '&timestamp=0')?.timestamp).toBe(0);
        expect(parseMissionEntry(url + '&gameId=test-2')?.gameId).toBe('test-2');
    });

    test('a timestamp must contain whole seconds', () => {
        expect(parseMissionEntry('?mission=test.map&timestamp=1001')?.timestamp).toBeUndefined();
    });

    test('a save can store the last uint32 second', () => {
        expect(parseMissionEntry('?mission=test.map&timestamp=4294967295000')?.timestamp).toBe(4294967295000);
    });

    test('a timestamp cannot exceed the last uint32 second', () => {
        expect(parseMissionEntry('?mission=test.map&timestamp=4294967296000')?.timestamp).toBeUndefined();
    });

    test('invalid seed inputs leave the other input intact', () => {
        for (const value of ['', '-1', '1.5', '1e6', '9007199254740992', 'abc']) {
            const entry = parseMissionEntry('?mission=test.map&gameId=seed1&timestamp=' + value);
            expect(entry?.timestamp).toBeUndefined();
            expect(entry?.gameId).toBe('seed1');
        }
        for (const value of ['', 'two+words', '../file']) {
            const entry = parseMissionEntry('?mission=test.map&timestamp=123000&gameId=' + value);
            expect(entry?.gameId).toBeUndefined();
            expect(entry?.timestamp).toBe(123000);
        }
    });

    test('a name that is not a plain .map file name is refused', () => {
        expect(() => parseMissionEntry('?mission=../secret.map')).toThrow();
        expect(() => parseMissionEntry('?mission=https://example.com/x.map')).toThrow();
        expect(() => parseMissionEntry('?mission=sov06lmd.mix')).toThrow();
    });

    test('campaign game options carry the scenario and no lobby player', () => {
        const opts = createCampaignGameOpts('sov06lmd.map', 6);
        expect(opts.campaign).toEqual({ scenario: 'sov06lmd.map', difficulty: 1 });
        expect(opts.mapName).toBe('sov06lmd.map');
        expect(opts.gameSpeed).toBe(6);
        expect(opts.humanPlayers).toEqual([]);
        expect(opts.aiPlayers).toEqual([]);
    });
});

describe('campaign difficulty slider (yr-port 1.10)', () => {
    test('AC-1: difficulty=easy|normal|hard gives 0, 1, 2, in any case', () => {
        expect(parseMissionEntry('?mission=sov06lmd.map&difficulty=easy')?.difficulty).toBe(0);
        expect(parseMissionEntry('?mission=sov06lmd.map&difficulty=normal')?.difficulty).toBe(1);
        expect(parseMissionEntry('?mission=sov06lmd.map&difficulty=hard')?.difficulty).toBe(2);
        expect(parseMissionEntry('?mission=sov06lmd.map&difficulty=HARD')?.difficulty).toBe(2);
    });

    test('AC-2: an absent or unknown difficulty gives 1', () => {
        expect(parseMissionEntry('?mission=sov06lmd.map')?.difficulty).toBe(1);
        expect(parseMissionEntry('?mission=sov06lmd.map&difficulty=brutal')?.difficulty).toBe(1);
        expect(parseMissionEntry('?mission=sov06lmd.map&difficulty=2')?.difficulty).toBe(1);
        expect(parseMissionEntry('?mission=sov06lmd.map&difficulty=')?.difficulty).toBe(1);
    });

    test('AC-3: createCampaignGameOpts holds campaign.difficulty', () => {
        expect(createCampaignGameOpts('sov06lmd.map', 6, 0).campaign?.difficulty).toBe(0);
        expect(createCampaignGameOpts('sov06lmd.map', 6, 2).campaign?.difficulty).toBe(2);
        expect(createCampaignGameOpts('sov06lmd.map').campaign?.difficulty).toBe(1);
    });
});
