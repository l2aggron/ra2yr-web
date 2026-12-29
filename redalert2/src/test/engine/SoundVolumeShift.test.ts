import * as THREE from "three";
import { afterAll, afterEach, beforeAll, describe, expect, mock, spyOn, test } from "bun:test";
import { IniFile } from "@/data/IniFile";
import { ChannelType } from "@/engine/sound/ChannelType";
import { Sound } from "@/engine/sound/Sound";
import { SoundSpecs } from "@/engine/sound/SoundSpecs";
import { WorldSound } from "@/engine/sound/WorldSound";

// Task yr-vshift-meaning. Retail rolls 0..VShift once per started sound (0x4055C0) and takes that
// percentage off its volume (0x4054A0).
const specs = new SoundSpecs(new IniFile(`[Defaults]
MinVolume=10
Range=10
Volume=100
Limit=5
Type=global
Priority=normal

[SoundList]
1=Local
2=Screen
3=Global
4=Plain
5=LowerCase
6=TooBig
7=Negative

[Local]
Sounds=a
Type=local
Volume=80
VShift=20

[Screen]
Sounds=a
Type=screen
Volume=80
VShift=20

[Global]
Sounds=a
Type=global
Volume=80
VShift=20

[Plain]
Sounds=a
Volume=80

[LowerCase]
Sounds=a
Vshift= 15

[TooBig]
Sounds=a
VShift=140

[Negative]
Sounds=a
VShift=-5
`));

// WorldSound reads THREE from the page's window.
const page = globalThis as any;
const oldWindow = page.window;
beforeAll(() => { page.window = { ...oldWindow, THREE }; });
afterAll(() => { page.window = oldWindow; });

let random: ReturnType<typeof spyOn> | undefined;
function roll(value: number) {
    random?.mockRestore();
    random = spyOn(Math, "random").mockReturnValue(value);
}
afterEach(() => {
    random?.mockRestore();
    random = undefined;
});

function worldScene() {
    const setVolume = mock((_volume: number) => {});
    const playWithOptions = mock((..._args: any[]) => ({ setVolume, setPan() {}, stop() {}, isPlaying: () => true }));
    const player = {};
    const pos = { x: 0, y: 0, z: 0 };
    const world = new WorldSound({ getSoundSpec: (key: unknown) => typeof key === "string" ? specs.getSpec(key) : undefined, playWithOptions } as any, player as any,
        { getShroudTypeByTileCoords: () => 0 } as any,
        { distanceToViewportCenter: () => pos, distanceToViewport: () => 0 } as any,
        { getTileAtScreenPoint: () => ({ rx: 0, ry: 0 }) } as any, undefined!,
        { viewport: { x: 0, y: 0, width: 100, height: 100 } } as any, undefined!);
    world["updateLegacy"]();
    return { world, setVolume, playWithOptions, play: (key: string) => world.playEffect(key, pos, player as any) };
}

describe("VShift", () => {
    test("AC-1 is one number between 0 and 100, 0 when absent", () => {
        expect(["Local", "Plain", "LowerCase", "TooBig", "Negative"].map((name) => specs.getSpec(name)!.vShift))
            .toEqual([20, 0, 15, 100, 0]);
    });

    for (const type of ["Local", "Screen", "Global"]) {
        test(`AC-2 takes 0 to VShift percent off a ${type} world sound`, () => {
            const { play, playWithOptions } = worldScene();
            roll(0);
            play(type);
            expect(playWithOptions.mock.calls[0][2]).toBeCloseTo(0.8);
            roll(0.9999);
            play(type);
            expect(playWithOptions.mock.calls[1][2]).toBeCloseTo(0.64);
        });
    }

    for (const update of ["updateLegacy", "updateOptimized"] as const) {
        test(`AC-3 ${update} keeps the roll of a playing sound`, () => {
            const { world, play, setVolume } = worldScene();
            roll(0.9999);
            play("Local");
            roll(0);
            world[update]();
            expect(setVolume.mock.calls.at(-1)![0]).toBeCloseTo(0.64);
        });
    }

    test("AC-4 applies to a sound played outside the world", () => {
        const playWavFile = mock((..._args: any[]) => ({ isPlaying: () => true, stop() {} }));
        const sound = new Sound({ playWavFile } as any, { get: () => ({}) } as any, specs,
            { ini: { getString: () => undefined } } as any, undefined!);
        roll(0.9999);
        sound.play("Screen", ChannelType.Ui);
        sound.play("Plain", ChannelType.Ui);
        expect(playWavFile.mock.calls[0][2]).toBeCloseTo(0.64);
        expect(playWavFile.mock.calls[1][2]).toBeCloseTo(0.8);
    });
});
