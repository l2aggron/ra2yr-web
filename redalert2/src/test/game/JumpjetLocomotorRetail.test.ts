import { describe, expect, test } from 'bun:test';
// HarvesterTrait first gives the app's own entry point load order, same trick
// as the other trait suites that sit in the task-module import cycle.
import '@/game/gameobject/trait/HarvesterTrait';
import { JumpjetLocomotor } from '@/game/gameobject/locomotor/JumpjetLocomotor';
import { MagnetizedTrait } from '@/game/gameobject/trait/MagnetizedTrait';
import { FacingUtil } from '@/game/gameobject/unit/FacingUtil';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { Coords } from '@/game/Coords';
import { GameMath } from '@/game/math/GameMath';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';

// Task yr-jumpjet-locomotor-retail. Retail JumpjetLocomotionClass copies nine
// fields from the type once (LinkToObject 0x54AD30), falls by a constant Crash
// unless a locomotor hold dropped it (0x54CA90, asm 586660-586697), accelerates
// by Accel per frame (0x54D0F0, asm 587356-587373) and wobbles by
// sin(phase) x Deviation while hovering or cruising (asm 587410-587443).

const TILE = Coords.LEPTONS_PER_TILE;
const START = new Vector2(10 * TILE + 128, 10 * TILE + 128);
// Far enough along +x that the jet never gets near it in these runs.
const FAR = new Vector2(START.x + 100 * TILE, START.y);
// Facing for a +x map move: fromMapCoords and toMapCoords agree exactly here,
// so the locomotor flies straight with no turn circle.
const EAST = FacingUtil.fromMapCoords(new Vector2(1, 0));

function jumpjetRules(overrides: Record<string, unknown> = {}): any {
    return {
        balloonHover: false,
        hoverAttack: false,
        jumpjetTurnRate: 4,
        jumpjetSpeed: 30,
        jumpjetClimb: 5,
        jumpjetCrash: 25,
        jumpjetHeight: 500,
        jumpjetAccel: 10,
        jumpjetWobbles: 0.01,
        jumpjetDeviation: 1,
        jumpjetNoWobbles: true,
        ...overrides,
    };
}

/** A jumpjet over open, landable ground, plus a game whose map has nothing on it. */
function scene(rules: any, height: number, opts: { landable?: boolean } = {}) {
    const world = new Vector3(START.x, height, START.y);
    const tileAt = (x: number, y: number) => ({ rx: Math.floor(x / TILE), ry: Math.floor(y / TILE), z: 0, onBridgeLandType: false });
    const gameObject: any = {
        zone: ZoneType.Air,
        onBridge: false,
        direction: EAST,
        tileElevation: 0,
        isDestroyed: false,
        stance: StanceType.None,
        art: { height: 0 },
        rules,
        get tile() { return tileAt(world.x, world.z); },
        position: {
            worldPosition: world,
            getMapPosition: () => new Vector2(world.x, world.z),
            moveByLeptons3: (v: Vector3) => { world.add(v); },
        },
        unitOrderTrait: { getCurrentTask: () => undefined },
        moveTrait: { velocity: new Vector3(), handleElevationChange: () => undefined, jumpjetWobblePhase: 0 },
        isVehicle: () => true,
        isBuilding: () => false,
        isInfantry: () => false,
        isOverlay: () => false,
    };
    const game: any = {
        map: {
            tileOccupation: { getBridgeOnTile: () => undefined, getGroundObjectsOnTile: () => [] },
            getGroundObjectsOnTile: () => [],
            getTileZone: () => (opts.landable ? ZoneType.Ground : ZoneType.Water),
            terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
            tiles: { getByMapCoords: tileAt },
            isWithinBounds: () => true,
            clampWithinBounds: (t: any) => t,
        },
        crateGeneratorTrait: { pickupCrate: () => undefined },
        events: { dispatch: () => undefined },
    };
    const locomotor = new JumpjetLocomotor(game);
    locomotor.onNewWaypoint(gameObject, undefined, undefined);
    /** One cruise tick: the locomotor computes the step, the caller (MoveTask) applies it. */
    const cruise = () => {
        const before = new Vector2(world.x, world.z);
        const result = locomotor.tick(gameObject, undefined, FAR, false);
        world.add(result.distance);
        return new Vector2(world.x, world.z).sub(before).length();
    };
    const hover = () => JumpjetLocomotor.tickStationary(gameObject, game);
    return { gameObject, game, world, cruise, hover };
}

