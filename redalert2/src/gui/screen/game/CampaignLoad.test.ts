import '@/game/gameobject/trait/HarvesterTrait';
import { expect, spyOn, test } from 'bun:test';
import { locateGameRes, loadHeadlessEngine, loadMapFile } from '@/test/support/headlessGame';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { BoxedVar } from '@/util/BoxedVar';
import { Engine } from '@/engine/Engine';
import { MapSupport } from '@/engine/MapSupport';
import { ChannelType } from '@/engine/sound/ChannelType';
import { CompositeDisposable } from '@/util/disposable/CompositeDisposable';
import { ScreenType } from '../ScreenType';
import { encode } from '@/game/snapshot';

(globalThis as any).window ??= globalThis;
(globalThis as any).THREE ??= await import('three');
const { GameScreen } = await import('./GameScreen');
const { GameLoader } = await import('./GameLoader');

function screenFixture() {
    return Object.assign(Object.create(GameScreen.prototype), {
        isSinglePlayer: true, disposables: new CompositeDisposable(),
        pointer: { lock() {}, unlock() {}, setVisible() {} },
        config: {}, runtimeVars: { cheatsEnabled: {} },
        strings: { get: (key: string) => key },
        loadingScreenApiFactory: { create: () => ({ start() {}, dispose() {} }) },
    });
}

test.skipIf(!locateGameRes().dir)('all01umd campaign digest survives two factory loads on one engine', async () => {
    const engine = await loadHeadlessEngine(locateGameRes().dir!);
    const name = 'all01umd.map';
    const loader = Object.assign(Object.create(GameLoader.prototype), {
        gameModes: Engine.getMpModes(), speedCheat: new BoxedVar(false), iniLogger: console,
    });
    async function load() {
        const map = loadMapFile(engine, name);
        const result = await loader.createGame('test', 1000, createCampaignGameOpts(name, 6), map,
            true, {}, engine.vfs.openFile(name).getBytes());
        try {
            expect(result.dataDigest).toMatch(/^[0-9a-f]{8}$/);
            return result.dataDigest;
        } finally {
            result.game.dispose();
            Engine.unloadTheater(map.theaterType);
        }
    }
    expect(await load()).toBe(await load());
}, 120000);

for (const reason of ['result', 'chrono', 'leaving']) {
    test('fixture screen refuses capture during ' + reason, () => {
        const screen = screenFixture();
        screen.gameAnimationLoop = reason === 'leaving' ? undefined : {};
        screen.chronoEffect = { isActive: () => reason === 'chrono' };
        const game = { localResult: reason === 'result' ? 'win' : undefined };
        expect(() => screen.pauseForCapture(game, {})).toThrow('Cannot save game');
    });
}

test('fixture copied campaign bytes supply mission input and the AC-27 fault reaches restore', async () => {
    const screen = screenFixture();
    const { writeSave } = await import('@/gui/save/SaveFile');
    const { STATE_VERSION } = await import('@/game/snapshot/stateVersion');
    const { resumeCampaign } = await import('@/game/snapshot/loadCampaign');
    const entry = { scenario: 'test.map', difficulty: 1 as const, speed: 6 };
    const game: any = {
        rules: {}, gameOpts: { campaign: { scenario: entry.scenario, difficulty: 1 } }, currentTick: 5,
        speed: { value: 4 }, desiredSpeed: { value: 4 }, getHash() { return this.currentTick; }, start() {},
    };
    const bytes = await writeSave({ kind: 'snapshot', name: 'test', savedAt: 1, gameId: 'test', timestamp: 1000,
        tick: 5, entry, engineVersion: 'test', stateVersion: STATE_VERSION, dataDigest: '00000000' },
        { snapshot: encode(game), ui: { speed: 4, timerMs: 432.5, camera: { x: -2, y: 5 }, zoom: 1.5, tab: 2, inputLocked: true } });
    let input: any;
    screen.controller = { goToScreenBlocking(_type: ScreenType, params: any) { input = params.campaignSave; } };
    await screen.loadCampaignFile(bytes.slice());
    expect(input).toMatchObject({ ui: { speed: 4, timerMs: 432.5, camera: { x: -2, y: 5 }, zoom: 1.5, tab: 2, inputLocked: true }, entry, gameId: 'test', timestamp: 1000, speed: 4, dataDigest: '00000000' });
    resumeCampaign(game, input);
    await screen.loadCampaignFile(bytes.slice(), 'invalid-reference');
    expect(() => resumeCampaign(game, input)).toThrow(/Invalid snapshot value ref/);
});

