import { describe, expect, test } from 'bun:test';
// Game/FactoryTrait sit in an import cycle (MoveTask <-> harvester tasks);
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { Game } from '@/game/Game';
import { FactoryTrait } from '@/game/gameobject/trait/FactoryTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { ProductionQueue, QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import { MissionControlRules } from '@/game/rules/MissionControlRules';
import { FactoryType, TechnoRules } from '@/game/rules/TechnoRules';

// Task yr-cloning-vats-broadcast. Retail BuildingClass::KickOutUnit @0x443C60
// (:701 of the decompile export): an infantry factory that is not itself
// Cloning hands a freshly created object of the produced type to EVERY building
// its owner has - `if (Type->Factory == InfantryType && !Type->Cloning) for (b :
// Owner->Buildings) b->KickOutUnit(pInfType->CreateObject(b->Owner), 0)`. Only a
// Cloning=yes building places one, at its own exit, and no credits are charged
// anywhere in the loop, so two Cloning Vats yield two free clones.
// The three *Barracks flags are exit-door tags read by ValidateFoundation
// @0x44EFB0, not a pairing key: nothing ties a barracks to a Cloning building.
// Retail has no `Cloneable` key at all - the string is absent from the exe.

// Verbatim excerpt of kflow/sources/gamemd-decompile/cache/rulesmd.ini.
const RULES_INI = `
[GAPILE]
UIName=Name:GAPILE
Name=Allied Barracks ;needs different Given Name to avoid editor confusion
BuildCat=Tech
Prerequisite=POWER,GACNST
Strength=500
Armor=steel
Factory=InfantryType
Adjacent=2
TechLevel=2
Sight=5
Owner=British,French,Germans,Americans,Alliance,Russians,Confederation,Africans,Arabs,YuriCountry
AIBasePlanningSide=0 ;gs 0 for Good, 1 for Evil
Cost=500
Points=30
Power=-10
Crewed=yes
Capturable=true
Explosion=TWLT070,S_BANG48,S_BRNL58,S_CLSN58,S_TUMU60
;DestroyAnim=GAPILEDM
MaxDebris=15
MinDebris=5
DebrisAnims=DBRIS1LG,DBRIS1SM,DBRIS4LG,DBRIS4SM,DBRIS5LG,DBRIS5SM
ThreatPosed=0 ; This value MUST be 0 for all building addons
ExitCoord=-64,64,0
GDIBarracks=yes
DamageParticleSystems=SparkSys,SmallGreySSys,BigGreySmokeSys
DamageSmokeOffset=215,395,200
AIBuildThis=yes
Spyable=yes
;WantsExtraSpace=yes ; gs This will look for a space AIBaseSpacing+1 when the computer places, but will settle for AIBasSpacing
ImmuneToPsionics=no ; defaults to yes for buildings, no for others

[NAHAND]
UIName=Name:NAHAND
Name=Soviet Barracks
BuildCat=Tech
Prerequisite=POWER,NACNST
Strength=500
Armor=steel
TechLevel=2
Adjacent=2
Sight=6
Owner=British,French,Germans,Americans,Alliance,Russians,Confederation,Africans,Arabs,YuriCountry
AIBasePlanningSide=1 ;gs 0 for Good, 1 for Evil
Cost=500
Points=30
Power=-10
Factory=InfantryType
Crewed=yes
Capturable=true
Explosion=TWLT070,S_BANG48,S_BRNL58,S_CLSN58,S_TUMU60
DebrisAnims=DBRIS2SM,DBRIS3LG,DBRIS3SM,DBRIS4LG,DBRIS4SM,DBRIS5LG,DBRIS5SM,DBRIS6SM,DBRIS7LG,DBRIS7SM,DBRIS8LG
MaxDebris=8
MinDebris=4
ThreatPosed=0	; This value MUST be 0 for all building addons
ExitCoord=0,0,0
NODBarracks=yes
;DamageParticleSystems=SparkSys,SmallGreySmokeSys,BigGreySmokeSys
DamageSmokeOffset=480,96,125
AIBuildThis=yes
Spyable=yes
;WantsExtraSpace=yes ; gs This will look for a space AIBaseSpacing+1 when the computer places, but will settle for AIBasSpacing
ImmuneToPsionics=no ; defaults to yes for buildings, no for others

[YABRCK]
UIName=Name:Ybarracks
Name=Yuri Barracks ;needs different Given Name to avoid editor confusion
Image=YABRCK
BuildCat=Tech
Prerequisite=POWER,YACNST
Strength=500
Armor=steel
Factory=InfantryType
Adjacent=2
TechLevel=2
Sight=5
Owner=British,French,Germans,Americans,Alliance,Russians,Confederation,Africans,Arabs,YuriCountry
AIBasePlanningSide=2 ;gs 0 for Good, 1 for Evil
Cost=500
Points=30
Power=-10
Crewed=yes
Capturable=true
Explosion=TWLT070,S_BANG48,S_BRNL58,S_CLSN58,S_TUMU60
;DestroyAnim=GAPILEDM
MaxDebris=15
MinDebris=5
DebrisAnims=DBRIS1LG,DBRIS1SM,DBRIS4LG,DBRIS4SM,DBRIS5LG,DBRIS5SM
ThreatPosed=0 ; This value MUST be 0 for all building addons
ExitCoord=-64,64,0
YuriBarracks=yes
DamageParticleSystems=SparkSys,SmallGreySSys,BigGreySmokeSys
DamageSmokeOffset=215,395,200
AIBuildThis=yes
Spyable=yes
;WantsExtraSpace=yes ; gs This will look for a space AIBaseSpacing+1 when the computer places, but will settle for AIBasSpacing
ImmuneToPsionics=no ; defaults to yes for buildings, no for others

[NACLON]
UIName=Name:NACLON
Name=Yuri Cloning Vats
BuildCat=Combat
Prerequisite=YATECH,YACNST
Strength=1000
Armor=wood
TechLevel=9
Adjacent=2
Sight=5
Owner=British,French,Germans,Americans,Alliance,Russians,Confederation,Africans,Arabs,YuriCountry
AIBasePlanningSide=2 ;gs 0 for Good, 1 for Evil
Cost=2500
Points=30
Power=-200
Cloning=yes
Crewed=yes
Capturable=false
Explosion=TWLT070,S_BANG48,S_BRNL58,S_CLSN58,S_TUMU60
MaxDebris=15
MinDebris=5
DebrisAnim=Dbris3sm,Dbris4lg,Dbris4sm,Dbris6sm,Dbris7lg,Dbris7sm,Dbris8sm,Dbris9lg,Dbris10lg,Dbris10sm
ThreatPosed=0 ; This value MUST be 0 for all building addons
ExitCoord=0,0,0
YuriBarracks=yes
DamageParticleSystems=SparkSys,SmallGreySmokeSys,BigGreySmokeSys
DamageSmokeOffset=480,96,125
AIBuildThis=yes
CreateUnitSound=CloningVatsCreate
BuildLimit=1

[GAWEAP]
UIName=Name:GAWEAP
Name=Allied War Factory
;Image=NAWEAP
BuildCat=Tech
WeaponsFactory=yes
Prerequisite=PROC,GAPILE,GACNST
Factory=UnitType
DeployTime=.044
Strength=1000
Armor=wood
TechLevel=2
Sight=4
Adjacent=2
Owner=British,French,Germans,Americans,Alliance,Russians,Confederation,Africans,Arabs,YuriCountry
AIBasePlanningSide=0 ;gs 0 for Good, 1 for Evil
Cost=2000
Points=80
Power=-25
Capturable=true
Crewed=yes
Bib=yes
Explosion=TWLT070,S_BANG48,S_BRNL58,S_CLSN58,S_TUMU60
DebrisAnims=DBRIS1LG,DBRIS1SM,DBRIS2LG,DBRIS4LG,DBRIS4SM,DBRIS5LG,DBRIS5SM,DBRIS6SM,DBRIS7LG,DBRIS7SM
MaxDebris=15
MinDebris=5
ThreatPosed=0 ; This value MUST be 0 for all building addons
DamageParticleSystems=SparkSys,SmallGreySSys,BigGreySmokeSys
DamageSmokeOffset=408,880,435
AIBuildThis=yes
ExitCoord=512,256,0 
Spyable=yes
;WantsExtraSpace=yes ; gs This will look for a space AIBaseSpacing+1 when the computer places, but will settle for AIBasSpacing
ImmuneToPsionics=no ; defaults to yes for buildings, no for others
NumberImpassableRows=1 ; Tanks unlimbo on the second cell.  Drive locomotor's Force Track ignores the building, but hover gets stuck
`;

