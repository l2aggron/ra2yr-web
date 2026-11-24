import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import * as THREE from 'three';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { LandType } from '@/game/type/LandType';
import { LocomotorType } from '@/game/type/LocomotorType';

// The plugin reaches TrailerSmokeFx -> shader-particle-engine, whose UMD bundle
// resolves a bare `THREE` global at module-evaluation time (the app publishes it
// in setupThreeGlobal). bun test has neither a DOM nor that global, so both go
// in place before the dynamic import (same shim as ParasiteSparkFx.test.ts).
(globalThis as any).window ??= globalThis;
(globalThis as any).THREE ??= THREE;
const { ShipWakeTrailPlugin, wakeCadence, wakeTicksBetween, SHIP_WAKE_INTERVAL_TICKS } = await import('@/engine/renderable/entity/plugin/ShipWakeTrailPlugin');

// Task yr-naval-ship-locomotor (5.3c), AC-3, AC-4, AC-5; spec locomotors
// SPEC-LOCO-27.
//
// Retail ShipLocomotionClass::Process 0x69FC10 (decompile c:557590-557605)
// spawns one [AudioVisual] Wake anim (Rules+0x94) while the locomotor
// Is_Moving, on every game frame with CurrentFrame % 8 == 0, unless the type
// has Underwater=yes (TechnoTypeClass+0xD69) or the unit is on a bridge, and
// only over a Water cell. Drive's copy (c:148324) runs every 10 frames and has
// no Underwater test; Hover keeps its own trailer emitter at the art
// SpawnDelay. Ini excerpts are verbatim from
// kflow/sources/gamemd-decompile/cache/rulesmd.ini (the lines this test reads).

// rulesmd.ini:7073 [DEST], lines 7089, 7112, 7113
const DEST = `[DEST]
Naval=yes ;GS
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C}
SpeedType=Float
`;

// rulesmd.ini:7998 [SUB], lines 8008, 8011, 8034, 8035
const SUB = `[SUB]
Naval=yes
Underwater=yes
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C};{4A582741-9839-11d1-B709-00A024DDAFD1}
SpeedType=Float
`;

// rulesmd.ini:7010 [LCRF], line 7054 (the Amphibious Transport): only the locomotor matters here.
const HOVER = `[LCRF]
Locomotor={4A582742-9839-11d1-B709-00A024DDAFD1}
`;

const ART_SPAWN_DELAY = 3;

const technoRules = (ini: string, name: string): TechnoRules =>
    new TechnoRules(ObjectType.Vehicle, new IniFile(ini).getSection(name) as any, 0, {} as any);

interface Scene {
    plugin: any;
    /** One entry per Wake anim the plugin asked the renderable manager for. */
    anims: { name: string; tick: number }[];
    /** Every continuous effect (TrailerSmokeFx) the plugin added. */
    effects: any[];
    setTick(tick: number): void;
    unit: any;
}

function scene(rules: TechnoRules, { onBridge = false, submerged = false } = {}): Scene {
    let tick = 0;
    const unit: any = {
        rules,
        art: { spawnDelay: ART_SPAWN_DELAY },
        position: { worldPosition: new THREE.Vector3(240, 0, 240) },
        tile: { z: 0, landType: LandType.Water },
        zone: ZoneType.Water,
        onBridge,
        moveTrait: { isMoving: () => true },
        submergibleTrait: rules.underwater ? { isSubmerged: () => submerged } : undefined,
    };
    const generalRules = {
        general: { hover: { height: 10 } },
        audioVisual: { wake: 'WAKE1' },
    };
    const art = { getAnimation: (name: string) => ({ name, paletteType: 'anim' }) };
    const theater = { getPalette: () => ({}) };
    const imageFinder = { findByObjectArt: () => ({ numImages: 1, width: 1, height: 1 }) };
    const anims: Scene['anims'] = [];
    const effects: any[] = [];
    const renderableManager = {
        createTransientAnim: (name: string, callback?: (anim: any) => void) => {
            anims.push({ name, tick });
            callback?.({ setPosition: () => {} });
            return {};
        },
        addEffect: (effect: any) => effects.push(effect),
    };
    const plugin = new (ShipWakeTrailPlugin as any)(unit, generalRules, art, theater, imageFinder, { value: 1 }, () => tick);
    plugin.onCreate(renderableManager);
    return { plugin, anims, effects, setTick: (t: number) => { tick = t; }, unit };
}

/**
 * Drive `ticks` consecutive game ticks starting at `start`, calling update
 * `framesPerTick` times per tick. `game.currentTick` is one past the last
 * completed tick, so the first update (at `start`) completes nothing and the
 * last one (at `start + ticks`) closes tick `start + ticks - 1`.
 */
