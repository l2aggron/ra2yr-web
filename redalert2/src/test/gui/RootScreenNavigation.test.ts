import { describe, expect, mock, test } from "bun:test";
import { RootController } from "../../gui/screen/RootController";
import { ScreenType } from "../../gui/screen/ScreenType";

// ModSelScreen and its imports use bare `data/...` specifiers that only the vite config resolves;
// point them at the real modules so the real screen class loads under bun.
for (const mod of ["IniFile", "../RouteHelper", "vfs/IOError", "vfs/VirtualFile", "vfs/StorageQuotaError", "vfs/FileNotFoundError"]) {
    const real = await import(mod.startsWith("../") ? `../../${mod.slice(3)}` : `../../data/${mod}`);
    mock.module(mod.startsWith("../") ? mod.slice(3) : `data/${mod}`, () => real);
}
// shader-particle-engine (pulled in by GameScreen) expects a global THREE.
(globalThis as any).window ??= globalThis;
(globalThis as any).THREE ??= await import("three");
const { ModSelScreen } = await import("../../gui/screen/mainMenu/modSel/ModSelScreen");
const { GameScreen } = await import("../../gui/screen/game/GameScreen");

function screen(log: string[], name: string) {
    return {
        async onEnter() {
            log.push(`enter ${name}`);
        },
        async onLeave() {
            log.push(`leave ${name}`);
        },
    };
}

// An error handler that reports the error and immediately confirms it (calls the callback).
const confirmingErrorHandler = { handle: (_e: any, _m: string, cb?: () => void) => cb?.() };
const settle = () => new Promise((r) => setTimeout(r, 0));

describe("root screen navigation (AC-23, AC-24)", () => {
    test("AC-23 ModSelScreen.handleError sends the root controller to the registered MainMenuRoot screen", async () => {
        const root = new RootController({ loaded: true });
        const log: string[] = [];
        root.addScreen(ScreenType.MainMenuRoot, screen(log, "menu"));
        // Real handler, constructor bypassed (it needs the browser UI stack): only the two fields it reads are set.
        const modSel: any = Object.create(ModSelScreen.prototype);
        modSel.errorHandler = confirmingErrorHandler;
        modSel.rootController = root;
        modSel.handleError(new Error("boom"), "msg");
        await settle();
        expect(log).toEqual(["enter menu"]);
        expect(root.getCurrentScreenType()).toBe(ScreenType.MainMenuRoot);
    });

    test("AC-23 GameScreen.handleError sends its controller to the registered MainMenuRoot screen", async () => {
        const root = new RootController({ loaded: true });
        const log: string[] = [];
        root.addScreen(ScreenType.MainMenuRoot, screen(log, "menu"));
        const game: any = Object.create(GameScreen.prototype);
        game.errorHandler = confirmingErrorHandler;
        game.controller = root;
        game.pointer = { unlock() { } };
        game.usesServerConnection = () => false;
        game.handleError(new Error("boom"), "msg");
        await settle();
        expect(log).toEqual(["enter menu"]);
        expect(root.getCurrentScreenType()).toBe(ScreenType.MainMenuRoot);
    });

    test("AC-24 an unregistered screen throws before the current screen is left", async () => {
        const controller = new RootController({ loaded: true });
        const log: string[] = [];
        controller.addScreen(ScreenType.Game, screen(log, "game"));
        await controller.goToScreenBlocking(ScreenType.Game);
        await expect(controller.goToScreenBlocking(ScreenType.MainMenuRoot)).rejects.toThrow("not found");
        await expect(controller.goToScreenBlocking("MainMenuRoot" as unknown as ScreenType)).rejects.toThrow("not found");
        expect(log).toEqual(["enter game"]);
        expect(controller.getCurrentScreenType()).toBe(ScreenType.Game);
    });
});
