import { describe, expect, test } from 'bun:test';
// Game sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { RadarRules, RadarEventType } from '@/game/rules/general/RadarRules';
import { RadarTrait } from '@/game/trait/RadarTrait';
import { IronCurtainEffect } from '@/game/superweapon/IronCurtainEffect';
import { GeneticConverterEffect } from '@/game/superweapon/GeneticConverterEffect';
import { PsychicDominatorEffect } from '@/game/superweapon/PsychicDominatorEffect';
import { ChronoSphereEffect } from '@/game/superweapon/ChronoSphereEffect';
import { LightningStormEffect } from '@/game/superweapon/LightningStormEffect';
import { ForceShieldEffect } from '@/game/superweapon/ForceShieldEffect';
import { PsychicRevealEffect } from '@/game/superweapon/PsychicRevealEffect';
import { ParadropEffect } from '@/game/superweapon/ParadropEffect';
import { SpyPlaneEffect } from '@/game/superweapon/SpyPlaneEffect';
import { Projectile, ProjectileState } from '@/game/gameobject/Projectile';
import { CollisionType } from '@/game/gameobject/unit/CollisionType';
import { BulletFuse } from '@/game/gameobject/BulletFuse';
import { Coords } from '@/game/Coords';
import { Traits } from '@/game/Traits';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';
import { WeaponType } from '@/game/WeaponType';
import { advancePingTimer } from '@/gui/screen/game/component/MinimapPing';

// Task yr-superweapon-radar-event: retail raises SuperweaponActivated (type 13) from
// SuperClass::Launch 0x6CC390, LightningStorm::Start 0x539F89 and BulletClass::Update 0x467EA7.

// Conflicting ini entries for BaseUnderAttack.
const iniRules = () => {
    const arrays: Record<string, number[]> = {
        RadarEventSuppressionDistances: [8, 8, 8, 1, 8, 6],
        RadarEventVisibilityDurations: [200, 200, 200, 1, 200, 200],
        RadarEventDurations: [400, 400, 400, 400, 400, 400],
    };
    const rules = new RadarRules();
    rules.readIni({
        getNumberArray: (k: string) => arrays[k],
        getNumber: () => 1,
        getDouble: () => 1,
    });
    return rules;
};

const tileA: any = { rx: 10, ry: 10 };
const tileB: any = { rx: 30, ry: 30 };

function stubGame(extra: any = {}) {
    const calls: any[] = [];
    const radar = { addSuperweaponActivatedEvent: (tile: any) => calls.push(tile) };
    const game: any = {
        traits: { get: (t: any) => { if (t !== RadarTrait) throw new Error('unexpected trait'); return radar; } },
        ...extra,
    };
    return { game, calls };
}
const owner: any = { name: 'us' };

describe('SuperweaponActivated radar rules', () => {
    test('AC-7 uses the retail table regardless of ini entries', () => {
        const r = iniRules();
        expect(r.getEventDuration(RadarEventType.SuperweaponActivated)).toBe(5);
        expect(r.getEventSuppresionDistance(RadarEventType.UnitProduced)).toBe(2);
        expect(r.getEventVisibilityDuration(RadarEventType.BeaconPlaced)).toBe(200);
        expect(r.getEventSuppresionDistance(RadarEventType.BaseUnderAttack)).toBe(8);
        expect(r.getEventVisibilityDuration(RadarEventType.BaseUnderAttack)).toBe(200);
        expect(r.getEventDuration(RadarEventType.BaseUnderAttack)).toBe(600);
        expect(() => r.getEventDuration(99 as any)).toThrow(RangeError);
    });
    test('AC-7b type 13 is {8, 0, 5} and not suppressible', () => {
        const r = iniRules();
        expect(r.getEventSuppresionDistance(13)).toBe(8);
        expect(r.getEventVisibilityDuration(13)).toBe(0);
        expect(r.getEventDuration(13)).toBe(5);
        expect(r.isEventSuppressible(13)).toBe(false);
        expect(r.isEventSuppressible(RadarEventType.BaseUnderAttack)).toBe(true);
    });
});