test('fixture start ignores state version but rejects obsolete format', async () => {
    const screen = screenFixture();
    const { writeSave } = await import('@/gui/save/SaveFile');
    const bytes = await writeSave({ kind: 'start', name: '', savedAt: 1, gameId: 'test', timestamp: 0, tick: 0,
        entry: { scenario: 'test.map', difficulty: 0, speed: 6 }, engineVersion: 'test',
        stateVersion: 0, dataDigest: '00000000' });
    const shown: string[] = [];
    screen.handleError = (_error: Error, key: string) => shown.push(key);
    const starts: string[] = [];
    screen.controller = { createGame(id: string) { starts.push(id); } };
    await screen.loadCampaignFile(bytes);
    expect(starts).toEqual(['test']);
    bytes[4]++;
    await screen.loadCampaignFile(bytes);
    expect(starts).toEqual(['test']);
    expect(shown).toEqual(['TXT_OBSOLETE_SAVEGAME']);
});

test('fixture leaving a paused menu restores shared channels', async () => {
    const screen = screenFixture(), calls: unknown[] = [];
    screen.mixer = { setMuted: (...args: unknown[]) => calls.push(args) };
    screen.pausedAtSpeed = 4;
    await screen.onLeave();
    expect(calls).toEqual([[ChannelType.Effect, false], [ChannelType.Ambient, false]]);
    expect(screen.pausedAtSpeed).toBeUndefined();
});

for (const stage of ['map', 'factory', 'loader', 'digest', 'restore', 'loadUi']) {
    test('fixture AC-27 campaign failure at ' + stage, async () => {
        const screen = screenFixture();
        const campaign = { scenario: 'test.map', difficulty: 1 };
        const game: any = {
            rules: {}, gameOpts: { campaign }, currentTick: 5, speed: { value: 0 }, desiredSpeed: { value: 0 },
            getHash() { return this.currentTick; },
        };
        const snapshot = encode(game);
        if (stage === 'restore') (snapshot.objects[snapshot.objects.length - 1].fields ??= {}).broken = ['ref', 999999];
        const failure = Error(stage);
        const disposalError = Error('dispose');
        let disposed = 0;
        Object.assign(game, {
            start() {}, getPlayerByName() { return {}; },
            getCombatants() {
                if (stage === 'loader') throw failure;
                return [{ name: 'Player', country: {} }];
            },
            dispose() { disposed++; throw disposalError; },
        });
        const loader = screen.gameLoader = Object.assign(Object.create(GameLoader.prototype), {
            resolveLoadingPlayerInfos: () => [], clearStaticCaches() {}, buildingImageDataCache: { clear() {} },
            loadFestiveAssets() {}, loadTheater() {}, loadBotsLib: () => ({}),
        });
        const theater = { type: 1 };
        if (stage === 'loader') loader.createGame = (...args: any[]) => {
            args[args.length - 1].theater = theater;
            return { game, theater };
        };
        const mapBytes = new Uint8Array([42]);
        let received: Uint8Array | undefined;
        if (stage === 'digest' || stage === 'restore' || stage === 'loadUi') {
            loader.load = (...args: any[]) => {
                received = args[9];
                return { game, theater, dataDigest: '00000001', localPlayer: { name: 'Player' } };
            };
        }
        screen.transferAndLoadMapFile = () => {
            if (stage === 'map') throw failure;
            return Object.create({ getBytes: () => mapBytes });
        };
        screen.loadUi = () => { throw failure; };
        let shown: unknown[] = [], menu: ScreenType | undefined, transition: Promise<void> | undefined;
        screen.errorHandler = { handle(error: Error, message: string, dismiss: () => void) {
            shown = [error.message, message];
            dismiss();
        } };
        screen.controller = { goToScreen(type: ScreenType) {
            transition = screen.onLeave().then(() => { menu = type; });
        } };
        const vfs = Engine.vfs, location = window.location;
        Engine.vfs ??= {} as any;
        Object.assign(window, { location: { search: '?movies=0' } });
        const support = spyOn(MapSupport, 'check').mockReturnValue(undefined);
        const mount = spyOn(Engine, 'loadTheater').mockResolvedValue(theater as any);
        const active = spyOn(Engine, 'getActiveEngine').mockImplementation(() => { throw failure; });
        const unload = spyOn(Engine, 'unloadTheater').mockImplementation(() => {});
        const errors = spyOn(console, 'error').mockImplementation(() => {});
        try {
            await screen.onEnter({ campaignSave: { entry: { ...campaign, speed: 6 }, snapshot, dataDigest: stage === 'digest' ? '00000000' : '00000001', speed: 4 } });
            await transition;
            if (stage === 'digest') expect(received).toEqual(mapBytes);
            expect(shown).toEqual([stage === 'digest' ? 'Campaign data changed' : stage === 'restore' ? 'Invalid snapshot value ref,999999' : stage, 'TXT_ERROR_LOADING_GAME']);
            expect(menu).toBe(ScreenType.MainMenuRoot);
            const created = stage !== 'map' && stage !== 'factory';
            expect(disposed).toBe(Number(created));
            expect(unload.mock.calls).toEqual(stage === 'map' ? [] : [[theater.type]]);
            if (created) expect(errors.mock.calls.some(args => args.includes(disposalError))).toBe(true);
        } finally {
            for (const spy of [support, mount, active, unload, errors]) spy.mockRestore();
            Engine.vfs = vfs;
            Object.assign(window, { location });
        }
    });
}

