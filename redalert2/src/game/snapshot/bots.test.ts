import '@/game/GameFactory';
import { expect, test } from 'bun:test';
import { BotManager } from '../BotManager';
import { ActionQueue } from '../action/ActionQueue';
import { ResignGameAction } from '../action/ResignGameAction';
import { BuiltInBotAdapter } from '../ai/thirdpartbot/builtIn/BuiltInBotAdapter';
import { AttackFailReason, AttackMission, AttackMissionFactory } from '../ai/thirdpartbot/builtIn/bot/logic/mission/missions/attackMission';
import { EngineerMission, EngineerMissionFactory } from '../ai/thirdpartbot/builtIn/bot/logic/mission/missions/engineerMission';
import { AiTriggerDatabase } from '../ai/thirdpartbot/builtIn/bot/logic/ai-ini/aiTriggerDb';
import { ScoutingManager } from '../ai/thirdpartbot/builtIn/bot/logic/common/scout';
import { MatchAwarenessImpl } from '../ai/thirdpartbot/builtIn/bot/logic/awareness';
import { getCachedTechnoRules } from '../ai/thirdpartbot/builtIn/bot/logic/common/rulesCache';
import { rollMatchIdentity } from '../ai/thirdpartbot/builtIn/bot/strategy/doctrines';
import { BuildSpaceCache } from '../ai/thirdpartbot/builtIn/bot/logic/map/buildSpaceCache';
import { BOT_DOCTRINES, OPENING_BOOKS } from '../ai/thirdpartbot/builtIn/bot/strategy/doctrines';
import { BUILDING_NAME_TO_RULES } from '../ai/thirdpartbot/builtIn/bot/logic/building/buildingRules';
import { NORMAL_BOT_PROFILE } from '../ai/thirdpartbot/builtIn/botProfiles';
import { Circle, Quadtree } from '@timohausmann/quadtree-ts';
import { encode, restore } from './index';

import { DummyBot } from '../bot/DummyBot';
import * as hooks from './hooks';

test('AC-70 dummy restores into the fresh bot, unknown adapters need replay', () => {
    const a = fixture(), b = fixture();
    for (const game of [a, b]) {
        delete game.bot;
        game.botManager.bots.set('cpu', new DummyBot('cpu', 'Americans'));
    }
    const fresh = b.botManager.bots.get('cpu');
    Object.assign(a.botManager.bots.get('cpu'), { tickRatio: 4, botState: 1, enemyPlayers: ['human'] });
    restore(b, JSON.parse(JSON.stringify(encode(a))));
    expect(b.botManager.bots.get('cpu')).toBe(fresh);
    expect(fresh).toMatchObject({ tickRatio: 4, botState: 1, enemyPlayers: ['human'] });
    expect(hooks.canSnapshot(b)).toBe(true);
    b.botManager.bots.set('cpu', {});
    expect(hooks.canSnapshot(b)).toBe(false);
});

function fixture(): any {
    const queue = new ActionQueue();
    const botManager = new BotManager(null, queue, null, null, null);
    const adapter = new BuiltInBotAdapter('cpu', 'Americans');
    (adapter as any).innerBot.enableLogging = false;
    (botManager as any).bots.set('cpu', adapter);
    return {
        botManager, bot: (adapter as any).innerBot, queue, rules: {}, gameOpts: {}, currentTick: 12,
        isCombatant() { return false; }, getHash() { return 42; }, getCombatants() { return []; },
        getCurrentTick() { return this.currentTick; }, getMainRallyPoint() { return {}; },
        addMission(mission: any) { this.retreat = mission; },
        removed: 0, redistributeAllPlayerAssets() {}, removeAllPlayerAssets() { this.removed++; },
    };
}

function copy(source: any) {
    const target = fixture();
    restore(target, JSON.parse(JSON.stringify(encode(source))));
    return target;
}

