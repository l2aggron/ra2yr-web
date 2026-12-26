import { describe, expect, test } from 'bun:test';
// MoveTask sits in an import cycle with the harvester tasks; loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TerrainType } from '@/engine/type/TerrainType';
import { Alliances } from '@/game/Alliances';
import { Building, BuildStatus } from '@/game/gameobject/Building';
import { GateDoorEvent } from '@/game/event/GateDoorEvent';
import { EventType } from '@/game/event/EventType';
import { GateTrait } from '@/game/gameobject/trait/GateTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { MoveState, MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { Terrain } from '@/game/map/Terrain';
import { TileCollection } from '@/game/map/TileCollection';
import { TileOccupation } from '@/game/map/TileOccupation';
import { Vector3 } from '@/game/math/Vector3';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';
import { readMissionControls } from '@/game/rules/MissionControlRules';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { LandType } from '@/game/type/LandType';
import { Mission } from '@/game/type/Mission';

// Task gate-open-close (yr-port 3.5b), SPEC-GATE-1..11. Retail references
// (c = gamemd.exe.c lines, asm = gamemd.exe.asm lines):
// - the door at TechnoClass+0x350: Open 0x4A51F0, Close 0x4A5240, Reverse
//   0x4A5290, Progress 0x4A52F0, the stop 0x4A5360 from TechnoClass::AI
//   0x6F9E50 (c:630552-630553);
// - BuildingClass::Mission_Open 0x44E440 (c:66626-66773), polled again after
//   the ticks it returns: trunc([Open] Rate x 900) + Random(0, 2) on the label
//   (c:66761-66763), 0 elsewhere;
// - MakeTraversable 0x452540 (c:69967-69990), IsOpen 0x4525F0 (c:69993-69999),
//   CheckOverlapWithOthers 0x44E3A0 (asm 136378-136447);
// - the sounds: GateDown (Rules+0x408) when the door starts to open (asm
//   136561), GateUp (Rules+0x404) when it starts to close (asm 136622). This is
//   the reverse of ModEnc; the asm decides.

/** Verbatim excerpt of kflow/sources/gamemd-decompile/cache/rulesmd.ini (only the keys the tests read). */
const RULES_INI = `
[AudioVisual]
GateUp=Dummy          ; sound of gate rising
GateDown=Dummy       ; sound of gate lowering

[GAGATE_A]
Name=Guard Border Crossing
Strength=100
Armor=wood
Gate=yes
DeployTime=.044
GateCloseDelay=.2
ThreatPosed=0	; This value MUST be 0 for all building addons

[GAPILE]
Name=Allied Barracks
Strength=500

[AMCV]
Name=Allied Construction Vehicle
Strength=1000
Armor=heavy
DeploysInto=GACNST
Speed=4
Crusher=yes
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
MovementZone=Normal

[MTNK]
Name=Grizzly Battle Tank
Primary=105mm
Strength=300
Armor=heavy
Crusher=yes
Speed=7
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1}
MovementZone=Normal

[E1]
Name=GI
Primary=M60
Strength=125
Armor=none
Speed=4
Locomotor={4A582744-9839-11d1-B709-00A024DDAFD1}
MovementZone=Infantry

[Open]
Rate=.016
`;

const ini = new IniFile(RULES_INI);
let nextRulesIndex = 0;
const technoRules = (name: string, type: ObjectType) => new TechnoRules(type, ini.getSection(name) as any, nextRulesIndex++, {});
const GATE = technoRules('GAGATE_A', ObjectType.Building);
const MCV = technoRules('AMCV', ObjectType.Vehicle);
const GRIZZLY = technoRules('MTNK', ObjectType.Vehicle);
const GI = technoRules('E1', ObjectType.Infantry);
const missionControls = readMissionControls(ini);
const audioVisual = new AudioVisualRules().readIni(ini.getSection('AudioVisual'));

// trunc(.044 x 900) = trunc(39.6) = 39; trunc(.2 x 900) = 180; trunc(.016 x 900) = 14.
const DOOR_TICKS = 39;
const CLOSE_DELAY_TICKS = 180;
const OPEN_RATE_TICKS = 14;

const noopEvent = { subscribe: () => {}, unsubscribe: () => {} };
let nextId = 1;

/**
 * A scripted RNG: each draw takes the next value of `sequence` (the last one
 * repeats) and records the tick and the bounds it was asked for.
 */
function scriptedRng(world: { currentTick: number }, sequence: number[]) {
    const draws: { tick: number; min: number; max: number }[] = [];
    const draw = (min: number, max: number) => {
        const value = sequence[Math.min(draws.length, sequence.length - 1)];
        draws.push({ tick: world.currentTick, min, max });
        return value;
    };
    return { draws, draw };
}

// ---------------------------------------------------------------------------
// The GateTrait on a stub world: three foundation cells, objects placed on them by hand.

function house(name: string) {
    return { name, isObserver: false };
}

function cell(rx: number, ry: number) {
    return { rx, ry, id: rx + '_' + ry };
}

