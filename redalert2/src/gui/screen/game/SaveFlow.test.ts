import { afterEach, expect, mock, spyOn, test } from 'bun:test';
(globalThis as any).window ??= globalThis;
(globalThis as any).THREE ??= await import('three');
const { GameScreen } = await import('./GameScreen');
import { GameMenu } from './GameMenu';
import { GameMenuHomeScreen } from './gameMenu/GameMenuHomeScreen';
import { SaveScreen } from './gameMenu/SaveScreen';
import { LoadGameScreen } from '../mainMenu/loadGame/LoadGameScreen';
import { SaveStorage } from '../../save/SaveStorage';
import * as actions from '../../save/SaveActions';
import { Engine } from '@/engine/Engine';

const strings = { get: (key: string) => key } as any;
const frame = globalThis.requestAnimationFrame;
afterEach(() => {
    mock.restore();
    if (frame) globalThis.requestAnimationFrame = frame;
    else Reflect.deleteProperty(globalThis, 'requestAnimationFrame');
});

function fixture() {
    const log: string[] = [];
    const alerts: string[] = [];
    const questions: string[] = [];
    const navigation: any[] = [];
    let buttons: any[], form: any;
    const controller = {
        goToScreen: (_: unknown, params: any) => navigation.push(params),
        toggleContentAreaVisibility() {}, toggleMainVideo() {}, setMainComponent() {}, showSidebarButtons() {},
        setSidebarButtons(value: any[]) { buttons = value; },
    };
    const renderer = { render({ props }: any) {
        form = props;
        props.innerRef({ applyOptions: (update: any) => update(props.props) });
        return [{}];
    } };
    const boxes = {
        async alert(key: string) { alerts.push(key); },
        async confirm(key: string) { questions.push(key); return true; },
        show(key: string) { log.push(key); }, destroy() { log.push('hide'); },
    } as any;
    const replay = { gameId: 'game', gameTimestamp: 123, gameOpts: { humanPlayers: [{ name: 'Player' }] } };
    const legacy = { name: '[SAVE] Small', id: 'legacy', timestamp: 1 };
    const replays = {
        loadList: mock(async () => [] as any[]), loadReplay: mock(async () => replay),
        deleteReplay: mock(async () => { replays.loadList.mockResolvedValue([]); }),
    } as any;
    const store = new SaveStorage();
    const open = spyOn(actions, 'campaignStorage').mockResolvedValue(store);
    const row = { name: 'id', header: { name: 'Manual', savedAt: 2, kind: 'snapshot' }, status: 'ok' } as any;
    const list = spyOn(store, 'list').mockResolvedValue([row]);
    const write = spyOn(store, 'write').mockResolvedValue(undefined);
    globalThis.requestAnimationFrame = callback => {
        log.push('frame');
        queueMicrotask(() => callback(0));
        return 1;
    };
    const save = { mission: 'Mission', enabled: () => true, capture: async (name: string) => {
        log.push(name);
        return new Uint8Array([1]);
    } };
    const dialog = new SaveScreen(strings, renderer, boxes, replays);
    const menu = new LoadGameScreen(controller, strings, renderer, boxes, replays);
    for (const screen of [dialog, menu]) screen.setController(controller);
    const enter = (saving = false, options = save) => dialog.onEnter({ inGame: true, save: saving ? options : undefined,
        load: value => navigation.push(value), back() {} });
    const view = () => form.component(form.props).props.children;
    return { enter, menu, alerts, questions, navigation, replays, legacy, replay, row, store, list, open, write, log,
        click: (index = 0) => buttons[index].onClick(), rows: () => form.props.rows,
        item: () => view()[0].props.children[1][0].props, input: () => view()[1].props.children[1].props };
}

test('save flow damaged body stays in mission and refreshes', async () => {
    const f = fixture();
    await f.enter();
    f.list.mockResolvedValue([]);
    const readBody = mock(async () => { throw Error('damaged'); });
    f.store.read = async () => ({ ...f.row, readBody });
    await f.click();
    expect(f.navigation).toEqual([]);
    expect(readBody).toHaveBeenCalled();
    expect(f.alerts).toEqual(['TXT_ERROR_LOADING_GAME']);
    expect(f.rows()).toEqual([]);
});

test('save flow controlled description survives render and resets on reselection', async () => {
    const f = fixture();
    await f.enter(true);
    f.item().onClick();
    f.input().onChange({ target: { value: 'Typed' } });
    expect(f.input().value).toBe('Typed');
    f.item().onClick();
    expect(f.input().value).toBe('Manual');
    await f.click();
    expect(f.log).toContain('Manual');
});

