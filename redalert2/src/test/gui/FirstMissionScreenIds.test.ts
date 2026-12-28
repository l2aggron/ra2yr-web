import "@/game/gameobject/trait/HarvesterTrait"; // settles the MoveTask import cycle
import { expect, test } from "bun:test";
import { TriggerExecutorFactory } from "@/game/trigger/TriggerExecutorFactory";
import { EventType } from "@/game/event/EventType";
import { WorldInteraction } from "@/gui/screen/game/worldInteraction/WorldInteraction";
import { KeyboardHandler } from "@/gui/screen/game/worldInteraction/keyboard/KeyboardHandler";
import { CombatantSidebarModel } from "@/gui/screen/game/component/hud/viewmodel/CombatantSidebarModel";

import { TriggerMode } from "@/gui/screen/game/worldInteraction/keyboard/KeyCommand";
import { IsoCoords } from "@/engine/IsoCoords";

function fixture() {
    const calls: string[] = [];
    const noop = () => {};
    const signal = { subscribe: noop, unsubscribe: noop };
    const doc = new EventTarget();
    const canvas = { style: { cursor: "default" } };
    const keyboard = new KeyboardHandler({ getCommandType: (e: any) => e.key }, false);
    for (const key of ["Options", "Sell"]) keyboard.registerCommand(key, () => calls.push(key));
    const pauses: string[] = [];
    const scroll = {
        isScrolling: () => false, cancel: noop, setPaused: noop, handleKeyUp: noop, handleKeyDown: () => calls.push("scroll"),
    };
    const pointer = { setVisible: (v: boolean) => calls.push(String(v)), setPointerType: noop };
    const world: any = new WorldInteraction({}, pointer, { addEventListener: noop, removeEventListener: noop },
        { ...scroll, setPaused: (v: boolean) => pauses.push("camera " + v) },
        { ...scroll, setPaused: (v: boolean) => pauses.push("map " + v) },
        { onHoverChange: signal }, { init: noop, dispose: noop, reset: noop }, {},
        { cancelBoxSelect: noop, onUserSelectionChange: signal }, {}, keyboard, scroll, scroll,
        { panToTile: () => calls.push("pan"), minimap: { onClick: signal, onRightClick: signal, onMouseOver: signal, onMouseMove: signal, onMouseOut: signal } },
        { applyStep: () => calls.push("wheel") }, doc as Document, { onFrame: signal, getCanvas: () => canvas }, {}, {}, {}, undefined);
    const game = { currentTick: 0, rules: { hasObject: (name: string) => name === "LUNR" } };
    const sidebar = new CombatantSidebarModel({}, game);
    sidebar.tabs[2].items.push({ target: { rules: { name: "LUNR" } } });
    const events = { dispatch(event: any) {
        switch (event.type) {
            case EventType.TriggerInputLock: world.setInputLocked(event.locked); break;
            case EventType.TriggerSidebarTab: sidebar.selectTab(event.index); break;
            case EventType.TriggerCameoFlash: sidebar.flashCameo(event.name, event.duration); break;
            default: throw Error("Unexpected event");
        }
    }};
    function fire(type: number, value = "0", last = 0) {
        new TriggerExecutorFactory().create({ type, params: [type === 115 ? 9 : 0, value, 0, 0, 0, 0, last] }, {})
            .execute({ ...game, events });
    }
    function key(key: string) {
        world.handleKeyDown({ key, preventDefault: noop, stopPropagation: noop });
    }
    return { pauses, world, canvas, calls, doc, key, game, sidebar, fire };
}

test("campaign screen AC-32 restores action 46 while a pan is in flight", async () => {
    const { capture, apply } = await import("@/gui/save/uiState");
    const { SoundHandler } = await import("@/gui/screen/game/SoundHandler");
    const source = fixture();
    source.fire(46);
    source.world.setScriptedPanning(true);
    const state = capture({ elapsed: () => 42 }, () => ({ x: 3, y: 2 }), { getRequestedZoom: () => 1 },
        source.sidebar, source.world, 4);
    const loaded = fixture();
    const player = { powerTrait: { power: 0, drain: 0 }, production: { getAllQueues: () => [] } };
    const sound = new SoundHandler(null, null, null, null, null, null, null, player);
    apply(state, { cameraPan: { setPan() {} }, cameraZoom: { setZoom() {} } },
        loaded.sidebar, loaded.world, player, sound);
    expect(loaded.world.scriptedPanning).toBe(false);
    loaded.key("Sell");
    expect(loaded.calls).not.toContain("Sell");
    loaded.fire(47);
    loaded.key("Sell");
    expect(loaded.calls).toContain("Sell");
});