function stubObject(tile: any, extra: any = {}) {
    return {
        id: nextId++, tile, zone: ZoneType.Ground,
        isOverlay: () => false, isSmudge: () => false, isTechno: () => true, isBuilding: () => false,
        ...extra,
    };
}

function gateScene(options: { rng?: number[]; deployTime?: number } = {}) {
    const foundation = [cell(5, 5), cell(6, 5), cell(7, 5)];
    const onTile = new Map<any, any[]>(foundation.map((t) => [t, []]));
    const events: any[] = [];
    const world: any = {
        currentTick: 0,
        rules: { missionControl: (mission: Mission) => missionControls[mission], audioVisual: { gateUp: 'GATE_UP', gateDown: 'GATE_DOWN' } },
        events: { dispatch: (event: any) => events.push(event) },
        map: {
            tileOccupation: { calculateTilesForGameObject: () => foundation },
            getGroundObjectsOnTile: (tile: any) => [...(onTile.get(tile) ?? [])],
        },
    };
    const rng = scriptedRng(world, options.rng ?? [0]);
    world.generateRandomInt = rng.draw;
    const gate: any = {
        id: nextId++, name: 'GAGATE_A', owner: house('Americans'), tile: foundation[0],
        rules: { ...GATE, deployTime: options.deployTime ?? GATE.deployTime, gateCloseDelay: GATE.gateCloseDelay },
        getFoundation: () => ({ width: 3, height: 1 }),
        isBuilding: () => true, isOverlay: () => false, isSmudge: () => false, isTechno: () => true,
        zone: ZoneType.Ground,
    };
    gate.gateTrait = new GateTrait();
    foundation.forEach((t) => onTile.get(t)!.push(gate));
    const trait: GateTrait = gate.gateTrait;
    /** One game tick: the clock advances, then the gate's traits tick. */
    const tick = () => {
        world.currentTick++;
        (trait as any)[NotifyTick.onTick](gate, world);
    };
    /** Ticks until the clock reads `t`. */
    const tickTo = (t: number) => {
        while (world.currentTick < t) tick();
    };
    const put = (obj: any, tile: any) => onTile.get(tile)!.push(obj);
    const remove = (obj: any) => onTile.forEach((list) => list.includes(obj) && list.splice(list.indexOf(obj), 1));
    return { world, gate, trait, foundation, events, draws: rng.draws, tick, tickTo, put, remove };
}

type GateScene = ReturnType<typeof gateScene>;

/** The request at T0, then the poll in the gate's own tick of T0. */
const T0 = 100;
function requestAtT0(s: GateScene): boolean {
    s.tickTo(T0 - 1);
    s.world.currentTick = T0;
    const answer = s.trait.requestOpen(s.gate, s.world);
    (s.trait as any)[NotifyTick.onTick](s.gate, s.world);
    return answer;
}

describe('the rules the gate reads (AC-2, AC-3)', () => {
    test('3.5b AC-2: TechnoRules reads GateCloseDelay as a double', () => {
        // INIClass::ReadDouble keeps a float32 (SPEC-RULES-20): .2 is 0.20000000298023224.
        expect(GATE.gateCloseDelay).toBe(Math.fround(0.2));
        expect(Math.trunc(GATE.gateCloseDelay * 900)).toBe(CLOSE_DELAY_TICKS);
        expect(Math.trunc(GATE.deployTime * 900)).toBe(DOOR_TICKS);
        expect(Math.trunc(missionControls[Mission.Open].rate * 900)).toBe(OPEN_RATE_TICKS);
        expect(technoRules('GAPILE', ObjectType.Building).gateCloseDelay).toBe(0);
    });

    test('3.5b AC-3: AudioVisualRules reads GateUp and GateDown from [AudioVisual]', () => {
        expect(audioVisual.gateUp).toBe('Dummy');
        expect(audioVisual.gateDown).toBe('Dummy');
        const other = new AudioVisualRules().readIni(new IniFile('[AudioVisual]\nGateUp=GateRise\nGateDown=GateLower\n').getSection('AudioVisual'));
        expect(other.gateUp).toBe('GateRise');
        expect(other.gateDown).toBe('GateLower');
        const none = new AudioVisualRules().readIni(new IniFile('[AudioVisual]\n').getSection('AudioVisual'));
        expect(none.gateUp).toBeUndefined();
        expect(none.gateDown).toBeUndefined();
    });
});

describe('the Building factory (AC-1)', () => {
    const gameRules = { general: {}, audioVisual: { conditionRed: 0.25 }, combatDamage: {} };
    test('3.5b AC-1: Gate=yes gets a GateTrait among its traits, Gate=no gets none', () => {
        const gate: any = Building.factory(undefined, technoRules('GAGATE_A', ObjectType.Building), gameRules, {}, undefined, undefined);
        expect(gate.gateTrait).toBeInstanceOf(GateTrait);
        expect(gate.traits.find(GateTrait)).toBe(gate.gateTrait);
        const barracks: any = Building.factory(undefined, technoRules('GAPILE', ObjectType.Building), gameRules, {}, undefined, undefined);
        expect(barracks.gateTrait).toBeUndefined();
        expect(barracks.traits.find(GateTrait)).toBeUndefined();
    });
});