test('save flow AC-45 obsolete label and refusal', async () => {
    const f = fixture();
    f.row.status = 'obsolete';
    await f.enter();
    expect(f.item().children[0].props.children).toBe('TXT_OBSOLETE_SAVEGAME');
    await f.click();
    expect(f.alerts).toEqual(['TXT_OBSOLETE_SAVEGAME']);
    expect(f.navigation).toEqual([]);
});

for (const action of ['save', 'delete']) test('save flow refresh after failed ' + action, async () => {
    const f = fixture();
    await f.enter(action === 'save');
    f.list.mockResolvedValue([]);
    const fail = async () => { throw Error('denied'); };
    f.store.delete = fail;
    f.store.write = fail;
    await f.click(action === 'save' ? 0 : 1);
    expect(f.alerts).toHaveLength(1);
    expect(f.rows()).toEqual([]);
});

test('save flow AC-57 score double click asks, main menu resumes and deletes without storage', async () => {
    const f = fixture();
    f.open.mockRejectedValue(Error('offline'));
    f.replays.loadList.mockResolvedValue([f.legacy]);
    await f.menu.onEnter({ result: {} });
    expect(f.alerts).toEqual(['TXT_ERROR_LOADING_GAME']);
    await f.item().onDoubleClick();
    expect(f.questions).toEqual(['GUI:LoadGame']);
    await f.menu.onEnter({});
    await f.click();
    expect(f.questions).toEqual(['GUI:LoadGame']);
    const screen = Object.create(GameScreen.prototype);
    screen.enterGame = mock(async () => {});
    await screen.onEnter(f.navigation[1]);
    expect(screen.enterGame.mock.calls[0][0]).toMatchObject({ resumeReplay: f.replay, playerName: 'Player' });
    const alerts = f.alerts.length;
    await f.click(1);
    expect(f.alerts).toHaveLength(alerts);
    expect(f.replays.deleteReplay).toHaveBeenCalledWith(f.legacy);
    expect(f.rows()).toEqual([]);
});

test('save flow failed open reports saving error once per attempt', async () => {
    const f = fixture();
    f.open.mockRejectedValue(Error('offline'));
    await f.enter(true);
    await f.click();
    expect(f.alerts).toEqual(['TXT_ERROR_SAVING_GAME', 'TXT_ERROR_SAVING_GAME']);
});

test('save flow missing root and denied open warn and retry', async () => {
    spyOn(Engine, 'getActiveMod').mockReturnValue(undefined);
    const dir = { removeEntry: mock(async () => {}) } as any;
    spyOn(Engine, 'getOrCreateDir').mockResolvedValueOnce(undefined).mockRejectedValueOnce(Error('denied')).mockResolvedValue(dir);
    const warning = spyOn(console, 'warn').mockImplementation(() => {});
    await actions.tryAutoSave(actions.campaignStorage, { entry: { scenario: 'test.map', speed: 6, difficulty: 1 },
        timestamp: 1000, gameId: 'test', engineVersion: 'test', dataDigest: '00000000', name: 'Test' }, false);
    expect(warning).toHaveBeenCalledWith('[GameScreen] Campaign autosave failed', expect.objectContaining({ message: 'Missing save directory' }));
    await expect(actions.campaignStorage()).rejects.toThrow('denied');
    await (await actions.campaignStorage()).delete('auto-test.ra2save');
    expect(dir.removeEntry).toHaveBeenCalled();
});

test('save flow missing file delete succeeds', async () => {
    const store = new SaveStorage({ removeEntry: async () => { throw new DOMException('', 'NotFoundError'); } } as any);
    await store.delete('auto-test.ra2save');
});



