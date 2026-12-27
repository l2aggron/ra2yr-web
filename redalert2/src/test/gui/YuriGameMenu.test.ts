import { expect, spyOn, test } from "bun:test";
import { GameMenuContentArea } from "@/gui/screen/game/component/hud/GameMenuContentArea";
import { SideType } from "@/game/SideType";
import { loadDialogBackdrop, installDialogBackdrop } from "@/gui/screen/game/DialogBackdrop";
import { locateGameRes, loadHeadlessEngine } from "../support/headlessGame";
import { ShpFile } from "@/data/ShpFile";
import { Palette } from "@/data/Palette";

function menu(width: number, useYuriArt: boolean, missing = "") {
    const requested: string[] = [];
    const viewport = { width, height: 768 };
    const images = { get(name: string) {
        requested.push(name);
        return name === missing ? undefined : { filename: name, ...viewport };
    } };
    const tree = GameMenuContentArea.prototype.defineChildren.call({
        props: { viewport, screenSize: viewport, images, useYuriArt }, createMask: () => null,
    } as any);
    return { requested, ...tree.props.children[1].props.children.props };
}

for (const [width, size] of [[1024, "lg"], [800, "md"], [640, "sm"]] as const) {
    for (const yuri of [true, false]) {
        test(`AC-1/2 ${size} menu, Yuri=${yuri}`, () => {
            const suffix = yuri ? "y" : "";
            const sprite = menu(width, yuri);
            const name = `bkgd${size}${suffix}.shp`;
            expect(sprite.requested).toEqual([name]);
            expect(sprite.image.filename).toBe(name);
            expect(sprite.palette).toBe(`uibkgd${suffix}.pal`);
        });
    }
}

test("missing Yuri sprite warns and uses the plain pair", () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
        const sprite = menu(800, true, "bkgdmdy.shp");
        expect(sprite.requested).toEqual(["bkgdmdy.shp", "bkgdmd.shp"]);
        expect(sprite.palette).toBe("uibkgd.pal");
        expect(warn).toHaveBeenCalled();
    } finally { warn.mockRestore(); }
});

test("AC-3/4 load leaves boot intact, each match restores it and releases only its URL", async () => {
    const css = new Map([["--res-dlg-bgn", 'url("blob:boot")']]);
    const style = { getPropertyValue: css.get.bind(css), setProperty: css.set.bind(css) };
    const revoke = spyOn(URL, "revokeObjectURL");
    const urls: string[] = [];
    try {
        for (const [side, suffix, palette] of [
            [SideType.GDI, "a", "dialog.pal"], [SideType.Nod, "s", "dialog.pal"], [SideType.Yuri, "y", "dialogy.pal"],
        ] as const) {
            const blob = await loadDialogBackdrop(side, async (file, pal) => new Blob([file, pal]));
            expect(await blob?.text()).toBe(`pudlgbg${suffix}.shp${palette}`);
            expect(css.get("--res-dlg-bgn")).toBe('url("blob:boot")');
            const restore = installDialogBackdrop(style, blob!);
            const url = css.get("--res-dlg-bgn")!.slice(5, -2);
            expect(await (await fetch(url)).text()).toBe(await blob!.text());
            urls.push(url);
            restore();
            expect(css.get("--res-dlg-bgn")).toBe('url("blob:boot")');
            expect(revoke.mock.calls.flat()).toEqual(urls);
        }
    } finally { revoke.mockRestore(); }
});

test("AC-5 missing backdrop warns and supplies no override", async () => {
    const warn = spyOn(console, "warn").mockImplementation(() => {});
    try {
        expect(await loadDialogBackdrop(SideType.Yuri, async () => { throw Error("missing"); })).toBeUndefined();
        expect(warn).toHaveBeenCalled();
    } finally { warn.mockRestore(); }
});

const { dir } = locateGameRes();
test.skipIf(!dir)("retail menu and dialog pairs decode", async () => {
    const { vfs } = await loadHeadlessEngine(dir!);
    const added: string[] = [];
    try {
        for (const side of ["01", "02"]) {
            for (const suffix of ["", "md", "cd"]) {
                const mix = `sidec${side}${suffix}.mix`;
                if (vfs.hasArchive(mix) || !vfs.fileExists(mix)) continue;
                await vfs.addMixFile(mix);
                added.push(mix);
            }
        }
        for (const [file, pal] of [
            ["bkgdlgy", "uibkgdy"], ["bkgdmdy", "uibkgdy"], ["bkgdsmy", "uibkgdy"],
            ["pudlgbga", "dialog"], ["pudlgbgs", "dialog"], ["pudlgbgy", "dialogy"],
        ]) {
            const shp = new ShpFile(vfs.openFile(file + ".shp"));
            expect(shp.getImage(0).imageData.some(index => index > 0)).toBe(true);
            expect(new Palette(vfs.openFile(pal + ".pal")).colors.length).toBe(256);
        }
    } finally {
        for (const mix of added.reverse()) vfs.removeArchive(mix);
    }
});
