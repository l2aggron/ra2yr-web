import { expect, test } from 'bun:test';
import { forwardLockedClicks } from '@/gui/lockedPanelClicks';

const box = (left: number, top: number, width: number, height: number) =>
    ({ left, top, width, height, right: left + width, bottom: top + height });

/** The canvas is painted at half its logical size, 10 px from the corner of the page. */
function scene() {
    const document: any = new EventTarget();
    const canvas: any = { clientWidth: 800, clientHeight: 600, getBoundingClientRect: () => box(10, 10, 400, 300) };
    const clicks: string[] = [];
    const button = (name: string, top: number, disabled = false) =>
        ({ disabled, getBoundingClientRect: () => box(20, top, 50, 10), click: () => clicks.push(name) });
    const panel: any = {
        getBoundingClientRect: () => box(16, 50, 100, 60),
        querySelectorAll: () => [button1, button2, voted],
    };
    const button1 = button('Ann', 60), button2 = button('Bo', 75), voted = button('voted', 90, true);
    const state = { panel: panel as any, cursor: { x: 0, y: 0 } };
    const world: string[] = [];
    document.pointerLockElement = canvas;
    const dispose = forwardLockedClicks(document, canvas, state.cursor, () => state.panel);
    for (const type of ['mousedown', 'mouseup', 'dblclick']) document.addEventListener(type, () => world.push(type));
    const at = (pageX: number, pageY: number) => {
        state.cursor.x = (pageX - 10) * 2;
        state.cursor.y = (pageY - 10) * 2;
    };
    const send = (type: string, which = 0) => document.dispatchEvent(Object.assign(new Event(type), { button: which }));
    return { document, state, clicks, world, at, send, dispose };
}

test('AC-22 under the lock a click of the drawn cursor votes and never reaches the world', () => {
    const { at, send, clicks, world } = scene();
    at(30, 80);
    send('mousedown'); send('mouseup'); send('dblclick');
    expect(clicks).toEqual(['Bo']);
    at(30, 95);
    send('mousedown'); send('mouseup');
    at(100, 100);
    send('mousedown', 2); send('mouseup', 2);
    expect(clicks).toEqual(['Bo']);
    expect(world).toEqual([]);
});

test('AC-22 a press votes only where it began, and a press of the world ends in the world', () => {
    const { at, send, clicks, world, state } = scene();
    at(30, 65); send('mousedown');
    at(30, 80); send('mouseup');
    expect([clicks, world]).toEqual([[], []]);
    at(200, 200); send('mousedown');
    at(30, 80); send('mouseup');
    expect([clicks, world]).toEqual([[], ['mousedown', 'mouseup']]);
    world.length = 0;
    at(30, 80); send('mousedown');
    state.panel = undefined;
    send('mouseup');
    expect([clicks, world]).toEqual([[], []]);
});

test('AC-22 without the lock, without a panel or after dispose the events pass', () => {
    const { at, send, clicks, world, state, document, dispose } = scene();
    at(30, 80);
    const { panel } = state;
    state.panel = undefined;
    send('mousedown'); send('mouseup');
    state.panel = panel;
    const lock = document.pointerLockElement;
    document.pointerLockElement = null;
    send('mousedown'); send('mouseup');
    document.pointerLockElement = lock;
    dispose();
    send('mousedown'); send('mouseup');
    expect(world).toHaveLength(6);
    expect(clicks).toEqual([]);
});
