import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { bindScriptedView } from '@/gui/screen/game/ScriptedCameraPan';
import { IsoCoords } from '@/engine/IsoCoords';
import { MapPanningHelper } from '@/engine/util/MapPanningHelper';
import { AudioSystem } from '@/engine/sound/AudioSystem';
import { Music, MusicType } from '@/engine/sound/Music';
import { RadarTrait } from '@/game/trait/RadarTrait';
import { RadarTrait as PlayerRadar } from '@/game/player/trait/RadarTrait';
import { NotifyTick } from '@/game/trait/interface/NotifyTick';
import { NotifyPower } from '@/game/trait/interface/NotifyPower';
import { MapShroud } from '@/game/map/MapShroud';

function fire(game: any, type: number, value = '0', last = 0, house?: any) {
    const action = { type, params: [0, value, '0', '0', '0', '0', last] };
    new TriggerExecutorFactory().create(action, {}).execute(game, [], { house } as any);
}

function view(music?: Music) {
    const handlers = new Map();
    const tile = { rx: 10, ry: 12, z: 2 };
    let point = { x: 0, y: 0 }, locked = false, render = () => {};
    const game = {
        currentTick: 10,
        map: { tiles: { getByMapCoords: () => tile }, getTileAtWaypoint: (id: number) => id === 7 && tile,
            tileOccupation: { getBridgeOverlayOnTile: () => undefined } },
        events: { subscribe: (id: number, fn: Function) => handlers.set(id, fn), dispatch: (e: any) => handlers.get(e.type)(e) },
    };
    const scene = { cameraPan: { getPan: () => point, setPan: (p: typeof point) => point = p },
        onBeforeCameraUpdate: { subscribe: (fn: typeof render) => render = fn } };
    bindScriptedView(game, scene, { setScriptedPanning: (v: boolean) => locked = v } as any, () => null!, music);
    return { game, frame: () => { render(); return { point, locked }; }, tile };
}

test('small screen AC-1 AC-2 jump interrupts the pan and frees input', () => {
    IsoCoords.init({ x: 0, y: 0 });
    const { game, frame, tile } = view();
    fire(game, 48, '1', 7);
    expect(frame().locked).toBe(true);
    fire(game, 112, '0', 7);
    const target = new MapPanningHelper(game.map as any).computeCameraPanFromTile(tile.rx, tile.ry);
    expect(frame()).toEqual({ point: target, locked: false });
    game.currentTick++;
    expect(frame().point).toEqual(target);
});

test('small screen AC-3 replace only the matching buildings of the trigger house', () => {
    const buildings = ['GAPOWR', 'GACNST', 'GAPOWR'].map(name => ({ name, flashTicks: 90 }));
    const enemy = { buildings: [{ ...buildings[0] }] };
    fire({ getCombatants: () => [enemy] }, 131, 'GAPOWR', 12, { buildings });
    expect([...buildings, ...enemy.buildings].map(b => b.flashTicks)).toEqual([12, 90, 12, 90]);
});

test('small screen AC-4 Crusher passes a crushable wall, reaches two past the cliff in one update', () => {
    const cells = Array.from({ length: 13 }, (_, rx) => ({ rx: rx + 3, ry: 5, z: 0, landType: rx === 7 ? 99 : 0 }));
    const tiles = { getAll: () => cells, getByMapCoords: (x: number, y: number) => y === 5 && cells[x - 3],
        getMapSize: () => ({ width: 24, height: 24 }), getMaxTileHeight: () => 0 };
    const shroud = new MapShroud().fromTiles(tiles as any);
    let changes = 0;
    shroud.onChange.subscribe(() => changes++);
    const ai = { isAi: true }, human = { isAi: false };
    const wall = { isBuilding: () => true, rules: { wall: true, crushable: true } };
    const game = {
        map: { tiles, getTileAtWaypoint: (n: number) => n === 3 && cells[0], isWithinBounds: () => true,
            tileOccupation: { getBridgeOnTile: (t: any) => t === cells[0] ? { tileElevation: 4 } : undefined, getGroundObjectsOnTile: (t: any) => t === cells[2] ? [wall] : [] } },
        rules: { getLandRules: (n: number) => ({ getSpeedModifier: () => n === 99 ? 0 : 1 }) },
        getCombatants: () => [ai, human],
        mapShroudTrait: { getPlayerShroud: (p: any) => { expect(p).toBe(human); return shroud; } },
    };
    fire(game, 18, '3', 0, ai);
    shroud.update();
    expect(changes).toBe(1);
    expect(cells.map(t => shroud.isShrouded(t as any))).toEqual(cells.map((_, i) => i > 8));
    shroud.revealAll();
    game.map.getTileAtWaypoint = () => { throw Error('already clear'); };
    fire(game, 18, '3');
    shroud.reset();
    game.map.getTileAtWaypoint = () => cells[0];
    fire(game, 18, '3');
    shroud.update();
    expect(cells.map(t => shroud.isShrouded(t as any))).toEqual(cells.map((_, i) => i > 8));
});