function missions() {
    const a = fixture();
    a.db = Object.assign(Object.create(AiTriggerDatabase.prototype), {
        entries: [{ totalCount: 0, successCount: 0, currentWeight: 50, trigger: { minWeight: 0, maxWeight: 100 } }],
    });
    a.factory = new AttackMissionFactory(undefined, a.db);
    a.attack = new AttackMission('wave', 1, {} as any, {} as any, 2, { maximumUnits: 1 } as any,
        a.bot.logStatus, 100, null, 'center', {
            factory: a.factory, triggerDb: a.db, triggerEntry: a.db.entries[0],
            game: a, matchAwareness: a, missionController: a,
        });
    a.engineers = new EngineerMissionFactory();
    a.capture = new EngineerMission('capture', 1, 15, 1, a.bot.logStatus, a.engineers);
    return a;
}

test('AC-60 launch and finish use mission data', () => {
    const a = missions();
    const wave = a.factory.waveIndex;
    a.attack.launch(12);
    expect(a.factory.waveIndex).toBe(wave + 1);
    a.capture.endMission('no_path');
    expect(a.engineers.noPathCounts[15]).toBe(1);
});

test('AC-64 the fresh manager drains a saved action exactly once', () => {
    const a = fixture();
    const action = new ResignGameAction(a, 'human');
    action.player = a;
    a.queue.push(action);
    const b = copy(a);
    b.botManager.update(b);
    b.botManager.update(b);
    expect(b.removed).toBe(1);
    expect(a.removed).toBe(0);
});

test('AC-65 loaded attack updates its own trigger and orders retreat', () => {
    const a = missions(), b = copy(a);
    expect(b.attack.logger).toBe(b.bot.logStatus);
    expect(b.attack.logger).not.toBe(a.bot.logStatus);
    b.attack.endMission(AttackFailReason.NoTargets);
    expect(b.db.entries[0].successCount).toBe(1);
    expect(a.db.entries[0].totalCount).toBe(0);
    expect(b.retreat.getUniqueName()).toBe('retreat-from-wave12');
});

test('AC-66 loaded engineer loss belongs to the loaded factory', () => {
    const a = missions(), b = copy(a);
    b.capture.endMission('lost_engineer');
    expect(b.engineers.lostEngineerCounts[15]).toBe(1);
    expect(a.engineers.lostEngineerCounts[15]).toBeUndefined();
});

test('AC-67 tied scouting targets retain heap order', () => {
    const a = fixture();
    a.bot.matchAwareness = { scoutingManager: new ScoutingManager(a.bot.logStatus) };
    const queue = (game: any) => game.bot.matchAwareness.scoutingManager.scoutingQueue;
    [1, 3, 2, 3, 2, 1, 3].forEach((priority, id) => queue(a).enqueue({ priority, id }));
    const b = fixture();
    b.bot.matchAwareness = { scoutingManager: new ScoutingManager(b.bot.logStatus) };
    restore(b, encode(a));
    const drain = (game: any) => Array.from({ length: 7 }, () => queue(game).dequeue().id);
    expect(drain(b)).toEqual(drain(a));
});

test('bot table paths expose only frozen data', () => {
    const paths = hooks.references(fixture());
    expect(paths.has(BUILDING_NAME_TO_RULES)).toBeFalse();

    for (const [value, path] of paths) {
        if (path.startsWith('botTables/')) expect(Object.isFrozen(value), path).toBeTrue();
    }
});

test('fresh debug selection survives restore', () => {
    const a = fixture(), b = fixture();
    b.botManager.botDebugIndex = { value: 1 };
    const adapter = b.botManager.bots.get('cpu');
    adapter.setDebugMode(true);
    restore(b, encode(a));
    expect(adapter.debugMode).toBeTrue();
    expect(b.bot.debugMode).toBeTrue();
});

for (const [index, bad] of [[0, 'tick'], [1, null], [2, false]] as const) {
    test('reject invalid distance triple slot ' + index + ' before overlay', () => {
        const a = fixture(), b = fixture();
        for (const game of [a, b]) {
            game.bot.matchAwareness = { buildSpaceCache: new BuildSpaceCache({ width: 2, height: 2 }, game, {} as any) };
        }
        b.currentTick = 0;
        const file = encode(a);
        const row = file.objects.find(row => row.anchor?.endsWith('.distance'))!;
        (row.distances as unknown[])[index] = bad;
        expect(() => restore(b, file)).toThrow('Invalid build space grid');
        expect(b.currentTick).toBe(0);
    });
}

