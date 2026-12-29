import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { readFileSync } from 'fs';
import { AirstrikeTrait, edgeCells } from '@/game/gameobject/trait/AirstrikeTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { Vector2 } from '@/game/math/Vector2';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { NotifyUnspawn } from '@/game/gameobject/trait/interface/NotifyUnspawn';
import { NotifyTargetChange } from '@/game/gameobject/trait/interface/NotifyTargetChange';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { IniFile } from '@/data/IniFile';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { Weapon } from '@/game/Weapon';
import { parseColorAdd } from '@/game/rules/ColorAdd';
import { ObjectType } from '@/engine/type/ObjectType';
import { TriggerSoundFxEvent } from '@/game/event/TriggerSoundFxEvent';
import { LandType } from '@/game/type/LandType';
import { TerrainType } from '@/engine/type/TerrainType';
import { TileCollection } from '@/game/map/TileCollection';
import { TileOccupation } from '@/game/map/TileOccupation';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';

// Task yr-boris-airstrike-retail. Boris' airstrike is an AirstrikeClass per
// techno, not a superweapon: the six TechnoTypeClass keys below drive it, and
// the recharge clock only starts once the last plane of the team is gone
// (AirstrikeClass::RemoveAircraft @0x41DC80).
//
// The rules below are a verbatim excerpt of
// kflow/sources/gamemd-decompile/cache/rulesmd.ini: [AudioVisual] 595/625/733-734,
// [ColorAdd] 3409-3424, [BORIS] 4592 + 4645-4655, [BPLN] 11270-11316,
// [Maverick3] 23166-23175.
const RULES_INI = `[AudioVisual]
LaserTargetColor=4;9;1
AirstrikeAbortSound=MIGMissionAborted 
AirstrikeAttackVoice=MIGMove

[ColorAdd]
;Name	RGB values	bit vales				color#
None=0,0,0			;00000,000000,00000		0
StrongRed=31,0,0	;11111,000000,00000		1
StrongGreen=0,63,0	;00000,111111,00000		2
StrongBlue=0,0,31	;00000,000000,11111		3
HighRed=24,0,0		;11000,000000,00000		4
HighGreen=0,56,0	;00000,111000,00000		5
HighBlue=0,0,24		;00000,000000,11000		6
BrightWhite=31,63,31;11111,111111,11111		7
LowWhite=7,7,7		;00111,000111,00111		8
HighWhite=24,56,24	;11000,111000,11000		9
MidWhite=14,28,14	;01110,011100,01110		10
Purple=15,0,15		;01111,000000,01111		11
HighYellow=24,56,0 ;11000,111000,00000     12
TopYellow=16,32,0;10000,100000,00000		13

[BORIS]
;Airstrike stuff

;How many planes to call in
AirstrikeTeam=2;
EliteAirstrikeTeam=4;
;What type of planes to call in
AirstrikeTeamType=BPLN
EliteAirstrikeTeamType=BPLN
;How long after the planes either leave the map or are destroyed will the next team of planes be ready?
AirstrikeRechargeTime=100;500
EliteAirstrikeRechargeTime=50;250

[BPLN]
UIName=Name:BPLN
Name=Soviet MIG
;Image=FORTRESS;PDPLANE
Strength=100
Category=AirLift
Armor=light
TechLevel=-1
Primary=Maverick3
;Primary=ParaDropWeapon	; Doesn't really fire it; dummy weapon
Spawned=yes	; Created by another object and therefore not player controllable
LeadershipRating=10
Selectable=no
RadarInvisible=no
Sight=0
Landable=no
MoveToShroud=yes
PitchAngle=0 ; default is 20 degrees
Speed=16; 18
Owner=British,French,Germans,Americans,Alliance,Russians,Confederation,Africans,Arabs,YuriCountry
Points=30
ROT=2
Crewed=yes
Ammo=1
Explosion=TWLT070,S_BANG48,S_BRNL58,S_CLSN58,S_TUMU60
MaxDebris=2
Locomotor={4A582746-9839-11d1-B709-00A024DDAFD1}
MovementZone=Fly
ThreatPosed=0	; This value MUST be 0 for all building addons
DamageParticleSystems=SparkSys,SmallGreySSys
ImmuneToPsionics=yes
CanPassiveAquire=no ; Won't try to pick up own targets
CanRetaliate=no; Won't fire back when hit
MoveSound=MigMoveLoop
DieSound=
VoiceCrashing=MigVoiceDie
CrashingSound=IntruderDie
ImpactLandSound=GenAircraftCrash
Fighter=yes
ElitePrimary=Maverick3E
Trainable=no
DeathWeapon=BlimpBomb
DeathWeaponDamageModifier=.1;gs needs a death weapon or it will do one laser blast's worth of crash damage.  This gives control
FlyBy=true	;GEF Don't slow down over your target


; Soviet Spy Plane

[Maverick3]
Damage=750
ROF=10
Range=4
Projectile=AirToGroundMissile ;GEF was AAHeatSeeker2 ; was HeatSeeker
Speed=70
Warhead=MIGWH
Report=MigAttack
Burst=2
`;

const ini = new IniFile(RULES_INI);
const borisRules = new TechnoRules(ObjectType.Infantry, ini.getSection('BORIS'), 0, {});
const planeRules = new TechnoRules(ObjectType.Aircraft, ini.getSection('BPLN'), 1, {});
const weaponRules = new WeaponRules(ini.getSection('Maverick3'));
const audioVisual = new AudioVisualRules().readIni(ini.getSection('AudioVisual'));
const colorAdd = parseColorAdd(ini.getSection('ColorAdd')!);

const MAP_SIZE = { width: 30, height: 30 };
/**
 * The usable area of the fake maps, in TileCollection's dx/dy
 * (dx = rx - ry + 30, dy = rx + ry - 32): dx in [10, 50), dy in [-20, 14) --
 * a diamond in rx/ry, inside the 30x30 grid, like a real map's VisibleRect.
 * The north-edge lane's spawn cell (15, 0) sits just below its top side and
 * the south-edge one (15, 29) just above its bottom side.
 */
const USABLE = { x: 10, y: -20, width: 40, height: 34 };
const dxOf = (rx: number, ry: number) => rx - ry + MAP_SIZE.height;
const dyOf = (rx: number, ry: number) => rx + ry - MAP_SIZE.height - 2;
const isUsable = (rx: number, ry: number) => dxOf(rx, ry) >= USABLE.x && dxOf(rx, ry) < USABLE.x + USABLE.width &&
    dyOf(rx, ry) >= USABLE.y && dyOf(rx, ry) < USABLE.y + USABLE.height;
const TARGET_TILE = { x: 15, y: 15 };
// Player.startLocation is an INDEX into map.startingLocations (Game.ts, the
// MCV placement loop), never a coordinate pair.
const START_LOCATIONS = [
    { x: 1, y: 1 },
    { x: 28, y: 28 },
];
const START_NW = 0;
const START_SE = 1;

function makePlane(rules: any, owner: any, id: number, fired: any[], inBounds: (x: number, y: number) => boolean) {
    const tasks: any[] = [];
    const cancelled: any[] = [];
    const plane: any = {
        id,
        rules,
        owner,
        isDestroyed: false,
        isSpawned: false,
        direction: 0,
        zone: 0,
        onBridge: false,
        position: {
            tile: undefined as any,
            tileElevation: 0,
            worldPosition: { clone: () => ({}) },
            // Leptons off the tile centre; ObjectPosition.getMapPosition is the
            // tile corner plus the sub-cell offset (centre for subCell 0).
            offset: { x: 0, y: 0 },
            getMapPosition() {
                return new Vector2(this.tile.rx * 256 + 128 + this.offset.x, this.tile.ry * 256 + 128 + this.offset.y);
            },
        },
        get tile() {
            return this.position.tile;
        },
        traits: { find: () => undefined },
        // Techno.primaryWeapon is a getter over ArmedTrait; [BPLN]
        // Primary=Maverick3 so a real plane always carries one. The stand-in
        // mirrors the one bail Weapon.fire does before it makes a projectile
        // (Weapon.ts:458 - firer outside map.isWithinHardBounds).
        primaryWeapon: {
            name: 'Maverick3',
            fire: (target: any, engine: any) => {
                const tile = plane.position.tile;
                if (!inBounds(tile.rx, tile.ry)) {
                    return;
                }
                fired.push({ plane, target, engine });
            },
        },
        unitOrderTrait: {
            tasks,
            cancelled,
            // The real TaskRunner starts a group the first time it is the
            // front-most unfinished task; its children start one at a time as
            // the group is ticked, so only the first child (the move) is
            // running when a retarget lands. A group queued behind a
            // Cancelling one (it is blocking) stays NotStarted, children and
            // all, until the cancelled move has finished its stop manoeuvre.
            addTask: (task: any) => {
                const blocked = tasks.some((other: any) => other.status !== TaskStatus.Finished &&
                    other.status !== TaskStatus.Cancelled);
                if (!blocked) {
                    task.status = TaskStatus.Running;
                    task.children[0].status = TaskStatus.Running;
                }
                tasks.push(task);
            },
            removeTask: (task: any) => {
                const index = tasks.indexOf(task);
                if (index !== -1) {
                    tasks.splice(index, 1);
                }
            },
            // The real UnitOrderTrait.cancelAllTasks only flags the tasks; a
            // Cancelling group stays in the list and the TaskRunner keeps
            // ticking it, so its not-started children still get started and
            // ticked once the cancelled move finishes its stop manoeuvre.
            cancelAllTasks: () => {
                tasks.forEach((task: any) => {
                    task.cancel();
                    cancelled.push(task);
                });
            },
        },
    };
    return plane;
}

function makeFakeGame() {
    const tiles = new Map<string, any>();
    const tileAt = (x: number, y: number) => {
        const key = x + ':' + y;
        let tile = tiles.get(key);
        if (!tile) {
            // dx/dy as TileCollection numbers them: the screen-aligned
            // coordinates MapBounds' rectangles are expressed in.
            tile = { rx: x, ry: y, z: 0, dx: x - y + MAP_SIZE.height, dy: x + y - MAP_SIZE.height - 2 };
            tiles.set(key, tile);
        }
        return tile;
    };
    const inBounds = (x: number, y: number) => x >= 0 && y >= 0 && x < MAP_SIZE.width && y < MAP_SIZE.height;
    const dispatched: any[] = [];
    const spawned: any[] = [];
    const fired: any[] = [];
    let nextId = 1;
    return {
        currentTick: 0,
        tileAt,
        // Fixed low-bound stub: this file never asserts on the exact tintTicks
        // the airstrike pulse's stage-2 -> 3 transition (AirstrikeTintPulse.ts)
        // draws, only that the machine keeps moving, so a constant, non-throwing
        // return is enough here. AirstrikeTintPulse.test.ts pins the draw's own
        // bounds and inclusive range (15..25) against a controlled double.
        generateRandomInt: (min: number, max: number) => Math.floor((min + max) / 2),
        dispatched,
        spawned,
        fired,
        events: { dispatch: (event: any) => dispatched.push(event) },
        getWorld: () => ({ getAllObjects: () => [] }),
        rules: {
            missionControl: () => ({ rate: 0.016 }),
            audioVisual,
            colorAdd,
            general: { flightLevel: 800 },
            combatDamage: { maxDamage: 10000, c4Warhead: 'HE' },
            getObject: (name: string) => {
                if (name !== 'BPLN') {
                    throw new Error('unexpected aircraft type ' + name);
                }
                return planeRules;
            },
            getWeapon: (name: string) => {
                if (name !== 'Maverick3') {
                    throw new Error('unexpected weapon ' + name);
                }
                return weaponRules;
            },
            getWarhead: (name: string) => ({ name }),
        },
        map: {
            tileOccupation: { getBridgeOnTile: () => undefined },
            // The usable (visible) area, in dx/dy: a screen-aligned rectangle
            // inside the rx/ry grid, as on a real map (USABLE, below).
            mapBounds: { getLocalSize: () => USABLE },
            startingLocations: START_LOCATIONS,
            getTileZone: () => 0,
            isWithinHardBounds: (vec: any) => inBounds(vec.x / 256, vec.y / 256),
            tiles: {
                getMapSize: () => MAP_SIZE,
                getByMapCoords: (x: number, y: number) => (inBounds(x, y) ? tileAt(x, y) : undefined),
                getPlaceholderTile: (x: number, y: number) => tileAt(x, y),
            },
        },
        createUnitForPlayer: (rules: any, owner: any) => makePlane(rules, owner, nextId++, fired, inBounds),
        spawnObject: (obj: any, tile: any) => {
            obj.position.tile = tile;
            obj.isSpawned = true;
            spawned.push(obj);
        },
        unspawnObject: (obj: any) => {
            obj.isSpawned = false;
        },
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
    } as any;
}

