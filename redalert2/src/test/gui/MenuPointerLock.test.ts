import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { GameMenu } from '@/gui/screen/game/GameMenu';
import { GameMenuController } from '@/gui/screen/game/gameMenu/GameMenuController';
import { ScreenType as S } from '@/gui/screen/game/gameMenu/ScreenType';
import { SidebarMenu } from '@/gui/screen/game/component/hud/SidebarMenu';
import { MessageBoxApi } from '@/gui/component/MessageBoxApi';
import { PointerLock } from '@/util/PointerLock';
import type { Pointer } from '@/gui/Pointer';

async function setup(replay = false, realPointer?: Pointer) {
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
        getPointerLock: () => ({ isActive: () => locked }),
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
    let dialog: any;
    const boxes = new MessageBoxApi({}, { add() {}, remove() {} }, {
        render(view: any) {
            dialog = view.props.props;
            return [{ destroy() {} }];
        },
    });
    const screen = Object.assign(Object.create(prototype), {
        pointer: realPointer ?? pointer, messageBoxApi: boxes,
        playerUi: { worldInteraction: { setEnabled: (enabled: boolean) => world.push(enabled) } },
    });
    screen.initGameMenuEvents(menu);
    return { menu, controller, calls, hud, pointer, world, boxes, dialog: () => dialog };
}

test('AC-1 Home keeps the held lock even on HUD replacement', async () => {
    const { menu, calls, hud } = await setup();
    menu.open();
    await Bun.sleep(0);
    menu.handleHudChange(hud);
    expect(calls).toEqual([]);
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

test('AC-7/8 replacing a box over Home keeps the OS cursor until dismissal', async () => {
    const { controller, boxes, calls, dialog } = await setup();
    await controller.pushScreen(S.Home);
    boxes.show('Bug Report', 'OK');
    boxes.show('Details', [{ label: 'Close' }]);
    dialog().buttons[0].onClick();
    const prompt = boxes.prompt('Name', 'OK', 'Cancel');
    dialog().onDismiss();
    await prompt;
    const alert = boxes.alert('Error', 'OK');
    dialog().buttons[0].onClick();
    await alert;
    expect(calls).toEqual(['unlock', 'lock', 'unlock', 'lock', 'unlock', 'lock']);
});

test('AC-7 replay opening and resizing Home over an existing error respects external unlock', async () => {
    const { menu, boxes, calls, hud, pointer } = await setup(true);
    pointer.lose();
    boxes.show('Error', 'OK');
    menu.open();
    await Bun.sleep(0);
    menu.handleHudChange(hud);
    boxes.destroy();
    expect(calls).toEqual([]);
});

test('AC-9 Saves releases before onEnter waits for an alert', async () => {
    const { controller, calls, boxes, dialog } = await setup();
    let beforeAlert: string[] = [];
    controller.addScreen(S.Saves, {
        onEnter() {
            beforeAlert = calls.slice();
            return boxes.alert('Error', 'OK');
        },
        onLeave() {},
    });
    const entering = controller.goToScreenBlocking(S.Saves);
    dialog().buttons[0].onClick();
    await entering;
    expect(beforeAlert).toEqual(['unlock']);
    expect(calls).toEqual(['unlock']);
});

test('AC-10 after Esc only the Resume gesture requests lock', async () => {
    const { Pointer } = await import('@/gui/Pointer');
    const doc: any = new EventTarget();
    const canvas: any = new EventTarget();
    const attempts: boolean[] = [];
    let gesture = true;
    canvas.requestPointerLock = async () => {
        attempts.push(gesture);
        if (!gesture) throw new DOMException('Needs a gesture', 'NotAllowedError');
        doc.pointerLockElement = canvas;
        doc.dispatchEvent(new Event('pointerlockchange'));
    };
    const lock = new PointerLock(canvas, doc);
    const pointer = new Pointer(lock, { setVisible() {} } as any, doc, canvas, {} as any, { value: true } as any);
    const { menu } = await setup(false, pointer);
    pointer.init();
    pointer.lock();
    canvas.dispatchEvent(new Event('click'));
    await Bun.sleep(0);
    gesture = false;
    doc.pointerLockElement = null;
    doc.dispatchEvent(new Event('pointerlockchange'));
    menu.open();
    await Bun.sleep(0);
    gesture = true;
    menu.close();
    await Bun.sleep(0);
    expect(attempts).toEqual([true, true]);
    expect(lock.isActive()).toBe(true);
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

test('a left click on the canvas under a locked sidebar button reaches its label once, unless it is disabled', () => {
    const sidebar: any = new SidebarMenu({ buttons: [], buttonImg: {}, menuHeight: 100 } as any);
    let clicks = 0;
    for (const disabled of [false, true]) {
        const [sprite, label] = sidebar.createButton({ label: 'Resume', disabled, onClick: () => clicks++ }, 0).props.children;
        label.props.innerRef({ getElement: () => ({ firstElementChild: { click: label.props.props.onClick } }) });
        for (const button of [0, 2]) sprite.props.onClick({ button });
    }
    expect(clicks).toBe(1);
});

test('AC-2 a lock granted after the game asked to unlock is given back', async () => {
    const { Pointer } = await import('@/gui/Pointer');
    const doc: any = new EventTarget();
    const canvas: any = new EventTarget();
    const change = (element: any) => {
        doc.pointerLockElement = element;
        doc.dispatchEvent(new Event('pointerlockchange'));
    };
    let grant = () => change(canvas);
    canvas.requestPointerLock = async () => queueMicrotask(() => grant());
    doc.exitPointerLock = () => change(null);
    const lock = new PointerLock(canvas, doc);
    const pointer = new Pointer(lock, { setVisible() {} } as any, doc, canvas, {} as any, { value: true } as any);
    pointer.init();
    pointer.lock();
    canvas.dispatchEvent(new Event('click'));
    await Bun.sleep(0);
    pointer.unlock();
    await Bun.sleep(0);
    for (const ask of [() => pointer.lock(), () => { pointer.lock(); canvas.dispatchEvent(new Event('click')); }]) {
        let late!: () => void;
        grant = () => { late = () => change(canvas); };
        ask();
        await Bun.sleep(0);
        pointer.unlock();
        late();
        await Bun.sleep(0);
        expect(lock.isActive()).toBe(false);
    }
});

test('AC-2 a dialog that replaces Options does not take the lock on the way', async () => {
    const { controller, calls } = await setup();
    await controller.pushScreen(S.Home);
    await controller.pushScreen(S.Options);
    await controller.goToScreenBlocking(S.ConnectionInfo);
    expect(controller.getCurrentScreenType()).toBe(S.ConnectionInfo);
    expect(calls).toEqual(['unlock']);
});