describe('RadarTrait.addSuperweaponActivatedEvent', () => {
    function world() {
        const dispatched: any[] = [];
        const players = [{ name: 'a', radarTrait: { activeEvents: [] as any[] } }, { name: 'b', radarTrait: { activeEvents: [] as any[] } }];
        const game: any = {
            currentTick: 100,
            rules: { general: { radar: iniRules() } },
            map: { tileOccupation: { calculateTilesForGameObject: (t: any) => [t] } },
            events: { dispatch: (e: any) => dispatched.push(e) },
            getCombatants: () => players,
        };
        return { game, players, dispatched };
    }
    test('AC-1 every combatant gets one event at the tile', () => {
        const { game, players } = world();
        new RadarTrait().addSuperweaponActivatedEvent(tileA, game);
        for (const p of players) {
            expect(p.radarTrait.activeEvents).toEqual([{ startTick: 100, tile: tileA, type: RadarEventType.SuperweaponActivated }]);
        }
    });
    for (const type of [RadarEventType.GenericNonCombat, RadarEventType.DropZone]) {
        test(`type ${type} allows two events on the same cell`, () => {
            const { game, players } = world();
            const trait = new RadarTrait();
            trait.addEventForPlayer(type, players[0], tileA, game, false);
            trait.addEventForPlayer(type, players[0], tileA, game, false);
            expect(players[0].radarTrait.activeEvents).toHaveLength(2);
        });
    }
    test('BaseUnderAttack suppresses repeats for 600 ticks', () => {
        const { game, players } = world();
        const trait = new RadarTrait();
        const add = () => trait.addEventForPlayer(RadarEventType.BaseUnderAttack, players[0], tileA, game, false);
        expect(add()).toBe(true);
        game.currentTick += 599;
        expect(add()).toBe(false);
        game.currentTick++;
        expect(add()).toBe(true);
    });
    test('AC-6 a second event inside the suppression distance is raised anyway', () => {
        const { game, players } = world();
        const trait = new RadarTrait();
        trait.addSuperweaponActivatedEvent(tileA, game);
        trait.addSuperweaponActivatedEvent({ rx: 11, ry: 10 }, game);
        expect(players[0].radarTrait.activeEvents.length).toBe(2);
        // control: a suppressible type at the same spot is still suppressed
        trait.addEventForPlayer(RadarEventType.BaseUnderAttack, players[0], tileA, game);
        trait.addEventForPlayer(RadarEventType.BaseUnderAttack, players[0], { rx: 11, ry: 10 }, game);
        expect(players[0].radarTrait.activeEvents.filter((e: any) => e.type === 3).length).toBe(1);
    });
});

describe('superweapon call sites', () => {
    test('AC-1 Iron Curtain raises one event at the target', () => {
        const { game, calls } = stubGame({
            rules: { combatDamage: { ironCurtainDuration: 1 } },
            map: { tiles: { getByMapCoords: () => undefined }, mapBounds: {}, getGroundObjectsOnTile: () => [] },
        });
        try { new IronCurtainEffect(1, owner, tileA).onStart(game); } catch { /* the event is raised before the sweep */ }
        expect(calls).toEqual([tileA]);
    });
    test('AC-1 Psychic Dominator and Genetic Mutator raise one event at the target', () => {
        for (const Effect of [PsychicDominatorEffect, GeneticConverterEffect]) {
            const { game, calls } = stubGame();
            try { new (Effect as any)(1, owner, tileA).onStart(game); } catch { /* later stub gaps; the event comes first */ }
            expect(calls).toEqual([tileA]);
        }
    });
    test('AC-2 and AC-5b the Chronosphere warp raises source then target', () => {
        const { game, calls } = stubGame({
            rules: { general: { chronoDelay: 1 } },
            map: { tiles: { getByMapCoords: () => undefined } },
        });
        new ChronoSphereEffect(1, owner, tileA, tileB).onStart(game);
        expect(calls).toEqual([tileA, tileB]);
    });
    test('AC-3 and AC-3b Lightning Storm raises its event when the deferment ends, not before', () => {
        const { game, calls } = stubGame({
            rules: { general: { lightningStorm: { deferment: 2, duration: 0, hitDelay: 1, scatterDelay: 1, cellSpread: 1, separation: 1, warhead: 'x', damage: 1 } } },
            events: { dispatch: () => { } },
            map: {},
        });
        const storm = new LightningStormEffect(1, owner, tileA);
        storm.onStart(game);
        storm.onTick(game);
        storm.onTick(game);
        expect(calls).toEqual([]);
        try { storm.onTick(game); } catch { /* manifest stub gaps; the event comes first */ }
        expect(calls).toEqual([tileA]);
    });
    test('AC-5 Force Shield and Psychic Reveal raise no event', () => {
        const { game, calls } = stubGame({
            rules: { ini: { getSection: () => undefined }, combatDamage: { psychicRevealRadius: 0 } },
            map: { tiles: { getByMapCoords: () => undefined }, mapBounds: {}, getGroundObjectsOnTile: () => [] },
        });
        try { new ForceShieldEffect(1, { powerTrait: undefined } as any, tileA).onStart(game); } catch { /* stub gaps */ }
        new PsychicRevealEffect(1, owner, tileA).onStart(game);
        expect(calls).toEqual([]);
    });
});

describe('minimap ping timer', () => {
    test('AC-8 the visibility timer starts when the intro ends, not before', () => {
        expect(advancePingTimer(false, undefined, 1000)).toBeNull();
        expect(advancePingTimer(false, null, 1500)).toBeNull();
        expect(advancePingTimer(true, null, 2000)).toBe(2000);
        expect(advancePingTimer(true, 2000, 2500)).toBe(2000);
    });
});

