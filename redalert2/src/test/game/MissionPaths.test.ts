import { expect, test } from 'bun:test';
import { openMission, runMission, perform, orders } from '@/test/support/missionRun';
import { OrderType } from '@/game/order/OrderType';
import * as runner from '@/test/support/missionRun';
import { paths, missionMaps, pending } from '@/test/support/missionSteps';

// MISSION_MAP=all03umd bun test src/test/game/MissionPaths.test.ts --parallel=1
const map = process.env.MISSION_MAP;
if (map && !Object.hasOwn(paths, map) && !Object.hasOwn(pending, map)) throw Error('Unknown mission ' + map);

test('AC-1 steps see only player operations', () => {
    const player = orders({ localPlayer: {} }, { orderUnits() {} }, [], () => {});
    expect(Object.getOwnPropertyNames(player).sort()).toEqual(['attack', 'capture', 'clear', 'destroy', 'move', 'sacrifice']);
    const calls: string[] = [];
    perform({ capture: () => () => false, move: () => () => false, clear: () => {}, destroy: () => calls.push('destroy'), attack: () => calls.push('attack'),
        sacrifice: () => calls.push('sacrifice') }, { kind: 'sacrifice', enemy: 'Americans', scope: 'all' });
    expect(calls).toEqual(['sacrifice']);
});

test('AC-1 move orders an owned unit and checks arrival', () => {
    const unit = { id: 7, name: 'HTNK', isSpawned: true, isUnit: () => true, tile: { rx: 1, ry: 2 } };
    const calls: unknown[][] = [];
    const player = orders({ localPlayer: { getOwnedObjects: () => [unit] } },
        { orderUnits(...args) { calls.push(args); } }, [], () => {});
    const arrived = perform(player, { kind: 'move', unit: 'HTNK', at: [3, 4] });
    expect(calls).toEqual([[[7], OrderType.Move, 3, 4]]);
    expect(arrived?.()).toBe(false);
    unit.tile = { rx: 3, ry: 4 };
    expect(arrived?.()).toBe(true);
});

test('AC-1 move only selects a controlled campaign house', () => {
    const unit = { id: 8, name: 'RMNV', isSpawned: true, isUnit: () => true };
    const house = { isInPlayerControl: false, getOwnedObjects: () => [unit] };
    const calls: unknown[][] = [];
    const player = orders({ localPlayer: {}, getPlayerByName: () => house },
        { orderUnits(...args) { calls.push(args); } }, [], () => {});
    const move = () => player.move({ kind: 'move', house: 'Germans', unit: 'RMNV', at: [106, 21] });
    expect(move).toThrow('Uncontrolled house');
    house.isInPlayerControl = true;
    move();
    expect(calls).toEqual([[[8], OrderType.Move, 106, 21]]);
});

test('AC-1 clear respects the event counter and spares one named target', () => {
    const victims = ['INIT', 'INIT', 'YACNST'].map((name, id) => ({
        name, id, isAircraft: () => false, tile: { rx: id, ry: 0 }, isSpawned: true, rules: {}, isBuilding: () => id === 2,
        isUnit: () => id !== 2, isVehicle: () => false, isInfantry: () => id !== 2,
    }));
    const destroyed: number[] = [];
    const player = orders({
        localPlayer: { getOwnedObjects: () => [{ isUnit: () => true, rules: { primary: 'gun' } }] },
        map: { ...reachMap, isWithinBounds: () => true },
        alliances: { areAllied: () => false },
        getPlayerByName: () => ({ getOwnedObjects: () => victims }),
        destroyObject: (o: { id: number }) => destroyed.push(o.id),
    }, { orderUnits() {} }, [], () => {});
    player.clear({ kind: 'clear', house: 'YuriCountry', scope: 'units', spare: 'INIT' });
    expect(destroyed).toEqual([1]);
    player.clear({ kind: 'clear', house: 'YuriCountry', scope: 'buildings' });
    expect(destroyed).toEqual([1, 2]);
});

const reachMap = {
    tiles: { getByMapCoords: (rx: number, ry: number) => ({ rx, ry }) },
    terrain: { getIslandIdMap: () => ({ get: (tile: any) => tile.rx === 1 ? 1 : 2 }) },
};

