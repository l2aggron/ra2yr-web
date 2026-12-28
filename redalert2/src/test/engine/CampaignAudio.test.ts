import { expect, test, mock } from "bun:test";
import { AudioLoop } from "../../engine/sound/AudioLoop";
import { WorldSound } from "../../engine/sound/WorldSound";
import { SoundControl, SoundType } from "../../engine/sound/SoundSpecs";
import { ChannelType } from "../../engine/sound/ChannelType";
import { InternalPlaybackHandle } from "../../engine/sound/InternalPlaybackHandle";
import { AudioBagFile } from "../../data/AudioBagFile";
import { IdxFile } from "../../data/IdxFile";
import { VirtualFile } from "../../data/vfs/VirtualFile";
import { MoveSoundFxPlugin } from "../../engine/renderable/entity/plugin/MoveSoundFxPlugin";
import { WavFile } from "../../data/WavFile";

function playback() {
    return { stop: mock(), setVolume: mock(), setPan: mock(), isPlaying: (): boolean => true };
}

test("AC-6 repeats stay seamless and skip missed starts after a stall", () => {
    const clock = { currentTime: 0 };
    const starts: number[] = [];
    let ended!: () => void;
    const loop = new AudioLoop(clock as AudioContext, 1, 0, 1, undefined, false, false, Infinity, (_, start) => {
        starts.push(start);
        const source = { addEventListener: (_: string, fn: () => void) => ended = fn };
        return { source: source as unknown as AudioBufferSourceNode, handle: playback() };
    });
    loop.setBuffers([{ duration: 0.1 } as AudioBuffer]);
    loop.start(0);
    clock.currentTime = 0.11;
    ended();
    expect(starts[3]).toBeCloseTo(0.3);
    clock.currentTime += 1;
    const before = starts.length;
    ended();
    ended();
    expect(starts.slice(before).filter(t => t <= clock.currentTime)).toEqual([clock.currentTime]);
    expect(starts[before + 1]).toBeCloseTo(1.21);
});

test("a loop goes on after the audio system ended its sources early", () => {
    const ended: (() => void)[] = [];
    const starts: number[] = [];
    const loop = new AudioLoop({ currentTime: 0 } as AudioContext, 1, 0, 1, undefined, false, false, Infinity, (_, start) => {
        starts.push(start);
        const source = { addEventListener: (_: string, fn: () => void) => ended.push(fn) };
        return { source: source as unknown as AudioBufferSourceNode, handle: playback() };
    });
    loop.setBuffers([{ duration: 10 } as AudioBuffer]);
    loop.start(0);
    expect(starts).toEqual([0, 10, 20]);
    for (const end of ended.slice()) end();
    expect(starts.length).toBeGreaterThan(5);
});

test("a unit that halts stops its engine loop", () => {
    const { world, spec, handles } = scene();
    spec.volume = 100;
    let idle = false;
    const unit = { position: { worldPosition: { x: 0, y: 0, z: 0 } }, owner: {}, rules: {}, warpedOutTrait: { isActive: () => false },
        moveTrait: { isIdle: () => idle, isWaiting: () => false } };
    world["localPlayer"] = unit.owner;
    const plugin = new MoveSoundFxPlugin(unit, "test", world);
    plugin.update();
    expect(handles).toHaveLength(1);
    expect(handles[0].stop).not.toHaveBeenCalled();
    idle = true;
    plugin.update();
    expect(handles[0].stop).toHaveBeenCalledTimes(1);
});

function scene(missing = false) {
    const spec = { name: "test", type: [SoundType.Global], volume: 0, minVolume: 0,
        range: 1, control: new Set([SoundControl.Loop]), limit: 1, loop: 0 };
    const handles: ReturnType<typeof playback>[] = [];
    const playWithOptions = mock(() => {
        const handle = playback();
        handles.push(handle);
        return missing ? undefined : handle;
    });
    const player = {};
    const pos = { x: 0, y: 0, z: 0 };
    const world = new WorldSound({ getSoundSpec: () => spec, playWithOptions }, player, undefined!,
        { distanceToViewportCenter: () => pos, distanceToViewport: () => 0 },
        { getTileAtScreenPoint: () => ({ rx: 0, ry: 0 }) }, undefined!,
        { viewport: { x: 0, y: 0, width: 100, height: 100 } }, undefined!);
    return { world, spec, pos, handles, playWithOptions, play: () => world.playEffect("test", pos, player) };
}