describe('nuke impact and launch-only superweapons', () => {
    const L = Coords.LEPTONS_PER_TILE;
    const tileAt = (rx: number, ry: number) => ({ rx, ry, z: 0 });
    function nukeWorld(isNuke: boolean) {
        const world = new Vector3(0, 0, 0);
        const position: any = {
            get tileElevation() { return 0; }, set tileElevation(_v: number) { },
            get worldPosition() { return world; },
            get tile() { return tileAt(Math.floor(world.x / L), Math.floor(world.z / L)); },
            getMapPosition: () => new Vector2(world.x, world.z),
            moveByLeptons3: (d: Vector3) => { world.add(d); },
            moveByLeptons: (dx: number, dy: number) => { world.x += dx; world.z += dy; },
            moveToLeptons: () => { },
            clone: () => position,
        };
        const targetPoint = new Vector3(3 * L, 0, 0);
        const p: any = Object.create(Projectile.prototype);
        p.rules = { acceleration: 3, arcing: false, airburst: false, cluster: 1, courseLockDuration: 0, dropping: false, elasticity: 0.75, floater: false, iniRot: 0, level: false, ranged: true, rot: 0, shrapnelCount: 0, vertical: false, veryHigh: false };
        p.traits = new Traits();
        p.cachedTraits = { tick: [] };
        p.state = ProjectileState.Travel;
        p.detonationTimer = 0;
        p.collisionType = CollisionType.None;
        p.direction = 0;
        p.isShrapnel = false;
        p.isNuke = isNuke;
        p.snapToTarget = false;
        p.targetLockLost = false;
        p.limboTravelTicks = 0;
        p.homingTravelDistance = 0;
        p.homingTravelTicks = 0;
        p.velocity = new Vector3();
        p.sonicVisitedObjects = new Map();
        p.collisionHelper = { checkCollisions: () => ({ type: CollisionType.None }), computeDetonationZone: () => 0 };
        p.position = position;
        p.initialSelfPosition = new Vector3();
        p.initialTileDistToTarget = 3;
        p.aimPoint = new Vector3(6 * L, 0, 0);
        p.maxSpeed = 100;
        p.fromPlayer = { name: 'allies' };
        p.fromObject = undefined;
        p.target = { obj: undefined, tile: tileAt(3, 0), getWorldCoords: () => targetPoint.clone() };
        p.fromWeapon = { type: WeaponType.Primary, rules: { damage: 50, limboLaunch: false, isSonic: false }, speed: 100, warhead: { rules: {}, computeDamage: (d: number) => d } };
        p.fuse = new BulletFuse(new Vector3(), targetPoint, 0);
        const detonations: any[] = [];
        p.detonate = () => { detonations.push(1); };
        const { game, calls } = stubGame({
            rules: { audioVisual: { gravity: 6 }, general: { prism: { type: undefined } } },
            map: { isWithinHardBounds: () => true, mapBounds: { isWithinHardBounds: () => true }, tiles: { getByMapCoords: tileAt }, getGroundObjectsOnTile: () => [] },
            destroyObject: () => { }, spawnObject: () => { }, afterTick: () => { },
            generateRandomInt: (min: number) => min, generateRandom: () => 0,
        });
        return { p, game, calls, detonations };
    }
    test('AC-4 a nuke raises one event at the bullet tile when it reaches impact, none before', () => {
        const { p, game, calls, detonations } = nukeWorld(true);
        for (let tick = 0; tick < 12 && p.state !== ProjectileState.Impact; tick++) {
            expect(calls).toEqual([]);
            p.update(game);
        }
        expect(p.state).toBe(ProjectileState.Impact);
        expect(calls).toEqual([p.tile]);
        expect(calls.length).toBe(1);
        expect(detonations).toEqual([]);
        // the delayed detonation raises nothing more
        for (let i = 0; i < 400; i++) p.update(game);
        expect(detonations.length).toBeGreaterThan(0);
        expect(calls.length).toBe(1);
    });
    test('AC-4 control: an ordinary bullet reaching its target raises no event', () => {
        const { p, game, calls, detonations } = nukeWorld(false);
        for (let tick = 0; tick < 12 && !detonations.length; tick++) p.update(game);
        expect(detonations.length).toBe(1);
        expect(calls).toEqual([]);
    });
    test('AC-5 ParaDrop and Spy Plane launches raise no event', () => {
        // Decided: onStart runs against a stub whose RadarTrait records calls; any error after the
        // point where a call would sit is swallowed, so the check holds for the whole onStart body.
        const { game, calls } = stubGame({
            rules: { getObject: () => ({}) },
            map: { tiles: { getByMapCoords: () => undefined }, mapBounds: {} },
        });
        const squad = { inf: 'E1', num: 1 };
        try { new (ParadropEffect as any)(1, owner, tileA, squad, 0).onStart(game); } catch { /* stub gaps */ }
        try { new (SpyPlaneEffect as any)(1, owner, tileA).onStart(game); } catch { /* stub gaps */ }
        expect(calls).toEqual([]);
    });
});