function makeBoris(elite: boolean, options: { startLocation?: number; isAi?: boolean } = {}) {
    // An explicit `startLocation: undefined` stays undefined (a campaign house);
    // only an absent key takes the default.
    const startLocation = 'startLocation' in options ? options.startLocation : START_NW;
    const isAi = options.isAi ?? false;
    return {
        rules: borisRules,
        owner: { startLocation, isAi, edge: startLocation === START_SE ? 2 : -1, baseEdge: 0 },
        isDestroyed: false,
        veteranTrait: { isElite: () => elite },
    };
}

function makeBuilding(tile: any) {
    return {
        isDestroyed: false,
        isSpawned: true,
        isBuilding: () => true,
        centerTile: tile,
        position: { worldPosition: { clone: () => ({}) } },
        airstrikeMark: undefined as any,
    };
}

function tick(trait: any, boris: any, game: any, count = 1) {
    for (let i = 0; i < count; i++) {
        trait[NotifyTick.onTick](boris, game);
        game.currentTick++;
    }
}

function launch(elite: boolean, borisOptions?: { startLocation?: number; isAi?: boolean }) {
    const game = makeFakeGame();
    const trait = new AirstrikeTrait();
    const boris = makeBoris(elite, borisOptions);
    const building = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
    expect(trait.canStartMission(boris, building, game)).toBe(true);
    trait.startMission(boris, building, game);
    return { game, trait, boris, building };
}

describe('Boris airstrike - the six TechnoTypeClass keys (AC-1)', () => {
    test('AC-1 a [BORIS]-shaped section parses all six keys', () => {
        expect(borisRules.airstrikeTeam).toBe(2);
        expect(borisRules.eliteAirstrikeTeam).toBe(4);
        expect(borisRules.airstrikeTeamType).toBe('BPLN');
        expect(borisRules.eliteAirstrikeTeamType).toBe('BPLN');
        expect(borisRules.airstrikeRechargeTime).toBe(100);
        expect(borisRules.eliteAirstrikeRechargeTime).toBe(50);
    });

    test('AC-1 each Elite* key defaults to its non-elite counterpart', () => {
        const withoutElite = RULES_INI.split('\n')
            .filter((line) => !/^EliteAirstrike(Team|RechargeTime)=/.test(line))
            .join('\n');
        const rules = new TechnoRules(ObjectType.Infantry, new IniFile(withoutElite).getSection('BORIS'), 0, {});
        expect(rules.airstrikeTeam).toBe(2);
        expect(rules.eliteAirstrikeTeam).toBe(2);
        expect(rules.airstrikeRechargeTime).toBe(100);
        expect(rules.eliteAirstrikeRechargeTime).toBe(100);
        // EliteAirstrikeTeamType is still declared, so the type pair is untouched.
        expect(rules.eliteAirstrikeTeamType).toBe('BPLN');
    });

    test('AC-1 a type declaring none of the keys gets the retail zero defaults', () => {
        expect(planeRules.airstrikeTeam).toBe(0);
        expect(planeRules.eliteAirstrikeTeam).toBe(0);
        expect(planeRules.airstrikeTeamType).toBe('');
        expect(planeRules.airstrikeRechargeTime).toBe(0);
        expect(planeRules.eliteAirstrikeRechargeTime).toBe(0);
    });

    test('AC-1 [AudioVisual] carries the marker colour index and the two sounds', () => {
        expect(audioVisual.laserTargetColor).toBe(4);
        expect(audioVisual.airstrikeAttackVoice).toBe('MIGMove');
        expect(audioVisual.airstrikeAbortSound).toBe('MIGMissionAborted');
        // [ColorAdd] is indexed by declaration order; 4 is HighRed=24,0,0.
        expect(colorAdd[audioVisual.laserTargetColor]).toEqual([24, 0, 0]);
    });
});

describe('Boris airstrike - team size by elite state (AC-2)', () => {
    test('AC-2 a rookie Boris sends AirstrikeTeam planes', () => {
        const { trait, game } = launch(false);
        expect(trait.getPlanes().length).toBe(2);
        expect(game.spawned.length).toBe(2);
        expect(game.spawned.every((plane: any) => plane.rules === planeRules)).toBe(true);
    });

    test('AC-2 an elite Boris sends EliteAirstrikeTeam planes', () => {
        const { trait } = launch(true);
        expect(trait.getPlanes().length).toBe(4);
    });

    test('AC-2 the launch voice plays once, at the first plane', () => {
        const { game, trait } = launch(false);
        const sounds = game.dispatched.filter((event: any) => event instanceof TriggerSoundFxEvent);
        expect(sounds.length).toBe(1);
        expect(sounds[0].soundId).toBe('MIGMove');
        expect(sounds[0].tile).toBe(trait.getPlanes()[0].obj.tile);
    });
});

describe('Boris airstrike - the entry edge (SPEC-AIR-9)', () => {
    test('house edge AC-8 Boris enters on the house side even without a start location', () => {
        for (const startLocation of [START_NW, START_SE, undefined]) {
            const { trait, game } = launch(false, { startLocation });
            const side = startLocation === START_SE ? 2 : 0;
            const cells = edgeCells(side, game);
            for (const { obj } of trait.getPlanes()) {
                expect(cells.some(c => c.x === obj.tile.rx && c.y === obj.tile.ry)).toBe(true);
            }
        }
    });
});

describe('Boris airstrike - the recharge starts with the last plane (AC-3)', () => {
    test('AC-3 the clock is stamped when the last plane is gone and lasts AirstrikeRechargeTime', () => {
        const { game, trait, boris, building } = launch(false);
        expect(trait.isOnMission()).toBe(true);
        // A second designation on the same target while the planes are out is refused.
        expect(trait.canStartMission(boris, building, game)).toBe(false);
        tick(trait, boris, game, 20);
        const planes = trait.getPlanes().map((plane: any) => plane.obj);
        planes[0].isSpawned = false;
        trait[NotifyTick.onTick](boris, game);
        expect(trait.isOnMission()).toBe(true);
        expect(trait.getTeamDissolveFrame()).toBeUndefined();
        planes[1].isSpawned = false;
        game.currentTick = 60;
        trait[NotifyTick.onTick](boris, game);
        expect(trait.isOnMission()).toBe(false);
        expect(trait.getTeamDissolveFrame()).toBe(60);
        game.currentTick = 60 + 100 - 1;
        expect(trait.canStartMission(boris, building, game)).toBe(false);
        game.currentTick = 60 + 100;
        expect(trait.canStartMission(boris, building, game)).toBe(true);
    });

    test('AC-3 an elite Boris waits EliteAirstrikeRechargeTime instead', () => {
        const { game, trait, boris, building } = launch(true);
        for (const plane of trait.getPlanes()) {
            plane.obj.isSpawned = false;
        }
        game.currentTick = 40;
        trait[NotifyTick.onTick](boris, game);
        expect(trait.getTeamDissolveFrame()).toBe(40);
        game.currentTick = 40 + 50 - 1;
        expect(trait.canStartMission(boris, building, game)).toBe(false);
        game.currentTick = 40 + 50;
        expect(trait.canStartMission(boris, building, game)).toBe(true);
    });
});

describe('Boris airstrike - retarget in flight (AC-4, AC-5)', () => {
    test('AC-4 a different target re-points the planes instead of sending a new team', () => {
        const { game, trait, boris, building } = launch(false);
        const planesBefore = trait.getPlanes().map((plane: any) => plane.obj);
        const other = makeBuilding(game.tileAt(20, 18));
        expect(trait.canStartMission(boris, other, game)).toBe(true);
        trait.startMission(boris, other, game);
        expect(trait.getPlanes().map((plane: any) => plane.obj)).toEqual(planesBefore);
        expect(game.spawned.length).toBe(2);
        expect(trait.getTarget()).toBe(other);
        expect(building.airstrikeMark).toBeUndefined();
        expect(other.airstrikeMark.color).toEqual([24, 0, 0]);
    });

    // ResetTarget @0x41DA20 only swaps the target and the mission of each plane
    // with ammo (gamemd.exe.c:26421-26430): no stop. The re-point re-targets the
    // running flight in place, as the retreat does (SPEC-AIR-47), instead of
    // cancelling it into WingedLocomotor's ~120-tick stop manoeuvre.
    test('AC-4 the re-point re-targets the running flight: nothing cancelled, nothing queued', () => {
        const { game, trait, boris } = launch(false);
        const flights = trait.getPlanes().map((plane: any) => plane.flight);
        trait.startMission(boris, makeBuilding(game.tileAt(20, 18)), game);
        trait.getPlanes().forEach((plane: any, index: number) => {
            expect(plane.flight).toBe(flights[index]);
            expect(plane.obj.unitOrderTrait.cancelled.length).toBe(0);
            expect(plane.obj.unitOrderTrait.tasks).toEqual([plane.flight]);
            expect(plane.flight.children[0].status).toBe(TaskStatus.Running);
        });
    });

    test('AC-4 the re-pointed flight still ends the plane: its unspawn callback is the flight own', () => {
        const { game, trait, boris } = launch(false);
        trait.startMission(boris, makeBuilding(game.tileAt(20, 18)), game);
        for (const plane of trait.getPlanes()) {
            const children = plane.flight.children;
            const unspawn = children[children.length - 1];
            expect(unspawn).not.toBeInstanceOf(MoveTask);
            // What TaskRunner.tickChildren does once the last leg is flown.
            unspawn.status = TaskStatus.Running;
            unspawn.onTick(plane.obj);
            expect(plane.obj.isSpawned).toBe(false);
        }
        tick(trait, boris, game);
        expect(trait.getPlanes().length).toBe(0);
        expect(trait.isOnMission()).toBe(false);
    });

    function laneOf(flight: any) {
        return flight.children
            .filter((child: any) => child instanceof MoveTask)
            .map((child: any) => [child['targetTile'].rx, child['targetTile'].ry]);
    }

    test('AC-4 the re-pointed lane passes over the new target before the exit tile', () => {
        const { game, trait, boris } = launch(false);
        const other = makeBuilding(game.tileAt(20, 18));
        trait.startMission(boris, other, game);
        for (const plane of trait.getPlanes()) {
            const waypoints = laneOf(plane.flight);
            expect(waypoints.length).toBe(2);
            expect(waypoints[0]).toEqual([20, 18]);
            const [exitX, exitY] = waypoints[1];
            expect(exitX < 0 || exitY < 0 || exitX >= MAP_SIZE.width || exitY >= MAP_SIZE.height).toBe(true);
        }
    });

    // Round 2's sim halt: Task.cancel on a NotStarted task with children threw
    // when a second flare landed inside the stop window of the first re-point
    // (weekend play report, finding 1). Re-points no longer cancel at all;
    // repeated ones must keep the one flight and its two legs.
    test('AC-4 a second and a third re-point re-target the same flight and do not throw', () => {
        const { game, trait, boris } = launch(false);
        const flights = trait.getPlanes().map((plane: any) => plane.flight);
        trait.startMission(boris, makeBuilding(game.tileAt(20, 18)), game);
        expect(() => trait.startMission(boris, makeBuilding(game.tileAt(10, 22)), game)).not.toThrow();
        const fourth = makeBuilding(game.tileAt(22, 8));
        expect(() => trait.startMission(boris, fourth, game)).not.toThrow();
        expect(trait.getTarget()).toBe(fourth);
        trait.getPlanes().forEach((plane: any, index: number) => {
            expect(plane.flight).toBe(flights[index]);
            expect(plane.obj.unitOrderTrait.tasks).toEqual([plane.flight]);
            expect(plane.obj.unitOrderTrait.cancelled.length).toBe(0);
            expect(laneOf(plane.flight).length).toBe(2);
            expect(laneOf(plane.flight)[0]).toEqual([22, 8]);
        });
    });

    test('AC-5 a strike whose planes have spent different ammo is aborted, not re-aimed', () => {
        const { game, trait, boris, building } = launch(false);
        const planes = trait.getPlanes();
        // Put one plane over the target and leave the other on the map edge.
        planes[0].obj.position.tile = building.centerTile;
        tick(trait, boris, game, 11);
        expect(game.fired.length).toBe(2);
        expect(planes[0].ammo).toBe(0);
        expect(planes[1].ammo).toBe(1);
        const other = makeBuilding(game.tileAt(20, 18));
        trait.startMission(boris, other, game);
        expect(trait.getTarget()).toBeUndefined();
        expect(other.airstrikeMark).toBeUndefined();
        expect(building.airstrikeMark).toBeUndefined();
        expect(trait.getPlanes().every((plane: any) => plane.retreating)).toBe(true);
        expect(trait.getPlanes().every((plane: any) => plane.ammo === 0)).toBe(true);
    });
});