describe('JumpjetLocomotor reads its nine fields once (LinkToObject 0x54AD30, AC-11)', () => {
    test('params copies the nine rules in retail order', () => {
        const rules = jumpjetRules({ jumpjetHeight: 600, jumpjetNoWobbles: false, jumpjetWobbles: 0.5, jumpjetDeviation: 7 });
        expect(JumpjetLocomotor.params(rules)).toEqual({
            turnRate: 4, speed: 30, climb: 5, crash: 25, height: 600,
            accel: 10, wobbles: 0.5, deviation: 7, noWobbles: false,
        });
    });

    test('AC-11 a rules change after the first tick does not move the speed cap', () => {
        const rules = jumpjetRules();
        const s = scene(rules, 500);
        s.cruise();
        rules.jumpjetSpeed = 60;
        const steps = Array.from({ length: 12 }, () => s.cruise());
        expect(Math.max(...steps)).toBeCloseTo(30, 9);
    });
});

describe('the crash without a locomotor hold falls by a constant Crash (asm 586679-586697)', () => {
    test('AC-2 twenty ticks, every step is exactly -jumpjetCrash', () => {
        const gameObject: any = { direction: 90, rules: jumpjetRules({ jumpjetCrash: 25 }) };
        const steps = Array.from({ length: 20 }, () => JumpjetLocomotor.tickCrash(gameObject, undefined, undefined).y);
        expect(new Set(steps)).toEqual(new Set([-25]));
    });

    test('AC-3 a Magnetron drop still falls faster by 1 lepton every tick from jumpjetCrash', () => {
        // MagnetizedTrait.fall is the held-victim branch of 0x54CA90: Crash += 1.0 (flt_7E2AC8).
        const trait: any = new MagnetizedTrait();
        const victim: any = { rules: { jumpjetCrash: 5 }, position: { tileElevation: Coords.worldToTileHeight(2000) } };
        const heights = [Coords.tileHeightToWorld(victim.position.tileElevation)];
        for (let n = 0; n < 6; n++) {
            trait.fall(victim);
            heights.push(Coords.tileHeightToWorld(victim.position.tileElevation));
        }
        const steps = heights.slice(1).map((h, i) => heights[i] - h);
        [5, 6, 7, 8, 9, 10].forEach((expected, i) => expect(steps[i]).toBeCloseTo(expected, 6));
    });
});

describe('cruise acceleration is Accel per tick up to Speed (0x54D0F0)', () => {
    test('AC-4 accel 10, speed 30: the horizontal steps are 0, 10, 20, 30', () => {
        const s = scene(jumpjetRules({ jumpjetAccel: 10, jumpjetSpeed: 30 }), 500);
        const steps = Array.from({ length: 4 }, () => s.cruise());
        [0, 10, 20, 30].forEach((expected, i) => expect(steps[i]).toBeCloseTo(expected, 9));
    });

    test('AC-5 ten more ticks stay at the speed cap', () => {
        const s = scene(jumpjetRules({ jumpjetAccel: 10, jumpjetSpeed: 30 }), 500);
        for (let n = 0; n < 4; n++) s.cruise();
        const steps = Array.from({ length: 10 }, () => s.cruise());
        steps.forEach((step) => expect(step).toBeCloseTo(30, 9));
    });
});

describe('the cruise height has a floor of two cell levels (LinkToObject 0x54AD30, AC-6)', () => {
    test('AC-6 JumpjetHeight 100 cruises at Coords.tileHeightToWorld(2)', () => {
        const rules = jumpjetRules({ jumpjetHeight: 100, jumpjetClimb: 20 });
        expect(JumpjetLocomotor.params(rules).height).toBe(Coords.tileHeightToWorld(2));
        const s = scene(rules, 500);
        for (let n = 0; n < 60; n++) s.cruise();
        expect(s.world.y).toBeCloseTo(Coords.tileHeightToWorld(2), 9);
    });

    test('AC-6 the hover height has the same floor', () => {
        const s = scene(jumpjetRules({ jumpjetHeight: 100, jumpjetClimb: 20 }), 500);
        for (let n = 0; n < 60; n++) s.hover();
        expect(s.world.y).toBeCloseTo(Coords.tileHeightToWorld(2), 9);
    });
});

