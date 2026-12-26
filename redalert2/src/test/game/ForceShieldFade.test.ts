import '@/game/GameFactory';
import { expect, test } from 'bun:test';
import { Coords } from '@/game/Coords';
import { EventType } from '@/game/event/EventType';
import { encode, restore } from '@/game/snapshot';
import { NotifyTick } from '@/game/trait/interface/NotifyTick';
import { RadarTrait } from '@/game/trait/RadarTrait';
import { SuperWeaponsTrait } from '@/game/trait/SuperWeaponsTrait';
import { SuperWeaponType as SW } from '@/game/type/SuperWeaponType';

const tile = { rx: 6, ry: 7, z: 0 };
function launch(duration = 500, lead = 75, target = tile) {
    const rules = { type: SW.ForceShield, specialSound: 'CustomFade' };
    const radar = new RadarTrait();
    const owner = { name: 'caster' };
    const hits: number[] = [];
    const building = {
        owner, isBuilding: () => true, isSpawned: true, isDestroyed: false,
        position: { worldPosition: Coords.tile3dToWorld(6.5, 7.5, 0) },
        invulnerableTrait: { setActiveFor: () => hits.push(game.currentTick) },
    };
    const fades: any[] = [];
    const values: Record<string, number> = { ForceShieldDuration: duration, ForceShieldPlayFadeSoundTime: lead };
    const game = {
        currentTick: 77, getCombatants: () => [], traits: { filter: () => [radar] },
        rules: { ini: { getSection: () => ({ getNumber: (k: string, d: number) => values[k] ?? d }) } },
        getWorld: () => ({ getAllObjects: () => [building] }),
        events: { dispatch(event: any) {
            if (event.type === EventType.ForceShieldFade) fades.push([game.currentTick, event.superWeaponRules, event.atTile, event.owner]);
        } },
    };
    const state: any = {
        rules: { shield: rules }, currentTick: 77, gameOpts: {}, effects: new SuperWeaponsTrait(),
        getHash() { return this.effects.getHash(); },
    };
    state.effects.activateEffect(rules, owner, game, target);
    function advance(to: number) {
        while (state.currentTick <= to) {
            game.currentTick = state.currentTick++;
            state.effects[NotifyTick.onTick](game);
        }
    }
    advance(77);
    return { advance, state, building, hits, fades, radar, expected: [77 + Math.max(1, duration - lead), rules, target, owner] };
}

for (const [duration, lead] of [[500, 75], [12, 4], [7, 7]]) {
    test(`SPEC-SND-4 AC-1 one fade after ${duration} - ${lead} ticks`, () => {
        const s = launch(duration, lead, duration === lead ? { rx: 0, ry: 0, z: 0 } : tile);
        s.advance(600);
        expect(s.fades).toEqual([s.expected]);
    });
}

test('AC-2 negative delay stays silent while zero fires next tick', () => {
    const negative = launch(3, 4), zero = launch(4, 4);
    negative.advance(90);
    zero.advance(90);
    expect(negative.fades).toEqual([]);
    expect(zero.fades).toEqual([zero.expected]);
});

test('AC-3 the last shielded building dies before the fade', () => {
    const s = launch();
    expect(s.hits).toEqual([77]);
    s.building.isDestroyed = true;
    s.advance(502);
    expect(s.fades).toEqual([s.expected]);
});

test('AC-4 a snapshot preserves the pending fade and its tick', () => {
    const source = launch(), loaded = launch(499);
    source.advance(230);
    restore(loaded.state, JSON.parse(JSON.stringify(encode(source.state))));
    loaded.advance(510);
    expect(loaded.fades).toEqual([source.expected]);
    expect(loaded.fades[0][1]).toBe(loaded.state.rules.shield);
    expect(source.state.effects.getHash()).not.toBe(launch(499).state.effects.getHash());
});

test('AC-5 a pending fade leaves both AI exclusions and radar clear', () => {
    const { state, radar, advance } = launch();
    expect(state.effects.hasActiveEffect(SW.ForceShield)).toBe(true);
    expect(state.effects.hasActiveEffect(SW.LightningStorm)).toBe(false);
    expect(state.effects.hasActiveEffect(SW.PsychicDominator)).toBe(false);
    expect(radar.debugGetState().activeLightningStrikes).toEqual([]);
    advance(502);
    expect(state.effects.hasActiveEffect(SW.ForceShield)).toBe(false);
    expect(radar.debugGetState().activeLightningStrikes).toEqual([]);
});