describe('Boris airstrike - the target marker (AC-6, AC-7)', () => {
    test('edition AC-5 an absent ColorAdd table gives a black marker', () => {
        const game = makeFakeGame();
        game.rules.colorAdd = [];
        const building = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
        new AirstrikeTrait().startMission(makeBoris(false), building, game);
        expect(building.airstrikeMark.color).toEqual([0, 0, 0]);
    });

    test('AC-6 the target carries the LaserTargetColor tint, not an animation', () => {
        const { game, trait, building } = launch(false);
        expect(building.airstrikeMark).toBeDefined();
        expect(building.airstrikeMark.color).toEqual([24, 0, 0]);
        // AC-2 (yr-airstrike-tint-pulse): StartAirstrikeTimer @0x70E300 writes
        // AirstrikeTintStage = 0 before it charges the timer, not 1.
        expect(building.airstrikeMark.tintStage).toBe(0);
        expect(building.airstrikeMark.timerTicks).toBe(100000);
        expect(building.airstrikeMark.source).toBe(trait);
        // Nothing but the launch sound is dispatched - no marker animation.
        expect(game.dispatched.every((event: any) => event instanceof TriggerSoundFxEvent)).toBe(true);
    });

    test('AC-6 the trait carries no RING1 flare and none of the four invented constants', () => {
        const source = readFileSync(import.meta.dir + '/../../game/gameobject/trait/AirstrikeTrait.ts', 'utf8');
        for (const name of ['RING1', 'STRIKE_DELAY_TICKS', 'PLANE_STAGGER_TICKS', 'BURST_INTERVAL_TICKS', 'OVERSHOOT_TILES']) {
            expect([name, source.split(name).length - 1]).toEqual([name, 0]);
        }
    });

    test('AC-7 losing the target mid-flight tears the strike down without a sound (SPEC-AIR-24)', () => {
        const { game, trait, boris, building } = launch(false);
        tick(trait, boris, game, 3);
        building.isDestroyed = true;
        trait[NotifyTick.onTick](boris, game);
        trait[NotifyTick.onTick](boris, game);
        const sounds = game.dispatched.filter((event: any) => event instanceof TriggerSoundFxEvent);
        expect(sounds.map((event: any) => event.soundId)).toEqual(['MIGMove']);
        expect(trait.getTarget()).toBeUndefined();
        expect(building.airstrikeMark).toBeUndefined();
        expect(trait.getPlanes().every((plane: any) => plane.retreating)).toBe(true);
    });
});

describe('Boris airstrike - the designator loses its target (SPEC-AIR-27)', () => {
    test('dropping the target mid-flight sends the planes home and keeps the strike on mission', () => {
        const { game, trait, boris, building } = launch(false);
        tick(trait, boris, game, 3);
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        expect(trait.getPlanes().every((plane: any) => plane.retreating)).toBe(true);
        expect(trait.getTarget()).toBeUndefined();
        expect(building.airstrikeMark).toBeUndefined();
        expect(trait.isOnMission()).toBe(true);
        // ClearTarget is silent: no abort sound on this path.
        const sounds = game.dispatched.filter((event: any) => event instanceof TriggerSoundFxEvent);
        expect(sounds.map((event: any) => event.soundId)).toEqual(['MIGMove']);
    });

    test('switching to a second building clears the strike, and the next flare re-points the same planes', () => {
        const { game, trait, boris, building } = launch(false);
        const planesBefore = trait.getPlanes().map((plane: any) => plane.obj);
        const other = makeBuilding(game.tileAt(20, 18));
        trait[NotifyTargetChange.onTargetChange](boris, game, other);
        expect(trait.getTarget()).toBeUndefined();
        expect(building.airstrikeMark).toBeUndefined();
        expect(trait.isOnMission()).toBe(true);
        expect(trait.canStartMission(boris, other, game)).toBe(true);
        trait.startMission(boris, other, game);
        expect(trait.getPlanes().map((plane: any) => plane.obj)).toEqual(planesBefore);
        expect(game.spawned.length).toBe(2);
        expect(trait.getTarget()).toBe(other);
        expect(other.airstrikeMark.color).toEqual([24, 0, 0]);
        expect(trait.getPlanes().every((plane: any) => !plane.retreating)).toBe(true);
    });

    test('after a run that left the target alive, dropping the target still clears the mark (F1)', () => {
        const { game, trait, boris, building } = launch(false);
        for (const plane of trait.getPlanes()) {
            plane.obj.isSpawned = false;
        }
        game.currentTick = 40;
        trait[NotifyTick.onTick](boris, game);
        // RemoveAircraft @0x41DC80 never touches Target: the mark outlives the team.
        expect(trait.isOnMission()).toBe(false);
        expect(trait.getTarget()).toBe(building);
        expect(building.airstrikeMark.source).toBe(trait);
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        expect(trait.getTarget()).toBeUndefined();
        expect(building.airstrikeMark).toBeUndefined();
        expect(trait.getTeamDissolveFrame()).toBe(40);
    });

    test('re-assigning the same target is a no-op', () => {
        const { game, trait, boris, building } = launch(false);
        trait[NotifyTargetChange.onTargetChange](boris, game, building);
        expect(trait.getTarget()).toBe(building);
        expect(building.airstrikeMark.source).toBe(trait);
        expect(trait.getPlanes().some((plane: any) => plane.retreating)).toBe(false);
        for (const plane of trait.getPlanes()) {
            expect(plane.obj.unitOrderTrait.cancelled.length).toBe(0);
        }
    });
});

describe('Boris airstrike - the designator dies (AC-12, SPEC-AIR-22, SPEC-AIR-23)', () => {
    test('a human-owned designator dying plays the abort sound and sends the planes home', () => {
        const { game, trait, boris, building } = launch(false, { isAi: false });
        tick(trait, boris, game, 3);
        const planes = trait.getPlanes().slice();
        trait[NotifyDestroy.onDestroy](boris, game);
        const sounds = game.dispatched.filter((event: any) => event instanceof TriggerSoundFxEvent);
        expect(sounds.map((event: any) => event.soundId)).toEqual(['MIGMove', 'MIGMissionAborted']);
        expect(sounds[1].tile).toBe(planes[0].obj.tile);
        expect(planes.every((plane: any) => plane.retreating)).toBe(true);
        expect(trait.getTarget()).toBeUndefined();
        expect(building.airstrikeMark).toBeUndefined();
        // Retail unlinks every plane and stamps the recharge clock.
        expect(trait.isOnMission()).toBe(false);
        expect(trait.getTeamDissolveFrame()).toBe(game.currentTick);
    });

    test('a destroyed designator that is then unspawned is handled once', () => {
        const { game, trait, boris } = launch(false, { isAi: false });
        trait[NotifyDestroy.onDestroy](boris, game);
        trait[NotifyUnspawn.onUnspawn](boris, game);
        const sounds = game.dispatched.filter((event: any) => event instanceof TriggerSoundFxEvent);
        expect(sounds.map((event: any) => event.soundId)).toEqual(['MIGMove', 'MIGMissionAborted']);
    });

    test('a designator going into limbo (transport, bunker) only clears its target, silently (F2)', () => {
        const { game, trait, boris, building } = launch(false, { isAi: false });
        tick(trait, boris, game, 3);
        const planes = trait.getPlanes().slice();
        trait[NotifyUnspawn.onUnspawn](boris, game);
        const sounds = game.dispatched.filter((event: any) => event instanceof TriggerSoundFxEvent);
        expect(sounds.map((event: any) => event.soundId)).toEqual(['MIGMove']);
        expect(planes.every((plane: any) => plane.retreating)).toBe(true);
        expect(trait.getTarget()).toBeUndefined();
        expect(building.airstrikeMark).toBeUndefined();
        expect(trait.isOnMission()).toBe(true);
        expect(trait.getTeamDissolveFrame()).toBeUndefined();
    });

    test('an AI-owned designator dying is silent', () => {
        const { game, trait, boris, building } = launch(false, { isAi: true });
        const planes = trait.getPlanes().slice();
        trait[NotifyDestroy.onDestroy](boris, game);
        const sounds = game.dispatched.filter((event: any) => event instanceof TriggerSoundFxEvent);
        expect(sounds.map((event: any) => event.soundId)).toEqual(['MIGMove']);
        expect(planes.every((plane: any) => plane.retreating)).toBe(true);
        expect(building.airstrikeMark).toBeUndefined();
    });
});

// Fixed position for staging the manual retreat tests.
const ENTRY_TILE = { x: TARGET_TILE.x, y: 0 };

function laneTiles(flight: any) {
    return flight.children
        .filter((child: any) => child instanceof MoveTask)
        .map((child: any) => [child['targetTile'].rx, child['targetTile'].ry]);
}

/** Put every plane on (x, y). */
function flyPlanesTo(trait: any, game: any, x: number, y: number) {
    for (const plane of trait.getPlanes()) {
        plane.obj.position.tile = game.tileAt(x, y);
    }
}

/**
 * The sim RNG as `AirstrikeTrait.retreatPlane` draws from it: every call is
 * recorded, and the value is the middle of the range, so the cell the retreat
 * picks is a known one.
 */
function recordRandom(game: any) {
    const calls: [number, number][] = [];
    game.generateRandomInt = (min: number, max: number) => {
        calls.push([min, max]);
        return Math.floor((min + max) / 2);
    };
    return calls;
}

/**
 * AircraftClass::Mission_Retreat @0x415A50
 * (`out/AircraftClass_Mission_Retreat_0x415A50.c`): a plane with no
 * destination gets `SetDestination(PickCellOnEdge(owner StartingEdge, empty,
 * empty, ...))`. PickCellOnEdge @0x4AA440 draws a position along that side of
 * the screen-aligned VisibleRect and keeps the first cell there OUTSIDE the
 * usable area (`out/MapClass_PickCellOnEdge_0x4AA440.c:110-133,223,269`). For a
 * default house that side is the top one: the cell is in one of the two
 * screen rows just above it (dy -22 or -21), inside its width.
 */
function expectAcrossTopSide(plane: any) {
    const lane = laneTiles(plane.flight);
    expect(lane.length).toBe(1);
    const [x, y] = lane[0];
    expect(isUsable(x, y)).toBe(false);
    expect(dyOf(x, y) >= USABLE.y - 2 && dyOf(x, y) < USABLE.y).toBe(true);
    expect(dxOf(x, y) >= USABLE.x && dxOf(x, y) < USABLE.x + USABLE.width).toBe(true);
    return lane[0];
}