function fixture() {
    const unreachable = new Set<string>();
    const victims = ['A', 'A', 'B'].map((name, id) => ({
        name, id, isAircraft: () => false, tile: { rx: id, ry: 0 }, isSpawned: true, rules: { primary: 'gun' },
        isBuilding: () => id === 2, isUnit: () => id !== 2, isInfantry: () => id !== 2, isVehicle: () => false,
    }));
    const destroyed: number[] = [];
    const player = orders({
        localPlayer: { getOwnedObjects: () => victims },
        map: { ...reachMap, isWithinBounds: (tile: any) => tile.rx > 0 },
        alliances: { areAllied: () => false },
        getPlayerByName: () => ({ getOwnedObjects: () => victims }),
        destroyObject: (o: any) => { destroyed.push(o.id); o.isSpawned = false; },
    }, { orderUnits() {} }, [], () => {}, unreachable);
    return { player, victims, destroyed, unreachable };
}

test('clear waits for the reinforcement to enter', () => {
    const { player, victims, destroyed } = fixture();
    player.clear({ kind: 'clear', house: 'enemy' });
    expect(destroyed).toEqual([1, 2]);
    victims[0].tile.rx = 3;
    player.clear({ kind: 'clear', house: 'enemy' });
    expect(destroyed).toEqual([1, 2, 0]);
});

test('destroy excludes off-map twins', () => {
    const { player, destroyed } = fixture();
    player.destroy({ kind: 'destroy', house: 'enemy', names: ['A'], expected: 1 });
    expect(destroyed).toEqual([1]);
});

for (const [expected, names] of [[3, ['A', 'B']], [2, ['A', 'B', 'C']]] as const) {
    test('destroy checks count and names before damage ' + expected, () => {
        const { player, destroyed } = fixture();
        expect(() => player.destroy({ kind: 'destroy', house: 'enemy', names: [...names], expected })).toThrow('Expected');
        expect(destroyed).toEqual([]);
    });
}

test('sacrifice waits for off-map troops', () => {
    const { player, destroyed } = fixture();
    player.sacrifice({ kind: 'sacrifice', enemy: 'enemy', scope: 'all' });
    expect(destroyed).toEqual([1, 2]);
});

test('clear records a remote building but still destroys it', () => {
    const { player, victims, destroyed, unreachable } = fixture();
    victims[2].tile.rx = 8;
    player.clear({ kind: 'clear', house: 'enemy', scope: 'buildings' });
    expect([...unreachable]).toEqual(['B@8,0']);
    expect(destroyed).toEqual([2]);
});

test('event 10 leaves the infantry alive', () => {
    const { player, destroyed } = fixture();
    perform(player, { kind: 'sacrifice', enemy: 'enemy', scope: 'buildings' });
    expect(destroyed).toEqual([2]);
});

test('an early timer fails even inside its deadline', () => {
    expect(() => runner.checkDelay('timer', 150, 50, 199)).toThrow('early');
    runner.checkDelay('timer', 150, 50, 200);
});

test('idle rejects a spontaneous win link and either result', () => {
    const path = paths.sov02smd.win;
    const fired = new Map([['08C5EB3C', 5], ['0A0C3E5C', 6]]);
    runner.checkIdle(path, fired);
    expect(() => runner.checkIdle(path, fired, 'lose')).toThrow('Idle result');
    for (const id of ['0439777C', '07B14C3C']) {
        expect(() => runner.checkIdle(path, new Map([[id, 7]]))).toThrow(id);
    }
});

test('Parliament idle must lose and cannot reach the treaty', () => {
    expect(() => runner.checkIdle([], new Map(), undefined, 'lose')).toThrow('Idle result');
    expect(() => runner.checkIdle([], new Map(), 'win', 'lose')).toThrow('Idle result');
    const path = paths.all06umd.win;
    expect(() => runner.checkIdle(path, new Map([['0CD2E62C', 1]]), 'lose', 'lose')).toThrow('0CD2E62C');
    runner.checkIdle(path, new Map(), 'lose', 'lose');
});

