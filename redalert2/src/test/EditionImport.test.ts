import { expect, test } from "bun:test";
import { MixEntry } from "../data/MixEntry";
import { RealFileSystemDir } from "../data/vfs/RealFileSystemDir";
import { Strings } from "../data/Strings";
import { CsfFile } from "../data/CsfFile";
import { installFolder, storeOptional } from "../engine/gameRes/installFolder";
import { missingFiles, mediaNames, optionalFile } from "../engine/gameRes/installFiles";
import { importMedia } from "../engine/gameRes/importMedia";
import { VirtualFile } from "../data/vfs/VirtualFile";
import { archiveStrings, parseGameStrings, mergeGameStrings } from "../engine/gameRes/gameStrings";

function mix(entry: string) {
    const bytes = new ArrayBuffer(19);
    const view = new DataView(bytes);
    view.setUint16(0, 1, true);
    view.setUint32(2, 1, true);
    view.setUint32(6, MixEntry.hashFilename(entry), true);
    view.setUint32(14, 1, true);
    return bytes;
}
const classic = { "RA2.MIX": mix("local.mix"), "multi.mix": mix("map"), "language.mix": mix("ra2.csf") };
function folder(entries: Record<string, ArrayBuffer> = {}, failWrite = "") {
    const writes: string[] = [];
    const files = new Map(Object.entries(entries).map(([name, bytes]) => [name, new File([bytes], name)]));
    const handle = {
        name: "test", kind: "directory",
        async *entries() {
            for (const name of files.keys()) yield [name, await this.getFileHandle(name)];
        },
        async removeEntry(name: string) { files.delete(name); },
        async getDirectoryHandle(name: string, options?: FileSystemGetDirectoryOptions) {
            if (options?.create) writes.push(name);
            throw new DOMException("", "NotFoundError");
        },
        async getFileHandle(name: string, options?: FileSystemGetFileOptions) {
            if (!options?.create && !files.has(name)) throw new DOMException("", "NotFoundError");
            if (options?.create && !files.has(name)) files.set(name, new File([], name));
            return { kind: "file", name, getFile: async () => files.get(name),
                createWritable: async () => ({
                    abort: async () => {},
                    write: async (file: File) => {
                        if (name === failWrite) throw new DOMException("", "QuotaExceededError");
                        expect(file).toBeInstanceOf(File);
                        writes.push(name);
                        files.set(name, file);
                    }, close: async () => {},
                }),
            };
        },
    } as unknown as FileSystemDirectoryHandle;
    return { handle, root: new RealFileSystemDir(handle), writes, files };
}
test("AC-21/22 missing names before writes", async () => {
    const target = folder();
    await expect(installFolder(folder({"multi.mix": mix("x")}).handle, target.root, false, new Map()))
        .rejects.toMatchObject({folder: "test", files: ["ra2.mix", "language.mix", "ra2md.mix", "langmd.mix", "multimd.mix"]});
    expect(target.writes).toEqual([]);
});
test("AC-22/23 empty, wrong witness, truncated and CRC failures", async () => {
    const target = folder();
    await expect(installFolder(folder({"RA2.MIX": mix("wrong"), "multi.mix": mix("x").slice(0, 10),
        "language.mix": new ArrayBuffer(0)}).handle, target.root, true, new Map()))
        .rejects.toMatchObject({name: "ChecksumError", fileName: "ra2.mix, language.mix, multi.mix"});
    await expect(installFolder(folder(classic).handle, target.root, true))
        .rejects.toMatchObject({fileName: "ra2.mix, multi.mix"});
    expect(target.writes).toEqual([]);
});
test("AC-27 keep valid files, replace damage, ignore extras and self-copy", async () => {
    const target = folder({"ra2.mix": classic["RA2.MIX"], "multi.mix": new ArrayBuffer(0)});
    const source = folder({...classic, "Maps01.mix": mix("map"), "expandmd06.mix": mix("x"), "a.ini": mix("x")});
    const shown: string[] = [];
    await installFolder(source.handle, target.root, true, new Map(), name => shown.push(name));
    expect(shown.sort()).toEqual(["language.mix", "maps01.mix", "multi.mix", "ra2.mix"]);
    await installFolder(source.handle, target.root, true, new Map());
    expect(target.writes.sort()).toEqual(["language.mix", "maps01.mix", "multi.mix"]);
    await installFolder(source.handle, source.root, true, new Map());
    expect(source.writes).toEqual([]);
});
test("AC-27 a damaged optional archive is skipped and the stored one stays", async () => {
    const target = folder({"maps01.mix": mix("map")});
    const source = folder({...classic, "maps01.mix": mix("map").slice(0, 10), "x.mmx": new ArrayBuffer(0)});
    await installFolder(source.handle, target.root, true, new Map());
    expect(target.writes.sort()).toEqual(["language.mix", "multi.mix", "ra2.mix"]);
    expect(target.files.get("maps01.mix")!.size).toBe(19);
});
test("AC-26/28 a failed write leaves no empty entry and blocks only a required file", async () => {
    const optional = folder({}, "theme.mix");
    await storeOptional(optional.root, "theme.mix", new File([mix("a")], "theme.mix"));
    expect([...optional.files.keys()]).toEqual([]);
    const required = folder({}, "ra2.mix");
    await expect(installFolder(folder(classic).handle, required.root, true, new Map())).rejects.toThrow();
    expect(required.files.has("ra2.mix")).toBe(false);
});
test("AC-28 edition requirements", () => {
    expect(missingFiles(Object.keys(classic), true)).toEqual([]);
    expect(missingFiles(Object.keys(classic), false)).toEqual(["ra2md.mix","langmd.mix","multimd.mix"]);
    expect(optionalFile("mapsmd03.mix", true)).toBe(false);
    expect(optionalFile("mapsmd03.mix", false)).toBe(true);
});
test("AC-30 distinct assets", () => {
    expect(mediaNames(true)).toEqual({splashImgFileName:"glsl-ra2.png", menuVideoFileName:"ra2ts_l-ra2.webm"});
    expect(mediaNames(false).splashImgFileName).toBe("glsl.png");
});
test("AC-26 converter blocked", async () => {
    let calls = 0;
    const result = await importMedia(folder({...classic, "theme.mix":mix("burn.wav"), "language.mix":mix("ra2ts_l.bik")}).root, true,
        async () => { calls++; throw Error("offline"); });
    expect(calls).toBe(1);
    expect(result).toEqual({music:true, menuVideo:true});
});
test("AC-31 reject an HTML fallback even with status 200", () => {
    const html = new TextEncoder().encode("<!DOCTYPE html><html></html>");
    expect(() => parseGameStrings(VirtualFile.fromBytes(html, "general.csf"))).toThrow("Invalid CSF header");
});
test("AC-31 preserve references and JSON priority", () => {
    const strings = new Strings({"GUI:OK":"OK"});
    const csf = new CsfFile();
    csf.data = {"GUI:OK":"Accept", "GUI:Back":"Back"};
    mergeGameStrings(strings, csf, {"GUI:Back":"Return"});
    expect(strings.get("GUI:OK")).toBe("Accept");
    expect(strings.get("GUI:Back")).toBe("Return");
});

test("AC-31 read the mounted edition table", () => {
    const opened: string[] = [];
    const vfs = {
        openFile(name: string) {
            opened.push(name);
            const bytes = new Uint8Array(47);
            bytes.set(new TextEncoder().encode(" FSC"));
            bytes[8] = bytes[28] = bytes[32] = bytes[41] = 1;
            bytes[36] = 65;
            bytes[45] = 255 - 66;
            bytes[46] = 255;
            return VirtualFile.fromBytes(bytes, name);
        },
    };
    for (const classic of [true, false]) {
        const strings = new Strings();
        mergeGameStrings(strings, archiveStrings(vfs, classic), {});
        expect(strings.get("A")).toBe("B");
    }
    expect(opened).toEqual(["ra2.csf", "ra2md.csf"]);
});
