import { afterEach, describe, expect, spyOn, test } from 'bun:test';
// Game sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { MapShroud } from '@/game/map/MapShroud';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { NotifyTick } from '@/game/trait/interface/NotifyTick';
import { NotifySpawn } from '@/game/trait/interface/NotifySpawn';
import { EventType } from '@/game/event/EventType';
import { SpySatChangeEvent } from '@/game/event/SpySatChangeEvent';
import { SoundKey } from '@/engine/sound/SoundKey';
import { ChannelType } from '@/engine/sound/ChannelType';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';
import { shroudTraitFor } from '../support/shroudSpy';

// Task spysat-activation-sounds (yr-port 1.8n-6): sub_508F60 asm:469646-469691 plays SpySatDeactivationSound /
// SpySatActivationSound (PlayVocClass 0x750920, PlayGlobal) for the local player when the house flag changes.

const alliances = { getAlliesOf: () => [], getHousesAlliedTo: () => [], areAllied: () => false, getAllies: () => [] };
const house = (name: string): any => ({ name, buildings: new Set<any>(), getOwnedObjects: () => [], defeated: false });
function spySat(owner: any): any {
    const b: any = {
        owner, rules: { spySat: true }, isSpawned: true, limboData: undefined, buildStatus: BuildStatus.Ready,
        warpedOutTrait: { isActive: () => false }, isBuilding: () => true,
    };
    owner.buildings.add(b);
    return b;
}
const spies: any[] = [];
afterEach(() => { spies.splice(0).forEach((s) => s.mockRestore()); });
function setup() {
    const a = house('A');
    const b = house('B');
    const t = shroudTraitFor(alliances, [a, b]);
    t.init();
    const order: string[] = [];
    spies.push(
        spyOn(MapShroud.prototype, 'revealAll').mockImplementation(function () { order.push('reveal'); }),
        spyOn(MapShroud.prototype, 'reset').mockImplementation(function () { order.push('reset'); }),
    );
    const origPush = t.events.push.bind(t.events);
    t.events.push = (...e: any[]) => { order.push('event'); return origPush(...e); };
    const tick = () => t.trait[NotifyTick.onTick](t.gameState);
    return { a, b, t, order, events: t.events as any[], tick, spawn: (sat: any) => t.trait[NotifySpawn.onSpawn](sat, t.gameState) };
}
function sound(me: any) {
    const plays: Array<[any, any]> = [];
    const game: any = { rules: { colors: new Map() } };
    const handler: any = new SoundHandler(game, { playEffect: () => undefined } as any, { play: () => undefined, silence: () => undefined } as any,
        { play: (k: any, c: any) => plays.push([k, c]) } as any, undefined, { addSystemMessage: () => undefined } as any, { get: (k: string) => k } as any, me);
    return { handler, plays };
}

describe('SpySatChange event from the trait', () => {
    test('1.8n-6 AC-1 the flag turning on dispatches one active event for the house', () => {
        const s = setup();
        s.spawn(spySat(s.a));
        s.tick();
        expect(s.events.length).toBe(1);
        expect(s.events[0].type).toBe(EventType.SpySatChange);
        expect(s.events[0].target).toBe(s.a);
        expect(s.events[0].active).toBe(true);
    });
    test('1.8n-6 AC-2 the flag turning off dispatches one inactive event', () => {
        const s = setup();
        const sat = spySat(s.a);
        s.spawn(sat);
        sat.buildStatus = BuildStatus.BuildDown;
        s.tick();
        expect(s.events.map((e) => [e.target, e.active])).toEqual([[s.a, true], [s.a, false]]);
        // The off event follows the shroud reset (SPEC-DIS-23).
        expect(s.order.slice(-2)).toEqual(['reset', 'event']);
    });
    test('1.8n-6 AC-3 a flag unchanged across two ticks dispatches no event', () => {
        const s = setup();
        s.spawn(spySat(s.a));
        s.events.length = 0;
        s.tick();
        s.tick();
        expect(s.events).toEqual([]);
    });
    test('1.8n-6 AC-4 the reveal precedes the activation event', () => {
        const s = setup();
        s.spawn(spySat(s.a));
        expect(s.order).toEqual(['reveal', 'event']);
    });
});

describe('SpySatChange sound', () => {
    const player: any = { name: 'me' };
    const other: any = { name: 'other' };
    test('1.8n-6 AC-5 activation for the own player plays SpySatActivationSound once', () => {
        const { handler, plays } = sound(player);
        handler.handleGameEvent(new SpySatChangeEvent(player, true));
        expect(plays).toEqual([[SoundKey.SpySatActivationSound, ChannelType.Effect]]);
    });
    test('1.8n-6 AC-6 deactivation for the own player plays SpySatDeactivationSound once', () => {
        const { handler, plays } = sound(player);
        handler.handleGameEvent(new SpySatChangeEvent(player, false));
        expect(plays).toEqual([[SoundKey.SpySatDeactivationSound, ChannelType.Effect]]);
    });
    test('1.8n-6 AC-7 an event for another house plays nothing (guard)', () => {
        const { handler, plays } = sound(player);
        handler.handleGameEvent(new SpySatChangeEvent(other, true));
        handler.handleGameEvent(new SpySatChangeEvent(other, false));
        expect(plays).toEqual([]);
    });
});
