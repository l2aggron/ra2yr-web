import { describe, expect, test } from 'bun:test';
import { BeaconFxHandler } from '@/engine/renderable/fx/handler/BeaconFxHandler';
import { EventType } from '@/game/event/EventType';

const makePlayer = (isObserver = false): any => ({ isObserver, color: {} });
const tile: any = { rx: 1, ry: 1, z: 0, onBridgeLandType: false };

function setup(viewer: any, allied: (a: any, b: any) => boolean = () => false) {
    let ping: any;
    let created = 0;
    const game: any = {
        events: { subscribe: (_t: EventType, h: any) => { ping = h; return { dispose() {} }; } },
        alliances: { areAllied: allied },
        map: { tileOccupation: { getBridgeOnTile: () => undefined } },
    };
    const manager: any = {
        createTransientAnim: (_n: string, cb: any) => {
            created++;
            cb({ setPosition() {}, setRenderOrder() {}, remapColor() {}, create3DObject() {} });
            return { endAnimationLoop() {} };
        },
    };
    const renderer: any = { onFrame: { subscribe() {} } };
    const sound: any = { playEffect() {} };
    const handler = new BeaconFxHandler(game, viewer, manager, renderer, sound);
    handler.init();
    return { ping: (p: any) => ping({ player: p, tile }), count: () => created };
}

describe('BeaconFxHandler viewer shapes', () => {
    test('AC-8 an enemy ping makes no PBEACON for a bare or boxed viewer', () => {
        for (const mk of [(p: any) => p, (p: any) => ({ value: p })]) {
            const me = makePlayer();
            const s = setup(mk(me));
            s.ping(makePlayer());
            expect(s.count()).toBe(0);
        }
    });
    test('AC-9 own and allied pings make exactly one PBEACON', () => {
        for (const mk of [(p: any) => p, (p: any) => ({ value: p })]) {
            const me = makePlayer();
            const ally = makePlayer();
            const own = setup(mk(me));
            own.ping(me);
            expect(own.count()).toBe(1);
            const al = setup(mk(me), (a, b) => a === ally && b === me);
            al.ping(ally);
            expect(al.count()).toBe(1);
        }
    });
    test('AC-10 undefined viewer draws an enemy ping without throwing', () => {
        const s = setup(undefined);
        expect(() => s.ping(makePlayer())).not.toThrow();
        expect(s.count()).toBe(1);
    });
});