describe('the door and Mission_Open (AC-4..AC-12, AC-14, AC-22)', () => {
    test('3.5b AC-4: the door of an idle gate opens trunc(DeployTime x 900) = 39 ticks after the request', () => {
        const s = gateScene();
        expect(s.trait.debugGetState().mission).toBe(Mission.Guard);
        requestAtT0(s);
        expect(s.trait.isDoorOpening()).toBe(true);
        s.tickTo(T0 + DOOR_TICKS - 1);
        expect(s.trait.isDoorOpen()).toBe(false);
        expect(s.trait.isDoorOpening()).toBe(true);
        s.tick();
        expect(s.world.currentTick).toBe(T0 + 39);
        expect(s.trait.isDoorOpen()).toBe(true);
        expect(s.trait.isOpen()).toBe(true);
    });

    test('3.5b AC-5: requestOpen answers false on every tick until the gate is open, then true', () => {
        const s = gateScene();
        expect(requestAtT0(s)).toBe(false);
        const answers: boolean[] = [];
        while (s.world.currentTick < T0 + DOOR_TICKS) {
            s.tick();
            answers.push(s.trait.requestOpen(s.gate, s.world));
        }
        expect(answers.slice(0, -1).every((a) => a === false)).toBe(true);
        expect(answers[answers.length - 1]).toBe(true);
        // A request on the opening door does not restart it.
        expect(s.trait.debugGetState().doorStart).toBe(T0);
    });

    test('3.5b AC-6: the door starting to open dispatches one GateDoorEvent naming GateDown', () => {
        const s = gateScene();
        requestAtT0(s);
        expect(s.events).toHaveLength(1);
        const event = s.events[0];
        expect(event).toBeInstanceOf(GateDoorEvent);
        expect(event.type).toBe(EventType.GateDoor);
        expect(event.gameObject).toBe(s.gate);
        expect(event.sound).toBe('GATE_DOWN');
        expect(event.opening).toBe(true);
        s.tickTo(T0 + 150);
        expect(s.events).toHaveLength(1);
    });

    test('3.5b AC-7: the door starting to close dispatches one GateDoorEvent naming GateUp', () => {
        const s = gateScene();
        requestAtT0(s);
        s.tickTo(T0 + 300);
        expect(s.events).toHaveLength(2);
        const event = s.events[1];
        expect(event).toBeInstanceOf(GateDoorEvent);
        expect(event.gameObject).toBe(s.gate);
        expect(event.sound).toBe('GATE_UP');
        expect(event.opening).toBe(false);
    });

    test('3.5b AC-8: while the gate waits open it polls every trunc([Open] Rate x 900) + Random(0, 2) ticks', () => {
        const sequence = [2, 0, 1, 2, 1, 0, 2, 2, 1, 0, 1, 2, 0];
        const s = gateScene({ rng: sequence });
        // An occupant keeps the gate in status 2 for the whole window.
        s.put(stubObject(s.foundation[1]), s.foundation[1]);
        requestAtT0(s);
        const polls: { tick: number; next: number }[] = [];
        let lastNext = s.trait.debugGetState().nextPollTick;
        while (s.world.currentTick < T0 + 260) {
            s.tick();
            const next = s.trait.debugGetState().nextPollTick;
            if (next !== lastNext) polls.push({ tick: s.world.currentTick, next });
            lastNext = next;
        }
        const labelPolls = polls.filter((p) => p.next > p.tick);
        expect(labelPolls.length).toBeGreaterThanOrEqual(10);
        // Every draw asks for Random(0, 2), one per label poll, and sets the gap.
        expect(s.draws.every((d) => d.min === 0 && d.max === 2)).toBe(true);
        expect(s.draws.map((d) => d.tick)).toEqual(labelPolls.map((p) => p.tick));
        labelPolls.forEach((p, i) => expect(p.next - p.tick).toBe(OPEN_RATE_TICKS + sequence[Math.min(i, sequence.length - 1)]));
        // Each label poll comes when the previous one said.
        for (let i = 1; i < labelPolls.length; i++) {
            expect(labelPolls[i].tick).toBe(labelPolls[i - 1].next);
        }
        // The first label poll is the tick after the door opened (status 1 -> 2 returns 0).
        expect(labelPolls[0].tick).toBe(T0 + DOOR_TICKS + 1);
    });

    test('3.5b AC-9: with the cells clear and Random = 0, the door starts to close at T0 + 194', () => {
        // Polls at T0+40, 54, ..., 180: the one at T0+180 finds the 180-tick
        // timer (started at T0) out and moves to status 3; the next poll, 14
        // ticks later, closes the door.
        const s = gateScene({ rng: [0] });
        requestAtT0(s);
        s.tickTo(T0 + CLOSE_DELAY_TICKS + OPEN_RATE_TICKS - 1);
        expect(s.trait.isDoorOpen()).toBe(true);
        expect(s.trait.debugGetState().status).toBe(3);
        s.tick();
        expect(s.world.currentTick).toBe(T0 + 194);
        expect(s.trait.isDoorClosing()).toBe(true);
        expect(s.events[1].sound).toBe('GATE_UP');
        expect(s.draws.map((d) => d.tick - T0)).toEqual([40, 54, 68, 82, 96, 110, 124, 138, 152, 166, 180]);
    });

    test('3.5b AC-10: a techno standing on a foundation cell holds the gate open for 600 ticks', () => {
        const s = gateScene({ rng: [0] });
        requestAtT0(s);
        const standing = stubObject(s.foundation[2]);
        s.put(standing, s.foundation[2]);
        s.tickTo(T0 + 600);
        expect(s.trait.isOpen()).toBe(true);
        expect(s.events).toHaveLength(1);
        // Gone: the gate closes about GateCloseDelay later (the last poll that saw it restarted the timer).
        s.remove(standing);
        const cleared = s.world.currentTick;
        while (!s.trait.isDoorClosing() && s.world.currentTick < cleared + 400) s.tick();
        const delay = s.world.currentTick - cleared;
        expect(delay).toBeGreaterThanOrEqual(CLOSE_DELAY_TICKS - OPEN_RATE_TICKS);
        expect(delay).toBeLessThanOrEqual(CLOSE_DELAY_TICKS + 2 * OPEN_RATE_TICKS);
    });

    test('3.5b AC-10: a unit that only reserves a foundation tile, an aircraft above it and an overlay do not hold the gate', () => {
        const s = gateScene({ rng: [0] });
        requestAtT0(s);
        // TileOccupation lists a mover on the tiles of its path; its own tile is elsewhere.
        s.put(stubObject(cell(6, 4)), s.foundation[1]);
        s.put(stubObject(s.foundation[0], { zone: ZoneType.Air }), s.foundation[0]);
        s.put(stubObject(s.foundation[2], { isOverlay: () => true, isTechno: () => false }), s.foundation[2]);
        s.tickTo(T0 + 194);
        expect(s.trait.isDoorClosing()).toBe(true);
    });

    test('3.5b AC-11: an open request while the door closes reports it open on the next tick', () => {
        const s = gateScene({ rng: [0] });
        requestAtT0(s);
        s.tickTo(T0 + 194 + 6);
        expect(s.trait.isDoorClosing()).toBe(true);
        expect(s.trait.requestOpen(s.gate, s.world)).toBe(false);
        (s.trait as any)[NotifyTick.onTick](s.gate, s.world);
        // Reverse 0x4A5290 keeps the start tick (asm 290615-290646), so the
        // reversed door has nothing left to run: retail opens it at once.
        expect(s.trait.isDoorOpening()).toBe(true);
        expect(s.trait.isOpen()).toBe(false);
        s.tick();
        expect(s.trait.isDoorOpen()).toBe(true);
        expect(s.trait.isOpen()).toBe(true);
        // A reverse plays no sound.
        expect(s.events).toHaveLength(2);
    });

    test('3.5b AC-12: isOpen is false while idle, opening and closing, true only for an open still door in mission Open', () => {
        const s = gateScene({ rng: [0] });
        expect(s.trait.isOpen()).toBe(false);
        requestAtT0(s);
        const seen = new Map<string, boolean>();
        const record = () => {
            const phase = s.trait.isDoorOpening() ? 'opening' : s.trait.isDoorClosing() ? 'closing' : s.trait.isDoorOpen() ? 'open' : 'closed';
            const key = phase + '/' + s.trait.debugGetState().mission;
            const value = s.trait.isOpen();
            expect({ key, value, again: seen.get(key) ?? value }).toEqual({ key, value, again: value });
            seen.set(key, value);
        };
        record();
        while (s.world.currentTick < T0 + 400) {
            s.tick();
            record();
        }
        expect(Object.fromEntries(seen)).toEqual({
            [`opening/${Mission.Open}`]: false,
            [`open/${Mission.Open}`]: true,
            [`closing/${Mission.Open}`]: false,
            [`closed/${Mission.Guard}`]: false,
        });
    });

    test('3.5b AC-14: the closed door returns the gate to Guard, with no draw after that', () => {
        const s = gateScene({ rng: [0] });
        requestAtT0(s);
        s.tickTo(T0 + 194 + DOOR_TICKS - 1);
        expect(s.trait.debugGetState().mission).toBe(Mission.Open);
        s.tick();
        expect(s.trait.isDoorClosed()).toBe(true);
        expect(s.trait.debugGetState().mission).toBe(Mission.Guard);
        const drawsAtGuard = s.draws.length;
        s.tickTo(T0 + 2000);
        expect(s.draws.length).toBe(drawsAtGuard);
        expect(s.events).toHaveLength(2);
    });

    test('3.5b AC-22: door progress as 0x4A52F0 - 0 at the start, 0.5 at half time, 1 when open', () => {
        // DeployTime .04 -> trunc(36.000...) = 36 ticks, so half time is a whole tick.
        const s = gateScene({ deployTime: 0.04 });
        expect(s.trait.getDoorProgress(s.world.currentTick)).toBe(1);
        requestAtT0(s);
        expect(s.trait.getDoorProgress(T0)).toBe(0);
        s.tickTo(T0 + 18);
        expect(s.trait.getDoorProgress(s.world.currentTick)).toBe(0.5);
        s.tickTo(T0 + 36);
        expect(s.trait.isDoorOpen()).toBe(true);
        expect(s.trait.getDoorProgress(s.world.currentTick)).toBe(1);
    });
});