test('campaign speed AC-7 paused choice reaches the save, restored game and next entry', async () => {
    const { resumeCampaign } = await import('@/game/snapshot/loadCampaign');
    const { finishCampaign } = await import('@/game/campaign/CampaignOutcome');
    const screen = screenFixture();
    const prefs = new Map();
    Object.assign(screen, {
        localPrefs: { setItem: (key: string, value: string) => prefs.set(key, value) },
        pausedAtSpeed: 4, saveDigest: '00000000', gameAnimationLoop: {}, engineVersion: 'test',
        missionTimer: { elapsed: () => 10 }, saveCamera: () => ({ x: 0, y: 0 }),
        activeWorldScene: { cameraZoom: { getRequestedZoom: () => 1 } },
        sidebarModel: { activeTabId: 0 }, inputLock: { isInputLocked: () => false },
    });
    const game: any = {
        id: 'test', startTimestamp: 1000, rules: {}, gameOpts: createCampaignGameOpts('test.map', 6),
        currentTick: 5, speed: { value: Number.EPSILON }, desiredSpeed: { value: Number.EPSILON },
        getHash() { return this.currentTick; }, start() {},
    };
    screen.setCampaignSpeed(game, 2);
    expect(prefs.get('_r_campSpeed')).toBe('2');
    expect(game.desiredSpeed.value).toBe(Number.EPSILON);
    const bytes = await screen.snapshotFile(game, { getLast() {} }, 'test');
    let save: any;
    screen.controller = { goToScreenBlocking(_: ScreenType, params: any) { save = params.campaignSave; } };
    await screen.loadCampaignFile(bytes);
    expect(save.entry.speed).toBe(2);
    expect(save.snapshot.gameOpts.gameSpeed).toBe(2);
    expect(save.ui.speed).toBe(1);
    game.gameOpts = createCampaignGameOpts('test.map', save.entry.speed);
    resumeCampaign(game, save);
    expect(game.gameOpts.gameSpeed).toBe(2);
    expect(game.speed.value).toBe(1);
    let next;
    await finishCampaign(game.gameOpts, true, { skipScore: true } as any, () => 'next.map', () => false,
        { start: entry => { next = entry; }, menu() {}, score() {}, askReplay: async () => false });
    expect(next).toMatchObject({ scenario: 'next.map', speed: 2 });
});

test('campaign speed AC-8 a choice under a chrono pause keeps the menu from ending that pause', async () => {
    const { chronoGamePause } = await import('./ChronoScreenEffect');
    const screen = screenFixture();
    const game: any = { gameOpts: createCampaignGameOpts('test.map', 6), desiredSpeed: { value: 4 } };
    const chronoPause = chronoGamePause(true, game, { pause() {}, resume() {} });
    chronoPause.pause();
    Object.assign(screen, { localPrefs: { setItem() {} }, chronoPause, pausedAtSpeed: game.desiredSpeed.value });
    screen.setCampaignSpeed(game, 2);
    expect(screen.pausedAtSpeed).toBe(Number.EPSILON);
    chronoPause.resume();
    expect(game.desiredSpeed.value).toBe(1);
});

test.skipIf(!locateGameRes().dir)('campaign speed AC-9 identical ALL1 hash after a speed change', async () => {
    const { createHeadlessGame } = await import('@/test/support/headlessGame');
    const engine = await loadHeadlessEngine(locateGameRes().dir!);
    async function run(change: boolean) {
        const mapFile = loadMapFile(engine, 'all01umd.map');
        const game = await createHeadlessGame({ gameId: 'test', timestamp: 1000, mapFile,
            gameOpts: createCampaignGameOpts('all01umd.map', 6), localPlayerName: mapFile.basic.player });
        try {
            game.start();
            game.update();
            if (change) {
                const screen = screenFixture();
                screen.localPrefs = { setItem() {} };
                screen.setCampaignSpeed(game, 2);
                game.speed.value = game.desiredSpeed.value = screen.pausedAtSpeed;
                expect(game.speed.value).toBe(1);
            }
            for (let i = 0; i < 8; i++) game.update();
            return [game.currentTick, game.getHash()];
        } finally {
            game.dispose();
        }
    }
    expect(await run(true)).toEqual(await run(false));
}, 120000);