test("1.9b AC-23 mouse buttons, HUD clicks, wheel, arrows and commands except Options", () => {
    const { world, canvas, calls, doc, key, fire } = fixture();
    world.currentMode = { cancel: () => calls.push("cancel") };
    fire(46);
    expect(canvas.style.cursor).toBe("none");
    for (const type of ["mousedown", "mouseup", "click", "wheel", "touchstart"]) {
        doc.addEventListener(type, () => calls.push(type));
        doc.dispatchEvent(new Event(type));
    }
    world.handleWheel({ wheelDeltaY: 1 });
    key("Sell");
    key("Options");
    world.keyboardHandler.executeCommand("Sell");
    expect(calls).toEqual(["cancel", "false", "Options"]);
});

test("1.9b AC-24 release restores pointer, keyboard and clicks", () => {
    const { fire, calls, canvas, key, doc, world } = fixture();
    fire(46);
    fire(47);
    expect(canvas.style.cursor).toBe("default");
    doc.addEventListener("click", () => calls.push("click"));
    doc.dispatchEvent(new Event("click"));
    world.handleWheel({ wheelDeltaY: 1 });
    key("Sell");
    expect(calls).toEqual(["false", "true", "click", "wheel", "Sell", "scroll"]);
});

test("1.9b AC-25 opening and closing the menu preserves the lock", () => {
    const { fire, calls, key, world, doc } = fixture();
    fire(46);
    world.setEnabled(false);
    const click = new Event("click", { cancelable: true });
    expect(doc.dispatchEvent(click)).toBe(true);
    world.setEnabled(true);
    expect(doc.dispatchEvent(new Event("click", { cancelable: true }))).toBe(false);
    calls.length = 0;
    key("Sell");
    key("Options");
    expect(calls).toEqual(["Options"]);
});

test("1.9b AC-26 action 48 advances once per game tick at each speed", async () => {
    const { ScriptedCameraPan } = await import("@/gui/screen/game/ScriptedCameraPan");
    const tile = { rx: 3, ry: 4 };
    const rates = [0.0015, 0.003, 0.0075, 0.03, 0.06];
    for (const [speed, rate] of rates.entries()) {
        let event: any;
        new TriggerExecutorFactory().create({ type: 48, params: [0, String(speed), 0, 0, 0, 0, 78] }, {})
            .execute({ map: { getTileAtWaypoint: (id: number) => id === 78 && tile },
                events: { dispatch: (e: any) => event = e } });
        expect(event).toMatchObject({ type: EventType.TriggerCameraPan, tile, speed });
        const pan = new ScriptedCameraPan({ x: 10, y: -40 }, { x: 2010, y: -1040 }, event.speed, 100);
        for (let i = 1; i <= Math.ceil(1 / rate); i++) {
            const p = Math.min(1, i * rate);
            const position = { x: Math.round(10 + 2000 * p), y: Math.round(-40 - 1000 * p) };
            expect(pan.step(100 + i)).toEqual(position);
            expect(pan.step(100 + i)).toEqual(position);
            expect(pan.finished).toBe(p === 1);
        }
    }
});

test("1.9b AC-27 scripted pan blocks user scroll until it ends", () => {
    const { world, calls, key, pauses } = fixture();
    function scroll() {
        key("ArrowLeft");
        world.handleMinimapClick({});
        world.minimapDragButton = 0;
        world.hasDragged = true;
        world.handleMinimapMouseMove({});
        world.minimapDragButton = undefined;
    }
    world.setScriptedPanning(true);
    scroll();
    expect(pauses).toEqual(["camera true", "map true"]);
    expect(calls).toEqual([]);
    world.setScriptedPanning(false);
    scroll();
    expect(pauses.slice(2)).toEqual(["camera false", "map false"]);
    expect(calls).toEqual(["scroll", "pan", "pan"]);
});