const ini = new IniFile(RULES_INI);
const rulesOf = (name: string) => new TechnoRules(ObjectType.Building, ini.getSection(name), 0, {} as any);

// artmd.ini Foundation= of the same buildings.
const FOUNDATION: Record<string, { width: number; height: number }> = {
    GAPILE: { width: 3, height: 2 },
    NAHAND: { width: 2, height: 2 },
    YABRCK: { width: 2, height: 3 },
    NACLON: { width: 2, height: 2 },
    GAWEAP: { width: 5, height: 3 },
};

const E1: any = { type: ObjectType.Infantry, name: 'E1', trainable: true, consideredAircraft: false };
const HTNK: any = { type: ObjectType.Vehicle, name: 'HTNK', trainable: true, consideredAircraft: false };

interface SceneOpts {
    barracks?: string;
    vats?: number;
    foreignVats?: number;
    primaryIsVats?: boolean;
    item?: any;
}

function scene(opts: SceneOpts = {}) {
    const barracksName = opts.barracks ?? 'GAPILE';
    const item = opts.item ?? E1;
    const tiles = new Map<string, any>();
    const tileAt = (rx: number, ry: number) => {
        const key = rx + ',' + ry;
        if (!tiles.has(key)) {
            tiles.set(key, { rx, ry, z: 0, rampType: 0 });
        }
        return tiles.get(key);
    };
    const spawned: { unit: any; tile: any }[] = [];
    // The real Game.createUnitForPlayer, so "the clone costs nothing" is
    // asserted against the code that would have to charge for it.
    const world: any = Object.create(Game.prototype);
    world.objectFactory = {
        create: (type: ObjectType, name: string) => ({
            type,
            name,
            rules: type === ObjectType.Infantry ? E1 : HTNK,
            isInfantry: () => type === ObjectType.Infantry,
            isAircraft: () => false,
            direction: 0,
            position: new ObjectPosition(world.map.tiles, world.map.tileOccupation),
            moveTrait: { locomotor: {}, isMoving: () => false },
            unitOrderTrait: {
                addTask: () => undefined,
                addTaskNext(task: any) { this.getCurrentTask = () => task; },
                getCurrentTask: () => undefined,
            },
        }),
    };
    world.changeObjectOwner = (unit: any, player: any) => { unit.owner = player; };
    world.sellTrait = { computePurchaseValue: () => 0 };
    world.isAlliedWithObject = () => true;
    world.map = {
        isWithinBounds: () => true,
        terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
        getGroundObjectsOnTile: () => [],
        tiles: { getByMapCoords: tileAt },
        tileOccupation: { getObjectsOnTileByLayer: () => [], getBridgeOnTile: () => undefined },
    };
    world.spawnObject = (unit: any, tile: any) => { unit.position.tile = unit.tile = tile; spawned.push({ unit, tile }); };
    world.traits = { filter: () => [] };
    world.events = { dispatch: () => undefined };
    // A war factory polls its door mission (Mission_Unload) in the delivery tick.
    world.currentTick = 0;
    world.rules = { missionControl: () => new MissionControlRules() };
    world.generateRandomInt = () => 0;

    const queue = new ProductionQueue(item === E1 ? QueueType.Infantry : QueueType.Vehicles, 10, 10);
    queue.push(item, 1, 100);
    queue.status = QueueStatus.Ready;

    let primary: any;
    const makePlayer = (name: string) => {
        const player: any = {
            name,
            credits: 5000,
            buildings: new Set<any>(),
            canProduceVeteran: () => false,
            addUnitsBuilt: () => undefined,
        };
        player.production = { getPrimaryFactory: () => primary, getQueueForFactory: () => queue };
        return player;
    };
    const owner = makePlayer('yuri');
    const enemy = makePlayer('allies');

    const place = (rulesName: string, player: any, rx: number, ry: number) => {
        const rules = rulesOf(rulesName);
        const foundation = FOUNDATION[rulesName];
        const building: any = {
            name: rulesName,
            rules,
            owner: player,
            isSpawned: true,
            tile: tileAt(rx, ry),
            art: { art: { getString: () => foundation.width + 'x' + foundation.height } },
            getFoundation: () => foundation,
            warpedOutTrait: { isActive: () => false },
        };
        // Building.factory(): Cloning=yes is what makes a building a factory.
        building.factoryTrait = new FactoryTrait(rules.cloning ? FactoryType.InfantryType : rules.factory, rules.cloning);
        building.rallyTrait = {
            getRallyPoint: () => tileAt(rx, ry + foundation.height + 3),
            findRallyPointforUnit: (_unit: any, rallyPoint: any) => rallyPoint,
            findValidRallyPoint: (_building: any, tile: any) => tile,
            findRallyNodeForUnit: () => undefined,
        };
        player.buildings.add(building);
        return building;
    };

    const barracks = place(barracksName, owner, 10, 20);
    const vats: any[] = [];
    for (let i = 0; i < (opts.vats ?? 0); i++) {
        vats.push(place('NACLON', owner, 30 + 10 * i, 20));
    }
    for (let i = 0; i < (opts.foreignVats ?? 0); i++) {
        place('NACLON', enemy, 70 + 10 * i, 20);
    }
    primary = opts.primaryIsVats ? vats[0] : barracks;

    const tick = () => primary.factoryTrait[NotifyTick.onTick](primary, world);
    return { world, owner, enemy, barracks, vats, queue, spawned, tick, tileAt };
}