test('an overrun idle player may lose or hold, and never wins', () => {
    runner.checkIdle([], new Map(), 'lose', 'overrun');
    runner.checkIdle([], new Map(), undefined, 'overrun');
    expect(() => runner.checkIdle([], new Map(), 'win', 'overrun')).toThrow('Idle result win');
    expect(() => runner.checkIdle(paths.sov04dmd.win, new Map([['0921E84C', 1]]), 'lose', 'overrun')).toThrow('0921E84C');
});

test('defence clears only units within the radius', () => {
    const { player, victims, destroyed } = fixture();
    victims[0].tile.rx = 3;
    player.clear({ kind: 'clear', house: 'YuriCountry', scope: 'units', at: [1, 1], radius: 1 });
    expect(destroyed).toEqual([1]);
});

test('a destroyed transport did not evacuate', () => {
    expect(runner.departed({ isSpawned: false, isDestroyed: true })).toBe(false);
    expect(runner.departed({ isSpawned: false, isDestroyed: false })).toBe(true);
});

test('the result flag belongs to the final tick', () => {
    expect(() => runner.checkResultTick(80, 81)).toThrow('Result tick');
});

test('fire sale requires a building to start packing', () => {
    expect(() => runner.checkSale([{ buildStatus: 0 }])).toThrow('Fire sale');
});

test('a former attack order cannot credit a guard kill', () => {
    expect(runner.attacking({ unitOrderTrait: { getCurrentTask: () => undefined } }, {}, new Set())).toBe(false);
});

test('staging excludes off-map and disconnected tiles', () => {
    const map = { isWithinBounds: (tile: any) => tile.rx > 0,
        terrain: { getIslandIdMap: () => ({ get: (tile: any) => tile.region }) } };
    const canStage = runner.staging(map, [{ isUnit: () => true, isSpawned: true, rules: { speedType: 1 },
        tile: { rx: 3, region: 1 } }], 1);
    expect(canStage({ rx: 0, region: 1 })).toBe(false);
    expect(canStage({ rx: 1, region: 2 })).toBe(false);
    expect(canStage({ rx: 1, region: 1 })).toBe(true);
});

test('only a live mission transport can bridge disconnected regions', () => {
    const map = { isWithinBounds: (tile: any) => tile.rx > 0,
        tiles: {
            getAll: () => [{ rx: 2, ry: 1, landType: 2 }, { rx: 6, ry: 1, landType: 2 }, { rx: 5, ry: 1, landType: 3 }],
            getByMapCoords: (rx: number, ry: number) => ({ rx, ry }),
        },
        terrain: { getIslandIdMap: (speed: number) => ({ get: (tile: any) =>
            speed === 3 ? (tile.rx === 3 || tile.rx === 5 ? 2 : tile.rx) : tile.rx === 2 || tile.rx === 6 ? tile.rx : undefined }) } };
    const craft = { name: 'SAPC', tile: { rx: 3 }, isSpawned: true, isDestroyed: false, transportTrait: {},
        isUnit: () => true, rules: { speedType: 3 } };
    expect(runner.staging(map, [craft], 1, 'SAPC')({ rx: 0 })).toBe(false);
    expect(runner.staging(map, [craft], 1, 'SAPC')({ rx: 2 })).toBe(true);
    expect(runner.staging(map, [craft], 1, 'SAPC')({ rx: 6 })).toBe(false);
    craft.isDestroyed = true;
    expect(runner.staging(map, [craft], 1, 'SAPC')({ rx: 2 })).toBe(false);
});

test('opening bounds and last carriers are explicit', () => {
    expect(paths.all03umd.win.find(s => s.id === '091654CC')?.after).toBe(270);
    expect(paths.sov06lmd.win.find(s => s.id === '09231BFC')?.after).toBe(1785);
    for (const id of ['0B752F3C', '094A4E1C']) {
        expect(paths.sov01umd.win.find(s => s.id === id)?.action).toMatchObject({ expected: 1 });
    }
});