test("1.9b AC-29 select a populated tab", () => {
    const { fire, sidebar } = fixture();
    fire(114, "2");
    expect(sidebar.activeTabId).toBe(2);
});

test("1.9b AC-30 empty and invalid tabs leave selection intact", () => {
    const { fire, sidebar } = fixture();
    sidebar.selectTab(2);
    for (const id of ["0", "1", "3", "-1", "4"]) {
        fire(114, id);
        expect(sidebar.activeTabId).toBe(2);
    }
});

test("1.9b AC-31 flash uses absolute frame phase and expires at P7", () => {
    const { fire, sidebar, game } = fixture();
    game.currentTick = 3;
    sidebar.tabs[2].items.push({ target: { rules: { name: "UNKNOWN" } } });
    fire(115, "UNKNOWN", 90);
    fire(115, "LUNR", 90);
    for (; game.currentTick <= 99; game.currentTick++) {
        expect(sidebar.isCameoDark("LUNR")).toBe(game.currentTick < 93 && game.currentTick % 16 > 8);
        expect(sidebar.isCameoDark("UNKNOWN")).toBe(false);
        expect(sidebar.isCameoDark("E1")).toBe(false);
    }
});

test("1.9b AC-23 lock releases a held HUD button without clicking", () => {
    const { doc, fire } = fixture();
    const events: string[] = [];
    for (const type of ["mouseup", "click"]) doc.addEventListener(type, () => events.push(type));
    fire(46);
    expect(events).toEqual(["mouseup"]);
});

test("1.9b AC-23 lock releases planning before filtering key commands", () => {
    const { world, fire } = fixture();
    const releases: boolean[] = [];
    world.keyboardHandler.registerCommand("PlanningMode", {
        triggerMode: TriggerMode.KeyDownUp,
        execute: (up: boolean) => releases.push(up),
    });
    const previous = globalThis.KeyboardEvent;
    try {
        globalThis.KeyboardEvent ??= class extends Event {
            constructor(type: string, init: any) { super(type); Object.assign(this, init); }
        } as any;
        world.handleKeyDown(new KeyboardEvent("keydown", { key: "PlanningMode" }));
        fire(46);
        fire(47);
        expect(releases).toEqual([false, true]);
    } finally {
        if (!previous) Reflect.deleteProperty(globalThis, "KeyboardEvent");
    }
});

async function loadGameScreen() {
    // GameScreen loads shader-particle-engine, which expects browser globals.
    const globals = globalThis as any;
    const { window, THREE } = globals;
    try {
        globals.window ??= globals;
        globals.THREE ??= await import("three");
        return (await import("@/gui/screen/game/GameScreen")).GameScreen;
    } finally {
        if (window === undefined) delete globals.window;
        if (THREE === undefined) delete globals.THREE;
    }
}

test("2.1 AC-11 the replay question takes clicks and stops the world input while the mission had input locked", async () => {
    const { world, doc, fire } = fixture();
    const GameScreen = await loadGameScreen();
    const screen = Object.create(GameScreen.prototype);
    screen.playerUi = { worldInteraction: world };
    screen.pointer = { unlock() {}, setVisible() {} };
    screen.uiAnimationLoop = { start() {} };
    screen.strings = { get: (id: string) => id };
    let asked: string[] = [];
    screen.messageBoxApi = { confirm: async (...texts: string[]) => {
        asked = texts;
        let answered = false;
        doc.addEventListener("click", () => answered = true);
        doc.dispatchEvent(new Event("click"));
        return answered;
    }};
    fire(46);
    expect(await screen.askReplay()).toBe(true);
    expect(asked).toEqual(["TXT_TO_REPLAY", "TXT_YES", "TXT_NO"]);
    // Off, so the key listener of the menu is gone too.
    expect(world.isEnabled()).toBe(false);
});

