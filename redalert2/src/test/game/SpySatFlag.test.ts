import { afterEach, describe, expect, spyOn, test } from 'bun:test';
import { MapShroud } from '@/game/map/MapShroud';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { NotifyTick } from '@/game/trait/interface/NotifyTick';
import { NotifySpawn } from '@/game/trait/interface/NotifySpawn';
import { NotifyUnspawn } from '@/game/trait/interface/NotifyUnspawn';
import { NotifyOwnerChange } from '@/game/trait/interface/NotifyOwnerChange';
import { GapGeneratorTrait } from '@/game/gameobject/trait/GapGeneratorTrait';
import { shroudTraitFor } from '../support/shroudSpy';

// Task spysat-powered-flag (yr-port 1.8n-5): the house flag +0x577A as retail sub_508F60 0x508F60 sets it. The first
// on-map, non-limbo, non-selling SpySat building decides; its warped-out byte (vtbl+0x1D4 = [ecx+270h]) clears it;
// power is never read.

const alliances = { getAlliesOf: () => [], getHousesAlliedTo: () => [], areAllied: () => false, getAllies: () => [] };
const house = (name: string): any => ({ name, buildings: new Set<any>(), getOwnedObjects: () => [], defeated: false });
function spySat(owner: any, extra: any = {}): any {
    const b: any = {
        owner, rules: { spySat: true }, isSpawned: true, limboData: undefined, buildStatus: BuildStatus.Ready,
        warpedOutTrait: { isActive: () => false }, isBuilding: () => true, ...extra,
    };
    owner.buildings.add(b);
    return b;
}
function setup() {
    const a = house('A');
    const b = house('B');
    const t = shroudTraitFor(alliances, [a, b]);
    t.init();
    const reveals: any[] = [];
    const resets: any[] = [];
    const revealSpy = spyOn(MapShroud.prototype, 'revealAll').mockImplementation(function (this: any) { reveals.push(this); });
    const resetSpy = spyOn(MapShroud.prototype, 'reset').mockImplementation(function (this: any) { resets.push(this); });
    spies.push(revealSpy, resetSpy);
    const tick = () => t.trait[NotifyTick.onTick](t.gameState);
    return { a, b, t, trait: t.trait, reveals, resets, tick, shroudOf: (p: any) => t.trait.getPlayerShroud(p) };
}
const spies: any[] = [];
afterEach(() => { spies.splice(0).forEach((s) => s.mockRestore()); });

