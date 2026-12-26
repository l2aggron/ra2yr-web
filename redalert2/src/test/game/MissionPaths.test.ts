import { expect, test } from 'bun:test';
import { openMission, runMission, perform, orders } from '@/test/support/missionRun';
import { OrderType } from '@/game/order/OrderType';
import { paths } from '@/test/support/missionSteps';

// MISSION_MAP=all03umd bun test src/test/game/MissionPaths.test.ts --parallel=1
const map = process.env.MISSION_MAP;
if (map && !Object.hasOwn(paths, map)) throw Error('Unknown mission ' + map);

test('AC-1 steps see only player operations', () => {
    const player = orders({ localPlayer: {} }, { orderUnits() {} }, [], () => {});
    expect(Object.getOwnPropertyNames(player).sort()).toEqual(['attack', 'capture', 'clear', 'destroy', 'move', 'sacrifice']);
    const calls: string[] = [];
    perform({ capture: () => () => false, move: () => () => false, clear: () => {}, destroy: () => calls.push('destroy'), attack: () => calls.push('attack'),
        sacrifice: () => calls.push('sacrifice') }, { kind: 'sacrifice', enemy: 'Americans' });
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
        name, id, isSpawned: true, rules: {}, isBuilding: () => id === 2,
        isVehicle: () => false, isInfantry: () => id !== 2,
    }));
    const destroyed: number[] = [];
    const player = orders({
        localPlayer: { getOwnedObjects: () => [{ isUnit: () => true, rules: { primary: 'gun' } }] },
        alliances: { areAllied: () => false },
        getPlayerByName: () => ({ getOwnedObjects: () => victims }),
        destroyObject: (o: { id: number }) => destroyed.push(o.id),
    }, { orderUnits() {} }, [], () => {});
    player.clear({ kind: 'clear', house: 'YuriCountry', scope: 'units', spare: 'INIT' });
    expect(destroyed).toEqual([1]);
    player.clear({ kind: 'clear', house: 'YuriCountry', scope: 'buildings' });
    expect(destroyed).toEqual([1, 2]);
});

if (map) {
    const path = paths[map];
    const cases = ['win', 'lose', ...(map === 'all04dmd' ? ['pathB'] as const : [])] as const;
    for (const variant of cases) {
        const goal = variant === 'lose' ? 'lose' : 'win';
        const steps = path[variant]!;
        test(map + ' AC-4..8 ' + variant, async () => {
            const game = await openMission(map);
            try {
                const report = runMission(game, steps, goal, path.limitTicks);
                console.info(map, variant, JSON.stringify(report));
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
                expect(report.result).toBe(goal);
                expect(report.steps.map(s => s.level)).toEqual(steps.flatMap(({ prepare, action }) => {
                    const level = !action ? 0 : action.kind === 'attack' || action.kind === 'move' || action.kind === 'capture' ? 2 : 1;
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
        }, 120000);
    }
    test(map + ' AC-2/3 disabled link', async () => {
        const game = await openMission(map);
        try {
            const link = path.win.find(step => step.action)!.id;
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
    }, 120000);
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
            const [, win] = paths[map].win;
            expect(() => runMission(game, [{ id: '0C61D62C', within: 1 }, win], 'win'))
                .toThrow(/0C61D62C Nuke_Gone.*event 48.*current=.*NAMISL.*alive=true/);
        } finally {
            game.dispose();
            Bun.gc(true);
        }
    }, 120000);
}