for (const update of ["updateLegacy", "updateOptimized"] as const) {
    test("AC-8/9 " + update + " starts only audible loops within the limit", () => {
        const { world, spec, pos, handles, playWithOptions, play } = scene();
        const first = play()!;
        const second = play()!;
        expect(first.isPlaying()).toBe(true);
        expect(handles).toHaveLength(0);
        pos.x = 25;
        spec.volume = 80;
        world[update]();
        expect(playWithOptions).toHaveBeenCalledWith(spec, ChannelType.Effect, 0.8, 0.5, 0, Infinity);
        expect(handles).toHaveLength(1);
        spec.volume = 0;
        world[update]();
        expect(handles[0].setVolume).toHaveBeenCalledWith(0);
        expect(handles[0].stop).toHaveBeenCalledTimes(1);
        expect(first.isPlaying()).toBe(true);
        first.stop();
        first.setVolume(1);
        expect(first.isPlaying()).toBe(false);
        spec.volume = 100;
        world[update]();
        second.stop();
        expect(handles).toHaveLength(2);
        expect(handles[1].stop).toHaveBeenCalledTimes(1);
    });
}

test("a missing loop is attempted once, even when initially silent", () => {
    const { world, spec, play, handles } = scene(true);
    expect(play()).toBeDefined();
    spec.volume = 100;
    world["updateLegacy"]();
    world["updateLegacy"]();
    expect(handles).toHaveLength(1);
    const audible = scene(true);
    audible.spec.volume = 100;
    expect(audible.play()).toBeUndefined();
});

test("a loop that the audio system ended starts again", () => {
    const { world, spec, play, handles } = scene();
    spec.volume = 100;
    play();
    handles[0].isPlaying = () => false;
    world["updateLegacy"]();
    world["updateLegacy"]();
    expect(handles).toHaveLength(2);
});

test("finite silent loops still start and silent one-shots still skip", () => {
    const { spec, play, handles } = scene();
    spec.loop = 2;
    expect(play()).toBe(handles[0]);
    spec.control.clear();
    expect(play()).toBeUndefined();
    expect(handles).toHaveLength(1);
});

function nodes(handle: InternalPlaybackHandle) {
    const context = { currentTime: 2 };
    const gain = { value: 1, setTargetAtTime: mock() };
    const pan = { value: 0, setTargetAtTime: mock() };
    const stop = mock();
    handle.setNodes({ context, stop } as unknown as AudioBufferSourceNode,
        { context, gain } as unknown as GainNode, { context, pan } as unknown as StereoPannerNode);
    return { gain, pan, stop };
}

test("AC-3/4 initial values apply directly, changes glide once and stop fades", () => {
    const handle = new InternalPlaybackHandle();
    handle.setVolume(0.4);
    handle.setPan(-1);
    const { gain, pan, stop } = nodes(handle);
    expect([gain.value, pan.value]).toEqual([0.4, -1]);
    for (const v of [0.4, 0.6, 0.6]) handle.setVolume(v);
    for (const p of [-1, 1, 1]) handle.setPan(p);
    expect(gain.setTargetAtTime.mock.calls).toEqual([[0.6, 2, 0.005]]);
    expect(pan.setTargetAtTime.mock.calls).toEqual([[1, 2, 0.005]]);
    handle.stop();
    expect(handle.isPlaying()).toBe(false);
    expect(gain.setTargetAtTime).toHaveBeenLastCalledWith(0, 2, 0.005);
    expect(stop).toHaveBeenCalledWith(2.03);
});

test("stop before nodes cancels immediately", () => {
    const handle = new InternalPlaybackHandle();
    handle.stop();
    expect(nodes(handle).stop.mock.calls).toEqual([[]]);
});

for (const channels of [1, 2]) {
    for (const tail of [2, 4, 12]) {
        test(`AC-7 ADPCM ${channels} channels, ${tail} trailing bytes per channel`, async () => {
            const chunkSize = 256 * channels;
            const data = new Uint8Array(chunkSize + tail * channels);
            data[chunkSize] = 42;
            if (channels === 2) data[chunkSize + 4] = 73;
            const entry = { filename: "test", flags: 8 + channels - 1, length: data.length,
                sampleRate: 22050, chunkSize, offset: 0 };
            const idx = { entries: new Map([["test", entry]]) } as IdxFile;
            const bag = await new AudioBagFile().fromVirtualFile(VirtualFile.fromBytes(data, "test.bag"), idx);
            const wav = new WavFile(bag.openFile("test"));
            const raw = wav.getRawData()!;
            const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
            const count = 505 + (tail <= 4 ? 0 : 17);
            expect(raw.length).toBe(60 + data.length);
            expect(view.getUint32(4, true)).toBe(raw.length - 8);
            expect(view.getUint16(38, true)).toBe(505);
            expect(view.getUint32(48, true)).toBe(count);
            expect(view.getUint32(56, true)).toBe(data.length);
            const pcm = wav.getData();
            expect(pcm.length).toBe(44 + count * channels * 2);
            if (tail > 4) {
                const samples = new DataView(pcm.buffer, pcm.byteOffset, pcm.length);
                expect(samples.getInt16(pcm.length - channels * 2, true)).toBe(42);
                if (channels === 2) expect(samples.getInt16(pcm.length - 2, true)).toBe(73);
            }
        });
    }
}