describe('Boris airstrike - a broken channel sends every MiG to its own edge (AC-18, SPEC-AIR-30)', () => {
    // [BORIS] Secondary=Flare / [Flare] ROF=60 re-fires while the MiGs come in;
    // the wiki (kflow/sources/cnc-wiki-boris-wikitext.md:74) says the laser must
    // stay on the target "or the MiGs simply turn back". AirstrikeClass::ClearTarget
    // @0x41DB40 walks the plane chain and gives each plane mission 4 (Retreat),
    // SetTarget(NULL) and SetDestination(NULL) (`out/AirstrikeClass_ClearTarget_0x41DB40.c:28-31`).
    const breaks: [string, (ctx: any) => void][] = [
        ['the designator drops its target', ({ trait, boris, game }) => trait[NotifyTargetChange.onTargetChange](boris, game, undefined)],
        ['the designator switches target', ({ trait, boris, game }) => trait[NotifyTargetChange.onTargetChange](boris, game, makeBuilding(game.tileAt(20, 18)))],
        ['the designator goes into limbo (a transport or a bunker: unspawn)', ({ trait, boris, game }) => trait[NotifyUnspawn.onUnspawn](boris, game)],
        ['the designator dies', ({ trait, boris, game }) => trait[NotifyDestroy.onDestroy](boris, game)],
        ['the target itself is destroyed', ({ trait, boris, game, building }) => {
                building.isDestroyed = true;
                trait[NotifyTick.onTick](boris, game);
            }],
    ];

    for (const [label, breakChannel] of breaks) {
        test('AC-18 ' + label + ': every surviving plane heads for a cell on the owner edge', () => {
            const ctx = launch(false, { startLocation: START_NW });
            const { game, trait } = ctx;
            recordRandom(game);
            flyPlanesTo(trait, game, ENTRY_TILE.x, TARGET_TILE.y - 10);
            const planes = trait.getPlanes().slice();
            breakChannel(ctx);
            for (const plane of planes) {
                expect(plane.retreating).toBe(true);
                expectAcrossTopSide(plane);
                // The retreat runs on the plane's own order trait, so it
                // survives the designator's death.
                expect(plane.obj.unitOrderTrait.tasks).toContain(plane.flight);
            }
        });
    }

    // The round-3 engine let a plane within ~5.18 tiles of the target, or past
    // it, keep its outbound lane. Retail's Mission_Retreat has no distance test:
    // every plane gets the edge cell, wherever it is.
    const positions: [string, number][] = [
        ['ten tiles short of the target', TARGET_TILE.y - 10],
        ['inside the old 5.18-tile margin', TARGET_TILE.y - 4],
        ['over the target', TARGET_TILE.y],
        ['past the target, flying away from it', TARGET_TILE.y + 3],
        ['still on its entry tile', ENTRY_TILE.y],
    ];
    for (const [label, y] of positions) {
        test('AC-18 a plane ' + label + ' turns for the owner edge too', () => {
            const ctx = launch(false, { startLocation: START_NW });
            const { game, trait, building } = ctx;
            recordRandom(game);
            flyPlanesTo(trait, game, ENTRY_TILE.x, y);
            const planes = trait.getPlanes().slice();
            building.isDestroyed = true;
            trait[NotifyTick.onTick](ctx.boris, game);
            for (const plane of planes) {
                expect(plane.retreating).toBe(true);
                expectAcrossTopSide(plane);
            }
        });
    }

    test('AC-18 each plane draws its own cell along the edge, from the sim RNG', () => {
        // PickCellOnEdge runs inside Mission_Retreat, once per plane: two planes
        // of one team head for two independent cells of the same edge.
        const ctx = launch(true, { startLocation: START_NW });
        const { game, trait, boris } = ctx;
        const draws = [3, 20, 9, 23];
        const calls: [number, number][] = [];
        game.generateRandomInt = (min: number, max: number) => {
            calls.push([min, max]);
            return draws[calls.length - 1];
        };
        flyPlanesTo(trait, game, ENTRY_TILE.x, TARGET_TILE.y - 6);
        const planes = trait.getPlanes().slice();
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        // One draw per plane, over the 40 positions along the top side
        // (dx 10..49), each one cell: the draw count is one, deterministic.
        expect(calls).toEqual(planes.map(() => [0, USABLE.width - 1]));
        const exits = planes.map((plane: any) => expectAcrossTopSide(plane));
        // The candidates run along the side by dx, so the draw picks the place.
        exits.forEach((exit: number[], index: number) => {
            expect(dxOf(exit[0], exit[1])).toBe(USABLE.x + draws[index]);
        });
    });

    test('AC-18 the edge is the owner edge: Edge=2 retreats south', () => {
        const ctx = launch(false, { startLocation: START_SE });
        const { game, trait, boris } = ctx;
        recordRandom(game);
        const planes = trait.getPlanes().slice();
        // Wherever the plane is - here north of the target, i.e. on the far side
        // from its own edge - the retreat cell is on the owner's edge.
        flyPlanesTo(trait, game, TARGET_TILE.x, TARGET_TILE.y - 4);
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        for (const plane of planes) {
            const [x, y] = laneTiles(plane.flight)[0];
            // Across the bottom side: one of the two screen rows just below it.
            expect(isUsable(x, y)).toBe(false);
            expect(dyOf(x, y) >= USABLE.y + USABLE.height && dyOf(x, y) < USABLE.y + USABLE.height + 2).toBe(true);
        }
    });

    test('AC-18 a plane already gone gets no retreat flight', () => {
        const ctx = launch(false, { startLocation: START_NW });
        const { game, trait, boris } = ctx;
        recordRandom(game);
        flyPlanesTo(trait, game, ENTRY_TILE.x, TARGET_TILE.y - 10);
        const planes = trait.getPlanes().slice();
        planes[0].obj.isSpawned = false;
        const goneTarget = laneTiles(planes[0].flight)[0];
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        expect(laneTiles(planes[0].flight)[0]).toEqual(goneTarget);
        expectAcrossTopSide(planes[1]);
    });
});

describe('Boris airstrike - the retreat cell is just outside the usable area, on the owner side (AC-18, SPEC-AIR-30)', () => {
    // The fake grid is wider than its usable area (USABLE, a diamond in rx/ry),
    // as a real map's is: drawing along the rx/ry grid line would put most
    // cells far outside the map toward the diamond's corners.
    test('AC-18 every destination is a cell just above the top side, one draw per plane, none outside the grid diamond corners', () => {
        const ctx = launch(true, { startLocation: START_NW });
        const { game, trait, boris } = ctx;
        const draws = [0, 13, 27, 39];
        const calls: [number, number][] = [];
        game.generateRandomInt = (min: number, max: number) => {
            calls.push([min, max]);
            return draws[calls.length - 1];
        };
        const positions = [[4, 14], [10, 8], [15, 10], [20, 16]];
        trait.getPlanes().forEach((plane: any, index: number) => {
            plane.obj.position.tile = game.tileAt(positions[index][0], positions[index][1]);
            expect(isUsable(positions[index][0], positions[index][1])).toBe(true);
        });
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        expect(calls).toEqual([[0, 39], [0, 39], [0, 39], [0, 39]]);
        trait.getPlanes().forEach((plane: any, index: number) => {
            const [x, y] = expectAcrossTopSide(plane);
            expect(dxOf(x, y)).toBe(USABLE.x + draws[index]);
            // Just outside: the cell one step back toward the map is usable
            // (or, at the side's ends, at least inside its width).
            expect(isUsable(x + 1, y + 1) || dxOf(x, y) === USABLE.x || dxOf(x, y) === USABLE.x + USABLE.width - 1).toBe(true);
        });
    });

    test('AC-18 a plane already standing on its drawn cell is sent one cell further out, not left on its inbound flight', () => {
        const { game, trait, boris } = launch(false, { startLocation: START_NW });
        game.generateRandomInt = (min: number, max: number) => Math.floor((min + max) / 2);
        // The middle of the top side's 40 candidates is dx 29: dy -21 (dx and
        // dy share a parity), i.e. the cell (5, 6).
        expect([dxOf(5, 6), dyOf(5, 6)]).toEqual([29, -21]);
        for (const plane of trait.getPlanes()) {
            plane.obj.position.tile = game.tileAt(5, 6);
        }
        const inbound = trait.getPlanes().map((plane: any) => laneTiles(plane.flight)[0]);
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        trait.getPlanes().forEach((plane: any, index: number) => {
            const lane = laneTiles(plane.flight);
            expect(lane[0]).not.toEqual(inbound[index]);
            // One cell further up the screen: dy - 2.
            expect(lane[0]).toEqual([4, 5]);
        });
    });
});

