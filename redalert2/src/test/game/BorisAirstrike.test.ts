import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { readFileSync } from 'fs';
import { AirstrikeTrait } from '@/game/gameobject/trait/AirstrikeTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { IniFile } from '@/data/IniFile';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { parseColorAdd } from '@/game/rules/ColorAdd';
import { ObjectType } from '@/engine/type/ObjectType';
import { Warhead } from '@/game/Warhead';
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

function makePlane(rules: any, owner: any, id: number) {
    const tasks: any[] = [];
    const cancelled: any[] = [];
    return {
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
        unitOrderTrait: {
            tasks,
            cancelled,
            // The real TaskRunner starts a task before anything can cancel it;
            // mirror that so Task.cancel takes its running branch.
            addTask: (task: any) => {
                task.status = TaskStatus.Running;
                task.children.forEach((child: any) => (child.status = TaskStatus.Running));
                tasks.push(task);
            },
            cancelAllTasks: () => {
                tasks.forEach((task: any) => {
                    task.cancel();
                    cancelled.push(task);
                });
                tasks.length = 0;
            },
        },
    };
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
    let nextId = 1;
    return {
        currentTick: 0,
        tileAt,
        dispatched,
        spawned,
        events: { dispatch: (event: any) => dispatched.push(event) },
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
            tileOccupation: {},
            getTileZone: () => 0,
            isWithinHardBounds: (vec: any) => inBounds(vec.x / 256, vec.y / 256),
            tiles: {
                getMapSize: () => MAP_SIZE,
                getByMapCoords: (x: number, y: number) => (inBounds(x, y) ? tileAt(x, y) : undefined),
                getPlaceholderTile: (x: number, y: number) => tileAt(x, y),
            },
        },
        createUnitForPlayer: (rules: any, owner: any) => makePlane(rules, owner, nextId++),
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

function makeBoris(elite: boolean) {
    return {
        rules: borisRules,
        owner: { startLocation: { x: 1, y: 1 } },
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

const realDetonate = (Warhead.prototype as any).detonate;
function withRecordedDetonations<T>(fn: (drops: any[]) => T): T {
    const drops: any[] = [];
    (Warhead.prototype as any).detonate = function (...args: any[]) {
        drops.push(args);
    };
    try {
        return fn(drops);
    }
    finally {
        (Warhead.prototype as any).detonate = realDetonate;
    }
}

function tick(trait: any, boris: any, game: any, count = 1) {
    for (let i = 0; i < count; i++) {
        trait[NotifyTick.onTick](boris, game);
        game.currentTick++;
    }
}

function launch(elite: boolean) {
    const game = makeFakeGame();
    const trait = new AirstrikeTrait();
    const boris = makeBoris(elite);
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
            expect(plane.unitOrderTrait.tasks.length).toBe(1);
        }
    });

    test('AC-5 a strike whose planes have spent different ammo is aborted, not re-aimed', () => {
        withRecordedDetonations((drops) => {
            const { game, trait, boris, building } = launch(false);
            const planes = trait.getPlanes();
            // Put one plane over the target and leave the other on the map edge.
            planes[0].obj.position.tile = building.centerTile;
            // Burst=2 at ROF=10: two bombs ten frames apart spend the plane's one Ammo.
            tick(trait, boris, game, 13);
            expect(drops.length).toBe(2);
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
});

describe('Boris airstrike - the target marker (AC-6, AC-7)', () => {
    test('AC-6 the target carries the LaserTargetColor tint, not an animation', () => {
        const { game, trait, building } = launch(false);
        expect(building.airstrikeMark).toBeDefined();
        expect(building.airstrikeMark.color).toEqual([24, 0, 0]);
        expect(building.airstrikeMark.tintStage).toBe(1);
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

    test('AC-7 losing the target mid-flight plays the abort sound and tears the strike down', () => {
        const { game, trait, boris, building } = launch(false);
        tick(trait, boris, game, 3);
        building.isDestroyed = true;
        trait[NotifyTick.onTick](boris, game);
        const sounds = game.dispatched.filter((event: any) => event instanceof TriggerSoundFxEvent);
        expect(sounds.map((event: any) => event.soundId)).toEqual(['MIGMove', 'MIGMissionAborted']);
        expect(trait.getTarget()).toBeUndefined();
        expect(building.airstrikeMark).toBeUndefined();
        expect(trait.getPlanes().every((plane: any) => plane.retreating)).toBe(true);
        // The abort fires once; the planes then fly out and dissolve the team.
        trait[NotifyTick.onTick](boris, game);
        expect(game.dispatched.filter((event: any) => event instanceof TriggerSoundFxEvent).length).toBe(2);
    });
});