test('save flow campaign menu AC-41 AC-42 and skirmish AC-73', async () => {
    const { SoundHandler } = await import('./SoundHandler');
    spyOn(SoundHandler.prototype, 'init').mockImplementation(() => {});
    const home = new GameMenuHomeScreen(strings, { isAvailable: () => false } as any);
    let buttons: any[] = [];
    home.setController({ setSidebarButtons: (value: any[]) => buttons = value,
        showSidebarButtons() {}, toggleContentAreaVisibility() {} });
    const stop = Error('stop after menu');
    spyOn(GameMenu.prototype, 'init').mockImplementation(function (this: any) {
        this.controller = { goToScreen: (_: number, params: any) => home.onEnter(params) };
        throw stop;
    });
    const screen = Object.assign(Object.create(GameScreen.prototype), {
        isSinglePlayer: true, disposables: { add() {} }, initChronoScreenEffect() {}, uiScene: { add() {} },
        missionName: () => 'Mission', gameAnimationLoop: {},
    });
    const game: any = { gameOpts: { campaign: {} } };
    const open = () => {
        buttons = [];
        expect(() => screen.initUi({}, game, null, {}, {}, {}, {}, { worldViewInitResult: {} })).toThrow(stop);
        screen.menu.open();
        return buttons.find(b => b.label === 'GUI:SaveGame');
    };
    expect(open().disabled).toBeFalse();
    expect(buttons.some(b => b.label === 'GUI:LoadGame')).toBeTrue();
    game.localResult = false;
    expect(open().disabled).toBeTrue();
    game.localResult = undefined;
    screen.chronoEffect = { isActive: () => true };
    open();
    expect(buttons).toEqual([]);
    game.gameOpts = {};
    screen.chronoEffect = undefined;
    expect(open().disabled).toBeFalse();
    expect(buttons.some(b => b.label === 'GUI:LoadGame')).toBeTrue();
    game.resultFlagTick = 0;
    expect(open().disabled).toBeTrue();
    screen.isSinglePlayer = false;
    expect(open()).toBeUndefined();
    expect(buttons.some(b => b.label === 'GUI:LoadGame')).toBeFalse();
});

for (const skirmish of [false, true]) test(skirmish
    ? 'AC-71 skirmish resumes recording without catch-up or start file'
    : 'save flow AC-54 AC-56 snapshot starts and ends without start file or replay', async () => {
    const { encode } = await import('@/game/snapshot');
    const { CompositeDisposable } = await import('@/util/disposable/CompositeDisposable');
    const { MapSupport } = await import('@/engine/MapSupport');
    const { SoloPlayTurnManager } = await import('@/network/gamestate/SoloPlayTurnManager');
    const { DevToolsApi } = await import('@/tools/DevToolsApi');
    const { ActionFactoryReg } = await import('@/game/action/ActionFactoryReg');
    const campaign = { scenario: 'test.map', difficulty: 1 };
    const game: any = { id: 'test', startTimestamp: 1000, rules: {}, gameOpts: { campaign, gameSpeed: 6 }, currentTick: 5,
        speed: { value: 6 }, desiredSpeed: { value: 6 }, getHash() { return this.currentTick; } };
    if (skirmish) game.gameOpts = { gameSpeed: 6, mapName: 'custom.map', mapOfficial: false,
        humanPlayers: [{ name: 'Commander' }], aiPlayers: [] };
    const snapshot = encode(game);
    Object.assign(game, { start() {}, getPlayerByName() { return {}; } });
    const f = fixture();
    const screen = Object.assign(Object.create(GameScreen.prototype), {
        disposables: new CompositeDisposable(), pointer: { lock() {}, setVisible() {} },
        config: {}, runtimeVars: { cheatsEnabled: {} }, strings, engineVersion: 'test',
        loadingScreenApiFactory: { create: () => ({ start() {}, onLoadProgress() {} }) },
        transferAndLoadMapFile: () => Object.create({ getBytes: () => new Uint8Array([42]) }),
        gameLoader: { load: () => ({ game, theater: {}, dataDigest: '00000001', localPlayer: { name: 'Player' } }) },
        loadUi() {}, onGameStart: mock(() => {}), missionName: () => 'Test', saveReplay: mock(() => {}),
        waitForEva() {}, hideGameResult() {}, logGame() {}, handleError(error: Error) { throw error; },
        controller: { goToScreen: mock(() => {}) },
    });
    spyOn(MapSupport, 'check').mockReturnValue(undefined);
    spyOn(SoloPlayTurnManager.prototype, 'init').mockImplementation(() => {});
    spyOn(ActionFactoryReg.prototype, 'register').mockImplementation(() => {});
    spyOn(DevToolsApi, 'registerCommand').mockImplementation(() => {});
    spyOn(DevToolsApi, 'registerVar').mockImplementation(() => {});
    const start = spyOn(screen, 'saveStart');
    const location = window.location;
    Object.assign(window, { location: { search: '?movies=0' } });
    try {
        if (skirmish) {
            const { Replay } = await import('@/network/gamestate/Replay');
            const prefix = Object.assign(new Replay(), {
                gameId: game.id, gameTimestamp: 1, gameOpts: game.gameOpts, finishedTick: 5,
                hashCheckpoints: [{ tick: 3, hash: 9 }],
            });
            const ui = { speed: 4, tab: 1 };
            game.currentTick = 0;
            await screen.onEnter({ loaded: { replay: prefix, playerName: 'Commander',
                snapshot: { snapshot, dataDigest: '00000001', speed: ui.speed, ui } } });
            expect(game.currentTick).toBe(5);
            expect(screen.playerName).toBe('Commander');
            expect(screen.onGameStart.mock.calls[0][6]).toBe(ui);
            expect(screen.gameTurnMgr.resumeActionsByTick).toBeUndefined();
            expect(start).not.toHaveBeenCalled();
            const replay = screen.onGameStart.mock.calls[0][5];
            expect(replay.hashCheckpoints).toEqual(prefix.hashCheckpoints);
            expect(replay.hashCheckpoints).not.toBe(prefix.hashCheckpoints);
            screen.gameResult = { isVictory: true };
            await screen.onGameEnd(game, undefined, {}, replay);
            expect(screen.saveReplay).toHaveBeenCalledWith(replay);
            return;
        }
        await screen.onEnter({ campaignSave: { entry: { ...campaign, speed: 6 }, snapshot,
            dataDigest: '00000001', speed: 6, ui: {} } });
        expect(screen.onGameStart).toHaveBeenCalled();
        await start.mock.results[0].value;
        const replay = screen.onGameStart.mock.calls[0][5];
        screen.gameResult = { isVictory: true };
        await screen.onGameEnd(game, undefined, {}, replay);
        expect(screen.controller.goToScreen).toHaveBeenCalled();
        expect(screen.saveReplay).not.toHaveBeenCalled();
        expect(f.write).not.toHaveBeenCalled();
    } finally {
        Object.assign(window, { location });
    }
});