describe('the retail building flags parse (AC-1)', () => {
    test('Cloning, the three exit-door tags and ExitCoord come off the retail sections', () => {
        const naclon = rulesOf('NACLON');
        expect(naclon.cloning).toBe(true);
        expect(naclon.yuriBarracks).toBe(true);
        expect(naclon.gdiBarracks).toBe(false);
        expect(naclon.nodBarracks).toBe(false);
        // [NACLON] carries no Factory= key at all - Cloning is what makes it one.
        expect(naclon.factory).toBe(FactoryType.None);
        expect([naclon.exitCoord.x, naclon.exitCoord.z]).toEqual([0, 0]);

        const yabrck = rulesOf('YABRCK');
        expect(yabrck.yuriBarracks).toBe(true);
        expect(yabrck.cloning).toBe(false);
        expect(yabrck.factory).toBe(FactoryType.InfantryType);
        // ExitCoord=-64,64,0 - ini (x, y, z) leptons, kept in world order
        // (x, elevation, y) like DamageSmokeOffset.
        expect([yabrck.exitCoord.x, yabrck.exitCoord.z]).toEqual([-64, 64]);

        const gapile = rulesOf('GAPILE');
        expect([gapile.gdiBarracks, gapile.nodBarracks, gapile.yuriBarracks]).toEqual([true, false, false]);
        expect(gapile.cloning).toBe(false);

        const nahand = rulesOf('NAHAND');
        expect([nahand.gdiBarracks, nahand.nodBarracks, nahand.yuriBarracks]).toEqual([false, true, false]);
    });
});

