import { describe, expect, test } from 'bun:test';
import { EventType } from '@/game/event/EventType';
import { TriggerSoundFxEvent } from '@/game/event/TriggerSoundFxEvent';
import { TriggerAnimEvent } from '@/game/event/TriggerAnimEvent';
import { TriggerStopSoundFxEvent } from '@/game/event/TriggerStopSoundFxEvent';
import { TriggerActionFxHandler } from '@/engine/renderable/fx/handler/TriggerActionFxHandler';
import { Coords } from '@/game/Coords';
import { ChannelType } from '@/engine/sound/ChannelType';
import { EventDispatcher } from '@/util/event';

// Task yr-boris-airstrike-retail, fix 4. The airstrike's launch voice and
// abort sound are dispatched as TriggerSoundFxEvent; the handler used to
// switch on EventType.TriggerAnim only, so no TriggerSoundFx was ever heard.

class EventBusStub {
    private handlers: ((event: any) => void)[] = [];
    subscribe(handler: (event: any) => void) {
        this.handlers.push(handler);
        return () => (this.handlers = this.handlers.filter((h) => h !== handler));
    }
    dispatch(event: any) {
        this.handlers.slice().forEach((handler) => handler(event));
    }
}

function makeHandler() {
    const bus = new EventBusStub();
    const anims: string[] = [];
    const placed: any[] = [];
    const played: any[] = [];
    const localPlayer = { name: 'local' };
    const worldSound = {
        playEffect: (key: string, position: any, player: any) => {
            // A handle that plays until stop(); `finish()` simulates a one-shot ending by itself.
            const handle = {
                key,
                playing: true,
                stopCalls: 0,
                isPlaying: () => handle.playing,
                stop: () => {
                    handle.stopCalls++;
                    handle.playing = false;
                },
                finish: () => {
                    handle.playing = false;
                },
            };
            played.push({ key, position, player, handle });
            return handle;
        },
    };
    const playedGlobal: any[] = [];
    const sound = {
        play: (key: string, channel: any) => {
            playedGlobal.push({ key, channel });
        },
    };
    const world = { onObjectRemoved: new EventDispatcher<any, any>() };
    const renderer = { onFrame: new EventDispatcher<string, number>() };
    const game = { events: bus, currentTick: 0, getWorld: () => world };
    /** One game frame: the tick advances, then the renderer draws a frame. */
    const tick = () => {
        game.currentTick++;
        renderer.onFrame.dispatch('frame', 16);
    };
    const handler = new TriggerActionFxHandler(game as any, {
        createTransientAnim: (name: string, init?: (anim: any) => void) => {
            anims.push(name);
            init?.({ setPosition: (position: any) => placed.push(position) });
        },
    } as any, worldSound as any, sound as any, localPlayer as any, renderer as any);
    handler.init();
    return { bus, anims, placed, played, playedGlobal, localPlayer, handler, game, world, renderer, tick };
}

describe('TriggerActionFxHandler', () => {
    test('a TriggerSoundFx event plays the sound at the tile for the local player', () => {
        const { bus, played, localPlayer } = makeHandler();
        const tile = { rx: 4, ry: 7, z: 2 };
        bus.dispatch(new TriggerSoundFxEvent('MIGMove', tile));
        expect(played.length).toBe(1);
        expect(played[0].key).toBe('MIGMove');
        expect(played[0].player).toBe(localPlayer);
        expect(played[0].position).toEqual(Coords.tile3dToWorld(4.5, 7.5, 2));
    });

    test('a TriggerSoundFx event without a tile (the PlaySoundFx trigger action) plays globally', () => {
        const { bus, played, playedGlobal } = makeHandler();
        bus.dispatch(new TriggerSoundFxEvent('MIGMissionAborted'));
        expect(played.length).toBe(0);
        expect(playedGlobal).toEqual([{ key: 'MIGMissionAborted', channel: ChannelType.Effect }]);
    });

    test('a TriggerAnim event still creates the transient anim', () => {
        const { bus, anims, played } = makeHandler();
        bus.dispatch(new TriggerAnimEvent('RING1', { rx: 1, ry: 1, z: 0 }));
        expect(anims).toEqual(['RING1']);
        expect(played.length).toBe(0);
    });

    test('AC-7: a TriggerAnim event with a world position places the anim there', () => {
        const { bus, placed } = makeHandler();
        const worldPos = { x: 10, y: 99, z: 20 };
        bus.dispatch(new TriggerAnimEvent('V3TAKOFF', { rx: 1, ry: 1, z: 0 }, worldPos as any));
        expect(placed).toEqual([worldPos]);
    });

    test('AC-8: a TriggerAnim event without a world position places the anim at the tile centre', () => {
        const { bus, placed } = makeHandler();
        bus.dispatch(new TriggerAnimEvent('RING1', { rx: 4, ry: 7, z: 2 }));
        expect(placed).toEqual([Coords.tile3dToWorld(4.5, 7.5, 2)]);
    });
});

