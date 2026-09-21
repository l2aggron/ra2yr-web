import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { readFileSync } from 'fs';
import { AirstrikeTrait } from '@/game/gameobject/trait/AirstrikeTrait';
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
import { parseColorAdd } from '@/game/rules/ColorAdd';
import { ObjectType } from '@/engine/type/ObjectType';
import { TriggerSoundFxEvent } from '@/game/event/TriggerSoundFxEvent';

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
        position: { tile: undefined as any, tileElevation: 0, worldPosition: { clone: () => ({}) } },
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
            tile = { rx: x, ry: y, z: 0 };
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
        generateRandomInt: (min: number, max: number) => min,
        dispatched,
        spawned,
        fired,
        events: { dispatch: (event: any) => dispatched.push(event) },
        getWorld: () => ({ getAllObjects: () => [] }),
        rules: {
            audioVisual,
            colorAdd,
            general: { flightLevel: 800 },
            combatDamage: { c4Warhead: 'HE' },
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

function makeBoris(elite: boolean, { startLocation = START_NW, isAi = false } = {}) {
    return {
        rules: borisRules,
        owner: { startLocation, isAi },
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
    test('a north-west start sends the team in from the north or west edge', () => {
        const { trait } = launch(false, { startLocation: START_NW });
        const tile = trait.getPlanes()[0].obj.tile;
        expect(tile.rx === 0 || tile.ry === 0).toBe(true);
    });

    test('a south-east start sends the team in from the south or east edge', () => {
        const { trait } = launch(false, { startLocation: START_SE });
        const tile = trait.getPlanes()[0].obj.tile;
        expect([tile.rx, tile.ry, tile.rx === MAP_SIZE.width - 1 || tile.ry === MAP_SIZE.height - 1]).toEqual([tile.rx, tile.ry, true]);
    });

    test('an owner without a start location gets the edge nearest the target', () => {
        const { trait } = launch(false, { startLocation: undefined as any });
        expect(trait.getPlanes().length).toBe(2);
        const tile = trait.getPlanes()[0].obj.tile;
        expect(tile.rx === 0 || tile.ry === 0 || tile.rx === MAP_SIZE.width - 1 || tile.ry === MAP_SIZE.height - 1).toBe(true);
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
        // Every plane got a fresh flight towards the new target.
        for (const plane of planesBefore) {
            expect(plane.unitOrderTrait.cancelled.length).toBe(1);
            expect(plane.unitOrderTrait.tasks.length).toBe(2);
            expect(plane.unitOrderTrait.tasks[0].isCancelling()).toBe(true);
        }
    });

    test('AC-4 the superseded flight finishing its cancelled move does not unspawn the plane', () => {
        const { game, trait, boris } = launch(false);
        const other = makeBuilding(game.tileAt(20, 18));
        trait.startMission(boris, other, game);
        for (const plane of trait.getPlanes()) {
            const superseded = plane.obj.unitOrderTrait.cancelled[0];
            // What TaskRunner.tickChildren does once the cancelled MoveTask has
            // finished: the group's next child is started and ticked.
            const oldUnspawn = superseded.children[superseded.children.length - 1];
            oldUnspawn.status = TaskStatus.Running;
            oldUnspawn.onTick(plane.obj);
            expect(plane.obj.isSpawned).toBe(true);
        }
        tick(trait, boris, game);
        expect(trait.getPlanes().length).toBe(2);
        expect(trait.isOnMission()).toBe(true);
    });

    test('AC-4 the re-pointed lane passes over the new target before the exit tile', () => {
        const { game, trait, boris } = launch(false);
        const other = makeBuilding(game.tileAt(20, 18));
        trait.startMission(boris, other, game);
        for (const plane of trait.getPlanes()) {
            const flight = plane.obj.unitOrderTrait.tasks[1];
            const waypoints = flight.children
                .filter((child: any) => child instanceof MoveTask)
                .map((child: any) => [child['targetTile'].rx, child['targetTile'].ry]);
            expect(waypoints.length).toBe(2);
            expect(waypoints[0]).toEqual([20, 18]);
            const [exitX, exitY] = waypoints[1];
            expect(exitX < 0 || exitY < 0 || exitX >= MAP_SIZE.width || exitY >= MAP_SIZE.height).toBe(true);
        }
    });

    // Task.cancel on a NotStarted task with children sets Cancelled and throws
    // "Should't have any children before starting a task"; Game.update has no
    // catch, so before the fix a second flare inside the ~120-tick stop window
    // halted the sim (weekend play report, finding 1).
    function laneOf(flight: any) {
        return flight.children
            .filter((child: any) => child instanceof MoveTask)
            .map((child: any) => [child['targetTile'].rx, child['targetTile'].ry]);
    }

    test('AC-4 a second re-point before the first re-point group starts does not throw', () => {
        const { game, trait, boris } = launch(false);
        const second = makeBuilding(game.tileAt(20, 18));
        const third = makeBuilding(game.tileAt(10, 22));
        trait.startMission(boris, second, game);
        expect(() => trait.startMission(boris, third, game)).not.toThrow();
        expect(trait.getTarget()).toBe(third);
        for (const plane of trait.getPlanes()) {
            const tasks = plane.obj.unitOrderTrait.tasks;
            // The original flight is still Cancelling; the superseded NotStarted
            // group is gone from the list; the live flight is the newest one.
            expect(tasks.length).toBe(2);
            expect(tasks[0].isCancelling()).toBe(true);
            expect(tasks[1]).toBe(plane.flight);
            expect(tasks[1].status).toBe(TaskStatus.NotStarted);
            expect(laneOf(plane.flight)[0]).toEqual([10, 22]);
        }
    });

    test('AC-4 a third re-point in the same window is handled the same way', () => {
        const { game, trait, boris } = launch(false);
        trait.startMission(boris, makeBuilding(game.tileAt(20, 18)), game);
        trait.startMission(boris, makeBuilding(game.tileAt(10, 22)), game);
        const fourth = makeBuilding(game.tileAt(22, 8));
        expect(() => trait.startMission(boris, fourth, game)).not.toThrow();
        expect(trait.getTarget()).toBe(fourth);
        for (const plane of trait.getPlanes()) {
            const tasks = plane.obj.unitOrderTrait.tasks;
            expect(tasks.length).toBe(2);
            expect(tasks[1]).toBe(plane.flight);
            expect(laneOf(plane.flight)[0]).toEqual([22, 8]);
            // Only the original (running) flight was ever cancelled.
            expect(plane.obj.unitOrderTrait.cancelled.length).toBe(1);
        }
    });

    test('AC-5 a strike whose planes have spent different ammo is aborted, not re-aimed', () => {
        const { game, trait, boris, building } = launch(false);
        const planes = trait.getPlanes();
        // Put one plane over the target and leave the other on the map edge.
        planes[0].obj.position.tile = building.centerTile;
        // Burst=2 at ROF=10: two bombs ten frames apart spend the plane's one Ammo.
        tick(trait, boris, game, 13);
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

// The entry edge for a north-west start on this map: chooseEntryPoint picks the
// target's own column at row 0 (see the entry-edge tests above).
const ENTRY_TILE = { x: TARGET_TILE.x, y: 0 };

function laneTiles(flight: any) {
    return flight.children
        .filter((child: any) => child instanceof MoveTask)
        .map((child: any) => [child['targetTile'].rx, child['targetTile'].ry]);
}

/**
 * How far down the lane the break-path tests put a plane: 10 tiles short of the
 * target, clear of the ~5.2-tile short/past margin, so these planes are
 * unambiguously still inbound.
 */
const INBOUND_TILE_Y = TARGET_TILE.y - 10;

/** Put every plane part-way down its lane, between the entry edge and the target. */
function flyPlanesTo(trait: any, game: any, x: number, y: number) {
    for (const plane of trait.getPlanes()) {
        plane.obj.position.tile = game.tileAt(x, y);
    }
}

function expectHeadingAwayFromTarget(lane: number[][], planeTile: any, targetTile: any) {
    expect(lane.length).toBe(1);
    const [exitX, exitY] = lane[0];
    // The exit tile is off the map, as for the launch lane.
    expect(exitX < 0 || exitY < 0 || exitX >= MAP_SIZE.width || exitY >= MAP_SIZE.height).toBe(true);
    // ...and on the far side of the plane from the target, so the run never
    // crosses the abandoned target again.
    const toExit = [exitX - planeTile.rx, exitY - planeTile.ry];
    const toTarget = [targetTile.rx - planeTile.rx, targetTile.ry - planeTile.ry];
    expect(toExit[0] * toTarget[0] + toExit[1] * toTarget[1]).toBeLessThan(0);
}

describe('Boris airstrike - a broken channel turns the MiGs around (AC-13, SPEC-AIR-30)', () => {
    // [BORIS] Secondary=Flare / [Flare] ROF=60 re-fires while the MiGs come in;
    // the wiki (kflow/sources/cnc-wiki-boris-wikitext.md:74) says the laser must
    // stay on the target "or the MiGs simply turn back". AirstrikeClass::ClearTarget
    // @0x41DB40 walks the plane chain and gives each plane mission 4 (Retreat).
    const breaks: [string, (ctx: any) => void][] = [
        ['the designator drops its target', ({ trait, boris, game }) => trait[NotifyTargetChange.onTargetChange](boris, game, undefined)],
        ['the designator switches target', ({ trait, boris, game }) => trait[NotifyTargetChange.onTargetChange](boris, game, makeBuilding(game.tileAt(20, 18)))],
        ['the designator is mind-controlled or garrisoned (unspawn)', ({ trait, boris, game }) => trait[NotifyUnspawn.onUnspawn](boris, game)],
        ['the designator dies', ({ trait, boris, game }) => trait[NotifyDestroy.onDestroy](boris, game)],
        ['the target itself is destroyed', ({ trait, boris, game, building }) => {
                building.isDestroyed = true;
                trait[NotifyTick.onTick](boris, game);
            }],
    ];

    for (const [label, breakChannel] of breaks) {
        test('AC-13 ' + label + ': every surviving plane flies back toward its entry edge', () => {
            const ctx = launch(false, { startLocation: START_NW });
            const { game, trait, building } = ctx;
            flyPlanesTo(trait, game, ENTRY_TILE.x, INBOUND_TILE_Y);
            const planes = trait.getPlanes().slice();
            const launchFlights = planes.map((plane: any) => plane.flight);
            breakChannel(ctx);
            planes.forEach((plane: any, index: number) => {
                expect(plane.retreating).toBe(true);
                expect(plane.flight).not.toBe(launchFlights[index]);
                expectHeadingAwayFromTarget(laneTiles(plane.flight), plane.obj.tile, building.centerTile);
                // The retreat runs on the plane's own order trait, so it
                // survives the designator's death.
                expect(plane.obj.unitOrderTrait.tasks).toContain(plane.flight);
            });
        });
    }

    test('AC-13 a plane already gone gets no retreat flight', () => {
        const ctx = launch(false, { startLocation: START_NW });
        const { game, trait, boris } = ctx;
        flyPlanesTo(trait, game, ENTRY_TILE.x, INBOUND_TILE_Y);
        const planes = trait.getPlanes().slice();
        planes[0].obj.isSpawned = false;
        const goneFlight = planes[0].flight;
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        expect(planes[0].flight).toBe(goneFlight);
        expect(planes[1].flight).not.toBe(goneFlight);
    });

    // Round 2's sim halt: Task.cancel on a NotStarted group with children throws
    // "Should't have any children before starting a task". The retreat now fires
    // on paths round 2 never exercised, so a second break inside the ~120-tick
    // stop window of the first one must stay quiet.
    test('AC-13 a second break inside the stop-manoeuvre window does not throw', () => {
        const ctx = launch(false, { startLocation: START_NW });
        const { game, trait, boris } = ctx;
        flyPlanesTo(trait, game, ENTRY_TILE.x, INBOUND_TILE_Y);
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        const second = makeBuilding(game.tileAt(20, 18));
        trait.startMission(boris, second, game);
        expect(() => trait[NotifyTargetChange.onTargetChange](boris, game, undefined)).not.toThrow();
        for (const plane of trait.getPlanes()) {
            const tasks = plane.obj.unitOrderTrait.tasks;
            // Only the original (running) launch flight was ever cancelled; the
            // superseded NotStarted groups were dropped from the list instead.
            expect(plane.obj.unitOrderTrait.cancelled.length).toBe(1);
            expect(tasks.length).toBe(2);
            expect(tasks[1]).toBe(plane.flight);
            expectHeadingAwayFromTarget(laneTiles(plane.flight), plane.obj.tile, game.tileAt(TARGET_TILE.x, TARGET_TILE.y));
        }
    });
});

describe('Boris airstrike - the bombing run is the plane firing (AC-15, SPEC-AIR-31)', () => {
    test('AC-15 the run fires the plane own primary weapon, at the target', () => {
        const { game, trait, boris, building } = launch(false);
        const planes = trait.getPlanes();
        planes[0].obj.position.tile = building.centerTile;
        tick(trait, boris, game);
        expect(game.fired.length).toBe(1);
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

    test('AC-15 the trait keeps the run count: Burst=2 shots leave the plane at ammo 0', () => {
        const { game, trait, boris, building } = launch(false);
        const planes = trait.getPlanes();
        planes[0].obj.position.tile = building.centerTile;
        // [Maverick3] Burst=2 at ROF=10 - the trait's counters, not Weapon.fire's
        // aircraft branch, which would give a Fighter=yes plane a single shot.
        tick(trait, boris, game, 13);
        expect(game.fired.length).toBe(2);
        expect(game.fired.every((shot: any) => shot.plane === planes[0].obj)).toBe(true);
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

describe('Boris airstrike - which planes turn back (AC-13, SPEC-AIR-30)', () => {
    // The launch lane on this fake map: in at (15,0), over the target at
    // (15,15), out at (15,30). A retreat decides between two lanes that were
    // both known at launch - it never re-derives a heading from where the plane
    // happens to be, which is what used to fly a plane back over its own wreck.
    const LAUNCH_EXIT_Y = MAP_SIZE.height;

    function launchAndBreak(planeY: number) {
        const ctx = launch(false, { startLocation: START_NW });
        const { game, trait, boris, building } = ctx;
        if (planeY !== undefined) {
            flyPlanesTo(trait, game, ENTRY_TILE.x, planeY);
        }
        const planes = trait.getPlanes().slice();
        const launchFlights = planes.map((plane: any) => plane.flight);
        // The commonest abort of all: the strike's own bomb kills the building.
        building.isDestroyed = true;
        trait[NotifyTick.onTick](boris, game);
        return { ...ctx, planes, launchFlights };
    }

    test('AC-13 a plane past the target keeps its outbound lane and is not re-tasked', () => {
        // Bombed at (15,14) and flown on to (15,17): it is already leaving by
        // the shortest route, and turning it round would fly it back over the
        // wreck it just made.
        const { planes, launchFlights } = launchAndBreak(17);
        planes.forEach((plane: any, index: number) => {
            expect(plane.retreating).toBe(true);
            expect(plane.flight).toBe(launchFlights[index]);
            // Still the outbound exit its own lane was drawn to, past the
            // target - each plane of the spread has its own (SPEC-AIR-32).
            expect(laneTiles(plane.flight)).toEqual([[plane.lane.toTile.rx, plane.lane.toTile.ry]]);
            expect(plane.lane.toTile.ry).toBe(LAUNCH_EXIT_Y);
            expect(plane.obj.unitOrderTrait.cancelled.length).toBe(0);
            expect(plane.obj.unitOrderTrait.tasks.length).toBe(1);
        });
    });

    /**
     * The load-bearing number of the two-lane rule, taken from the TRAIT so the
     * behaviour cases below cannot drift away from the shipped formula.
     */
    const marginOf = (trait: any) => trait['getStopManoeuvreTiles'](trait.getPlanes()[0]);
    const MARGIN_TILES = marginOf(launch(false, { startLocation: START_NW }).trait);

    test('AC-13 the margin is the turn radius plus the break lag, ~5.18 tiles for a MiG', () => {
        // [BPLN] Speed=16 -> 256*16/100 leptons a tick
        // (ObjectRules.iniSpeedToLeptonsPerTick, TechnoRules.ts:634).
        expect(planeRules.speed).toBeCloseTo(40.96, 6);
        // [BPLN] ROT=2 -> 2/256*360 degrees a tick (ObjectRules.iniRotToDegsPerTick).
        expect(planeRules.rot).toBeCloseTo(2.8125, 6);
        // A constant-speed turn from P on heading h reaches
        // P + (r*sin0, r*(1-cos0)); the advance ALONG h is r*sin0, which peaks
        // at r (quarter turn) - so the turn part of the bound is r, not 2r.
        const radiusTiles = planeRules.speed / ((planeRules.rot * Math.PI) / 180) / 256;
        expect(radiusTiles).toBeCloseTo(3.2594, 3);
        // Plus the ~12 ticks between the order that breaks the channel and the
        // teardown that reads the plane's tile, at the plane's own speed.
        const lagTiles = 12 * planeRules.speed / 256;
        expect(lagTiles).toBeCloseTo(1.92, 3);
        expect(MARGIN_TILES).toBeCloseTo(radiusTiles + lagTiles, 3);
        // Falsifiable shape, not just a value: an additive term that is not the
        // lag (r + 3.3) or a multiplicative one (2r) misses this window.
        expect(MARGIN_TILES).toBeLessThan(radiusTiles + 3.3);
        expect(MARGIN_TILES).toBeLessThan(2 * radiusTiles);
    });

    test('AC-13 a plane inside the margin counts as past', () => {
        // Five tiles short: inside the margin, so the plane would cross the
        // target while coming round and then cross it AGAIN on the way out.
        const shortBy = Math.floor(MARGIN_TILES);
        expect(shortBy).toBe(5);
        const { planes, launchFlights } = launchAndBreak(TARGET_TILE.y - shortBy);
        planes.forEach((plane: any, index: number) => {
            expect(plane.flight).toBe(launchFlights[index]);
            expect(plane.retreating).toBe(true);
        });
    });

    // One tile past the margin turns back; the live scenario's own break floor
    // (`BREAK_MIN_TILES` in e2e/scenarios/boris-airstrike.mjs, quoted there
    // against this margin rather than retyped here) sits outside the band.
    test('AC-13 a plane just outside the margin still turns back', () => {
        const shortBy = Math.ceil(MARGIN_TILES);
        expect(shortBy).toBe(6);
        const { planes, launchFlights, building } = launchAndBreak(TARGET_TILE.y - shortBy);
        planes.forEach((plane: any, index: number) => {
            expect(plane.flight).not.toBe(launchFlights[index]);
            expectHeadingAwayFromTarget(laneTiles(plane.flight), plane.obj.tile, building.centerTile);
        });
    });

    test('AC-13 the margin never swallows the whole lane: a target near the border', () => {
        // A building 4 tiles in from the border it is struck from: the approach
        // is shorter than the margin, so an unclamped `alongTarget - margin`
        // goes negative and every plane counts as "past" from the spawn tile on
        // - AC-13 would be off entirely for that class of target.
        const game = makeFakeGame();
        const trait = new AirstrikeTrait();
        const boris = makeBoris(false, { startLocation: START_NW });
        const nearBorder = makeBuilding(game.tileAt(TARGET_TILE.x, 4));
        trait.startMission(boris, nearBorder, game);
        const planes = trait.getPlanes().slice();
        expect(planes.length).toBe(2);
        expect(planes.every((plane: any) => plane.lane.fromTile.ry === 0)).toBe(true);
        expect(MARGIN_TILES).toBeGreaterThan(4);
        nearBorder.isDestroyed = true;
        trait[NotifyTick.onTick](boris, game);
        planes.forEach((plane: any) => {
            expect(plane.retreating).toBe(true);
            const lane = laneTiles(plane.flight);
            expect(lane.length).toBe(1);
            // Back out the way it came in, not on down the launch lane.
            expect(lane[0][1]).toBeLessThan(0);
        });
    });

    test('AC-13 a plane the re-point skipped is judged against the lane it is actually on', () => {
        // resetTarget skips a plane with no ammo, so its lane keeps pointing at
        // the target it actually flew at - which is the flight the retreat has
        // to reason about, not the target the strike moved to without it.
        const { game, trait, boris, building } = launch(false, { startLocation: START_NW });
        const planes = trait.getPlanes();
        for (const plane of planes) {
            plane.obj.position.tile = building.centerTile;
        }
        tick(trait, boris, game, 13);
        expect(planes.every((plane: any) => plane.ammo === 0)).toBe(true);
        const other = makeBuilding(game.tileAt(20, 18));
        const flightsBefore = planes.map((plane: any) => plane.flight);
        trait.startMission(boris, other, game);
        expect(trait.getTarget()).toBe(other);
        planes.forEach((plane: any, index: number) => {
            expect(plane.lane.targetTile).toBe(building.centerTile);
            expect(plane.flight).toBe(flightsBefore[index]);
        });
        trait[NotifyTargetChange.onTargetChange](boris, game, undefined);
        planes.forEach((plane: any, index: number) => {
            // Over its own target and spent: it is leaving already.
            expect(plane.flight).toBe(flightsBefore[index]);
            expect(plane.retreating).toBe(true);
        });
    });

    test('AC-13 a plane still on its entry tile gets a reversed lane, not none', () => {
        // launchPlane spawns every plane exactly on the entry point, so this is
        // the state of the whole team for the opening ticks of every run. The
        // reversed lane comes from the stored launch lane, so there is no
        // degenerate "no heading" case left.
        const { planes, launchFlights } = launchAndBreak(undefined as any);
        planes.forEach((plane: any, index: number) => {
            expect(plane.obj.tile.ry).toBe(ENTRY_TILE.y);
            expect(plane.flight).not.toBe(launchFlights[index]);
            const lane = laneTiles(plane.flight);
            expect(lane.length).toBe(1);
            expect(lane[0][1]).toBeLessThan(0);
        });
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
        expect(tiles.every((tile: any) => tile.ry === ENTRY_TILE.y)).toBe(true);
        expect(tiles.every((tile: any) => Math.abs(tile.rx - ENTRY_TILE.x) <= NEARBY_RADIUS_TILES)).toBe(true);
        // The first plane keeps the edge point itself, as retail's first
        // NearByLocation call does with a free cell.
        expect([tiles[0].rx, tiles[0].ry]).toEqual([ENTRY_TILE.x, ENTRY_TILE.y]);
    });

    test('SPEC-AIR-32 the fan keeps widening instead of repeating a cell', () => {
        // Retail's per-plane NearByLocation returns a FREE cell and never hands
        // out the same one twice; a modded AirstrikeTeam past the 4-cell radius
        // must widen the fan, not fold it back onto cells already used.
        const { game, trait } = launch(false, { startLocation: START_NW });
        const entry = trait.getPlanes()[0].lane.fromTile;
        const targetTile = game.tileAt(TARGET_TILE.x, TARGET_TILE.y);
        const cells = new Set<string>();
        for (let index = 0; index < 12; index++) {
            const cell = trait['spreadEntryPoint'](new Vector2(entry.rx, entry.ry), targetTile, index, game);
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
    const designator: any = { rules: { airstrikeTeamType: 'BPLN' }, owner: {} };
    const weapon = (name: string, airstrike: boolean) => ({
        rules: { name },
        warhead: { rules: { airstrike } },
        targeting: { canTarget: () => true },
    });
    const flare = weapon('Flare', true);
    const akm = weapon('AKM', false);
    // getAvailableWeapons hands the list over primary-first, so an unfiltered
    // list falls through to the rifle.
    const weapons = [akm, flare];
    const building = (canC4: boolean) => ({
        isBuilding: () => true, isInfantry: () => false, isVehicle: () => false,
        isAircraft: () => false, isTechno: () => true,
        rules: { canC4, armor: undefined }, owner: {},
    });
    const select = (target: any) =>
        attackTrait.selectWeaponFromList(designator, target, {}, weapons, game, false, false, false);

    test('SPEC-AIR-33 a CanC4=yes building gets the designator', () => {
        expect(select(building(true))).toBe(flare);
    });

    test('SPEC-AIR-33 a CanC4=no building falls through to the rifle', () => {
        expect(select(building(false))).toBe(akm);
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