// ---------------------------------------------------------------------------
// The real Terrain + TileOccupation + MoveTask (as CrushMotion.test.ts drives them).

function makeWorld(width: number, height: number) {
    const tiles: any[] = [];
    const tilesByRxy: any[] = new Array(width * height);
    for (let ry = 0; ry < height; ry++) {
        for (let rx = 0; rx < width; rx++) {
            const tile = {
                rx, ry, dx: rx - ry + height, dy: rx + ry, z: 0, rampType: 0, id: rx + '_' + ry,
                landType: LandType.Clear, onBridgeLandType: undefined, terrainType: TerrainType.Clear,
            };
            tiles.push(tile);
            tilesByRxy[rx + ry * width] = tile;
        }
    }
    const collection: any = Object.create(TileCollection.prototype);
    collection.tiles = tiles;
    collection.tilesByRxy = tilesByRxy;
    collection.rSize = { width, height };
    const occupation = new TileOccupation(collection);
    const mapBounds = {
        isWithinBounds: (t: any) => !!t && t.rx >= 0 && t.ry >= 0 && t.rx < width && t.ry < height,
        onLocalResize: noopEvent,
    };
    const landRules = { getLandRules: (landType: LandType) => ({ getSpeedModifier: () => (landType === LandType.Wall ? 0 : 1) }) };
    const terrain = new Terrain(collection, 'temperate' as any, mapBounds as any, occupation as any, landRules as any);
    const alliances = new Alliances({} as any);
    const events: any[] = [];
    const game: any = {
        currentTick: 0,
        generateRandomInt: (min: number) => min,
        map: {
            tiles: collection,
            mapBounds,
            tileOccupation: occupation,
            terrain,
            technosByTile: { updateObject: () => {} },
            getObjectsOnTile: (t: any) => occupation.getObjectsOnTile(t),
            getGroundObjectsOnTile: (t: any) => occupation.getGroundObjectsOnTile(t),
            isWithinBounds: (t: any) => mapBounds.isWithinBounds(t),
            getTheaterType: () => 'temperate',
        },
        rules: {
            ...landRules,
            audioVisual,
            combatDamage: { playerScatter: false },
            iq: { maxIqLevels: 5, scatter: 2 },
            missionControl: (mission: Mission) => missionControls[mission],
        },
        alliances,
        // Game.isAlliedWithObject: directed, from the source's owner to the target's.
        isAlliedWithObject: (source: any, target: any) => source.owner === target.owner || alliances.isAlliedWith(source.owner, target.owner),
        areFriendly: (a: any, b: any) => a.owner === b.owner || alliances.areAllied(a.owner, b.owner),
        events: { dispatch: (event: any) => events.push(event) },
        traits: { filter: () => [] },
        crateGeneratorTrait: { pickupCrate: () => {}, peekInsideCrate: () => undefined },
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
    };
    const tileAt = (rx: number, ry: number) => tilesByRxy[rx + ry * width];
    return { game, terrain, occupation, tileAt, alliances, events };
}