test("1.9b AC-25 error dialog can receive OK while the mission had input locked", async () => {
    const { world, doc, fire } = fixture();
    const GameScreen = await loadGameScreen();
    const screen = Object.create(GameScreen.prototype);
    screen.playerUi = { worldInteraction: world };
    screen.pointer = { unlock() {} };
    let confirmed = false;
    screen.errorHandler = { handle() {
        doc.addEventListener("click", () => confirmed = true);
        doc.dispatchEvent(new Event("click"));
    }};
    fire(46);
    screen.handleError(new Error("test"), "test");
    expect(confirmed).toBe(true);
});

test("1.8l-2 a chrono screen that ends under the error dialog does not lock input again", async () => {
    const { ChronoInputLock } = await import("@/gui/screen/game/ChronoScreenEffect");
    const GameScreen = await loadGameScreen();
    let locked = false;
    const screen = Object.create(GameScreen.prototype);
    screen.playerUi = { worldInteraction: { setInputLocked: (value: boolean) => locked = value } };
    screen.inputLock = new ChronoInputLock(value => locked = value);
    screen.pointer = { unlock() {} };
    screen.errorHandler = { handle() {} };
    screen.inputLock.setInputLocked(true);
    screen.inputLock.setActive(true);
    screen.handleError(new Error("test"), "test");
    expect(locked).toBe(false);
    screen.inputLock.setActive(false);
    expect(locked).toBe(false);
});

test("1.9b AC-26 bindScriptedView retargets from the current bridge pan and unsubscribes", async () => {
    const { bindScriptedView } = await import("@/gui/screen/game/ScriptedCameraPan");
    const { world, sidebar } = fixture();
    const handlers = new Map<EventType, Function>();
    const frames = new Set<() => void>();
    const bridge = { rx: 20, ry: 10, z: 2 };
    const ground = { rx: 10, ry: 20, z: 1 };
    const game = {
        currentTick: 0,
        map: {
            tileOccupation: { getBridgeOverlayOnTile: (tile: unknown) => tile === bridge ? { tileElevation: 4 } : undefined },
            tiles: { getByMapCoords: () => ground },
        },
        events: { subscribe(type: EventType, handler: Function) {
            handlers.set(type, handler);
            return () => handlers.delete(type);
        }},
    };
    let position = { x: 0, y: 0 };
    const scene = {
        cameraPan: { getPan: () => position, setPan: (point: typeof position) => position = point },
        onBeforeCameraUpdate: { subscribe: frames.add.bind(frames), unsubscribe: frames.delete.bind(frames) },
    };
    const origin = (IsoCoords as any).worldOrigin;
    IsoCoords.init({ x: 0, y: 0 });
    try {
        const dispose = bindScriptedView(game, scene, world, () => sidebar);
        const move = handlers.get(EventType.TriggerCameraPan)!;
        move({ tile: bridge, speed: 3 });
        game.currentTick = 10;
        move({ tile: ground, speed: 3 });
        // Bridge target (300, 375), 30% reached before the next render.
        expect(position).toEqual({ x: 90, y: 113 });
        game.currentTick = 20;
        frames.forEach(update => update());
        expect(position).toEqual({ x: -27, y: 214 });
        expect(dispose.saveCamera()).toEqual({ x: -300, y: 450 });
        game.currentTick = 44;
        frames.forEach(update => update());
        expect(position).toEqual({ x: -300, y: 450 });
        expect(world.scriptedPanning).toBe(false);
        dispose();
        expect(frames.size).toBe(0);
        expect(handlers.size).toBe(0);
    } finally {
        IsoCoords.init(origin);
    }
});

for (const locked of [true, false]) test("radar AC-18 hold blocks HUD clicks with input lock " + locked, () => {
    const { fire, canvas, world, doc } = fixture();
    if (locked) fire(46);
    world.setEnabled(false, "movie");
    const click = () => doc.dispatchEvent(new Event("click", { cancelable: true }));
    expect(click()).toBe(false);
    expect(canvas.style.cursor).toBe("none");
    world.setEnabled(true, "movie");
    expect(click()).toBe(!locked);
    if (locked) fire(47);
    expect(click()).toBe(true);
    expect(canvas.style.cursor).toBe("default");
});