test('small screen AC-5 fade then play the section, queue same once and resume normal order', async () => {
    const tracks = ['a', 'b', 'c'].map(sound => ({ sound, name: 'title-' + sound, normal: true, repeat: false }));
    const calls: string[] = [];
    let end: Function = () => {}, finishFade = () => {};
    const audio = {
        musicPlaying: () => true, stopMusic() {},
        fadeMusic: () => new Promise<void>(resolve => { calls.push('fade'); finishFade = resolve; }),
        playMusicFile: async (name: string, _: boolean, fn: Function) => { calls.push(name); end = fn; return true; },
    };
    const music = new Music(audio as any, { get: async name => name },
        { getSpec: key => key === 'DefendTheBase' ? tracks[1] : undefined, getAll: () => tracks });
    await music.play(MusicType.Normal);
    const { game } = view(music);
    fire(game, 20, 'DefendTheBase');
    await Bun.sleep(0);
    expect(calls).toEqual(['a.mp3', 'fade']);
    finishFade();
    await Bun.sleep(0);
    expect(music.getCurrentPlaylistItem()).toBe(tracks[1]);
    fire(game, 20, 'DefendTheBase');
    await Bun.sleep(0);
    expect(calls).toEqual(['a.mp3', 'fade', 'b.mp3']);
    await end();
    await end();
    expect(calls).toEqual(['a.mp3', 'fade', 'b.mp3', 'b.mp3', 'c.mp3']);
});

test('small screen AC-6 remove every smudge and leave terrain', () => {
    const objects = [true, true, false].map(flag => ({ isSmudge: () => flag }));
    const removed: any[] = [];
    fire({ world: { getAllObjects: () => objects }, unspawnObject: (obj: any) => removed.push(obj) }, 118);
    expect(removed).toEqual(objects.slice(0, 2));
});

for (const lost of [false, true]) test('small screen AC-7 AC-8 AC-9 shorter outage replaces longer, radar lost ' + lost, () => {
    const radar = new RadarTrait();
    const player = { radarTrait: new PlayerRadar(), powerTrait: { level: 1 },
        buildings: [{ rules: { radar: true }, warpedOutTrait: { isActive: () => false } }] };
    const game = { currentTick: 5, traits: { get: () => radar }, getAllPlayers: () => [player], events: { dispatch() {} } };
    player.radarTrait.setDisabled(false);
    fire(game, 139, '30', 0, player);
    expect(player.radarTrait.isDisabled()).toBe(true);
    const hash = player.radarTrait.getHash();
    game.currentTick++;
    fire(game, 139, '2', 0, player);
    expect(player.radarTrait.getHash()).not.toBe(hash);
    game.currentTick++;
    radar[NotifyPower.onPowerRestore](player, game);
    radar[NotifyTick.onTick](game);
    expect(player.radarTrait.isDisabled()).toBe(true);
    if (lost) player.buildings.length = 0;
    game.currentTick++;
    radar[NotifyTick.onTick](game);
    expect(player.radarTrait.isDisabled()).toBe(lost);
});

test('small screen AC-5 the audio channel fades to zero before the next track', async () => {
    const ramp: number[] = [];
    const timer = { start() {}, stop() {}, onended() {} };
    const audio = Object.assign(Object.create(AudioSystem.prototype), {
        audioContext: { currentTime: 2, createConstantSource: () => timer },
        musicState: { gain: { value: 1, setValueAtTime() {}, linearRampToValueAtTime: (v: number, t: number) => ramp.push(v, t) } },
    });
    const done = audio.fadeMusic();
    expect(ramp[0]).toBe(0);
    expect(ramp[1]).toBeGreaterThan(2);
    timer.onended();
    await done;
});

test('small screen AC-5 a pending request survives the natural end of the old song', async () => {
    const songs = ['a', 'b', 'c'].map(sound => ({ sound, name: sound, normal: true, repeat: false }));
    const calls: string[] = [];
    let finish = () => {}, end: Function = () => {};
    const audio = {
        musicPlaying: () => false,
        playMusicFile: async (name: string, _: boolean, fn: Function) => { calls.push(name); end = fn; return true; },
    };
    const music = new Music(audio as any, {
        get: async name => {
            if (name === 'c.mp3') await new Promise<void>(resolve => finish = resolve);
            return name;
        },
    }, { getSpec: () => songs[2], getAll: () => songs });
    await music.play(MusicType.Normal);
    const pending = music.queueSong('C');
    await end();
    finish();
    await pending;
    expect(calls).toEqual(['a.mp3', 'c.mp3']);
});

test('small screen AC-5 a special theme returns to the next normal section', async () => {
    const songs = ['a', 'special', 'c'].map(sound => ({ sound, name: sound, normal: sound !== 'special', repeat: false }));
    let end: Function = () => {};
    const audio = {
        musicPlaying: () => false,
        playMusicFile: async (_: string, repeat: boolean, fn: Function) => { end = fn; return true; },
    };
    const music = new Music(audio as any, { get: async name => name },
        { getSpec: () => songs[1], getAll: () => songs });
    await music.queueSong('Special');
    await end();
    expect(music.getCurrentPlaylistItem()).toBe(songs[2]);
});
