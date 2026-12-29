import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { BotFactory } from '@/game/bot/BotFactory';
import { DummyBot } from '@/game/bot/DummyBot';
import { AiDifficulty } from '@/game/gameopts/GameOpts';
import { BotSandbox } from '@/game/ai/thirdpartbot/BotSandbox';
import { BotRegistry } from '@/game/ai/thirdpartbot/BotRegistry';
import { ThirdPartyBotAdapter } from '@/game/ai/thirdpartbot/ThirdPartyBotAdapter';
import { BuiltInBotAdapter } from '@/game/ai/thirdpartbot/builtIn/BuiltInBotAdapter';
import { LanRoomSession } from '@/network/lan/LanRoomSession';
import { PregameController } from '@/gui/screen/mainMenu/lobby/PregameController';

const levels = ['Easy', 'Normal', 'Brutal'];
const ids = levels.map(level => 'supalosa-' + level.toLowerCase());
const create = (customBotId?: string) => new BotFactory().create({
    name: 'AI', isAi: true, aiDifficulty: AiDifficulty.Custom, customBotId, country: { name: 'Russians' },
});

test('AC-9 factory resolves each profile from its id', () => {
    for (const id of ids) {
        const bot = create(id);
        expect(bot).toBeInstanceOf(BuiltInBotAdapter);
        expect((bot as any).innerBot.profile.id).toBe(id.slice(9));
    }
    const saved = (PregameController.prototype as any).parseSavedBots(JSON.stringify(
        ['supalosa-normal', 'missing'].map(b => ({ d: AiDifficulty.Custom, b })),
    ));
    expect(create(saved[0].customBotId)).toBeInstanceOf(BuiltInBotAdapter);
    expect(create(saved[1].customBotId)).toBeInstanceOf(DummyBot);
});

test('AC-9 a LAN room carries the id of the seat to its peers', () => {
    const seat = { difficulty: AiDifficulty.Custom, customBotId: ids[1], countryId: 0, colorId: 0, startPos: 0, teamId: 3 };
    const room = Object.assign(Object.create(LanRoomSession.prototype), {
        roomState: {}, isHost: () => true, reconcileRoomStateWithMesh() {}, broadcastStateSync() {}, dispatchSnapshot() {},
    });
    room.applyHostPregameSnapshot({
        gameOpts: { mapOfficial: true, humanPlayers: [], aiPlayers: [undefined, seat] } as any,
        slotsInfo: [{ type: 4, difficulty: AiDifficulty.Custom, customBotId: ids[1] }],
    });
    const received = JSON.parse(JSON.stringify(room.roomState));
    expect(received.gameOpts.aiPlayers[1]).toEqual(seat);
    expect(received.slotsInfo[0].customBotId).toBe(ids[1]);
    expect(create(received.gameOpts.aiPlayers[1].customBotId)).toBeInstanceOf(BuiltInBotAdapter);
});

test('AC-8 AC-13 lobby order and protected built-in ids with and without uploads', () => {
    const previous = BotRegistry.getInstance();
    (BotRegistry as any).instance = undefined;
    try {
        const registry = BotRegistry.getInstance();
        const names = (): Map<string, string> => (PregameController.prototype as any).buildAvailableAiNames();
        const initial = ['Normal', 'Easy', 'Brutal', 'Medium'];
        const keys = ids.map(id => 'Custom:' + id);
        expect([...names().keys()]).toEqual([...initial, 'Custom', ...keys]);
        expect(keys.map(key => names().get(key))).toEqual(levels.map(level => 'Supalosa (' + level + ')'));
        expect(registry.getUploadedBots()).toEqual([]);
        expect(create()).toBeInstanceOf(DummyBot);
        const upload = { id: ids[0], displayName: 'Upload', version: '1', author: 'user', factory: () => ({}) as any };
        expect(() => registry.register(upload)).toThrow(/built-in/);
        expect(() => registry.registerWithSource(upload, 'source', 'bot.ts')).toThrow(/built-in/);
        const source = `module.exports = { id: '${upload.id}', createBot() {} };`;
        expect(() => BotSandbox.loadBotFromSource(source, 'bot.ts')).toThrow(/built-in/);
        registry.loadPersistedBots(JSON.stringify([upload]));
        expect(registry.get(upload.id)).toBeUndefined();
        expect(registry.serializeUploadedBots()).toBe('[]');
        registry.registerWithSource({ ...upload, id: 'user' }, 'source', 'bot.ts');
        expect(create()).toBeInstanceOf(ThirdPartyBotAdapter);
        expect([...names().keys()]).toEqual([...initial, 'Custom:user', ...keys]);
        expect(JSON.parse(registry.serializeUploadedBots()).map((b: { id: string }) => b.id)).toEqual(['user']);
    } finally {
        (BotRegistry as any).instance = previous;
    }
});