describe('the SpySat flag', () => {
    test('1.8n-5 AC-1 a spawned SpySat building turns the flag on', () => {
        const s = setup();
        const sat = spySat(s.a);
        s.trait[NotifySpawn.onSpawn](sat, s.t.gameState);
        expect(s.trait.isSpySatActive(s.a)).toBe(true);
        expect(s.trait.isSpySatActive(s.b)).toBe(false);
    });
    test('1.8n-5 AC-2 the flag turning on reveals the house shroud once', () => {
        const s = setup();
        const sat = spySat(s.a);
        s.trait[NotifySpawn.onSpawn](sat, s.t.gameState);
        s.tick();
        s.tick();
        expect(s.reveals).toEqual([s.shroudOf(s.a)]);
    });
    test('1.8n-5 AC-3 the flag stays on with the building unpowered (guard)', () => {
        const s = setup();
        const sat = spySat(s.a, { poweredTrait: { isPoweredOn: () => false } });
        s.trait[NotifySpawn.onSpawn](sat, s.t.gameState);
        s.tick();
        expect(s.trait.isSpySatActive(s.a)).toBe(true);
    });
    test('1.8n-5 AC-4 a selling building turns the flag off on the next tick', () => {
        const s = setup();
        const sat = spySat(s.a);
        s.trait[NotifySpawn.onSpawn](sat, s.t.gameState);
        sat.buildStatus = BuildStatus.BuildDown;
        s.tick();
        expect(s.trait.isSpySatActive(s.a)).toBe(false);
    });
    test('1.8n-5 AC-5 the flag turning off resets the house shroud once', () => {
        const s = setup();
        const sat = spySat(s.a);
        s.trait[NotifySpawn.onSpawn](sat, s.t.gameState);
        sat.buildStatus = BuildStatus.BuildDown;
        s.tick();
        s.tick();
        expect(s.resets).toEqual([s.shroudOf(s.a)]);
    });
    test('1.8n-5 AC-6 a warped-out first SpySat building clears the flag although a second one stands', () => {
        const s = setup();
        const first = spySat(s.a, { warpedOutTrait: { isActive: () => true } });
        spySat(s.a);
        s.trait[NotifySpawn.onSpawn](first, s.t.gameState);
        s.tick();
        expect(s.trait.isSpySatActive(s.a)).toBe(false);
    });
    test('1.8n-5 AC-7 a limbo SpySat building does not set the flag', () => {
        const s = setup();
        const sat = spySat(s.a, { limboData: {} });
        s.trait[NotifySpawn.onSpawn](sat, s.t.gameState);
        s.tick();
        expect(s.trait.isSpySatActive(s.a)).toBe(false);
    });
    test('1.8n-5 AC-8 the old owner loses the flag when the only SpySat changes owner', () => {
        const s = setup();
        const sat = spySat(s.a);
        s.trait[NotifySpawn.onSpawn](sat, s.t.gameState);
        s.a.buildings.delete(sat);
        sat.owner = s.b;
        s.b.buildings.add(sat);
        s.trait[NotifyOwnerChange.onChange](sat, s.a, s.t.gameState);
        expect(s.trait.isSpySatActive(s.a)).toBe(false);
    });
    test('1.8n-5 AC-9 the new owner gains the flag when a SpySat changes owner', () => {
        const s = setup();
        const sat = spySat(s.a);
        s.trait[NotifySpawn.onSpawn](sat, s.t.gameState);
        s.a.buildings.delete(sat);
        sat.owner = s.b;
        s.b.buildings.add(sat);
        s.trait[NotifyOwnerChange.onChange](sat, s.a, s.t.gameState);
        expect(s.trait.isSpySatActive(s.b)).toBe(true);
    });
    test('1.8n-5 unspawn of the only SpySat clears the flag', () => {
        const s = setup();
        const sat = spySat(s.a);
        s.trait[NotifySpawn.onSpawn](sat, s.t.gameState);
        sat.isSpawned = false;
        s.trait[NotifyUnspawn.onUnspawn](sat, s.t.gameState);
        expect(s.trait.isSpySatActive(s.a)).toBe(false);
    });
});

describe('reshroudMap 0x50BD10', () => {
    test('1.8n-5 AC-10 with the flag on the shroud is not reset', () => {
        const s = setup();
        s.trait[NotifySpawn.onSpawn](spySat(s.a), s.t.gameState);
        s.trait.reshroudMap(s.a, s.t.gameState);
        expect(s.resets.length).toBe(0);
    });
    test('1.8n-5 AC-11 with the flag off the shroud is reset', () => {
        const s = setup();
        s.trait.reshroudMap(s.a, s.t.gameState);
        expect(s.resets).toEqual([s.shroudOf(s.a)]);
    });
});

describe('gap generator reveal', () => {
    test('1.8n-5 AC-14 an unpowered gap generator does not reveal its cells for an enemy whose SpySat is selling', () => {
        const s = setup();
        const sat = spySat(s.b, { buildStatus: BuildStatus.BuildDown });
        s.trait[NotifySpawn.onSpawn](sat, s.t.gameState);
        const reveals: any[] = [];
        spies.push(spyOn(MapShroud.prototype, 'revealAround').mockImplementation(function (this: any) { reveals.push(this); }));
        const gap: any = { owner: s.a, tile: { rx: 1, ry: 1 }, poweredTrait: { isPoweredOn: () => false } };
        s.a.buildings.add(gap);
        const context: any = { getCombatants: () => [s.a, s.b], alliances, mapShroudTrait: s.trait };
        (new GapGeneratorTrait(4) as any).update(gap, context);
        expect(reveals.length).toBe(0);
    });
});