describe('a barracks broadcasts every infantry to the house Cloning Vats', () => {
    test('AC-2/AC-5: one vats - two infantry, the clone at the vats own exit, nothing charged', () => {
        const { spawned, owner, queue, tick, tileAt } = scene({ vats: 1 });
        tick();
        expect(spawned.length).toBe(2);
        // GAPILE 3x2, GDIBarracks: the door is the middle column of the back row.
        expect(spawned[0].tile).toBe(tileAt(11, 21));
        // NACLON 2x2 at (30,20): the clone stands at the vats own exit.
        expect(spawned[1].tile).toBe(tileAt(31, 21));
        expect(spawned.every((s) => s.unit.owner === owner)).toBe(true);
        // No credits are charged anywhere in the retail loop.
        expect(owner.credits).toBe(5000);
        expect(queue.currentSize).toBe(0);
    });

    test('AC-3: two vats - three infantry, one clone at each vats', () => {
        const { spawned, tick, tileAt } = scene({ vats: 2 });
        tick();
        expect(spawned.length).toBe(3);
        expect(spawned.map((s) => s.tile)).toEqual([tileAt(11, 21), tileAt(31, 21), tileAt(41, 21)]);
    });

    test('AC-4: a vats set as the primary infantry factory does not clone from itself', () => {
        const { spawned, tick, tileAt } = scene({ vats: 1, primaryIsVats: true });
        tick();
        expect(spawned.length).toBe(1);
        expect(spawned[0].tile).toBe(tileAt(31, 21));
    });

    test('AC-2: a Cloning building of another house is not in the broadcast', () => {
        const { spawned, enemy, tick } = scene({ vats: 1, foreignVats: 2 });
        tick();
        expect(spawned.length).toBe(2);
        expect(spawned.every((s) => s.unit.owner !== enemy)).toBe(true);
    });

    test('AC-2: a war factory clones nothing - the broadcast is infantry only', () => {
        const { spawned, tick, tileAt } = scene({ barracks: 'GAWEAP', item: HTNK, vats: 2 });
        tick();
        expect(spawned.length).toBe(1);
        expect(spawned[0].tile).toBe(tileAt(12, 21));
    });

    test('AC-2: the *Barracks tag picks the door, never whether a clone appears', () => {
        // GAPILE is GDIBarracks, NAHAND is NODBarracks, YABRCK is YuriBarracks:
        // all three feed the Vats, the tag only moves the door they exit from.
        const cases: { name: string; door: [number, number] }[] = [
            { name: 'GAPILE', door: [11, 21] },
            { name: 'NAHAND', door: [11, 21] },
            { name: 'YABRCK', door: [11, 21] },
        ];
        for (const { name, door } of cases) {
            const { spawned, tick, tileAt, barracks } = scene({ barracks: name, vats: 1 });
            tick();
            expect(spawned.length).toBe(2);
            expect(spawned[0].tile).toBe(tileAt(door[0], door[1]));
            expect(spawned[1].tile).toBe(tileAt(31, 21));
            expect(barracks.rules.cloning).toBe(false);
        }
    });
});

