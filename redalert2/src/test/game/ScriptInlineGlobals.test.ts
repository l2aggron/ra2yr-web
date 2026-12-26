import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import type { Team } from '@/game/team/Team';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { TagRepeatType } from '@/data/map/tag/TagRepeatType';
import { centre, E1, inf, setup, teamType } from './teamFakes';
import { events, harness, trigger } from './triggerHarness';

function running(action: number, argument = 8, next = true) {
    const type = teamType([E1(1)]);
    type.script!.lines = [{ action, argument }];
    if (next) type.script!.lines.push({ action: 39, argument: 9 });
    const { game, team, owner } = setup(type);
    const h = harness([trigger({ id: 'local', events: events([36, 8]) }),
        trigger({ id: 'exit', events: events([23, 0]) })]);
    game.triggers = h.manager;
    expect(team.addMember(inf(owner, { x: centre(10), y: centre(10) }))).toBe(true);
    team.update();
    expect(team.cursor).toBe(-1);
    return { ...h, game, team };
}

for (const [ac, action, local, value] of [
    [1, 39, true, true], [2, 40, true, false], [3, 12, false, true], [4, 38, false, false],
] as const) {
    test(`1.6e AC-${ac} action ${action} writes only its slot`, () => {
        const { manager, team } = running(action);
        manager.toggleLocalVariable(8, !value);
        manager.toggleGlobalVariable(8, !value);
        team.update();
        expect(manager.getLocalVariable(8)).toBe(local ? value : !value);
        expect(manager.getGlobalVariable(8)).toBe(local ? !value : value);
        expect(manager.getLocalVariable('8')).toBe(local ? value : !value);
        expect(manager.getGlobalVariable('8')).toBe(local ? !value : value);
    });
}

for (const action of [7, 12, 23, 38, 39, 40]) {
    test(`1.6e AC-5 action ${action} takes one update`, () => {
        const { team, manager } = running(action);
        team.update();
        expect(team.stepCompleted).toBe(true);
        expect(team.cursor).toBe(0);
        expect(manager.getLocalVariable('9')).toBe(false);
        team.update();
        expect(manager.getLocalVariable('9')).toBe(true);
    });
}

test('1.6e AC-6 out-of-range slots complete without changing variables', () => {
    for (const [action, argument] of [[12, 50], [39, 100], [39, -1]]) {
        const { team, manager } = running(action, argument);
        const before = manager.getHash();
        team.update();
        expect(team.stepCompleted).toBe(true);
        expect(manager.getHash()).toEqual(before);
        expect(manager.variableChanged).toBe(false);
    }
});

test('1.6e AC-7 local set reaches the waiting trigger', () => {
    const h = running(39);
    h.team.update();
    h.step();
    expect(h.fired.map(([id]) => id)).toEqual(['local']);
});

for (const [ac, action, result] of [[8, 7, 'win'], [9, 23, 'lose']] as const) {
    test(`1.6e AC-${ac} AI team flags the local player to ${result} with the timer`, () => {
        const { game, team } = running(action);
        const calls: string[] = [];
        // No argument: Game keeps the savour timer (its default), as retail's second argument 0.
        game.flagToWin = (...args: unknown[]) => calls.push(['win', ...args].join());
        game.flagToLose = (...args: unknown[]) => calls.push(['lose', ...args].join());
        team.update();
        expect(calls).toEqual([result]);
    });
}

function empty(count: boolean, offMap = true, ids = ['exit'], repeat = TagRepeatType.OnceAny) {
    const { game, team } = setup(teamType([E1(1)]));
    const h = harness(ids.map(id => trigger({ id, events: events([23, 8]), repeat })));
    game.triggers = h.manager;
    team.isHasBeen = true;
    team.needsCount = count;
    team.targetOffMap = offMap;
    const order: string[] = [];
    h.manager.executorFactory.create = (_action: unknown, t: { id: string }) => ({
        execute() {
            expect(team.isDestroyed).toBe(false);
            expect(order.length).toBeLessThan(ids.length);
            order.push(t.id);
        },
    });
    return { ...h, order, team };
}

