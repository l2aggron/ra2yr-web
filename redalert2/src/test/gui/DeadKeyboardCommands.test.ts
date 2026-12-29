import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test, mock } from 'bun:test';
import { CombatantUi } from '@/gui/screen/game/CombatantUi';
import { Hud } from '@/gui/screen/game/component/Hud';
import { SidebarCard } from '@/gui/screen/game/component/hud/SidebarCard';
import { WorldInteraction } from '@/gui/screen/game/worldInteraction/WorldInteraction';
import { KeyBinds } from '@/gui/screen/game/worldInteraction/keyboard/KeyBinds';
import { KeyCommandType as Key } from '@/gui/screen/game/worldInteraction/keyboard/KeyCommandType';
import { EventDispatcher } from '@/util/event';
import { SoundKey } from '@/engine/sound/SoundKey';
import { BoxedVar } from '@/util/BoxedVar';
import { DataStream } from '@/data/DataStream';
import { VirtualFile } from '@/data/vfs/VirtualFile';

const noop = () => {};
const event = { subscribe: noop, unsubscribe: noop };

function commands() {
    const keys = new Map<string, () => void>();
    const worldInteraction = {
        unitSelectionHandler: { onUserSelectionUpdate: event },
        registerKeyCommand(key: string, action: () => void) { keys.set(key, action); return this; },
        unregisterKeyCommand() { return this; },
    };
    const ui = Object.assign(Object.create(CombatantUi.prototype), {
        worldInteraction, sellMode: {}, repairMode: {}, beaconMode: {},
        disposables: { add: noop }, hudDisposables: { dispose: noop }, sound: { play: mock(noop) },
        runtimeVars: { cheatsEnabled: new BoxedVar(false), fps: new BoxedVar(false) }, speedCheat: {},
        game: { map: { getStartViewLocation: noop }, rules: { audioVisual: {} }, events: event,
            getWorld: () => ({ onObjectSpawned: event }) },
        worldScene: { cameraPan: { getPan: noop }, onBeforeCameraUpdate: event },
    });
    ui.initKeyboardCommands(worldInteraction);
    return { ui, press: (key: Key) => keys.get(key)!() };
}

function sidebar(offset: number) {
    const { ui, press } = commands();
    const card = Object.assign(Object.create(SidebarCard.prototype), {
        pagingOffset: offset, updateSlots: noop,
        props: { slots: 6, sidebarModel: { activeTab: { items: Array(15) } } },
    });
    for (const sidebarCard of [{}, card]) {
        const hud = Object.assign(Object.create(Hud.prototype), { sidebarCard });
        for (const name of ['SidebarSlotClick', 'SidebarTabClick', 'RepairButtonClick', 'SellButtonClick',
            'CreditsTick', 'MessagesTick', 'ScrollButtonClick', 'CommandBarButtonClick']) {
            hud['_on' + name] = new EventDispatcher();
        }

        ui.handleHudChange(hud);
    }
    return { card, press, play: ui.sound.play };
}

test('AC-1 row keys move the rebuilt sidebar by two icons', () => {
    const { card, press, play } = sidebar(0);
    press(Key.SidebarDown);
    expect(card.pagingOffset).toBe(2);
    expect(play.mock.calls[0][0]).toBe(SoundKey.GenericClick);
    press(Key.SidebarUp);
    expect(card.pagingOffset).toBe(0);
});

test('AC-2 clamp at first and last row including a partial row', () => {
    const { card, press, play } = sidebar(0);
    press(Key.SidebarUp);
    expect(card.pagingOffset).toBe(0);
    card.pagingOffset = 8;
    press(Key.SidebarDown);
    press(Key.SidebarDown);
    expect(card.pagingOffset).toBe(10);
    expect(play.mock.calls[2][0]).toBe(SoundKey.ScoldSound);
});

test('AC-3 page keys move by the visible slot count', () => {
    const { card, press, play } = sidebar(2);
    press(Key.SidebarPageDown);
    expect(card.pagingOffset).toBe(8);
    press(Key.SidebarPageUp);
    expect(card.pagingOffset).toBe(2);
    expect(play.mock.calls[0][0]).toBe(SoundKey.GenericClick);
});

test('AC-4 ToggleFps shows and hides the renderer panel', async () => {
    const { ui, press } = commands();
    const globals = globalThis as any;
    const { THREE, window } = globals;
    globals.THREE ??= await import('three');
    globals.window ??= {};
    const { Gui } = await import('@/Gui').finally(() => {
        if (THREE === undefined) delete globals.THREE;
        if (window === undefined) delete globals.window;
    });
    const renderer = { initStats: mock(noop), destroyStats: mock(noop) };
    const gui = Object.assign(Object.create(Gui.prototype), {
        renderer, rootEl: {}, runtimeVars: ui.runtimeVars, initRenderer: noop, initUiScene: noop,
        loadGameResources: noop, initAudioSystem: noop, initOptionsSystem: noop, initPointer: noop,
        initJsxRenderer: noop, initRootController: noop, startAnimationLoop: noop, routeToInitialScreen: noop,
    });
    await gui.init();
    press(Key.ToggleFps);
    expect(renderer.initStats).toHaveBeenCalledWith(gui.rootEl);
    renderer.destroyStats.mockClear();
    press(Key.ToggleFps);
    expect(renderer.destroyStats).toHaveBeenCalledTimes(1);
});

for (const command of [Key.SidebarDown, Key.Scoreboard]) test('AC-5 saved ' + command, async () => {
    const code = command === Key.Scoreboard ? 65 : 9;
    const binds = new KeyBinds({
        containsEntry: () => true,
        openFile: () => new VirtualFile(new DataStream().writeString('[Hotkey]\n' + command + '=' + code + '\n'), 'keys.ini'),
    }, 'keys.ini', undefined);
    await binds.load();
    expect(binds.getCommandType({ keyCode: 9 } as KeyboardEvent)).toBe(code === 9 ? command : undefined);
    expect(binds.getHotKey(command)?.keyCode).toBe(code);
});

for (const button of [3, 4]) test('AC-6 left clicks work while holding button ' + button, () => {
    const world = Object.assign(new (WorldInteraction as any)(), {
        worldScene: { viewport: { x: 0, y: 0, width: 100, height: 100 } },
        pointerEvents: {}, mapScrollHandler: { cancel: noop }, rightClickMove: { value: false },
        mapHoverHandler: { update: noop, getCurrentHover: noop }, unitSelectionHandler: { getHash: noop },
        handleDefaultClickAction: mock(noop),
    });
    const pointer = { x: 10, y: 10 };
    world.handleMouseDown({ button, pointer });
    world.handleMouseDown({ button: 0, pointer });
    world.handleMouseUp({ button: 0, pointer });
    expect(world.handleDefaultClickAction).toHaveBeenCalledTimes(1);
    world.handleMouseDown({ button: 0, pointer });
    world.handleMouseUp({ button, pointer, cancelled: true });
    world.handleMouseUp({ button: 0, pointer });
    expect(world.handleDefaultClickAction).toHaveBeenCalledTimes(2);
});