// Task stop-sounds-at (yr-port 1.8d), AC-6..AC-10. Retail action 116 ends either the
// custom sound of the building/terrain object on the waypoint cell (0x5F6CB0(obj, -1)),
// or every trigger-list sound that action 99 started at exactly that coordinate
// (0x750F40(coord, 1): flag bit 1 = "from action 99", all three axes equal).
describe('TriggerActionFxHandler: action 116 stops the sounds of action 99', () => {
    const tile = { rx: 30, ry: 41, z: 4 };
    const worldPos = Coords.tile3dToWorld(30.5, 41.5, 4);
    const otherTile = { rx: 31, ry: 41, z: 4 };
    const otherPos = Coords.tile3dToWorld(31.5, 41.5, 4);
    const building = { position: { worldPosition: worldPos }, name: 'CALOND03' };
    const tree = { position: { worldPosition: worldPos }, name: 'TREE01' };

    test('AC-6: a stop without an object stops every marked handle at that coordinate, of any sound id', () => {
        const { bus, played, handler } = makeHandler();
        bus.dispatch(new TriggerSoundFxEvent('_Amb_BirdsMorning', tile, { worldPos }));
        bus.dispatch(new TriggerSoundFxEvent('_Amb_CricketChirps', tile, { worldPos }));
        bus.dispatch(new TriggerSoundFxEvent('_Amb_WindCold', otherTile, { worldPos: otherPos }));
        expect(played.map((p) => p.position)).toEqual([worldPos, worldPos, otherPos]);
        expect(handler.getPlayingCounts()).toEqual({ atPoint: 3, onObject: 0 });
        bus.dispatch(new TriggerStopSoundFxEvent(tile, worldPos));
        expect(played.map((p) => p.handle.stopCalls)).toEqual([1, 1, 0]);
        expect(handler.getPlayingCounts()).toEqual({ atPoint: 1, onObject: 0 });
        expect(handler.getPointSounds()).toEqual([{ x: otherPos.x, y: otherPos.y, z: otherPos.z, count: 1 }]);
    });

    test('AC-6: the match is exact on all three axes (a bridge height apart is another point)', () => {
        const { bus, played } = makeHandler();
        const deckPos = Coords.tile3dToWorld(30.5, 41.5, 8);
        bus.dispatch(new TriggerSoundFxEvent('_Amb_WindCold', tile, { worldPos: deckPos }));
        bus.dispatch(new TriggerStopSoundFxEvent(tile, worldPos));
        expect(played[0].handle.stopCalls).toBe(0);
        bus.dispatch(new TriggerStopSoundFxEvent(tile, deckPos));
        expect(played[0].handle.stopCalls).toBe(1);
    });

    test('AC-7: a sound played without the `at` mark keeps playing through a stop at its tile', () => {
        const { bus, played, handler } = makeHandler();
        bus.dispatch(new TriggerSoundFxEvent('MIGMove', tile));
        bus.dispatch(new TriggerSoundFxEvent('_Amb_WindCold', tile, { worldPos }));
        bus.dispatch(new TriggerStopSoundFxEvent(tile, worldPos));
        expect(played[0].handle.stopCalls).toBe(0);
        expect(played[0].handle.isPlaying()).toBe(true);
        expect(played[1].handle.stopCalls).toBe(1);
        expect(handler.getPlayingCounts()).toEqual({ atPoint: 0, onObject: 0 });
    });

    test('AC-8: a stop naming an object stops only that object\'s handle', () => {
        const { bus, played, handler } = makeHandler();
        bus.dispatch(new TriggerSoundFxEvent('_Amb_LondonCivilians', tile, { worldPos, object: building }));
        bus.dispatch(new TriggerSoundFxEvent('_Amb_UrbanMurmur1', tile, { worldPos, object: tree }));
        bus.dispatch(new TriggerSoundFxEvent('_Amb_WindCold', tile, { worldPos }));
        // 99 on an object plays on the object, so the sound follows it and ends on its removal.
        expect(played[0].position).toBe(building);
        expect(handler.getPlayingCounts()).toEqual({ atPoint: 1, onObject: 2 });
        bus.dispatch(new TriggerStopSoundFxEvent(tile, worldPos, building));
        // The object branch never runs the point stop (retail 0x6E1980 is an if/else).
        expect(played.map((p) => p.handle.stopCalls)).toEqual([1, 0, 0]);
        expect(handler.getPlayingCounts()).toEqual({ atPoint: 1, onObject: 1 });
    });

    test('AC-9: a second 99 on the same object replaces its trigger sound', () => {
        const { bus, played, handler } = makeHandler();
        bus.dispatch(new TriggerSoundFxEvent('_Amb_LondonCivilians', tile, { worldPos, object: building }));
        bus.dispatch(new TriggerSoundFxEvent('_Amb_UrbanMurmur1', tile, { worldPos, object: building }));
        expect(played[0].handle.stopCalls).toBe(1);
        expect(played[1].handle.stopCalls).toBe(0);
        expect(handler.getPlayingCounts()).toEqual({ atPoint: 0, onObject: 1 });
        bus.dispatch(new TriggerStopSoundFxEvent(tile, worldPos, building));
        expect(played[1].handle.stopCalls).toBe(1);
    });

    test('AC-10: a stop that finds nothing does not throw and stops nothing', () => {
        const { bus, played, handler } = makeHandler();
        expect(() => bus.dispatch(new TriggerStopSoundFxEvent(tile, worldPos))).not.toThrow();
        expect(() => bus.dispatch(new TriggerStopSoundFxEvent(tile, worldPos, building))).not.toThrow();
        bus.dispatch(new TriggerSoundFxEvent('_Amb_WindCold', otherTile, { worldPos: otherPos }));
        expect(() => bus.dispatch(new TriggerStopSoundFxEvent(tile, worldPos))).not.toThrow();
        expect(played[0].handle.stopCalls).toBe(0);
        expect(handler.getPlayingCounts()).toEqual({ atPoint: 1, onObject: 0 });
    });

    test('a finished handle is pruned from the counts and is not stopped again', () => {
        const { bus, played, handler } = makeHandler();
        bus.dispatch(new TriggerSoundFxEvent('EVA_Beep', tile, { worldPos }));
        played[0].handle.finish();
        expect(handler.getPlayingCounts()).toEqual({ atPoint: 0, onObject: 0 });
        bus.dispatch(new TriggerStopSoundFxEvent(tile, worldPos));
        expect(played[0].handle.stopCalls).toBe(0);
    });

    test('dispose stops every stored trigger sound', () => {
        const { bus, played, handler } = makeHandler();
        bus.dispatch(new TriggerSoundFxEvent('_Amb_WindCold', tile, { worldPos }));
        bus.dispatch(new TriggerSoundFxEvent('_Amb_LondonCivilians', tile, { worldPos, object: building }));
        bus.dispatch(new TriggerSoundFxEvent('MIGMove', tile));
        handler.dispose();
        expect(played.map((p) => p.handle.stopCalls)).toEqual([1, 1, 0]);
        expect(handler.getPlayingCounts()).toEqual({ atPoint: 0, onObject: 0 });
    });
});