test('save flow score asks on button and sends the ready snapshot to GameScreen', async () => {
    const f = fixture();
    const entry = { scenario: 'test.map', speed: 6, difficulty: 1 };
    const body = { ui: { speed: 6 }, snapshot: { tick: 42 } };
    const readBody = mock(async () => body);
    f.store.read = async () => ({ ...f.row, header: { ...f.row.header, entry }, readBody });
    await f.menu.onEnter({ result: {} });
    await f.click();
    expect(f.questions).toEqual(['GUI:LoadGame']);
    expect(readBody).toHaveBeenCalledTimes(1);
    const screen = Object.assign(Object.create(GameScreen.prototype), { enterGame: mock(async () => {}) });
    await screen.onEnter(f.navigation[0]);
    expect(screen.enterGame.mock.calls[0][1]).toMatchObject(body);
    expect(readBody).toHaveBeenCalledTimes(1);
});

test('save flow AC-39 asks and writes the selected id', async () => {
    const f = fixture();
    await f.enter(true);
    f.item().onClick();
    await f.click();
    expect(f.questions).toEqual(['TXT_CONFIRM_SAVE']);
    expect(f.write.mock.calls[0][0]).toBe('id');
});

test('save flow paints saving message before capture', async () => {
    const f = fixture();
    await f.enter(true);
    await f.click();
    expect(f.log).toEqual(['TXT_SAVING_GAME', 'frame', 'frame', 'Mission', 'hide']);
});

test('save flow score rerender keeps confirmation until a new main menu entry', async () => {
    const f = fixture();
    await f.menu.onEnter({ result: {} });
    await f.menu.onEnter();
    await f.click();
    expect(f.questions).toEqual(['GUI:LoadGame']);
    const { SinglePlayerScreen } = await import('../mainMenu/main/SinglePlayerScreen');
    const single = new SinglePlayerScreen({ ...strings, has: () => true });
    let buttons: any[] = [];
    single.setController({ toggleMainVideo() {}, showSidebarButtons() {},
        setSidebarButtons(value: any[]) { buttons = value; },
        goToScreen: (_: number, params: any) => f.menu.onEnter(params) });
    single.onEnter();
    await buttons.find(button => button.label === 'GUI:LoadSavedGame').onClick();
    await f.click();
    expect(f.questions).toEqual(['GUI:LoadGame']);
});

test('save flow capture uses the exact description on screen', async () => {
    const f = fixture();
    await f.enter(true);
    f.input().onChange({ target: { value: ' Test ' } });
    await f.click();
    expect(f.log).toContain(' Test ');
});

test('save flow another tab removed a legacy file during deletion', async () => {
    const f = fixture();
    f.list.mockResolvedValue([]);
    f.replays.loadList.mockResolvedValueOnce([f.legacy]);
    f.replays.deleteReplay.mockRejectedValue(new DOMException('', 'NotFoundError'));
    await f.enter();
    await f.click(1);
    expect(f.alerts).toEqual([]);
    expect(f.rows()).toEqual([]);
});