describe('Boris airstrike - the retreat takes over the running flight (AC-19, SPEC-AIR-47)', () => {
    // Retail's ClearTarget sets the new mission and nulls the destination in the
    // same call, and Mission_Retreat hands out the edge cell on the plane's next
    // mission update: there is no stop manoeuvre in between. Cancelling the
    // launch MoveTask here would queue the retreat behind the cancel's own
    // ~120-tick stop manoeuvre, so the trait re-targets the running move instead.
    test('AC-19 the launch flight is re-targeted in place: nothing cancelled, nothing queued', () => {
        const ctx = launch(false, { startLocation: START_NW });
        const { game, trait, boris } = ctx;
        recordRandom(game);
        flyPlanesTo(trait, game, ENTRY_TILE.x, TARGET_TILE.y - 10);
        const planes = trait.getPlanes().slice();
        const launchFlights = planes.map((plane: any) => plane.flight);
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        planes.forEach((plane: any, index: number) => {
            expect(plane.flight).toBe(launchFlights[index]);
            expect(plane.obj.unitOrderTrait.cancelled.length).toBe(0);
            expect(plane.obj.unitOrderTrait.tasks).toEqual([plane.flight]);
            const move = plane.flight.children[0];
            expect(move).toBeInstanceOf(MoveTask);
            expect(move.status).toBe(TaskStatus.Running);
            expectAcrossTopSide(plane);
        });
    });

    test('AC-19 a re-pointed flight drops its queued legs: the retreat is the only move left', () => {
        // ResetTarget lays a two-leg flight (target, then exit). A retreat while
        // its first leg runs must not leave the second leg queued behind it.
        const ctx = launch(false, { startLocation: START_NW });
        const { game, trait, boris } = ctx;
        recordRandom(game);
        flyPlanesTo(trait, game, ENTRY_TILE.x, TARGET_TILE.y - 10);
        trait.startMission(boris, makeBuilding(game.tileAt(20, 18)), game);
        for (const plane of trait.getPlanes()) {
            expect(laneTiles(plane.flight).length).toBe(2);
        }
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        for (const plane of trait.getPlanes()) {
            expectAcrossTopSide(plane);
            expect(plane.flight.children.length).toBe(2);
            expect(plane.flight.children[1]).not.toBeInstanceOf(MoveTask);
        }
    });

    // The real UnitOrderTrait starts a task on the plane's next tick, so a
    // break on the very tick the flight was issued finds it NotStarted. Nothing
    // runs yet, so nothing has to stop: the flight is replaced, not cancelled
    // (Task.cancel on a NotStarted group with children throws).
    test('AC-19 a break before the flight has started replaces it and does not throw', () => {
        const ctx = launch(false, { startLocation: START_NW });
        const { game, trait, boris } = ctx;
        recordRandom(game);
        flyPlanesTo(trait, game, ENTRY_TILE.x, TARGET_TILE.y - 10);
        const planes = trait.getPlanes().slice();
        const issued = planes.map((plane: any) => {
            plane.flight.status = TaskStatus.NotStarted;
            plane.flight.children[0].status = TaskStatus.NotStarted;
            return plane.flight;
        });
        expect(() => trait[NotifyTargetChange.onTargetChange](boris, game, undefined)).not.toThrow();
        planes.forEach((plane: any, index: number) => {
            expect(plane.flight).not.toBe(issued[index]);
            expect(plane.obj.unitOrderTrait.cancelled.length).toBe(0);
            expect(plane.obj.unitOrderTrait.tasks).toEqual([plane.flight]);
            expectAcrossTopSide(plane);
        });
    });
});
describe('Boris airstrike - volley and departure (SPEC-AIR-61)', () => {
    for (const reason of ['break', 'kill', 'death', 'limbo']) {
        test('AC-4 a ' + reason + ' before departure draws only one cell per plane', () => {
            const { game, trait, boris, building } = launch(false);
            flyPlanesTo(trait, game, TARGET_TILE.x, TARGET_TILE.y);
            const planes = [...trait.getPlanes()];
            const calls = recordRandom(game);
            // The target mark's pulse draws from [-5, 5].
            const drawn = () => calls.filter(([min]) => min === 0);
            tick(trait, boris, game, 11);
            expect(drawn()).toEqual([[0, 2], [0, 2]]);
            if (reason === 'break') trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
            if (reason === 'kill') {
                building.isDestroyed = true;
                tick(trait, boris, game);
            }
            if (reason === 'death') trait[NotifyDestroy.onDestroy](boris, game);
            if (reason === 'limbo') trait[NotifyUnspawn.onUnspawn](boris, game);
            for (const plane of planes) {
                expectAcrossTopSide(plane);
                expect(plane.leaveTick).toBeUndefined();
            }
            if (reason === 'break' || reason === 'kill') tick(trait, boris, game, 30);
            expect(drawn().slice(2)).toEqual([[0, USABLE.width - 1], [0, USABLE.width - 1]]);
        });
    }

    for (const reason of ['break', 'kill']) {
        test('5.5bd AC-4 a ' + reason + ' inside ROF turns the planes at T + ROF + 1, with no jitter draw', () => {
            const { game, trait, boris, building } = launch(false);
            flyPlanesTo(trait, game, TARGET_TILE.x, TARGET_TILE.y);
            const planes = [...trait.getPlanes()];
            const inbound = laneTiles(planes[0].flight);
            tick(trait, boris, game, 5);
            expect(game.fired.length).toBe(4);
            const calls = recordRandom(game);
            const drawn = () => calls.filter(([min]) => min === 0);
            if (reason === 'break') trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
            else building.isDestroyed = true;
            tick(trait, boris, game, 6);
            expect(laneTiles(planes[0].flight)).toEqual(inbound);
            expect(planes.map((plane: any) => [plane.ammo, plane.retreating])).toEqual([[0, false], [0, false]]);
            expect(drawn()).toEqual([]);
            tick(trait, boris, game);
            for (const plane of planes) expectAcrossTopSide(plane);
            tick(trait, boris, game, 40);
            expect(drawn()).toEqual([[0, USABLE.width - 1], [0, USABLE.width - 1]]);
        });
    }

    for (const reason of ['death', 'limbo']) {
        test('5.5bd AC-4 a designator ' + reason + ' inside ROF turns the planes at once: nothing ticks them later', () => {
            const { game, trait, boris } = launch(false);
            flyPlanesTo(trait, game, TARGET_TILE.x, TARGET_TILE.y);
            const planes = [...trait.getPlanes()];
            tick(trait, boris, game, 5);
            if (reason === 'death') trait[NotifyDestroy.onDestroy](boris, game);
            else trait[NotifyUnspawn.onUnspawn](boris, game);
            for (const plane of planes) expectAcrossTopSide(plane);
        });
    }

    test('5.5bd AC-4 a designator that enters limbo after a recall inside ROF still turns the planes', () => {
        const { game, trait, boris } = launch(false);
        flyPlanesTo(trait, game, TARGET_TILE.x, TARGET_TILE.y);
        const planes = [...trait.getPlanes()];
        tick(trait, boris, game, 5);
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        expect(planes.map((plane: any) => plane.retreating)).toEqual([false, false]);
        trait[NotifyUnspawn.onUnspawn](boris, game);
        for (const plane of planes) expectAcrossTopSide(plane);
    });

    for (const recalled of [false, true]) {
        test('AC-4 a re-aim inside ROF keeps the team, and nobody fires twice, recalled=' + recalled, () => {
            const { game, trait, boris, building } = launch(false);
            const planes = [...trait.getPlanes()];
            planes[0].obj.position.tile = building.centerTile;
            tick(trait, boris, game, 5);
            expect(game.fired.length).toBe(2);
            if (recalled) trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
            const other = makeBuilding(game.tileAt(20, 18));
            trait.startMission(boris, other, game);
            expect(trait.getTarget()).toBe(other);
            expect(planes.map((plane: any) => [plane.ammo, plane.retreating])).toEqual([[1, false], [1, false]]);
            planes[0].obj.position.tile = planes[1].obj.position.tile = other.centerTile;
            tick(trait, boris, game, 60);
            const count = (plane: any) => game.fired.filter((shot: any) => shot.plane === plane.obj).length;
            expect(planes.map(count)).toEqual([2, 2]);
            for (const plane of planes) expectAcrossTopSide(plane);
        });
    }

    test('AC-2 the second missile leaves the opposite wing', () => {
        const { game, trait, boris, building } = launch(false);
        const plane = trait.getPlanes()[0].obj;
        plane.position.tile = building.centerTile;
        Object.assign(plane, {
            art: { turretOffset: 0 }, isAircraft: () => true, isBuilding: () => false, isVehicle: () => false,
        });
        plane.primaryWeapon = Object.assign(Object.create(Weapon.prototype), {
            gameObject: plane, rules: weaponRules, projectileRules: { iniRot: 5 },
            flh: { lateral: 100, forward: 25, vertical: 0 }, distributedFireAngle: 0,
            getMuzzleFacing: () => 0, resetCooldown: () => {}, afterShot: () => {},
            houseFirepowerFactor: () => 1,
        });
        const offsets: number[] = [];
        game.createProjectile = () => ({
            isAircraft: () => false,
            position: {
                moveToLeptons: () => {}, worldPosition: { x: 1000, y: 0, z: 1000 },
                moveByLeptons3: (v: any) => offsets.push(v.x),
            },
        });
        tick(trait, boris, game);
        expect(offsets).toEqual([100, -100]);
    });

    for (const jitter of [0, 2]) {
        test('AC-3 leave at tick +' + (25 + jitter) + ' after the volley', () => {
            const { game, trait, boris } = launch(false);
            game.currentTick = 100;
            flyPlanesTo(trait, game, TARGET_TILE.x, TARGET_TILE.y);
            const plane = trait.getPlanes()[0];
            const inbound = laneTiles(plane.flight);
            const draws: number[] = [];
            game.generateRandomInt = (min: number, max: number) => {
                if (min === 0) draws.push(max);
                return max === 2 ? jitter : min;
            };
            tick(trait, boris, game, 11);
            expect(draws).toEqual([2, 2]);
            if (!jitter) trait.startMission(boris, makeBuilding(game.tileAt(20, 18)), game);
            tick(trait, boris, game, 14 + jitter);
            expect(laneTiles(plane.flight)).toEqual(inbound);
            expect(draws).toEqual([2, 2]);
            tick(trait, boris, game);
            expectAcrossTopSide(plane);
            expect(plane.retreating).toBe(true);
            tick(trait, boris, game, 30);
            expect(draws).toEqual([2, 2, USABLE.width - 1, USABLE.width - 1]);
        });
    }
});
describe('Boris airstrike - the bombing run is the plane firing (AC-15, SPEC-AIR-31)', () => {
    test('AC-15 the run fires the plane own primary weapon, at the target', () => {
        const { game, trait, boris, building } = launch(false);
        const planes = trait.getPlanes();
        planes[0].obj.position.tile = building.centerTile;
        tick(trait, boris, game);
        expect(game.fired.length).toBe(2);
        const shot = game.fired[0];
        // The firer is the plane, not Boris: that is what puts the projectile
        // at the plane's artmd.ini [BPLN] PrimaryFireFLH and what makes
        // Weapon.fire's hard-bounds bail (Weapon.ts:458) read the plane's own
        // position. A plane inside bounds fires.
        expect(shot.plane).toBe(planes[0].obj);
        expect(shot.plane.primaryWeapon.name).toBe('Maverick3');
        expect(shot.target).toEqual({ obj: building, tile: building.centerTile });
        expect(shot.engine).toBe(game);
    });

    test('AC-1 / AC-15 Burst=2 shots leave the plane at ammo 0 in one tick', () => {
        const { game, trait, boris, building } = launch(false);
        const planes = trait.getPlanes();
        planes[0].obj.position.tile = building.centerTile;
        tick(trait, boris, game);
        expect(game.fired.length).toBe(2);
        expect(game.fired.every((shot: any) => shot.plane === planes[0].obj)).toBe(true);
        tick(trait, boris, game, 9);
        expect(planes[0].ammo).toBe(1);
        tick(trait, boris, game);
        expect(planes[0].ammo).toBe(0);
        tick(trait, boris, game, 30);
        expect(game.fired.length).toBe(2);
    });

    test('AC-15 the trait builds no Warhead of its own', () => {
        const source = readFileSync(import.meta.dir + '/../../game/gameobject/trait/AirstrikeTrait.ts', 'utf8');
        expect(source.includes('new Warhead(')).toBe(false);
    });

    test('AC-15 a retreating plane never fires', () => {
        const { game, trait, boris, building } = launch(false);
        const planes = trait.getPlanes();
        planes[0].obj.position.tile = building.centerTile;
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        tick(trait, boris, game, 30);
        expect(game.fired.length).toBe(0);
    });
});

/**
 * A flight world for the real movement path: the real TileCollection,
 * TileOccupation, ObjectPosition, MoveTrait, UnitOrderTrait (TaskRunner) and
 * MoveTask, with the WingedLocomotor that LocomotorFactory builds for
 * `[BPLN] Locomotor={4A582746-...}`. Only the airstrike's own collaborators
 * (rules, events, the weapon) are stand-ins. The planes the trait spawns here
 * fly exactly the way a MiG in the running game does, so a retreat that waits
 * behind a stop manoeuvre shows up as a plane that slows down and loiters.
 */
function makeFlightWorld() {
    const { width, height } = MAP_SIZE;
    const tiles: any[] = [];
    const tilesByRxy: any[] = new Array(width * height);
    for (let ry = 0; ry < height; ry++) {
        for (let rx = 0; rx < width; rx++) {
            const tile = {
                rx, ry, dx: rx - ry + height, dy: rx + ry - height - 2, z: 0, rampType: 0, id: rx + '_' + ry,
                landType: LandType.Clear, onBridgeLandType: undefined, terrainType: TerrainType.Clear,
            };
            tiles.push(tile);
            tilesByRxy[rx + ry * width] = tile;
        }
    }
    const inBounds = (x: number, y: number) => x >= 0 && y >= 0 && x < width && y < height;
    const collection: any = Object.create(TileCollection.prototype);
    collection.tiles = tiles;
    collection.tilesByRxy = tilesByRxy;
    collection.rSize = { width, height };
    collection.getByMapCoords = (x: number, y: number) => (inBounds(x, y) ? tilesByRxy[x + y * width] : undefined);
    collection.getMapSize = () => MAP_SIZE;
    const occupation = new TileOccupation(collection);
    const mapBounds = {
        isWithinBounds: (tile: any) => !!tile && inBounds(tile.rx, tile.ry),
        onLocalResize: { subscribe: () => {} },
        getLocalSize: () => USABLE,
    };
    const fired: any[] = [];
    const dispatched: any[] = [];
    let nextId = 1;
    const game: any = {
        currentTick: 0,
        fired,
        dispatched,
        tileAt: (x: number, y: number) => collection.getByMapCoords(x, y) ?? collection.getPlaceholderTile(x, y),
        generateRandomInt: (min: number, max: number) => Math.floor((min + max) / 2),
        events: { dispatch: (event: any) => dispatched.push(event) },
        traits: { filter: () => [] },
        getWorld: () => ({ getAllObjects: () => [] }),
        rules: {
            missionControl: () => ({ rate: 0.016 }),
            audioVisual,
            colorAdd,
            general: { flightLevel: 800 },
            getObject: () => planeRules,
            getWeapon: () => weaponRules,
        },
        map: {
            tiles: collection,
            tileOccupation: occupation,
            mapBounds,
            technosByTile: { updateObject: () => {} },
            startingLocations: START_LOCATIONS,
            getTileZone: () => 0,
            isWithinBounds: (tile: any) => mapBounds.isWithinBounds(tile),
            clampWithinBounds: (tile: any) => collection.getByMapCoords(
                Math.max(0, Math.min(width - 1, tile.rx)), Math.max(0, Math.min(height - 1, tile.ry))),
            isWithinHardBounds: (vec: any) => inBounds(Math.floor(vec.x / 256), Math.floor(vec.y / 256)),
        },
        createUnitForPlayer: (rules: any, owner: any) => {
            const position = new ObjectPosition(collection, occupation as any);
            const plane: any = {
                id: nextId++, name: 'BPLN', rules, owner,
                isSpawned: false, isDestroyed: false, isCrashing: false,
                position, zone: ZoneType.Air, direction: 0, onBridge: false, roll: 0, pitch: 0,
                crusher: false, crateBonuses: { speed: 1, firepower: 1 },
                traits: { find: () => undefined, filter: () => [] },
                get tile() { return position.tile; },
                get tileElevation() { return position.tileElevation; },
                getFoundation: () => ({ width: 1, height: 1 }),
                isUnit: () => true, isAircraft: () => true, isVehicle: () => false, isInfantry: () => false,
                isBuilding: () => false, isOverlay: () => false, isTerrain: () => false, isTechno: () => true,
                isSmudge: () => false,
                resetGuardModeToIdle: () => {},
                primaryWeapon: {
                    name: 'Maverick3',
                    fire: (target: any) => fired.push({
                        plane, target, tick: game.currentTick, at: position.getMapPosition(),
                    }),
                },
            };
            plane.moveTrait = new MoveTrait(plane, occupation as any);
            plane.unitOrderTrait = new UnitOrderTrait(plane);
            return plane;
        },
        spawnObject: (obj: any, tile: any) => {
            obj.position.tile = tile;
            obj.position.subCell = 0;
            obj.isSpawned = true;
            occupation.occupyTileRange(obj.tile, obj);
        },
        unspawnObject: (obj: any) => {
            occupation.unoccupyTileRange(obj.tile, obj);
            obj.isSpawned = false;
        },
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
    };
    return game;
}

