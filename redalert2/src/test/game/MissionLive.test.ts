import { expect, test } from 'bun:test';
import { dirname, resolve } from 'node:path';
import { readFileSync } from 'node:fs';
import * as runner from '../support/missionWalk';

function fixture() {
    const game = { currentTick: 0 };
    const orders: number[] = [];
    function* walk() {
        while (game.currentTick < 4) {
            orders.push(game.currentTick);
            yield;
        }
        return game.currentTick;
    }
    return { game, orders, pump: runner.livePump(game, walk()) };
}

test('a frame with four turns visits every tick including the last', () => {
    const { game, orders, pump } = fixture();
    for (; game.currentTick < 4; game.currentTick++) pump();
    expect(pump()).toBe(4);
    expect(orders).toEqual([0, 1, 2, 3]);
});

test('a late frame cannot enqueue a second order or replay a missed turn', () => {
    const { game, orders, pump } = fixture();
    pump();
    pump();
    expect(orders).toEqual([0]);
    game.currentTick = 2;
    expect(() => pump()).toThrow('Skipped');
});

test('a page error permanently stops the walk', () => {
    const { game, orders, pump } = fixture();
    pump();
    game.currentTick++;
    expect(() => pump(new Error('page failure'))).toThrow('page failure');
    pump();
    expect(orders).toEqual([0]);
});

test('the Vite mission walk has only browser runtime imports', () => {
    const seen = new Set<string>();
    const scanner = new Bun.Transpiler({ loader: 'tsx' });
    function visit(file: string) {
        if (seen.has(file)) return;
        seen.add(file);
        const source = readFileSync(file, 'utf8');
        if (/\bBun\./.test(source)) throw Error('Bun in ' + file);
        for (const { path } of scanner.scanImports(source)) {
            if (/^(node:|bun:|bun$)|headlessGame/.test(path)) throw Error(file + ' imports ' + path);
            if (path.startsWith('.') || path.startsWith('@/')) {
                const name = path.startsWith('@/') ? resolve(import.meta.dir, '../..', path.slice(2)) : path;
                const child = Bun.resolveSync(name, dirname(file));
                if (/\.[cm]?[jt]sx?$/.test(child)) visit(child);
            }
        }
    }
    visit(Bun.resolveSync('../support/missionWalk', import.meta.dir));
    expect(seen.size).toBeGreaterThan(1);
});
