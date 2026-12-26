import '@/game/gameobject/trait/HarvesterTrait';
import { expect, spyOn, test } from 'bun:test';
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

test('fixture leaving a paused menu restores shared channels', async () => {
    const screen = screenFixture(), calls: unknown[] = [];
    screen.mixer = { setMuted: (...args: unknown[]) => calls.push(args) };
    screen.pausedAtSpeed = 4;
    await screen.onLeave();
    expect(calls).toEqual([[ChannelType.Effect, false], [ChannelType.Ambient, false]]);
    expect(screen.pausedAtSpeed).toBeUndefined();
});

for (const stage of ['map', 'factory', 'loader', 'restore', 'loadUi']) {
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
        if (stage === 'restore' || stage === 'loadUi') {
            loader.load = () => ({ game, theater, localPlayer: { name: 'Player' } });
        }
        screen.transferAndLoadMapFile = () => { if (stage === 'map') throw failure; };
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
            await screen.onEnter({ campaignSave: { entry: { ...campaign, speed: 6 }, snapshot, speed: 4 } });
            await transition;
            expect(shown).toEqual([stage === 'restore' ? 'Invalid snapshot value ref,999999' : stage, 'TXT_ERROR_LOADING_GAME']);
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
