import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { GameMenu } from '@/gui/screen/game/GameMenu';
import { GameMenuController } from '@/gui/screen/game/gameMenu/GameMenuController';
import { ScreenType as S } from '@/gui/screen/game/gameMenu/ScreenType';
import { SidebarMenu } from '@/gui/screen/game/component/hud/SidebarMenu';

async function setup(replay = false) {
    const globals = globalThis as any;
    const previousWindow = globals.window;
    const previousThree = globals.THREE;
    globals.window ??= {};
    globals.THREE = await import('three');
    let prototype;
    try {
        prototype = replay ? (await import('@/gui/screen/replay/ReplayScreen')).ReplayScreen.prototype
            : (await import('@/gui/screen/game/GameScreen')).GameScreen.prototype;
    } finally {
        if (previousWindow === undefined) delete globals.window;
        if (previousThree === undefined) delete globals.THREE;
        else globals.THREE = previousThree;
    }
    const calls: string[] = [];
    // As in Pointer: both calls do nothing when the browser already holds that state.
    let locked = true;
    const pointer = {
        lock() { if (!locked) calls.push('lock'); locked = true; },
        unlock() { if (locked) calls.push('unlock'); locked = false; },
        lose() { locked = false; },
    };
    const hud = {
        onOptButtonClick: { subscribe() {} }, onDiploButtonClick: { subscribe() {} },
        setMenuContentComponent() {}, toggleMenuContentVisibility() {},
    };
    let controller!: GameMenuController;
    const screens = new Map([...Object.values(S).filter(v => typeof v === 'number'), 999].map(id =>
        [id, { setController(c: GameMenuController) { controller = c; }, onEnter() {}, onLeave() {} }] as const));
    const menu = new GameMenu(screens, {}, replay ? undefined : {}, {}, undefined, true);
    menu.init(hud);
    const world: boolean[] = [];
    const screen = Object.assign(Object.create(prototype), {
        pointer, playerUi: { worldInteraction: { setEnabled: (enabled: boolean) => world.push(enabled) } },
    });
    screen.initGameMenuEvents(menu);
    return { menu, controller, calls, hud, pointer, world };
}

test('AC-1 Home keeps the held lock even on HUD replacement', async () => {
    const { menu, calls, hud, pointer } = await setup();
    menu.open();
    await Bun.sleep(0);
    menu.handleHudChange(hud);
    expect(calls).toEqual([]);
    pointer.unlock();
    menu.handleHudChange(hud);
    expect(calls).toEqual(['unlock', 'lock']);
});

for (const screen of [S.Options, S.OptionsSound, S.OptionsKeyboard, S.Saves, S.Diplo, S.ConnectionInfo, S.Briefing, 999]) {
    test('AC-2 release for ' + (S[screen] ?? 'unknown screen'), async () => {
        const { controller, calls } = await setup();
        await controller.goToScreenBlocking(screen);
        expect(calls).toEqual(['unlock']);
    });
}

for (const screen of [S.Home, S.QuitConfirm]) {
    test('AC-3 return to ' + S[screen], async () => {
        const { controller, calls } = await setup();
        await controller.pushScreen(screen);
        await controller.pushScreen(S.Options);
        await controller.popScreen();
        expect(calls).toEqual(['unlock', 'lock']);
    });
}

test('AC-4 closing skips intermediate screens and restores the lock once', async () => {
    const { menu, controller, calls } = await setup();
    for (const id of [S.Home, S.Options, S.OptionsSound]) await controller.pushScreen(id);
    menu.close();
    await Bun.sleep(0);
    expect(calls).toEqual(['unlock', 'lock']);
});

test('AC-5 replay follows the same transitions and Resume keeps the lock', async () => {
    const { menu, controller, calls, world } = await setup(true);
    menu.open();
    await Bun.sleep(0);
    await controller.pushScreen(S.Options);
    await controller.popScreen();
    expect(world).toEqual([false]);
    menu.close();
    expect(world).toEqual([false, true]);
    await Bun.sleep(0);
    expect(calls).toEqual(['unlock', 'lock']);
});

test('locked sidebar sprites expose hover tips and accept enabled left clicks', () => {
    const sidebar = new SidebarMenu({ buttons: [], buttonImg: {}, menuHeight: 100 });
    let clicks = 0;
    for (const disabled of [false, true]) {
        const [sprite, label] = sidebar.createButton({ label: 'Resume', tooltip: 'Play', disabled, onClick: () => clicks++ }, 0).props.children;
        const hover: string[] = [];
        const element = {
            click: label.props.props.onClick,
            dispatchEvent: (event: Event) => hover.push(event.type),
        };
        label.props.innerRef({ getElement: () => ({ firstElementChild: element }) });
        sprite.props.onMouseEnter();
        sprite.props.onMouseLeave();
        expect(hover).toEqual(['mouseover', 'mouseout']);
        expect(sprite.props.tooltip).toBe('Play');
        for (const button of [0, 2]) sprite.props.onClick({ button });
    }
    expect(clicks).toBe(1);
});

test('AC-4 Resume takes back a lock that Esc or a focus change ended while Home was open', async () => {
    const { menu, calls, pointer } = await setup();
    menu.open();
    await Bun.sleep(0);
    pointer.lose();
    menu.close();
    await Bun.sleep(0);
    expect(calls).toEqual(['lock']);
});