// Check map data before running. Volatile trigger instances disappear when they fire.
function timerGuard(steps: typeof paths[string]['win'], instances: Map<string, any>) {
    const ids = new Set(steps.map(s => s.id));
    const enablers = new Map<string, string>();
    for (const [id, instance] of instances) {
        const timers = instance.conditions.filter(({ event }: any) => [13, 14, 47].includes(event.type));
        if (!timers.length) continue;
        const step = steps.find(s => s.id === id);
        if (!step) {
            for (const action of instance.trigger.actions) {
                if (action.type === 53 && ids.has(action.params[1])) enablers.set(id, action.params[1]);
            }
            continue;
        }
        for (const { event } of timers) {
            // Event 14 uses TimerSet on the starting link. Event 47 uses scenario time and strict >.
            const source = event.type === 14
                ? instances.get(step.from!)?.trigger.actions.find((a: any) => a.type === 27)
                : event;
            const ticks = Number(source?.params[1]) * 15 + (event.type === 47 ? 1 : 0);
            if (!Number.isFinite(ticks) || step.after !== ticks || (event.type === 47 && step.from)) {
                throw Error(id + ' event ' + event.type + ' expected after=' + ticks + ', got ' + step.after);
            }
        }
    }
    return (fired: Map<string, number>) => {
        // Alternate paths may have other enablers. Check those that ran on this path.
        for (const [id, target] of enablers) {
            if (fired.has(id) && fired.get(id)! <= fired.get(target)!) {
                throw Error('Unlisted timer ' + id + ' enables ' + target);
            }
        }
    };
}

test('timer guard rejects a shortened map timer and an omitted enabling timer', () => {
    const timer = { conditions: [{ event: { type: 13, params: [0, 4] } }],
        trigger: { actions: [{ type: 53, params: [0, 'end'] }] }, timer: { duration: 15 } };
    const instances = new Map([['start', timer]]);
    expect(() => timerGuard([{ id: 'start', after: 15, within: 60 }], instances)).toThrow('expected after=60');
    const check = timerGuard([{ id: 'end', within: 100 }], instances);
    expect(() => check(new Map([['start', 60], ['end', 61]]))).toThrow('Unlisted timer start enables end');
});

if (!map) for (const name of missionMaps) test.skip(name + ' requires MISSION_MAP', () => {});

for (const [name, reason] of Object.entries(pending)) {
    if (!map || name === map) test.skip(name + ' PENDING ' + reason, () => {});
}

if (map && paths[map]) {
    const path = paths[map];
    const timeout = map === 'all06umd' ? 600000 : 120000;
    let winTick = 0;
    const cases = ['win', 'lose', ...(map === 'all04dmd' ? ['pathB'] as const : [])] as const;
    for (const variant of cases) {
        const goal = variant === 'lose' ? 'lose' : 'win';
        const steps = path[variant]!;
        test(map + ' AC-4..8 ' + variant, async () => {
            const game = await openMission(map);
            try {
                const instances = (game.triggers as any).triggerInstances;
                const checkEnablers = timerGuard(steps, instances);
                const report = runMission(game, steps, goal, path.limitTicks);
                checkEnablers(report.fired);
                if (variant === 'win') winTick = report.tick;
                console.info(map, variant, JSON.stringify(report));
                if (map === 'all06umd' && goal === 'win') {
                    expect(report.fired.has('048BB6BC')).toBe(false);
                    expect(report.unreachable).toEqual([]);
                    expect(report.locks).toEqual([true, false, true, false]);
                    expect(report.kills.at(-1)?.target).toBe('INIT');
                }
                if (map === 'sov01umd' && goal === 'win') {
                    expect(report.landed).toBe(10);
                }
                if (map === 'all04dmd' && goal === 'win') {
                    expect(report.boarded).toContain('EINS:SHAD');
                }
                if (map === 'sov03umd' && goal === 'win') {
                    expect(report.kills.at(-1)?.target).toBe('INIT');
                    expect(game.map.isWithinBounds(game.map.tiles.getByMapCoords(63, 47))).toBe(true);
                }
                for (const [i, step] of report.steps.entries()) {
                    const prev = report.steps[i - 1];
                    if (prev?.id === step.id) expect(step.tick - prev.tick).toBeGreaterThanOrEqual(9);
                }
                expect(report.result).toBe(goal);
                expect(report.steps.map(s => s.level)).toEqual(steps.flatMap(({ prepare, action, defend }) => {
                    const level = defend ? 1 : !action ? 0 : action.kind === 'attack' || action.kind === 'move' || action.kind === 'capture' ? 2 : 1;
                    return [...[prepare].flat().flatMap(order => order ? [order.kind === 'attack' ? 2 : 1] : []), level];
                }));
                for (const step of report.steps) {
                    // AnyEvent and zero-delay welcome actions can fire on the very first turn.
                    expect(step.tick).toBeGreaterThan(step.level === 0 ? -1 : 0);
                }
                if (goal === 'win') {
                    expect(report.kills.at(-1)?.weapon).toBeTruthy();
                    expect(report.steps.filter(s => s.level).at(-1)?.level).toBe(2);
                }
            } finally {
                game.dispose();
                Bun.gc(true);
            }
        }, timeout);
    }
    test(map + ' idle control', async () => {
        expect(winTick).toBeGreaterThan(0);
        const game = await openMission(map);
        try {
            const idle = Math.ceil(winTick * 1.2);
            const report = runMission(game, [...path.win, ...path.pathB ?? []], 'win', path.limitTicks, idle, path.idleResult);
            console.info(map, 'control ticks', idle, 'end', report.tick);
            if (path.idleResult === 'overrun') expect(report.result).not.toBe('win');
            else expect(report.result).toBe(path.idleResult);
            if (map === 'all06umd') expect(report.fired.has('048BB6BC')).toBe(true);
        } finally {
            game.dispose();
            Bun.gc(true);
        }
    }, Math.max(timeout, 240000));
    test(map + ' AC-2/3 disabled link', async () => {
        const game = await openMission(map);
        try {
            // Wave 5 re-enables its own death check. Mutate the initially enabled L3 gate instead.
            const link = map === 'all06umd' ? '09ADDB1C' : path.win.find(step => step.action)!.id;
            game.triggers.setTriggerEnabled(link, false);
            expect(() => {
                try {
                    runMission(game, path.win, 'win', path.limitTicks);
                } catch (error) {
                    console.info('mutation', String(error));
                    throw error;
                }
            }).toThrow(new RegExp(link + '.*disabled=true.*event.*current='));
        } finally {
            game.dispose();
            Bun.gc(true);
        }
    }, timeout);
}