type World = ReturnType<typeof makeWorld>;

function traitList(traits: any[]) {
    return {
        filter: (iface: any) => traits.filter((t) => Object.values(iface).some((sym: any) => typeof t[sym] === 'function')),
        find: (cls: any) => traits.find((t) => t instanceof cls),
    };
}

function spawnUnit(world: World, rules: any, kind: 'vehicle' | 'infantry', rx: number, ry: number, owner: any) {
    const position = new ObjectPosition(world.game.map.tiles, world.occupation as any);
    const obj: any = {
        id: nextId++,
        name: rules.name,
        rules,
        owner,
        isSpawned: true,
        isDestroyed: false,
        position,
        onBridge: false,
        zone: ZoneType.Ground,
        direction: 0,
        crusher: !!rules.crusher,
        crateBonuses: { speed: 1 },
        healthTrait: { health: 100 },
        traits: traitList([]),
        invulnerableTrait: { isActive: () => false },
        deployerTrait: { isDeployedUncrushable: () => false },
        applyRockingSpeed: () => {},
        get tile() { return position.tile; },
        get tileElevation() { return position.tileElevation; },
        getFoundation: () => ({ width: 1, height: 1 }),
        isUnit: () => true,
        isVehicle: () => kind === 'vehicle',
        isInfantry: () => kind === 'infantry',
        isAircraft: () => false,
        isBuilding: () => false,
        isOverlay: () => false,
        isTerrain: () => false,
        isTechno: () => true,
        isSmudge: () => false,
    };
    position.tile = world.tileAt(rx, ry);
    position.subCell = 0;
    obj.moveTrait = new MoveTrait(obj, world.occupation as any);
    obj.unitOrderTrait = new UnitOrderTrait(obj);
    world.occupation.occupyTileRange(obj.tile, obj);
    return obj;
}