for (const kind of ['uploaded', 'missing', 'deleted', 'built-in']) test((kind === 'built-in' ? 'AC-14' : 'AC-70') + ' named replay for ' + kind + ' bot', async () => {
    const { BotFactory } = await import('@/game/bot/BotFactory');
    const { AiDifficulty } = await import('@/game/gameopts/GameOpts');
    const { ThirdPartyBotAdapter } = await import('@/game/ai/thirdpartbot/ThirdPartyBotAdapter');
    const { Replay } = await import('@/network/gamestate/Replay');
    const f = fixture();
    const screen = Object.assign(Object.create(GameScreen.prototype), {
        isSinglePlayer: true, gameAnimationLoop: {}, replay: Object.assign(new Replay(), f.replay),
        replayManager: { saveReplay: mock(async () => 'saved') },
    });
    const game = { currentTick: 123, gameOpts: f.replay.gameOpts, speed: { value: Number.EPSILON },
        botManager: { bots: new Map() } };
    const options = screen.saveMenuOptions(game, { getLast() {} });
    if (kind === 'uploaded') {
        game.botManager.bots.set('ai', Object.create(ThirdPartyBotAdapter.prototype));
    } else {
        const seat = { countryId: -2, colorId: -2, startPos: -2, teamId: -2 };
        const ai = { ...seat, difficulty: AiDifficulty.Custom, customBotId: kind === 'built-in' ? 'supalosa-normal' : kind === 'deleted' ? 'deleted' : undefined };
        Object.assign(game.gameOpts, { humanPlayers: [{ ...seat, name: 'Player' }], aiPlayers: [undefined, ai, ...Array(6).fill(undefined)] });
        game.botManager.bots.set('ai', new BotFactory().create({
            name: 'ai', isAi: true, aiDifficulty: ai.difficulty, customBotId: ai.customBotId, country: { name: 'Americans' },
        }));
        if (kind === 'built-in') expect(game.botManager.bots.get('ai').constructor.name).toBe('BuiltInBotAdapter');
    }
    await f.enter(true, options);
    f.input().onChange({ target: { value: 'My match' } });
    await f.click();
    expect(screen.replayManager.saveReplay).toHaveBeenCalledWith(
        expect.objectContaining({ name: '[SAVE] My match', finishedTick: 123 }), true);
    expect(f.write).not.toHaveBeenCalled();
});

test('observer restores zoom, camera and tab without a house', async () => {
    const { ObserverUi } = await import('./ObserverUi');
    const { apply } = await import('../../save/uiState');
    const interaction = { init() {}, setInputLocked() {} };
    const ui = Object.assign(Object.create(ObserverUi.prototype), {
        worldInteractionFactory: { create: () => interaction }, disposables: { add() {} },
        initKeyboardCommands() {}, initGameEventListeners() {}, initHudEventListeners() {},
    });
    const state = { camera: { x: 12, y: 34 }, tab: 2, zoom: 1.5, timerMs: 100, speed: 6, inputLocked: false };
    const scene = { cameraZoom: { setZoom: mock() }, cameraPan: { setPan: mock() } };
    const sidebar = { activeTabId: 0, powerGenerated: 0, powerDrained: 0 };
    ui.init({}, () => apply(state, scene, sidebar, ui.worldInteraction, {} as any, {} as any));
    expect(scene.cameraZoom.setZoom).toHaveBeenCalledWith(state.zoom);
    expect(scene.cameraPan.setPan).toHaveBeenCalledWith(state.camera);
    expect(sidebar.activeTabId).toBe(state.tab);
});

for (const humans of [1, 2]) test('replay colour seed for ' + humans + ' humans', async () => {
    const { ReplaySelScreen } = await import('../replay/ReplaySelScreen');
    const { Replay } = await import('@/network/gamestate/Replay');
    const { GameOptRandomGen } = await import('@/game/gameopts/GameOptRandomGen');
    const replay = Object.assign(new Replay(), { gameId: '123', gameTimestamp: 123, engineVersion: 'test',
        modHash: '', gameOpts: { humanPlayers: Array.from({ length: humans }, (_, i) => ({
            name: 'Player' + i, countryId: -2, colorId: -2, teamId: -2, startPos: -2,
        })), aiPlayers: [] } });
    replay.finish(123);
    const serialized = replay.serialize();
    const factory = spyOn(GameOptRandomGen, 'factory');
    const screen = Object.assign(Object.create(ReplaySelScreen.prototype), {
        replayManager: { loadSerializedReplay: async () => serialized }, engineVersion: 'test',
        getAvailablePlayerColors: () => [],
    });
    screen.loadReplayDetails({});
    await screen.replayDetailsTask.wait();
    expect(factory).toHaveBeenCalledWith('123', humans === 1 ? 123000 : 123);
});