for (const count of [true, false]) {
    test(`1.6e AC-${count ? 10 : 11} ${count ? 'count' : 'dissolve'} raises before destruction`, () => {
        const { team, order } = empty(count);
        team.update();
        expect(team.isDestroyed).toBe(true);
        expect(order).toEqual(['exit']);
    });
    test(`1.6e AC-12 on-map target suppresses event 23 (count=${count})`, () => {
        const { team, order } = empty(count, false);
        team.update();
        expect(team.isDestroyed).toBe(true);
        expect(order).toEqual([]);
    });
    test(`1.6e AC-${count ? 15 : 14} removing the current logic tag keeps its neighbours`, () => {
        const { team, order, manager } = empty(count, true, ['a', 'b', 'c']);
        const raise = manager.raiseEvent.bind(manager);
        manager.raiseEvent = (tag: unknown, ...args: unknown[]) => {
            const fired = raise(tag, ...args);
            manager.logicTags.splice(manager.logicTags.indexOf(tag), 1);
            return fired;
        };
        team.update();
        expect(order).toEqual(count ? ['c', 'b', 'a'] : ['a', 'b', 'c']);
    });
    test(`1.6e AC-${count ? 15 : 14} logic tags in ${count ? 'reverse' : 'forward'} order`, () => {
        const { team, order } = empty(count, true, ['a', 'b', 'c']);
        team.update();
        expect(order).toEqual(count ? ['c', 'b', 'a'] : ['a', 'b', 'c']);
    });
}

for (const [type, fires] of [['dying', true], ['other', false]] as const) {
    test(`1.6e AC-22 a trigger with a house waits for its own TeamType (${type})`, () => {
        const { game, team } = setup(teamType([E1(1)]));
        (team.type as any).id = 'dying';
        const house = { country: { id: 0 }, buildings: [] };
        const h = harness([trigger({ id: 'exit', house: 'Americans', events: [{ ...events([23, 0])[0], params: [1, type] }] })],
            { countries: ['Americans'], players: [house] } as any);
        h.context.teams = game.teams;
        expect(game.teams).toContain(team);
        game.triggers = h.manager;
        expect(h.manager.triggerInstances.get('exit').house).toBe(house);
        Object.assign(team, { isHasBeen: true, needsCount: false, targetOffMap: true });
        team.update();
        expect(team.isDestroyed).toBe(true);
        expect(h.fired.map(([id]) => id)).toEqual(fires ? ['exit'] : []);
    });
}

test('1.6e AC-13 guard and script exhaustion raise no exit', () => {
    const { team, fired } = running(5, 0, false);
    team.targetOffMap = true;
    team.update();
    expect(team.stepCompleted).toBe(true);
    team.update();
    expect(team.isDestroyed).toBe(true);
    expect(fired).toEqual([]);
});

test('1.6e AC-16 an executing tag refuses a nested raise', () => {
    const h = harness([trigger({ id: 'again', events: events([7, 0]), repeat: TagRepeatType.Repeat })]);
    const raise = () => h.manager.raiseEvent(h.manager.tags[0], 7, [], h.context);
    let calls = 0;
    h.manager.executorFactory.create = () => ({ execute() {
        if (++calls === 1) raise();
    } });
    raise();
    expect(calls).toBe(1);
    raise();
    expect(calls).toBe(2);
});

test('1.6e AC-17 dissolve advances past persistent tags', () => {
    const { team, order } = empty(false, true, ['a', 'b'], TagRepeatType.Repeat);
    team.update();
    expect(order).toEqual(['a', 'b']);
});

test('1.6e AC-18 fixture for the Engineers opening line', () => {
    const { team, manager } = running(39, 54);
    team.update();
    expect(manager.getLocalVariable('54')).toBe(true);
});

const res = locateGameRes();
// The Engineers of all01umd (08E568DC) come by drop pod, row 1.7c. This team walks to its waypoint first.
test.skipIf(!res.dir)('1.6e AC-18 all02umd: a civilian reaches the grinder and sets local 23', async () => {
    const name = 'all02umd.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(res.dir!), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'script-inline-globals',
        timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
    });
    game.start();
    game.triggers.forceTrigger('09802F3C', game);
    const team = game.teams.find((t: Team) => t.type.id === '0B11159C')!;
    expect(team.type.script!.lines[1]).toMatchObject({ action: 39, argument: 23 });
    expect(game.triggers.getLocalVariable('23')).toBe(false);
    let ticks = 0;
    let set = -1;
    for (; ticks < 3000 && set < 0; ticks++) {
        game.update();
        if (game.triggers.getLocalVariable('23')) set = ticks;
        else expect(team.cursor).toBeLessThan(1);
    }
    console.log(`AC-18: local 23 set at tick ${set}`);
    expect(set).toBeGreaterThan(0);
    expect(team.cursor).toBe(1);
}, 120000);