/** A GAGATE_A: Foundation=3x1, its top-left cell at (rx, ry). */
function spawnGate(world: World, rx: number, ry: number, owner: any) {
    const gateTrait = new GateTrait();
    const gate: any = {
        id: nextId++,
        name: GATE.name,
        rules: GATE,
        art: { foundation: { width: 3, height: 1 } },
        owner,
        isSpawned: true,
        isDestroyed: false,
        tile: world.tileAt(rx, ry),
        // The foundation centre in leptons, which the crush pass reads.
        position: { worldPosition: { x: rx * 256 + 384, y: 0, z: ry * 256 + 128 } },
        invulnerableTrait: { isActive: () => false },
        zone: ZoneType.Ground,
        direction: 0,
        gateTrait,
        _buildStatus: BuildStatus.Ready,
        lastBuildStatus: BuildStatus.Ready,
        get buildStatus() { return this._buildStatus; },
        setBuildStatus: Building.prototype.setBuildStatus,
        traits: traitList([gateTrait]),
        unitOrderTrait: { hasTasks: () => false },
        getFoundation: () => ({ width: 3, height: 1 }),
        isUnit: () => false,
        isVehicle: () => false,
        isInfantry: () => false,
        isAircraft: () => false,
        isBuilding: () => true,
        isOverlay: () => false,
        isTerrain: () => false,
        isTechno: () => true,
        isSmudge: () => false,
    };
    world.occupation.occupyTileRange(gate.tile, gate);
    return gate;
}

/** Straight-line stand-in for the drive locomotor: 32 leptons a tick toward the waypoint. */
const SPEED_LEPTONS = 32;
function straightLocomotor() {
    return {
        ignoresTerrain: false,
        allowOutOfBounds: false,
        onNewWaypoint: () => undefined,
        tick(unit: any, waypoint: { x: number; y: number }) {
            const pos = unit.position.worldPosition;
            const dx = waypoint.x - pos.x;
            const dz = waypoint.y - pos.z;
            const dist = Math.hypot(dx, dz);
            const step = dist <= SPEED_LEPTONS ? 1 : SPEED_LEPTONS / dist;
            const distance = new Vector3(dx * step, 0, dz * step);
            unit.moveTrait.velocity.set(distance.x, 0, distance.z);
            return { distance, done: dist <= SPEED_LEPTONS };
        },
    };
}

interface DriveSample {
    tick: number;
    ry: number;
    moveState: MoveState;
    velocity: number;
    gateOpen: boolean;
    mission: Mission;
    needsPathUpdate: boolean;
    attackChild: boolean;
    gateBlocked: boolean;
    path: string;
}

/**
 * A 3-cell wide corridor with the gate across it at row 5: the gate is the
 * only way from row 1 to row 9. Each tick the mover's order trait ticks first,
 * then the gate's traits (ceiling of the port: the order of buildings against
 * units in one frame is not traced).
 */
function corridor(options: { gateOwner: any; moverOwner: any; rules?: any }) {
    const world = makeWorld(3, 12);
    const gate = spawnGate(world, 0, 5, options.gateOwner);
    const mover = spawnUnit(world, options.rules ?? GRIZZLY, 'vehicle', 1, 1, options.moverOwner);
    mover.moveTrait.locomotor = straightLocomotor();
    const requests: { tick: number; ry: number }[] = [];
    const requestOpen = gate.gateTrait.requestOpen.bind(gate.gateTrait);
    gate.gateTrait.requestOpen = (building: any, game: any) => {
        requests.push({ tick: world.game.currentTick, ry: mover.tile.ry });
        return requestOpen(building, game);
    };
    const task: any = new MoveTask(world.game, world.tileAt(1, 9), false);
    mover.unitOrderTrait.addTask(task);
    const samples: DriveSample[] = [];
    const run = (maxTicks: number) => {
        for (let i = 0; i < maxTicks && mover.unitOrderTrait.hasTasks(); i++) {
            world.game.currentTick++;
            mover.unitOrderTrait[NotifyTick.onTick](mover, 1);
            if (gate.isSpawned) gate.gateTrait[NotifyTick.onTick](gate, world.game);
            samples.push({
                tick: world.game.currentTick,
                ry: mover.tile.ry,
                moveState: mover.moveTrait.moveState,
                velocity: mover.moveTrait.velocity.length(),
                gateOpen: gate.gateTrait.isOpen(),
                mission: gate.gateTrait.debugGetState().mission,
                needsPathUpdate: task.needsPathUpdate,
                attackChild: task.children.some((child: any) => child instanceof AttackTask),
                gateBlocked: task.blockedPathNodes.some((blocked: any) => blocked.obj === gate),
                path: (task.path ?? []).map((node: any) => node.tile.id).join(','),
            });
        }
    };
    return { world, gate, mover, task, requests, samples, run };
}

