import { describe, expect, test, spyOn, mock } from "bun:test";
import { resolve } from "node:path";
import { IniSection } from "../../data/IniSection";

// ModManager pulls bare-specifier imports that only vite resolves; ModMeta needs just its ID regex.
mock.module(resolve(import.meta.dir, "../../gui/screen/mainMenu/modSel/ModManager.ts"), () => ({
    ModManager: { modIdRegex: /^[a-z0-9-_]+$/i },
}));
const { ModMeta } = await import("../../gui/screen/mainMenu/modSel/ModMeta");

function section(extra: Record<string, string>) {
    return new IniSection("General").fromJson({ ID: "mymod", Name: "My Mod", ...extra });
}

describe("ModMeta website", () => {
    for (const url of ["http://example.com/a", "https://example.com/b"]) {
        test(`AC-25 stores a ${url.split(":")[0]} website`, () => {
            const warn = spyOn(console, "warn").mockImplementation(() => {});
            const meta = new ModMeta().fromIniSection(section({ Website: url }));
            expect(meta.website).toBe(url);
            expect(meta.id).toBe("mymod");
            expect(warn).not.toHaveBeenCalled();
            warn.mockRestore();
        });
    }

    test("AC-26 another scheme leaves website unset with exactly one warning", () => {
        const warn = spyOn(console, "warn").mockImplementation(() => {});
        const meta = new ModMeta().fromIniSection(section({ Website: "javascript:alert(1)" }));
        expect(meta.website).toBeUndefined();
        expect(warn).toHaveBeenCalledTimes(1);
        warn.mockRestore();
    });

    test("AC-27 no Website key prints no warning (regression guard)", () => {
        const warn = spyOn(console, "warn").mockImplementation(() => {});
        const meta = new ModMeta().fromIniSection(section({}));
        expect(meta.website).toBeUndefined();
        expect(warn).not.toHaveBeenCalled();
        warn.mockRestore();
    });
});
