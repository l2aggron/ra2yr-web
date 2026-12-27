import { test, expect } from 'bun:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { scenarioVerdict, expectEqual, takeFailures } from './report.mjs';
import { config as settings } from './config.mjs';
import { runWithWallLimit } from './wallLimit.mjs';

const hang = () => new Promise(() => {});
const config = { wallLimitMinutes: 0.0002 };

test('AC-1, AC-2: timeout fails with two tick readings, pause and result', async () => {
    const readings = [];
    const page = { evaluate(fn) {
        readings.push(Date.now());
        const game = { currentTick: 40 + readings.length, localResult: 'win' };
        return Function('window', `return (${fn})()`)({ __ra2debug: { game, gameScreen: { pausedAtSpeed: 6 } } });
    } };
    const error = await runWithWallLimit({ run: hang }, { config, page }).catch(e => e);
    const verdict = scenarioVerdict('slow', error, []);
    expect(verdict.line).toContain('FAIL');
    expect(verdict.line).toContain('E2E_WALL_LIMIT_MIN');
    expect(verdict.line).toContain('tick=41 -> 42');
    expect(verdict.line).toContain('advanced=true paused=true localResult=win');
    expect(readings[1] - readings[0]).toBeGreaterThanOrEqual(990);
});

test('AC-4: scenario minutes override config and a completed run stays complete', async () => {
    const module = { wallLimitMinutes: 1, run: async () => { await sleep(40); return 7; } };
    expect(await runWithWallLimit(module, { config })).toBe(7);
});

for (const boot of ['self', 'menu']) {
    test(`AC-1, AC-5: ${boot} closes extra browsers and isolates late failures`, async () => {
        const closed = [];
        const failures = [];
        let resume;
        const run = async ({ launch, expect }) => {
            await launch('a');
            await launch('b');
            await new Promise(resolve => { resume = resolve; });
            expect(false, 'late');
            throw new Error('browser closed');
        };
        const args = {
            config: { wallLimitMinutes: 20 },
            launch: async context => ({ context, page: { evaluate: async () => null } }),
            expect: (_, label) => failures.push(label),
        };
        const module = { boot, run, wallLimitMinutes: config.wallLimitMinutes };
        await expect(runWithWallLimit(module, args, context => closed.push(context))).rejects.toThrow('wallLimitMinutes');
        expect(closed.sort()).toEqual(['a', 'b']);
        resume();
        await sleep(10);
        expect(failures).toEqual([]);
    });
}

test('AC-2: a hung renderer cannot hold the verdict', async () => {
    await expect(runWithWallLimit({ run: hang }, { config, page: { evaluate: hang } }))
        .rejects.toThrow('game state unavailable');
});

test('direct report helpers cannot record against the next scenario', async () => {
    const previous = settings.keepGoing;
    settings.keepGoing = true;
    try {
        let resume;
        const run = async () => {
            await new Promise(resolve => { resume = resolve; });
            expectEqual(1, 2, 'late direct assertion');
        };
        await runWithWallLimit({ run }, { config }).catch(() => {});
        resume?.();
        await sleep(10);
        expect(takeFailures()).toEqual([]);
        expect(typeof resume).toBe('function');
    } finally {
        settings.keepGoing = previous;
    }
});