describe('Terrain.findObstacles and an open gate (AC-13)', () => {
    test('3.5b AC-13: a closed gate is an obstacle and an open one is not, for a mover of any house', () => {
        const world = makeWorld(3, 12);
        const us = house('Americans');
        const them = house('Russians');
        const gate = spawnGate(world, 0, 5, us);
        const movers = [
            spawnUnit(world, GRIZZLY, 'vehicle', 0, 1, us),
            spawnUnit(world, GRIZZLY, 'vehicle', 1, 1, them),
            spawnUnit(world, GI, 'infantry', 2, 1, us),
            spawnUnit(world, GI, 'infantry', 2, 2, them),
        ];
        const gateCells = [world.tileAt(0, 5), world.tileAt(1, 5), world.tileAt(2, 5)];
        const blockedBy = (mover: any) => gateCells.map((tile) => world.terrain.findObstacles({ tile }, mover).some((o: any) => o.obj === gate));
        for (const mover of movers) {
            expect(blockedBy(mover)).toEqual([true, true, true]);
        }
        world.game.currentTick = 10;
        gate.gateTrait.requestOpen(gate, world.game);
        for (let t = 10; t <= 10 + DOOR_TICKS; t++) {
            world.game.currentTick = t;
            gate.gateTrait[NotifyTick.onTick](gate, world.game);
        }
        expect(gate.gateTrait.isOpen()).toBe(true);
        for (const mover of movers) {
            expect(blockedBy(mover)).toEqual([false, false, false]);
        }
    });
});

describe('gate lifecycle (SPEC-GATE-4)', () => {
    for (const phase of ['opening', 'open']) {
        test(`sold while ${phase}: both houses are blocked and Open draws stop immediately`, () => {
            const world = makeWorld(3, 12);
            const us = house('Americans');
            const gate = spawnGate(world, 0, 5, us);
            const ally = spawnUnit(world, GRIZZLY, 'vehicle', 1, 1, us);
            const enemy = spawnUnit(world, GRIZZLY, 'vehicle', 2, 1, house('Russians'));
            const rng = scriptedRng(world.game, [0]);
            world.game.generateRandomInt = rng.draw;
            const trait = gate.gateTrait;
            const tick = () => {
                world.game.currentTick++;
                trait[NotifyTick.onTick](gate, world.game);
            };
            trait.requestOpen(gate, world.game);
            tick();
            if (phase === 'open') {
                while (world.game.currentTick < DOOR_TICKS + 2) tick();
                expect(trait.isOpen()).toBe(true);
                expect(rng.draws).toHaveLength(1);
            } else {
                expect(trait.isDoorOpening()).toBe(true);
            }
            const draws = rng.draws.length;
            gate.setBuildStatus(BuildStatus.BuildDown, world.game);
            expect(trait.debugGetState().mission).toBe(Mission.Selling);
            expect(trait.debugGetState().status).toBe(0);
            expect(trait.isOpen()).toBe(false);
            for (const mover of [ally, enemy]) {
                expect(world.terrain.findObstacles({ tile: gate.tile }, mover).some((o: any) => o.obj === gate)).toBe(true);
            }
            expect(trait.requestOpen(gate, world.game)).toBe(false);
            for (let i = 0; i < 100; i++) tick();
            expect(trait.isOpen()).toBe(false);
            expect(rng.draws).toHaveLength(draws);
        });
    }

    test('destroying the gate releases a held mover', () => {
        const us = house('Americans');
        const c = corridor({ gateOwner: us, moverOwner: us });
        c.run(40);
        expect(c.requests.length).toBeGreaterThan(0);
        expect(c.samples.at(-1)).toMatchObject({ ry: 4, velocity: 0, gateOpen: false });
        c.gate.isDestroyed = true;
        c.gate.isSpawned = false;
        c.world.occupation.unoccupyTileRange(c.gate.tile, c.gate);
        c.run(200);
        expect(c.mover.tile.id).toBe('1_9');
    });

    test('ownership changes while open apply to the next approach after closing', () => {
        const us = house('Americans');
        const c = corridor({ gateOwner: us, moverOwner: us, rules: MCV });
        const { gate, world } = c;
        gate.gateTrait.requestOpen(gate, world.game);
        const tick = () => gate.gateTrait[NotifyTick.onTick](gate, world.game);
        for (let t = 0; t <= DOOR_TICKS; t++) {
            world.game.currentTick = t;
            tick();
        }
        expect(gate.gateTrait.isOpen()).toBe(true);
        gate.owner = house('Russians');
        expect(gate.gateTrait.isOpen()).toBe(true);
        while (world.game.currentTick < 300) {
            world.game.currentTick++;
            tick();
        }
        expect(gate.gateTrait.isDoorClosed()).toBe(true);
        c.requests.length = 0;
        c.run(300);
        expect(c.requests).toEqual([]);
        expect(c.samples.every((s) => s.ry < 5)).toBe(true);
    });
});