describe('retail has no Cloneable key (AC-6)', () => {
    test('the engine never reads one', () => {
        const hits: string[] = [];
        const walk = (dir: string) => {
            for (const entry of readdirSync(dir, { withFileTypes: true })) {
                const full = join(dir, entry.name);
                if (entry.isDirectory()) {
                    walk(full);
                }
                else if (entry.name.endsWith('.ts') && /cloneable/i.test(readFileSync(full, 'utf8'))) {
                    hits.push(full);
                }
            }
        };
        walk(join(import.meta.dir, '..', '..', 'game'));
        expect(hits).toEqual([]);
        // 60s: this test reads every .ts under src/game synchronously, which is
        // ~1.5s on an idle box and ~15s when the machine is loaded - past bun's
        // 5s default, so it failed the whole suite for load rather than for the
        // thing it asserts. The scan is the assertion, so the bound moves, not
        // the check.
        // ceiling: a source-text grep as a unit test; a lint rule over src/game
        // would assert the same absence without the per-run I/O.
    }, 60_000);
});

describe('barracks door (SPEC-PROD-46..48)', () => {
    for (const [name, x, y, dx, dy] of [
        ['GAPILE', 1, 2, 64, 192], ['NAHAND', 2, 2, 128, 128],
        ['YABRCK', 2, 1, 64, 192], ['NACLON', 2, 1, 128, 128],
    ] as const) {
        test(name + ' AC-1/2/3/6: start at ExitCoord and walk to the free door slot', () => {
            const { world, barracks, tileAt, tick, spawned } = scene({ barracks: name });
            const door = tileAt(10 + x, 20 + y);
            const factory = barracks.factoryTrait;
            barracks.rallyTrait.getRallyPoint = () => factory.computeDefaultRallyPoint(barracks, factory.type, world.map);
            barracks.rallyTrait.findRallyNodeForUnit = () => ({ tile: door });
            tick();
            const { unit, tile } = spawned[0];
            const task = unit.unitOrderTrait.getCurrentTask();
            expect(task.targetTile).toBe(door);
            expect(tile).toBe(tileAt(11, 21));
            expect(task.rallyPoint).toBeUndefined();
            expect(unit.direction).toBe(270);
            // Supply only the path. MoveTask.onStart computes the destination in leptons.
            task.path = [{ tile: door }];
            task.onStart(unit);
            expect(unit.position.getTileOffset()).toMatchObject({ x: dx, y: dy });
            expect(task.destinationLeptons).toMatchObject({ x: door.rx * 256 + 192, y: door.ry * 256 + 64 });
        });
    }

    for (const custom of [false, true]) {
        test('AC-4/5/6/7: full door, player rally=' + custom, () => {
            const { world, barracks, tileAt, tick, spawned } = scene();
            const door = tileAt(11, 22);
            const rally = { tile: custom ? tileAt(18, 25) : door };
            barracks.rallyTrait.getRallyPoint = () => rally.tile;
            barracks.rallyTrait.findRallyNodeForUnit = () => rally;
            world.map.getGroundObjectsOnTile = (tile: any) => tile !== door ? [] : [2, 4, 3].map(subCell => ({
                type: ObjectType.Infantry, tile, position: { subCell }, moveTrait: { isMoving: () => false },
            }));
            tick();
            const { unit, tile } = spawned[0];
            const task = unit.unitOrderTrait.getCurrentTask();
            expect(task.targetTile).toBe(tileAt(10, 22));
            expect(tile).toBe(tileAt(10, 21));
            expect(unit.position.getTileOffset()).toMatchObject({ x: 128, y: 128 });
            expect(task.rallyPoint).toBe(custom ? rally : undefined);
        });
    }

    test('AC-6: a door on water stores the default rally on land, and it is still no rally', () => {
        const { world, barracks, tileAt, tick, spawned } = scene();
        const door = tileAt(11, 22), land = tileAt(12, 23);
        barracks.rallyTrait.getRallyPoint = () => land;
        barracks.rallyTrait.findValidRallyPoint = (_b: any, tile: any) => tile === door ? land : tile;
        barracks.rallyTrait.findRallyNodeForUnit = () => ({ tile: land });
        world.map.terrain.getPassableSpeed = (tile: any) => tile === door ? 0 : 1;
        tick();
        const task = spawned[0].unit.unitOrderTrait.getCurrentTask();
        expect(task.targetTile).toBe(tileAt(10, 22));
        expect(task.rallyPoint).toBeUndefined();
    });

    test('AC-7: free door, then the player rally', () => {
        const { barracks, tileAt, tick, spawned } = scene();
        const rally = { tile: tileAt(18, 25) };
        barracks.rallyTrait.getRallyPoint = () => rally.tile;
        barracks.rallyTrait.findRallyNodeForUnit = () => rally;
        tick();
        const task = spawned[0].unit.unitOrderTrait.getCurrentTask();
        expect(task.targetTile).toBe(tileAt(11, 22));
        expect(task.rallyPoint).toBe(rally);
    });

    test('AC-4: a door a cliff below the barracks is no exit', () => {
        const { tileAt, tick, spawned } = scene();
        tileAt(11, 22).z = -4;
        tick();
        expect(spawned[0].unit.unitOrderTrait.getCurrentTask().targetTile).toBe(tileAt(10, 22));
    });
});