/** One sim tick in the order the world runs it: every plane's tasks, then the trait. */
function flightTick(game: any, trait: any, boris: any, planes: any[]) {
    for (const plane of planes) {
        if (plane.isSpawned) {
            plane.unitOrderTrait[NotifyTick.onTick](plane, game);
            plane.moveTrait[NotifyTick.onTick](plane, game);
        }
    }
    trait[NotifyTick.onTick](boris, game);
    game.currentTick++;
}

/** Launch a rookie pair at (15, 15) from the north edge of the flight world. */
function launchFlight(target = TARGET_TILE) {
    const game = makeFlightWorld();
    const trait = new AirstrikeTrait();
    const boris = makeBoris(false, { startLocation: START_NW });
    const building = makeBuilding(game.tileAt(target.x, target.y));
    const random = game.generateRandomInt;
    game.generateRandomInt = () => 30; // top side, near the start of the test flight column
    trait.startMission(boris, building, game);
    game.generateRandomInt = random;
    const planes = trait.getPlanes().map((plane: any) => plane.obj);
    expect(planes.length).toBe(2);
    return { game, trait, boris, building, planes };
}

/** Horizontal speed in leptons a tick, off the velocity the locomotor set. */
const horizSpeed = (plane: any) => Math.hypot(plane.moveTrait.velocity.x, plane.moveTrait.velocity.z);
/** The plane's along-lane coordinate (the lane is column 15, flown southward). */
const laneY = (plane: any) => plane.position.getMapPosition().y;
const TARGET_CENTRE_Y = (TARGET_TILE.y + 0.5) * 256;

describe('Boris airstrike - the retreat over real ticks (AC-18, AC-19; MoveTask + WingedLocomotor)', () => {
    test('AC-19 the retreat starts on the teardown tick: the plane holds its speed and turns at once', () => {
        const { game, trait, boris, planes } = launchFlight();
        // Fly in until both planes are at cruise and ~7 tiles short of the target.
        while (laneY(planes[0]) < TARGET_CENTRE_Y - 7 * 256) {
            flightTick(game, trait, boris, planes);
            expect(game.currentTick).toBeLessThan(400);
        }
        const cruise = planeRules.speed;
        expect(horizSpeed(planes[0])).toBeCloseTo(cruise, 6);
        const breakY = planes.map(laneY);
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        // Teardown tick: the plane's own current task is still the flight, and
        // it is running, not cancelling - nothing stands between the plane and
        // its new destination.
        for (const plane of planes) {
            const task: any = plane.unitOrderTrait.getCurrentTask();
            expect(task).toBe(trait.getPlanes().find((entry: any) => entry.obj === plane)!.flight);
            expect(task.status).toBe(TaskStatus.Running);
            expect(task.children[0].status).toBe(TaskStatus.Running);
        }
        const speeds: number[] = [];
        const directions: number[] = [planes[0].direction];
        for (let i = 0; i < 90; i++) {
            flightTick(game, trait, boris, planes);
            speeds.push(...planes.filter((plane: any) => plane.isSpawned).map(horizSpeed));
            directions.push(planes[0].direction);
        }
        // A stop manoeuvre (WingedLocomotor's cancel branch heads for the
        // plane's own tile and brakes into it) would drop the speed; a turn at
        // cruise keeps it.
        expect(Math.min(...speeds)).toBeGreaterThan(cruise * 0.99);
        // The heading changes on the first tick after the teardown...
        expect(directions[1]).not.toBe(directions[0]);
        // ...and within the half-turn time (180 / [BPLN] ROT=2 -> 2.8125 deg a
        // tick = 64 ticks, plus slack) the plane is flying back north.
        expect(planes.every((plane: any, index: number) => laneY(plane) < breakY[index])).toBe(true);
        expect(planes.every((plane: any) => !plane.isSpawned || plane.moveTrait.velocity.z < 0)).toBe(true);
    });

    test('5.5bd AC-2 a re-aimed plane crosses its new target at cruise and leaves', () => {
        const { game, trait, boris, planes } = launchFlight();
        while (laneY(planes[0]) < TARGET_CENTRE_Y - 6 * 256) {
            flightTick(game, trait, boris, planes);
            expect(game.currentTick).toBeLessThan(400);
        }
        const other = game.tileAt(18, 17);
        trait.startMission(boris, makeBuilding(other), game);
        const speeds: number[] = [];
        const closest = planes.map(() => Infinity);
        for (let i = 0; i < 1000 && planes.some((plane: any) => plane.isSpawned); i++) {
            flightTick(game, trait, boris, planes);
            planes.forEach((plane: any, index: number) => {
                if (!plane.isSpawned) return;
                speeds.push(horizSpeed(plane));
                const at = plane.position.getMapPosition();
                closest[index] = Math.min(closest[index], Math.hypot(at.x - (other.rx + 0.5) * 256, at.y - (other.ry + 0.5) * 256));
            });
        }
        expect(planes.every((plane: any) => !plane.isSpawned)).toBe(true);
        expect(game.fired.length).toBe(4);
        expect(Math.max(...closest)).toBeLessThan(256);
        expect(Math.min(...speeds)).toBeGreaterThan(planeRules.speed * 0.99);
    });

    for (const side of [0, 1, 2, 3]) {
        test('5.5bd AC-3 every exit cell ends the flight at cruise, one inside the turning circle too, side ' + side, () => {
            const beyond = [
                (tile: any) => tile.dy < USABLE.y,
                (tile: any) => tile.dx >= USABLE.x + USABLE.width,
                (tile: any) => tile.dy >= USABLE.y + USABLE.height,
                (tile: any) => tile.dx < USABLE.x,
            ][side];
            const cells = edgeCells(side, makeFlightWorld());
            expect(cells.length).toBe(side % 2 ? USABLE.height : USABLE.width);
            for (const cell of cells) {
                // Recalled 2-6 cells inside the side: some of its cells lie inside the turning circle.
                const [target, recallAt] = [
                    [TARGET_TILE, 3], [{ x: 26, y: 15 }, 9.5], [{ x: 26, y: 25 }, 17.5], [{ x: 1, y: 25 }, 17.5],
                ][side] as [typeof TARGET_TILE, number];
                const { game, trait, boris, planes } = launchFlight(target);
                while (laneY(planes[0]) < recallAt * 256) flightTick(game, trait, boris, planes);
                boris.owner.edge = side;
                trait.getRetreatCells = () => [cell];
                trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
                const speeds: number[] = [];
                const lastTile = new Map<any, any>();
                let ticks = 0;
                for (; ticks < 1000 && planes.some((plane: any) => plane.isSpawned); ticks++) {
                    flightTick(game, trait, boris, planes);
                    for (const plane of planes) {
                        if (!plane.isSpawned) continue;
                        speeds.push(horizSpeed(plane));
                        lastTile.set(plane, plane.tile);
                    }
                }
                expect({ cell: [cell.x, cell.y], left: ticks < 1000, over: planes.every((plane: any) => beyond(lastTile.get(plane))) })
                    .toEqual({ cell: [cell.x, cell.y], left: true, over: true });
                expect(Math.min(...speeds)).toBeGreaterThan(planeRules.speed * 0.99);
            }
        });
    }

    test('5.5bd AC-2 planes recalled in the border, before they flew in, still take a new target', () => {
        const { game, trait, boris, planes } = launchFlight({ x: 4, y: 15 });
        for (let i = 0; i < 2; i++) flightTick(game, trait, boris, planes);
        expect(planes.every((plane: any) => plane.tile.dy < USABLE.y)).toBe(true);
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        for (let i = 0; i < 12; i++) flightTick(game, trait, boris, planes);
        const other = makeBuilding(game.tileAt(18, 17));
        trait.startMission(boris, other, game);
        expect(trait.getPlanes().map((plane: any) => plane.obj)).toEqual(planes);
        for (let i = 0; i < 1000 && planes.some((plane: any) => plane.isSpawned); i++) flightTick(game, trait, boris, planes);
        expect(game.fired.length).toBe(4);
        expect(planes.every((plane: any) => !plane.isSpawned)).toBe(true);
    });

    test('5.5bd AC-3 a MiG that crosses another edge in its turn still flies home over its own', () => {
        const { game, trait, boris, planes } = launchFlight({ x: 1, y: 20 });
        const lastTile = new Map<any, any>();
        let crossedLeft = 0;
        for (let i = 0; i < 1500 && planes.some((plane: any) => plane.isSpawned); i++) {
            flightTick(game, trait, boris, planes);
            for (const plane of planes) {
                if (!plane.isSpawned) continue;
                lastTile.set(plane, plane.tile);
                if (plane.tile.dx < USABLE.x && plane.tile.dy >= USABLE.y) crossedLeft++;
            }
        }
        expect(game.fired.length).toBe(4);
        expect(planes.every((plane: any) => !plane.isSpawned)).toBe(true);
        expect(crossedLeft).toBeGreaterThan(0);
        for (const plane of planes) expect(lastTile.get(plane).dy).toBeLessThan(USABLE.y);
    });

    test('AC-3 a completed run turns home and leaves over the owner edge without teardown', () => {
        const { game, trait, boris, planes } = launchFlight();
        // Let both planes fire their run and fly on past the target.
        while (laneY(planes[0]) < TARGET_CENTRE_Y + 2 * 256) {
            flightTick(game, trait, boris, planes);
            expect(game.currentTick).toBeLessThan(400);
        }
        const firedBefore = game.fired.length;
        expect(firedBefore).toBe(4);
        const breakY = planes.map(laneY);
        const lastSeen = new Map<any, number>();
        const lastTile = new Map<any, any>();
        for (let i = 0; i < 1500 && planes.some((plane: any) => plane.isSpawned); i++) {
            flightTick(game, trait, boris, planes);
            for (const plane of planes) {
                if (plane.isSpawned) {
                    lastSeen.set(plane, plane.position.getMapPosition().y);
                    lastTile.set(plane, plane.tile);
                }
            }
        }
        expect(planes.every((plane: any) => !plane.isSpawned)).toBe(true);
        planes.forEach((plane: any, index: number) => {
            // Back across the target row and out across the TOP side of the
            // usable area, the owner's, instead of on out the far side it was
            // heading for.
            expect(lastSeen.get(plane)!).toBeLessThan(breakY[index]);
            expect(lastTile.get(plane).dy).toBeLessThan(USABLE.y);
        });
        // Retreating planes never fire, not even over the target.
        expect(game.fired.length).toBe(firedBefore);
        expect(trait.isOnMission()).toBe(false);
    });
});