describe('MoveTask asks an allied gate to open (AC-15..AC-17, AC-20)', () => {
    test('3.5b AC-15: an allied vehicle planning into a closed gate calls requestOpen, from the cell before it', () => {
        const us = house('Americans');
        const c = corridor({ gateOwner: us, moverOwner: us });
        c.run(60);
        expect(c.requests.length).toBeGreaterThan(0);
        expect(c.requests[0].ry).toBe(4);
        expect(c.samples.some((s) => s.mission === Mission.Open)).toBe(true);
    });

    test('3.5b AC-16: while the allied gate is not open, the mover holds at zero velocity on its path, with no attack and no repath', () => {
        const us = house('Americans');
        const c = corridor({ gateOwner: us, moverOwner: us });
        c.run(200);
        const firstRequest = c.requests[0].tick;
        const held = c.samples.filter((s) => s.tick >= firstRequest && !s.gateOpen);
        expect(held.length).toBeGreaterThanOrEqual(DOOR_TICKS);
        const path = held[0].path;
        for (const s of held) {
            expect({ tick: s.tick, ry: s.ry, velocity: s.velocity, needsPathUpdate: s.needsPathUpdate, attackChild: s.attackChild, path: s.path })
                .toEqual({ tick: s.tick, ry: 4, velocity: 0, needsPathUpdate: false, attackChild: false, path });
        }
    });

    test('3.5b AC-17: when the gate opens, the mover drives onto the gate cell and on to its destination', () => {
        const us = house('Americans');
        const c = corridor({ gateOwner: us, moverOwner: us });
        c.run(400);
        const opened = c.samples.find((s) => s.gateOpen)!;
        expect(opened).toBeDefined();
        const onGate = c.samples.find((s) => s.ry === 5)!;
        expect(onGate).toBeDefined();
        expect(onGate.tick).toBeGreaterThanOrEqual(opened.tick);
        expect(c.mover.tile.id).toBe('1_9');
        // The mover never stood on a gate cell while the gate was not open.
        expect(c.samples.filter((s) => s.ry === 5 && !s.gateOpen)).toEqual([]);
    });

    test('3.5b AC-20: alliance runs from the gate owner to the mover owner (one-way edges)', () => {
        // The gate's house treats the mover's house as an ally, not the reverse: it opens.
        const gateHouse = house('Americans');
        const moverHouse = house('Russians');
        const a = corridor({ gateOwner: gateHouse, moverOwner: moverHouse });
        a.world.alliances.makeAlly(gateHouse, moverHouse);
        a.run(400);
        expect(a.requests.length).toBeGreaterThan(0);
        expect(a.mover.tile.id).toBe('1_9');
        // The mover's house treats the gate's house as an ally, not the reverse: it stays shut.
        const b = corridor({ gateOwner: gateHouse, moverOwner: moverHouse, rules: MCV });
        b.world.alliances.makeAlly(moverHouse, gateHouse);
        b.run(300);
        expect(b.requests).toEqual([]);
        expect(b.samples.every((s) => s.mission === Mission.Guard)).toBe(true);
        expect(b.samples.every((s) => s.ry < 5)).toBe(true);
    });
});

describe('an enemy at a closed gate (AC-18, AC-19)', () => {
    test('3.5b AC-18: a mover the gate owner does not ally leaves the gate idle', () => {
        const c = corridor({ gateOwner: house('Americans'), moverOwner: house('Russians'), rules: MCV });
        c.run(300);
        expect(c.requests).toEqual([]);
        expect(c.samples.every((s) => s.mission === Mission.Guard && !s.gateOpen)).toBe(true);
        expect(c.samples.every((s) => s.ry < 5)).toBe(true);
    });

    test('3.5b AC-19: an unarmed enemy with no detour stops before the gate and does not attack', () => {
        const c = corridor({ gateOwner: house('Americans'), moverOwner: house('Russians'), rules: MCV });
        c.run(300);
        expect(c.mover.unitOrderTrait.hasTasks()).toBe(false);
        expect(c.mover.tile.ry).toBe(4);
        expect(c.samples.some((s) => s.attackChild)).toBe(false);
    });

    test('3.5d AC-2: an armed enemy with a comrade parked beside it attacks the gate, and takes no way through it as a detour', () => {
        const them = house('Russians');
        const c = corridor({ gateOwner: house('Americans'), moverOwner: them });
        spawnUnit(c.world, GRIZZLY, 'vehicle', 0, 3, them);
        const attacks: any[] = [];
        c.mover.attackTrait = {
            isDisabled: () => false, isIdle: () => true,
            selectWeaponVersus: () => ({ name: '105mm', rules: {}, warhead: { rules: {} } }),
            createAttackTask: (_game: any, target: any) => { attacks.push(target); return new WaitTicksTask(1000); },
        };
        c.run(60);
        expect(attacks).toEqual([c.gate]);
    });
});