// Fix pass 1 of stop-sounds-at. Retail keeps the custom sound in ObjectClass::CustomSound (+0x64), and the
// per-frame object update 0x5F3E70 calls VocClass::PlayAt (0x7509E0) with it every frame while it is not -1.
// PlayAt reuses the running event when it is the same sound (research section 2c). So a one-shot attached
// by action 99 replays until action 116 clears it or the object leaves the world. Point sounds do not replay.
describe('TriggerActionFxHandler: the custom sound of an object replays every frame (0x5F3E70)', () => {
    const tile = { rx: 30, ry: 41, z: 4 };
    const worldPos = Coords.tile3dToWorld(30.5, 41.5, 4);
    const building = () => ({ position: { worldPosition: worldPos }, name: 'CALOND03' });

    test('SPEC-TRIGSND-6: a one-shot on an object plays again on the next game frame after it ends', () => {
        const { bus, played, tick } = makeHandler();
        const obj = building();
        bus.dispatch(new TriggerSoundFxEvent('EVA_Beep', tile, { worldPos, object: obj }));
        tick();
        expect(played.length).toBe(1);
        played[0].handle.finish();
        tick();
        expect(played.length).toBe(2);
        expect(played[1].key).toBe('EVA_Beep');
        expect(played[1].position).toBe(obj);
        tick();
        expect(played.length).toBe(2);
    });

    test('SPEC-TRIGSND-6: a frame without a new game tick (a paused game) does not replay', () => {
        const { bus, played, renderer, tick } = makeHandler();
        const obj = building();
        bus.dispatch(new TriggerSoundFxEvent('EVA_Beep', tile, { worldPos, object: obj }));
        tick();
        played[0].handle.finish();
        renderer.onFrame.dispatch('frame', 16);
        expect(played.length).toBe(1);
    });

    test('SPEC-TRIGSND-2: after action 116 the custom sound does not replay', () => {
        const { bus, played, handler, tick } = makeHandler();
        const obj = building();
        bus.dispatch(new TriggerSoundFxEvent('EVA_Beep', tile, { worldPos, object: obj }));
        bus.dispatch(new TriggerStopSoundFxEvent(tile, worldPos, obj));
        tick();
        tick();
        expect(played.length).toBe(1);
        expect(handler.getPlayingCounts()).toEqual({ atPoint: 0, onObject: 0 });
    });

    test('SPEC-TRIGSND-8: an object removed from the world ends its sound, is dropped and does not replay', () => {
        const { bus, played, handler, world, tick } = makeHandler();
        const obj = building();
        bus.dispatch(new TriggerSoundFxEvent('_Amb_LondonCivilians', tile, { worldPos, object: obj }));
        expect(handler.getPlayingCounts()).toEqual({ atPoint: 0, onObject: 1 });
        world.onObjectRemoved.dispatch(world, obj);
        expect(played[0].handle.stopCalls).toBe(1);
        expect(handler.getPlayingCounts()).toEqual({ atPoint: 0, onObject: 0 });
        tick();
        expect(played.length).toBe(1);
    });

    test('dispose unsubscribes from the world and the renderer', () => {
        const { handler, world, renderer } = makeHandler();
        handler.dispose();
        expect((world.onObjectRemoved as any).listeners.size).toBe(0);
        expect((renderer.onFrame as any).listeners.size).toBe(0);
    });

    test('SPEC-TRIGSND-7: a free-standing point sound does not replay after it ends', () => {
        const { bus, played, tick } = makeHandler();
        bus.dispatch(new TriggerSoundFxEvent('EVA_Beep', tile, { worldPos }));
        played[0].handle.finish();
        tick();
        tick();
        expect(played.length).toBe(1);
    });

    test('SPEC-TRIGSND-12: a second 99 with the same sound on the same object keeps the running sound', () => {
        const { bus, played, handler } = makeHandler();
        const obj = building();
        bus.dispatch(new TriggerSoundFxEvent('_Amb_LondonCivilians', tile, { worldPos, object: obj }));
        bus.dispatch(new TriggerSoundFxEvent('_Amb_LondonCivilians', tile, { worldPos, object: obj }));
        expect(played.length).toBe(1);
        expect(played[0].handle.stopCalls).toBe(0);
        expect(handler.getPlayingCounts()).toEqual({ atPoint: 0, onObject: 1 });
    });

    test('SPEC-TRIGSND-12: a second 99 with another sound on the same object replaces the running sound', () => {
        const { bus, played } = makeHandler();
        const obj = building();
        bus.dispatch(new TriggerSoundFxEvent('_Amb_LondonCivilians', tile, { worldPos, object: obj }));
        bus.dispatch(new TriggerSoundFxEvent('_Amb_UrbanMurmur1', tile, { worldPos, object: obj }));
        expect(played.length).toBe(2);
        expect(played[0].handle.stopCalls).toBe(1);
        expect(played[1].key).toBe('_Amb_UrbanMurmur1');
    });
});