describe('Boris airstrike - the release distance is the weapon range (AC-21, SPEC-AIR-48)', () => {
    // A Fighter=yes plane (`[BPLN] Fighter=yes`) goes straight to the firing
    // state of AircraftClass::Mission_Attack @0x417FE0 and fires when
    // GetFireError is OK (`out/AircraftClass_Mission_Attack_0x417FE0.c:172-189,
    // 246-282`). That ends in IsCloseEnough @0x6F77B0, which gives an airborne
    // firer the target's own height (`out/TechnoClass_IsCloseEnough_ReSource_0x6F77B0.c:62-63`)
    // and then compares the distance with WeaponTypeClass Range in leptons
    // (`out/TechnoClass_InRange_0x6F7220.c:46,138-143`). The target is the cell
    // under the building's centre (Launch @0x41D860 -> MapClass::GetCellAt).
    // [Maverick3] Range=4 -> 1024 leptons, horizontal.
    const RANGE_LEPTONS = 4 * 256;

    /** Put the first plane `leptons` north of the target cell's centre, on its column. */
    function placeNorthOfTarget(trait: any, game: any, leptons: number) {
        const plane = trait.getPlanes()[0].obj;
        const y = (TARGET_TILE.y + 0.5) * 256 - leptons;
        plane.position.tile = game.tileAt(TARGET_TILE.x, Math.floor(y / 256));
        plane.position.offset = { x: 0, y: y - (Math.floor(y / 256) + 0.5) * 256 };
        return plane;
    }

    test('AC-21 a plane exactly Range (1024 leptons) from the target cell centre releases', () => {
        const { game, trait, boris } = launch(false);
        placeNorthOfTarget(trait, game, RANGE_LEPTONS);
        tick(trait, boris, game);
        expect(game.fired.length).toBe(2);
    });

    test('AC-21 one lepton further out it holds its fire', () => {
        const { game, trait, boris } = launch(false);
        placeNorthOfTarget(trait, game, RANGE_LEPTONS + 1);
        tick(trait, boris, game);
        expect(game.fired.length).toBe(0);
    });

    test('AC-21 the distance is Euclidean, not a tile ring: 3 tiles across and 3 along is out of range', () => {
        // sqrt(3^2 + 3^2) * 256 = 1086 leptons > 1024, although the Chebyshev
        // tile distance (3) is inside Range=4.
        const { game, trait, boris } = launch(false);
        const plane = trait.getPlanes()[0].obj;
        plane.position.tile = game.tileAt(TARGET_TILE.x - 3, TARGET_TILE.y - 3);
        tick(trait, boris, game);
        expect(game.fired.length).toBe(0);
        plane.position.tile = game.tileAt(TARGET_TILE.x - 2, TARGET_TILE.y - 3);
        tick(trait, boris, game);
        expect(game.fired.length).toBe(2);
    });

    // The window below is an ENGINE property: our release check runs every
    // tick. Retail's Fighter loop (state 4 -> 5 -> 1) re-tests on a
    // mission-control delay plus Random(0,2) frames
    // (`out/AircraftClass_Mission_Attack_0x417FE0.c:340-343,397-401,650-653`),
    // so a retail first shot can fall a few frames deeper inside Range; that
    // cadence is a known divergence (SPEC-AIR-48), not what this pins.
    test('AC-21 over real ticks the first release falls within one tick of travel inside Range', () => {
        const { game, trait, boris, planes } = launchFlight();
        while (!game.fired.length) {
            flightTick(game, trait, boris, planes);
            expect(game.currentTick).toBeLessThan(400);
        }
        const centre = new Vector2((TARGET_TILE.x + 0.5) * 256, TARGET_CENTRE_Y);
        for (const shot of game.fired) {
            const distance = shot.at.clone().sub(centre).length();
            expect(distance).toBeLessThanOrEqual(RANGE_LEPTONS);
            expect(distance).toBeGreaterThan(RANGE_LEPTONS - planeRules.speed);
        }
    });
});

describe('Boris airstrike - the team spreads across its entry edge (SPEC-AIR-32)', () => {
    // HouseClass::SendAirstrikePlanes @0x65E850 calls MapClass::NearByLocation
    // @0x56DC20 once PER PLANE inside the spawn loop
    // (out/HouseClass_SendAirstrikePlanes_0x65E850.c:55-56, loop :39-99) with a
    // 4-cell search radius: the edge point is the team's, the cell is each
    // plane's, so the team comes in spread instead of stacked.
    const NEARBY_RADIUS_TILES = 4;

    const entryTiles = (trait: any) => trait.getPlanes().map((plane: any) => plane.lane.fromTile);

    test('house edge AC-10 SPEC-AIR-32 one draw anchors the team at the end of the edge', () => {
        const game = makeFakeGame();
        const trait = new AirstrikeTrait();
        const boris = makeBoris(true);
        let draws = 0;
        game.generateRandomInt = (min, max) => draws++ === 0 ? min : max;
        trait.startMission(boris, makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y)), game);
        const tiles = entryTiles(trait);
        expect(draws).toBe(1);
        expect(new Set(tiles.map((tile: any) => tile.dx)).size).toBe(4);
        expect(tiles.every((tile: any) => Math.abs(tile.dx - tiles[0].dx) <= NEARBY_RADIUS_TILES)).toBe(true);
    });

    test('SPEC-AIR-32 a rookie pair spawns on two different cells', () => {
        const { trait } = launch(false, { startLocation: START_NW });
        const tiles = entryTiles(trait);
        expect(tiles.length).toBe(2);
        expect(new Set(tiles.map((tile: any) => tile.rx + ':' + tile.ry)).size).toBe(2);
    });

    test('SPEC-AIR-32 an elite four spawns on four different cells of the same edge', () => {
        const { trait } = launch(true, { startLocation: START_NW });
        const tiles = entryTiles(trait);
        expect(tiles.length).toBe(4);
        expect(new Set(tiles.map((tile: any) => tile.rx + ':' + tile.ry)).size).toBe(4);
        // The edge stays the strike's (SPEC-AIR-9); only the cell along it varies.
        expect(tiles.every((tile: any) => [USABLE.y - 1, USABLE.y - 2].includes(tile.dy))).toBe(true);
        expect(tiles.every((tile: any) => Math.abs(tile.dx - tiles[0].dx) <= NEARBY_RADIUS_TILES)).toBe(true);
    });

    test('SPEC-AIR-32 the fan keeps widening instead of repeating a cell', () => {
        // Retail's per-plane NearByLocation returns a FREE cell and never hands
        // out the same one twice; a modded AirstrikeTeam past the 4-cell radius
        // must widen the fan, not fold it back onto cells already used.
        const { game, trait } = launch(false, { startLocation: START_NW });
        const candidates = edgeCells(0, game);
        const used = new Set<number>();
        const cells = new Set<string>();
        for (let index = 0; index < 12; index++) {
            const cell = trait['spreadEntryPoint'](candidates, 19, used);
            cells.add(cell.x + ':' + cell.y);
        }
        expect(cells.size).toBe(12);
    });

    test('SPEC-AIR-32 every plane of the spread still flies its own lane over the target', () => {
        const { trait } = launch(true, { startLocation: START_NW });
        for (const plane of trait.getPlanes()) {
            expect(plane.lane.targetTile.rx).toBe(TARGET_TILE.x);
            const [exitX, exitY] = laneTiles(plane.flight)[0];
            expect(exitX < 0 || exitY < 0 || exitX >= MAP_SIZE.width || exitY >= MAP_SIZE.height).toBe(true);
            // The lane runs from the plane's own cell THROUGH the target: past
            // the target, not short of it.
            expect(exitY).toBeGreaterThan(TARGET_TILE.y);
        }
    });
});

describe('Boris airstrike - the designator is only picked against a CanC4 building (SPEC-AIR-33)', () => {
    // TechnoClass::SelectWeapon @0x6F3330 gates the airstrike branch on
    // WhatAmI()==6 AND BuildingTypeClass+0x1577, which the key table pins to
    // CanC4 (gamemd.exe.asm:164732):
    // out/TechnoClass_SelectWeapon_0x6F3330.c:119-135.
    const attackTrait = new AttackTrait({} as any, {} as any);
    const game: any = { areFriendly: () => false };
    const weapon = (name: string, airstrike: boolean) => ({
        rules: { name },
        warhead: { rules: { airstrike } },
        targeting: { canTarget: () => true },
    });
    const flare = weapon('Flare', true);
    const akm = weapon('AKM', false);
    // Stock [BORIS]: Primary=AKM, Secondary=Flare; getAvailableWeapons hands
    // the pair over primary-first and the chooser picks a slot of it.
    const designator: any = { rules: { airstrikeTeamType: 'BPLN' }, owner: {}, primaryWeapon: akm, secondaryWeapon: flare };
    const weapons = [akm, flare];
    const building = (canC4: boolean, rules: any = {}) => ({
        isBuilding: () => true, isInfantry: () => false, isVehicle: () => false,
        isAircraft: () => false, isTechno: () => true,
        rules: { canC4, armor: undefined, ...rules }, owner: {},
    });
    const select = (target: any) =>
        attackTrait.selectWeaponFromList(designator, target, {}, weapons, game, false, false, false);

    test('SPEC-AIR-33 a CanC4=yes building gets the designator', () => {
        expect(select(building(true))).toBe(flare);
    });

    test('SPEC-AIR-33 a CanC4=no building falls through to the rifle', () => {
        expect(select(building(false))).toBe(akm);
    });

    test('SPEC-AIR-33 a building that is both ResourceGatherer and ResourceDestination (a deployed Slave Miner) gets the rifle', () => {
        // SelectWeapon c:625738-743: BuildingType+0x5ED / +0x5EC.
        expect(select(building(true, { resourceGatherer: true, resourceDestination: true }))).toBe(akm);
        expect(select(building(true, { resourceGatherer: true }))).toBe(flare);
        expect(select(building(true, { resourceDestination: true }))).toBe(flare);
    });

    test('SPEC-AIR-33 a target that is not a building never gets the designator', () => {
        const infantry: any = {
            isBuilding: () => false, isInfantry: () => true, isVehicle: () => false,
            isAircraft: () => false, isTechno: () => true,
            rules: { canC4: true, armor: undefined }, owner: {},
        };
        expect(select(infantry)).toBe(akm);
    });
});

