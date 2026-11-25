import { describe, expect, test } from 'bun:test';
import { EventType } from '@/game/event/EventType';
import { TriggerSoundFxEvent } from '@/game/event/TriggerSoundFxEvent';
import { TriggerAnimEvent } from '@/game/event/TriggerAnimEvent';
import { TriggerActionFxHandler } from '@/engine/renderable/fx/handler/TriggerActionFxHandler';
import { Coords } from '@/game/Coords';
import { ChannelType } from '@/engine/sound/ChannelType';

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
            played.push({ key, position, player });
        },
    };
    const playedGlobal: any[] = [];
    const sound = {
        play: (key: string, channel: any) => {
            playedGlobal.push({ key, channel });
        },
    };
    const handler = new TriggerActionFxHandler({ events: bus } as any, {
        createTransientAnim: (name: string, init?: (anim: any) => void) => {
            anims.push(name);
            init?.({ setPosition: (position: any) => placed.push(position) });
        },
    } as any, worldSound as any, sound as any, localPlayer as any);
    handler.init();
    return { bus, anims, placed, played, playedGlobal, localPlayer, handler };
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
