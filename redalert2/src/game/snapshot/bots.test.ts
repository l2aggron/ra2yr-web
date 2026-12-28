import '@/game/GameFactory';
import { expect, test, spyOn } from 'bun:test';
import { AiDifficulty } from '../gameopts/GameOpts';
import { BotFactory } from '../bot/BotFactory';
import { BotManager } from '../BotManager';
import { ActionQueue } from '../action/ActionQueue';
import { ResignGameAction } from '../action/ResignGameAction';
import { encode, restore } from './index';

import { DummyBot } from '../bot/DummyBot';
import * as hooks from './hooks';

test('AC-70 dummy restores into the fresh bot, unknown adapters need replay', () => {
    const a = fixture(), b = fixture();
    for (const game of [a, b]) {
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
    return {
        botManager, queue, rules: {}, gameOpts: {}, currentTick: 12,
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


test('missing Custom upload warns and uses a training dummy', () => {
    const warn = spyOn(console, 'warn').mockImplementation(() => {});
    try {
        const bot = new BotFactory().create({ isAi: true, name: 'cpu',
            country: { name: 'Americans' }, aiDifficulty: AiDifficulty.Custom, customBotId: 'missing' });
        expect(bot instanceof DummyBot).toBeTrue();
        expect(warn.mock.calls.flat().join(' ')).toContain('missing');
    } finally {
        warn.mockRestore();
    }
});