describe('Boris airstrike - the target mark inherits to another live strike (AC-1..AC-10)', () => {
    // AirstrikeClass::ClearTarget @0x41DB40 walks AirstrikeClass::Array (the
    // live-instance registry a designator's ctor/dtor maintain, see
    // out/AirstrikeClass_ctor_0x41D380.c:22-26) for another instance whose own
    // Target is the same building. SlaveMinerTrait's own candidate scan
    // (context.getWorld().getAllObjects()) is this engine's equivalent
    // registry, so the fake designator below carries a `traits.find` that
    // hands back its own AirstrikeTrait, the way a real Techno's trait
    // container would.
    function makeGameWithWorld() {
        const game = makeFakeGame();
        const worldObjects: any[] = [];
        game.getWorld = () => ({ getAllObjects: () => worldObjects.slice() });
        return { game, worldObjects };
    }

    // Every call makes a brand new owner object (via makeBoris), so two
    // strikes from two calls already stand for two different houses - the
    // scan never has to be told they are hostile or allied.
    function strikeOn(game: any, building: any, worldObjects: any[], options?: { elite?: boolean; startLocation?: number }) {
        const trait = new AirstrikeTrait();
        const designator: any = makeBoris(options?.elite ?? false, { startLocation: options?.startLocation ?? START_NW });
        designator.traits = { find: (cls: any) => (cls === AirstrikeTrait ? trait : undefined) };
        trait.startMission(designator, building, game);
        worldObjects.push(designator);
        return { trait, designator };
    }

    test('SPEC-AIR-34 releasing a marked building hands the mark to another live strike still aimed at it', () => {
        const { game, worldObjects } = makeGameWithWorld();
        const building = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
        const { trait: keeper } = strikeOn(game, building, worldObjects);
        const { trait: holder, designator: holderDesignator } = strikeOn(game, building, worldObjects);
        expect(building.airstrikeMark.source).toBe(holder);
        holder[NotifyTargetChange.onTargetChange](holderDesignator, game, undefined);
        expect(holder.getTarget()).toBeUndefined();
        expect(keeper.getTarget()).toBe(building);
        expect(building.airstrikeMark).toBeDefined();
        expect(building.airstrikeMark.source).toBe(keeper);
    });

    test('SPEC-AIR-35 releasing a marked building with no other live strike aimed at it removes the mark', () => {
        const { game, worldObjects } = makeGameWithWorld();
        const building = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
        const { trait: holder, designator: holderDesignator } = strikeOn(game, building, worldObjects);
        expect(building.airstrikeMark.source).toBe(holder);
        holder[NotifyTargetChange.onTargetChange](holderDesignator, game, undefined);
        expect(building.airstrikeMark).toBeUndefined();
    });

    test('SPEC-AIR-36 the inherited mark colour is the global LaserTargetColor, regardless of house - even a hostile one', () => {
        const { game, worldObjects } = makeGameWithWorld();
        const building = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
        // Two unrelated houses (nothing links them as allies): the scan's
        // predicate never reads an owner at all.
        const { trait: enemy } = strikeOn(game, building, worldObjects, { startLocation: START_NW });
        const { trait: holder, designator: holderDesignator } = strikeOn(game, building, worldObjects, { startLocation: START_SE });
        expect(holder).not.toBe(enemy);
        holder[NotifyTargetChange.onTargetChange](holderDesignator, game, undefined);
        expect(building.airstrikeMark.source).toBe(enemy);
        expect(building.airstrikeMark.color).toEqual([24, 0, 0]);
    });

    test('SPEC-AIR-37 with two or more live candidates the mark goes to the last one in world enumeration order', () => {
        const { game, worldObjects } = makeGameWithWorld();
        const building = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
        const { trait: first } = strikeOn(game, building, worldObjects);
        const { trait: second } = strikeOn(game, building, worldObjects);
        const { trait: holder, designator: holderDesignator } = strikeOn(game, building, worldObjects);
        expect(building.airstrikeMark.source).toBe(holder);
        holder[NotifyTargetChange.onTargetChange](holderDesignator, game, undefined);
        // Both `first` and `second` still target the building; the retail scan
        // never breaks on the first match, it keeps reassigning through the
        // whole array, so the LATER-appearing designator (`second`) wins.
        expect(building.airstrikeMark.source).toBe(second);
        expect(building.airstrikeMark.source).not.toBe(first);
    });

    test('SPEC-AIR-44 a designator that dies after its run leaves no mark behind', () => {
        const { game, worldObjects } = makeGameWithWorld();
        const building = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
        const { trait, designator } = strikeOn(game, building, worldObjects);
        for (const plane of trait.getPlanes()) {
            plane.obj.isSpawned = false;
        }
        game.currentTick = 60;
        trait[NotifyTick.onTick](designator, game);
        expect(trait.isOnMission()).toBe(false);
        expect(building.airstrikeMark.source).toBe(trait);
        // Game.destroyObject: onDestroy, then unspawnObject.
        trait[NotifyDestroy.onDestroy](designator, game);
        trait[NotifyUnspawn.onUnspawn](designator, game);
        expect(building.airstrikeMark).toBeUndefined();
        expect(trait.getTarget()).toBeUndefined();
    });
    test('SPEC-AIR-38 a candidate that already finished its own run still inherits the mark', () => {
        const { game, worldObjects } = makeGameWithWorld();
        const building = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
        const { trait: finished, designator: finishedDesignator } = strikeOn(game, building, worldObjects);
        for (const plane of finished.getPlanes()) {
            plane.obj.isSpawned = false;
        }
        game.currentTick = 60;
        finished[NotifyTick.onTick](finishedDesignator, game);
        // RemoveAircraft never touches Target: the finished strike still
        // targets the building, but is no longer on its mission.
        expect(finished.isOnMission()).toBe(false);
        expect(finished.getTarget()).toBe(building);
        const { trait: holder, designator: holderDesignator } = strikeOn(game, building, worldObjects);
        expect(building.airstrikeMark.source).toBe(holder);
        holder[NotifyTargetChange.onTargetChange](holderDesignator, game, undefined);
        expect(building.airstrikeMark.source).toBe(finished);
    });

    test('SPEC-AIR-39 the inherited mark keeps its timerTicks unchanged', () => {
        const { game, worldObjects } = makeGameWithWorld();
        const building = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
        const { trait: keeper } = strikeOn(game, building, worldObjects);
        const { trait: holder, designator: holderDesignator } = strikeOn(game, building, worldObjects);
        // Simulate an aged mark: frames have already ticked off the timer.
        building.airstrikeMark.timerTicks = 43210;
        holder[NotifyTargetChange.onTargetChange](holderDesignator, game, undefined);
        expect(building.airstrikeMark.source).toBe(keeper);
        expect(building.airstrikeMark.timerTicks).toBe(43210);
    });

    test('SPEC-AIR-40 the inherited mark keeps its tintStage unchanged', () => {
        const { game, worldObjects } = makeGameWithWorld();
        const building = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
        const { trait: keeper } = strikeOn(game, building, worldObjects);
        const { trait: holder, designator: holderDesignator } = strikeOn(game, building, worldObjects);
        // Simulate a mark part-way through its tint animation.
        building.airstrikeMark.tintStage = 3;
        holder[NotifyTargetChange.onTargetChange](holderDesignator, game, undefined);
        expect(building.airstrikeMark.source).toBe(keeper);
        expect(building.airstrikeMark.tintStage).toBe(3);
    });

    test('SPEC-AIR-41 marking an already-marked building again replaces the mark instead of inheriting it', () => {
        const { game, worldObjects } = makeGameWithWorld();
        const building = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
        const { trait: first } = strikeOn(game, building, worldObjects);
        // Age the first mark so a preserved value would be observably different
        // from a fresh one.
        building.airstrikeMark.timerTicks = 1;
        building.airstrikeMark.tintStage = 9;
        const { trait: second } = strikeOn(game, building, worldObjects);
        expect(first.getTarget()).toBe(building);
        expect(building.airstrikeMark.source).toBe(second);
        expect(building.airstrikeMark.timerTicks).toBe(100000);
        // AC-2 (yr-airstrike-tint-pulse): a fresh mark starts on stage 0.
        expect(building.airstrikeMark.tintStage).toBe(0);
    });

    test('SPEC-AIR-42 a candidate whose designator is no longer in the world does not inherit the mark', () => {
        const { game, worldObjects } = makeGameWithWorld();
        const building = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
        const { trait: goneCandidate, designator: goneDesignator } = strikeOn(game, building, worldObjects);
        // The designator's own dtor drops it from AirstrikeClass::Array; here
        // that is simply no longer being enumerated by getAllObjects().
        worldObjects.splice(worldObjects.indexOf(goneDesignator), 1);
        const { trait: holder, designator: holderDesignator } = strikeOn(game, building, worldObjects);
        expect(goneCandidate.getTarget()).toBe(building);
        holder[NotifyTargetChange.onTargetChange](holderDesignator, game, undefined);
        expect(building.airstrikeMark).toBeUndefined();
    });

    test('SPEC-AIR-43 retargeting the same strike to a new building clears the old mark without handing it off', () => {
        const { game, worldObjects } = makeGameWithWorld();
        const buildingA = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
        const buildingB = makeBuilding(game.tileAt(20, 18));
        const { trait: other } = strikeOn(game, buildingA, worldObjects);
        const { trait: mover, designator: moverDesignator } = strikeOn(game, buildingA, worldObjects);
        expect(buildingA.airstrikeMark.source).toBe(mover);
        expect(other.getTarget()).toBe(buildingA);
        // ResetTarget, not ClearTarget: no array scan on this path at all.
        mover.startMission(moverDesignator, buildingB, game);
        expect(mover.getTarget()).toBe(buildingB);
        expect(buildingA.airstrikeMark).toBeUndefined();
        expect(buildingB.airstrikeMark.source).toBe(mover);
        expect(other.getTarget()).toBe(buildingA);
    });
});

describe('Airstrike tint pulse - timer and stage plumbing (yr-airstrike-tint-pulse)', () => {
    test('AC-1 timerTicks counts down by one every tick while the mark stands', () => {
        const { game, trait, boris, building } = launch(false);
        expect(building.airstrikeMark.timerTicks).toBe(100000);
        tick(trait, boris, game, 7);
        expect(building.airstrikeMark.timerTicks).toBe(100000 - 7);
    });

    test('AC-2 a freshly placed mark starts on tint stage 0', () => {
        const { building } = launch(false);
        expect(building.airstrikeMark.tintStage).toBe(0);
    });

    test('AC-18 the pulse keeps advancing after the run finishes and onMission drops', () => {
        const { game, trait, boris, building } = launch(false);
        for (const plane of trait.getPlanes()) {
            plane.obj.isSpawned = false;
        }
        game.currentTick = 60;
        trait[NotifyTick.onTick](boris, game);
        // RemoveAircraft @0x41DC80 never touches Target: the mark outlives the team.
        expect(trait.isOnMission()).toBe(false);
        expect(building.airstrikeMark).toBeDefined();
        const timerBefore = building.airstrikeMark.timerTicks;
        tick(trait, boris, game, 20);
        // The gate at @0x70E920 checks WhatAmI()/Airstrike/Target only, never
        // IsOnMission, so the countdown and the stage automaton both keep moving.
        expect(building.airstrikeMark.timerTicks).toBe(timerBefore - 20);
        expect(building.airstrikeMark.tintStage).toBeGreaterThan(0);
    });

    test('AC-19 a mark handed to a surviving strike via releaseTarget keeps pulsing without a restart', () => {
        const game = makeFakeGame();
        const worldObjects: any[] = [];
        game.getWorld = () => ({ getAllObjects: () => worldObjects.slice() });
        const building = makeBuilding(game.tileAt(TARGET_TILE.x, TARGET_TILE.y));

        const keeperTrait = new AirstrikeTrait();
        const keeperDesignator = makeBoris(false, { startLocation: START_NW });
        keeperDesignator.traits = { find: (cls: any) => (cls === AirstrikeTrait ? keeperTrait : undefined) };
        keeperTrait.startMission(keeperDesignator, building, game);
        worldObjects.push(keeperDesignator);

        const holderTrait = new AirstrikeTrait();
        const holderDesignator = makeBoris(false, { startLocation: START_SE });
        holderDesignator.traits = { find: (cls: any) => (cls === AirstrikeTrait ? holderTrait : undefined) };
        holderTrait.startMission(holderDesignator, building, game);
        worldObjects.push(holderDesignator);
        expect(building.airstrikeMark.source).toBe(holderTrait);

        // Prove the pulse actually ran before the hand-off, so the checks below
        // cannot pass on a mark that was never moving in the first place.
        tick(holderTrait, holderDesignator, game, 20);
        expect(building.airstrikeMark.timerTicks).toBe(100000 - 20);
        expect(building.airstrikeMark.tintStage).toBeGreaterThan(0);
        const timerBefore = building.airstrikeMark.timerTicks;
        const stageBefore = building.airstrikeMark.tintStage;
        const ticksBefore = building.airstrikeMark.tintTicks;

        // AirstrikeClass::ClearTarget @0x41DB40 only ever rewrites `source`.
        holderTrait[NotifyTargetChange.onTargetChange](holderDesignator, game, undefined);
        expect(building.airstrikeMark.source).toBe(keeperTrait);
        expect(building.airstrikeMark.timerTicks).toBe(timerBefore);
        expect(building.airstrikeMark.tintStage).toBe(stageBefore);
        expect(building.airstrikeMark.tintTicks).toBe(ticksBefore);

        // And the pulse carries on afterwards, now driven by the new owner.
        tick(keeperTrait, keeperDesignator, game, 5);
        expect(building.airstrikeMark.timerTicks).toBe(timerBefore - 5);
    });
});
