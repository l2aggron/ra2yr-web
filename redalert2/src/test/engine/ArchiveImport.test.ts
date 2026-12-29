import { afterAll, beforeEach, expect, mock, test } from "bun:test";
import { Engine } from "@/engine/Engine";
import { EngineType } from "@/engine/EngineType";

// Task edition-unverified-paths. A solid 7z is unpacked from its start on every call: one call per small
// file kept a Yuri's Revenge import busy for more than 20 minutes.
let entries: string[];
let damaged: string[];
let calls: string[][];
mock.module("7z-wasm", () => ({ default: async ({ print, quit }: any) => {
    const files = new Map<string, Uint8Array>();
    return {
        FS: {
            chdir() {}, open: () => ({}), write() {}, close() {}, chmod() {}, isFile: () => true,
            lstat(name: string) { if (!files.has(name)) throw Error("no " + name); return { mode: 0 }; },
            readFile: (name: string) => files.get(name),
            unlink: (name: string) => { files.delete(name); },
        },
        callMain(args: string[]) {
            if (args[0] === "l") return entries.forEach((entry) => print("Path = " + entry));
            const wanted = args.slice(args.indexOf("--") + 1);
            calls.push(wanted);
            for (const path of wanted) files.set(path.split(/[/\\]/).pop()!, new TextEncoder().encode(path));
            if (wanted.some((path) => damaged.includes(path))) quit(2);
        },
    };
} }));
const stored: string[] = [];
// Copies: mock.module replaces the exports of the loaded modules too.
const install = { ...await import("@/engine/gameRes/installFolder") };
const media = { ...await import("@/engine/gameRes/importMedia") };
mock.module("@/engine/gameRes/installFolder", () => ({
    ...install,
    validMix: async () => true,
    storeFile: async (_root: any, name: string) => { stored.push(name); },
    storeOptional: async (dir: any, name: string) => { stored.push(dir.prefix + name); },
}));
mock.module("@/engine/gameRes/importMedia", () => ({ importMedia: async () => ({ music: false, menuVideo: false }) }));
const { GameResImporter } = await import("@/engine/gameRes/GameResImporter");

const before = Engine.getActiveEngine();
afterAll(() => {
    Engine.setActiveEngine(before);
    mock.module("@/engine/gameRes/installFolder", () => install);
    mock.module("@/engine/gameRes/importMedia", () => media);
});
beforeEach(() => {
    Engine.setActiveEngine(EngineType.RedAlert2);
    entries = ["RA2.MIX", "language.mix", "multi.mix", "Maps01.mix", "Taunts\\a.wav", "Taunts\\b.wav", "readme.txt"];
    damaged = [];
    calls = [];
    stored.length = 0;
});
const root: any = { prefix: "", getOrCreateDirectory: async (name: string) => ({ prefix: name + "/" }) };
const run = () => new GameResImporter({} as any, { get: (key: string) => key } as any)
    .import(new File(["x"], "test.7z"), root, () => {});

test("AC-7 the small files of an archive share one unpack call", async () => {
    await run();
    expect(calls).toEqual([["RA2.MIX"], ["language.mix"], ["multi.mix"], ["Maps01.mix", "Taunts\\a.wav", "Taunts\\b.wav"]]);
    expect(stored).toEqual(["ra2.mix", "language.mix", "multi.mix", "maps01.mix", "taunts/a.wav", "taunts/b.wav"]);
});

test("AC-8 a damaged small file is skipped and the others stay", async () => {
    damaged = ["Taunts\\a.wav"];
    await run();
    expect(stored).toEqual(["ra2.mix", "language.mix", "multi.mix", "maps01.mix", "taunts/b.wav"]);
});

test("AC-9 of two small files with the same name the last one is stored", async () => {
    entries.push("Maps01.mix", "taunts/a.wav");
    await run();
    expect(stored).toEqual(["ra2.mix", "language.mix", "multi.mix", "maps01.mix", "taunts/a.wav", "taunts/b.wav"]);
    expect(calls.at(-1)).toEqual(["Maps01.mix", "taunts/a.wav", "Taunts\\b.wav"]);
});

test("a damaged required file stops the import", async () => {
    damaged = ["multi.mix"];
    await expect(run()).rejects.toThrow("multi.mix");
});
