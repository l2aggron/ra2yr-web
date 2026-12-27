import { test, expect } from 'bun:test';
import { EventEmitter } from 'node:events';
import { guardSpawns } from './staging.mjs';
import * as report from './report.mjs';

test('an exempt game records the tick and rethrows the original update error', () => {
    const error = new Error('boom');
    const game = { currentTick: 42, update() { throw error; } };
    guardSpawns(game, null, { free: 'fixture' }, () => {});
    expect(() => game.update()).toThrow(error);
    expect(game.e2eUpdateError).toBe('Game.update at tick 42: Error: boom');
});

test('report mode emits once across a scenario wrapper and restore', () => {
    const lines = [];
    const game = { currentTick: 7, update() { throw Error(String(this.currentTick)); } };
    guardSpawns(game, null, { mode: 'report' }, line => lines.push(line));
    const saved = game.update;
    game.update = () => saved.call(game);
    expect(() => game.update()).toThrow('7');
    game.update = saved;
    game.currentTick++;
    expect(() => game.update()).toThrow('8');
    expect(lines).toEqual(['[e2e] Game.update at tick 7: Error: 7']);
});

test('a crash ends a pending self run and closes its context', async () => {
    const page = new EventEmitter();
    const closed = [];
    const result = report.runGuarded(async ({ launch }) => {
        await launch();
        page.emit('console', { text: () => '[e2e] Game.update at tick 7: Error: boom' });
        return new Promise(() => {});
    }, { launch: async () => ({ page, context: 1 }) }, context => closed.push(context));
    await expect(result).rejects.toThrow('Game.update at tick 7: Error: boom');
    expect(closed).toEqual([1]);
});

test('a normal managed run preserves its result', async () => {
    const page = new EventEmitter();
    expect(await report.runGuarded(async args => args.page, { page })).toBe(page);
});