function run(s: Scene, start: number, ticks: number, framesPerTick = 1): void {
    let frame = 0;
    for (let t = start; t <= start + ticks; t++) {
        s.setTick(t);
        for (let f = 0; f < framesPerTick; f++) {
            s.plugin.update(frame++ * 16);
        }
    }
}

/** Anything that draws a wake: a discrete Wake anim or a trailer emitter. */
const wakeSources = (s: Scene) => s.anims.length + s.effects.length;

describe('Ship wake gate (SPEC-LOCO-27)', () => {
    test('the stock types carry the flags the gate reads', () => {
        const dest = technoRules(DEST, 'DEST');
        const sub = technoRules(SUB, 'SUB');
        expect(dest.locomotor).toBe(LocomotorType.Ship);
        expect(sub.locomotor).toBe(LocomotorType.Ship);
        expect(dest.underwater).toBe(false);
        expect(sub.underwater).toBe(true);
    });

    test('AC-3: a surfaced Underwater=yes Ship (SUB) moving on water for 80 ticks spawns no wake', () => {
        const s = scene(technoRules(SUB, 'SUB'), { submerged: false });
        run(s, 0, 80);
        expect(wakeSources(s)).toBe(0);
    });

    test('AC-4: an Underwater=no Ship (DEST) moving on water spawns exactly 10 Wake anims in 80 consecutive ticks', () => {
        const s = scene(technoRules(DEST, 'DEST'));
        run(s, 0, 80);
        expect(s.anims.length).toBe(10);
        expect(s.anims.every((a) => a.name === 'WAKE1')).toBe(true);
        expect(s.effects.length).toBe(0);
    });

    test('AC-4: the count is per game tick, not per render frame, and holds at any phase', () => {
        // Two render frames per tick, starting at a tick that is not a multiple of 8.
        const doubled = scene(technoRules(DEST, 'DEST'));
        run(doubled, 1003, 80, 2);
        expect(doubled.anims.length).toBe(10);
        // The anims land on ticks t with t % 8 == 0 (seen one tick later, when t completes).
        expect(doubled.anims.every((a) => (a.tick - 1) % 8 === 0)).toBe(true);
    });

    test('AC-4: no wake while the Ship is on a bridge', () => {
        const s = scene(technoRules(DEST, 'DEST'), { onBridge: true });
        run(s, 0, 80);
        expect(wakeSources(s)).toBe(0);
    });

    test('AC-5: a Hover unit keeps the trailer emitter at the art SpawnDelay', () => {
        const s = scene(technoRules(HOVER, 'LCRF'));
        run(s, 0, 80);
        expect(s.anims.length).toBe(0);
        expect(s.effects.length).toBe(1);
        expect((s.effects[0] as any).spawnDelayFrames).toBe(ART_SPAWN_DELAY);
    });
});

describe('wakeCadence / wakeTicksBetween (the pure gate)', () => {
    const moving = { moving: true, submerged: false, inWater: true, onBridge: false, underwater: false };

    test('Ship: 8-tick cadence, none for Underwater=yes or on a bridge', () => {
        expect(wakeCadence({ ...moving, locomotor: LocomotorType.Ship }, 3)).toEqual({ kind: 'ticks', interval: 8 });
        expect(wakeCadence({ ...moving, locomotor: LocomotorType.Ship, underwater: true }, 3)).toEqual({ kind: 'none' });
        expect(wakeCadence({ ...moving, locomotor: LocomotorType.Ship, onBridge: true }, 3)).toEqual({ kind: 'none' });
    });

    test('Hover: trailer at the art SpawnDelay; nobody wakes standing still, submerged or off water', () => {
        expect(wakeCadence({ ...moving, locomotor: LocomotorType.Hover }, 3)).toEqual({ kind: 'trailer', spawnDelay: 3 });
        for (const locomotor of [LocomotorType.Ship, LocomotorType.Hover]) {
            expect(wakeCadence({ ...moving, locomotor, moving: false }, 3)).toEqual({ kind: 'none' });
            expect(wakeCadence({ ...moving, locomotor, submerged: true }, 3)).toEqual({ kind: 'none' });
            expect(wakeCadence({ ...moving, locomotor, inWater: false }, 3)).toEqual({ kind: 'none' });
        }
    });

    test('wakeTicksBetween counts the multiples of the interval in [from, to)', () => {
        expect(SHIP_WAKE_INTERVAL_TICKS).toBe(8);
        expect(wakeTicksBetween(0, 80, 8)).toBe(10);
        expect(wakeTicksBetween(1, 80, 8)).toBe(9);
        expect(wakeTicksBetween(1003, 1083, 8)).toBe(10);
        expect(wakeTicksBetween(8, 9, 8)).toBe(1);
        expect(wakeTicksBetween(9, 16, 8)).toBe(0);
        expect(wakeTicksBetween(5, 5, 8)).toBe(0);
    });
});