if (map === 'sov07tmd') {
    test('AC-2 a stalled briefing names the first missing link', async () => {
        const game = await openMission(map);
        try {
            game.triggers.setTriggerEnabled('0947BC0C', false);
            expect(() => runMission(game, paths[map].win, 'win', 1000))
                .toThrow(/0947BC0C Briefing Begin.*disabled=true.*event 36.*current=/);
        } finally {
            game.dispose();
            Bun.gc(true);
        }
    }, 120000);
}

if (map === 'all03umd') {
    test('AC-2 omitted silo attack reports the live target before WeWin', async () => {
        const game = await openMission(map);
        try {
            const win = paths[map].win.at(-1)!;
            expect(() => runMission(game, [{ id: '0C61D62C', within: 1 }, win], 'win'))
                .toThrow(/0C61D62C Nuke_Gone.*event 48.*current=.*NAMISL.*alive=true/);
        } finally {
            game.dispose();
            Bun.gc(true);
        }
    }, 120000);
}

test('Time Lapse requires the rebuilt dominator after engineer captures', () => {
    const path = paths.all01umd;
    expect(path?.win.find(s => s.id === '096E0AAC')?.action).toMatchObject({ kind: 'capture', house: 'PowerHouse' });
    expect(path.win.find(s => s.id === '0BD6117C')?.action).toMatchObject({ kind: 'attack', at: [46, 69], names: ['YAPPPT'] });
    expect(path.lose.at(-1)?.action).toMatchObject({ kind: 'destroy', at: [91, 105], names: ['CATIME01'] });
});

if (map === 'all01umd') {
    test('Check_New_Dom waits for the rebuilt dominator to be destroyed', async () => {
        const game = await openMission(map);
        try {
            const path = paths[map].win.map(step => step.id === '0BD6117C'
                ? { ...step, action: undefined, within: 100 } : step);
            expect(() => runMission(game, path, 'win', 6000))
                .toThrow(/0BD6117C Check_New_Dom.*disabled=false.*event 61.*YAPPPT.*current=false/);
        } finally {
            game.dispose();
            Bun.gc(true);
        }
    }, 120000);
}
