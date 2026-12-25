// Task gate-open-close (yr-port 3.5b), SPEC-GATE-8. Retail Mission_Open
// 0x44E440 starts the sound at the gate's coordinate when the door starts to
// move: Rules+0x408 (GateDown) on opening (asm 136561), Rules+0x404 (GateUp)
// on closing (asm 136622). The simulation dispatches a GateDoorEvent that
// names the sound; the SoundHandler plays it.
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';
import { GateDoorEvent } from '@/game/event/GateDoorEvent';

function setup() {
    const played: { name: string; at: any; owner: any }[] = [];
    const worldSound = {
        playEffect: (name: string, at: any, owner: any) => {
            played.push({ name, at, owner });
            return { isPlaying: () => true, stop: () => {} };
        },
    };
    const handler: any = new SoundHandler({} as any, worldSound as any, {} as any, {} as any,
        undefined as any, undefined as any, undefined as any, undefined as any);
    const gate: any = { name: 'GAGATE_A', owner: { name: 'Americans' }, position: { worldPosition: { x: 1, y: 2, z: 3 } } };
    return { handler, played, gate };
}

describe('gate door sound', () => {
    test('3.5b AC-21: a GateDoorEvent plays the named sound at the gate, for its owner', () => {
        const t = setup();
        t.handler.handleGameEvent(new GateDoorEvent(t.gate, 'GateLower', true));
        t.handler.handleGameEvent(new GateDoorEvent(t.gate, 'GateRise', false));
        expect(t.played.map((p) => p.name)).toEqual(['GateLower', 'GateRise']);
        expect(t.played.every((p) => p.at === t.gate && p.owner === t.gate.owner)).toBe(true);
    });

    test('3.5b AC-21: an event with no sound name plays nothing', () => {
        const t = setup();
        t.handler.handleGameEvent(new GateDoorEvent(t.gate, undefined, true));
        expect(t.played).toEqual([]);
    });
});