describe('the wobble (asm 587410-587443)', () => {
    // A climb rate larger than any wobble step, so the jet sits on its target every tick.
    const wobbly = () => jumpjetRules({ jumpjetNoWobbles: false, jumpjetWobbles: 1.5, jumpjetDeviation: 40, jumpjetClimb: 1000 });
    const step = (2 * Math.PI) / (15 / 1.5);
    // Math::RoundToInt 0x7C5F00 truncates (hypothesis-fpu-chop-mode); for an
    // integer base above Deviation that is base + floor(sin x Deviation).
    const offset = (phase: number) => Math.floor(GameMath.sin(phase) * 40);

    test('AC-8 the phase grows by 2pi x Wobbles / 15 per cruise tick', () => {
        const s = scene(wobbly(), 500);
        const phases = Array.from({ length: 5 }, () => { s.cruise(); return s.gameObject.moveTrait.jumpjetWobblePhase; });
        phases.forEach((phase, i) => expect(phase).toBeCloseTo((i + 1) * step, 12));
    });

    test('AC-7 cruising, the height is the base plus the wobble of the new phase', () => {
        const s = scene(wobbly(), 500);
        const heights = Array.from({ length: 12 }, () => { s.cruise(); return s.world.y; });
        heights.forEach((h, i) => expect(h).toBe(500 + offset((i + 1) * step)));
        // The wobble is really there: the jet does not hold one height.
        expect(new Set(heights).size).toBeGreaterThan(4);
    });

    test('AC-7 / AC-8 hovering over ground it cannot land on wobbles the same way', () => {
        const s = scene(wobbly(), 500);
        const samples = Array.from({ length: 12 }, () => { s.hover(); return [s.world.y, s.gameObject.moveTrait.jumpjetWobblePhase]; });
        samples.forEach(([h, phase], i) => {
            expect(phase).toBeCloseTo((i + 1) * step, 12);
            expect(h).toBe(500 + offset((i + 1) * step));
        });
    });

    test('AC-9 JumpjetNoWobbles=yes holds the cruise height for 100 ticks', () => {
        const s = scene(jumpjetRules({ jumpjetNoWobbles: true, jumpjetWobbles: 1.5, jumpjetDeviation: 40, jumpjetClimb: 1000 }), 500);
        const heights = Array.from({ length: 100 }, () => { s.cruise(); return s.world.y; });
        expect(new Set(heights)).toEqual(new Set([500]));
        expect(s.gameObject.moveTrait.jumpjetWobblePhase).toBe(0);
    });

    test('AC-8 Wobbles=0 never moves the phase', () => {
        const s = scene(jumpjetRules({ jumpjetNoWobbles: false, jumpjetWobbles: 0, jumpjetDeviation: 40 }), 500);
        for (let n = 0; n < 5; n++) s.cruise();
        expect(s.gameObject.moveTrait.jumpjetWobblePhase).toBe(0);
        expect(s.world.y).toBe(500);
    });

    test('AC-10 ascending resets the phase to 0', () => {
        const s = scene(wobbly(), 0);
        s.gameObject.moveTrait.jumpjetWobblePhase = 5;
        s.cruise();
        expect(s.world.y).toBeGreaterThan(0);
        expect(s.gameObject.moveTrait.jumpjetWobblePhase).toBe(0);
    });

    test('AC-10 landing resets the phase to 0', () => {
        const s = scene(wobbly(), 500, { landable: true });
        s.gameObject.moveTrait.jumpjetWobblePhase = 5;
        s.hover();
        expect(s.world.y).toBe(0);
        expect(s.gameObject.moveTrait.jumpjetWobblePhase).toBe(0);
    });
});