test('built-in bindings preserve shared references, map callbacks and compact cells', () => {
    const a = fixture(), b = fixture();
    for (const game of [a, b]) {
        const space = new BuildSpaceCache({ width: 2, height: 2 }, game, {} as any);
        game.bot.matchAwareness = { buildSpaceCache: space };
        game.grid = (space as any).distanceTransformCache;
    }
    a.tables = [BOT_DOCTRINES[0], OPENING_BOOKS[0], BUILDING_NAME_TO_RULES.values().next().value, NORMAL_BOT_PROFILE];
    a.tree = new Quadtree({ width: 10, height: 10, maxObjects: 1 });
    for (const x of [1, 5, 8]) a.tree.insert(new Circle({ x, y: x, r: 1, data: x }));
    const query = new Circle({ x: 5, y: 5, r: 5 });
    const update = b.grid.updateCellFn;
    a.grid.cells[1][0].lastUpdatedTick = 19;
    const file = encode(a);
    expect(file.objects.find(row => row.anchor?.endsWith('.distance'))?.fields?.cells).toBeUndefined();
    restore(b, JSON.parse(JSON.stringify(file)));
    expect(b.grid.updateCellFn).toBe(update);
    expect(b.grid.cells).toEqual(a.grid.cells);
    expect(b.tree.retrieve(query).map((c: any) => c.data)).toEqual(a.tree.retrieve(query).map((c: any) => c.data));
    a.tables.forEach((table: unknown, i: number) => expect(b.tables[i]).toBe(table));
});

test('bounds subscription keeps the fresh spawn identity and can save again after resize', () => {
    function started() {
        const game = fixture();
        let resize!: () => void;
        game.map = game.mapApi = {
            cachedStartingLocations: [{ x: 0, y: 0 }],
            onBoundsChange(handler: () => void) { resize = handler; },
            getStartingLocations() { return this.cachedStartingLocations; },
            getTile() { return {}; }, isVisibleTile() { return false; },
            getRealMapSize() { return { width: 10, height: 10 }; },
            getTilesInRect() { return []; },
        };
        game.botManager.gameApi = game.bot.gameApi = game;
        const start = game.map.cachedStartingLocations[0];
        const awareness = new MatchAwarenessImpl(game, { startLocation: start } as any, null, start, game.bot.logStatus);
        game.bot.matchAwareness = awareness;
        game.bot._debugGridCaches = [{ grid: awareness.getSectorCache(), tag: 'sector-cache' }];
        return { game, resize, start, awareness };
    }
    const a = started(), b = started();
    const before = a.awareness.getSectorCache();
    a.resize();
    expect(a.awareness.getSectorCache()).not.toBe(before);
    restore(b.game, encode(a.game));
    expect(b.game.map.cachedStartingLocations[0]).toBe(b.start);
    const old = b.awareness.getSectorCache();
    b.resize();
    expect(b.game.bot.matchAwareness.getSectorCache()).not.toBe(old);
    expect(() => encode(b.game)).not.toThrow();
});

test('rule cache switches games and identity rolls stay local to the fresh game', () => {
    function api(cost: number): any {
        return {
            getGameObjectData: () => ({ name: 'MTNK' }),
            rulesApi: { aircraftRules: new Map([['MTNK', { cost }]]) },
            draws: 0, generateRandomInt() { this.draws++; return 0; },
        };
    }
    const a = api(1), b = api(2);
    expect(getCachedTechnoRules(a, 1)?.cost).toBe(1);
    expect(getCachedTechnoRules(b, 1)?.cost).toBe(2);
    expect(rollMatchIdentity(a, 3)).toEqual(rollMatchIdentity(b, 3));
    expect(b.draws).toBe(3);
});
