import { describe, expect, test } from 'bun:test';
// Warhead -> GameObject sits in an import cycle with the trait registry;
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { ArmorType } from '@/game/type/ArmorType';
import { Coords } from '@/game/Coords';
import { EventType } from '@/game/event/EventType';
import { InfDeathType } from '@/game/gameobject/infantry/InfDeathType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { SpecialWeaponsRules } from '@/game/rules/SpecialWeaponsRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { AnimToInfantryTrait } from '@/game/trait/AnimToInfantryTrait';
import { NotifyTick } from '@/game/trait/interface/NotifyTick';
import { GeneticConverterEffect } from '@/game/superweapon/GeneticConverterEffect';
import { Warhead } from '@/game/Warhead';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';
import { SuperWeaponType } from '@/game/type/SuperWeaponType';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';

// Task yr-genetic-mutator-retail: the Mutator is a MutateExplosionWarhead blast
// for a literal 10000, and the Brute arrives through InfDeath=9 and the
// GENDEATH animation's MakeInfantry -> [General] AnimToInfantry hook.

// Verbatim from kflow/sources/gamemd-decompile/cache/rulesmd.ini: [General]
// lines 146, 258, 484-489, 530 and 559-561; [SpecialWeapons] 582-590;
// [AudioVisual] 595, 723; [JUMPJET] 3916, 3921, 3925, 3928; [DOG] 4368,
// 4371, 4379, 4380; [MutateExplosion] 27236-27240 and [Mutate] 27232-27234.
// `ParadropPlane` is not in retail's [General] at all, but GeneralRules.readIni
// refuses a section without it, so it is scaffolding.
const RULES_INI = `[General]
ParadropPlane=PDPLANE
MutateExplosion=yes ; Should the Genetic Mutator use the MutateExplosionWarhead instead of just affecting a 3x3 cell area?
AnimToInfantry=BRUTE
PrerequisitePower=GAPOWR,NAPOWR,NANRCT,YAPOWR;gs NAAPWR
PrerequisiteFactory=GAWEAP,NAWEAP,YAWEAP
PrerequisiteBarracks=NAHAND,GAPILE,YABRCK
PrerequisiteRadar=GAAIRC,NARADR,AMRADR,NAPSIS
PrerequisiteTech=GATECH,NATECH,YATECH
PrerequisiteProc=GAREFN,NAREFN,YAREFN
IonBlast=RING1          ; initial anim when ion cannon hits
InfantryVirus=VIRUSD
InfantryBrute=BRUTDIE
InfantryMutate=GENDEATH

[SpecialWeapons]
;HSBuilding=GAPLUG,NATMPL ; list of buildings the hunter seeker tries to pop out of
NukeWarhead=Nuke        ; warhead used by falling nuke missile
NukeDown=NukeDown       ; nuclear missile as it descends
NukeProjectile=NukeUp   ; nuclear missile (from silo) projectile to launch
EMPulseWarhead=EMPuls   ; warhead used by falling nuke missile
EMPulseProjectile=PulsPr ; nuclear missile (from silo) projectile to launch
MutateWarhead=Mutate
MutateExplosionWarhead=MutateExplosion

[AudioVisual]
GeneticMutatorActivateSound=GeneticMutatorActivate

[JUMPJET]
JumpJet=yes
Strength=125
Armor=none

[DOG]
NotHuman=yes
Strength=100
Armor=none

[Mutate]
Verses=100%,100%,100%,0%,0%,0%,0%,0%,0%,0%,0%
InfDeath=9

[MutateExplosion]
CellSpread=5;2
PercentAtMax=1
Verses=100%,100%,100%,0%,0%,0%,0%,0%,0%,0%,0%
InfDeath=9
`;

const ini = new IniFile(RULES_INI);
const specialWeapons = new SpecialWeaponsRules().readIni(ini.getSection('SpecialWeapons'));

function generalRules(animToInfantry = 'BRUTE', mutateExplosion = true): GeneralRules {
    const patched = new IniFile(RULES_INI
        .replace('AnimToInfantry=BRUTE', 'AnimToInfantry=' + animToInfantry)
        .replace('MutateExplosion=yes ', 'MutateExplosion=' + (mutateExplosion ? 'yes' : 'no') + ' '));
    const rules = new GeneralRules();
    rules.readIni(patched.getSection('General') as any);
    return rules;
}

function makeTile(rx: number, ry: number) {
    return { rx, ry, z: 0, dx: rx, dy: rx + ry, onBridgeLandType: undefined };
}

interface WorldOpts {
    animToInfantry?: string;
    mutateExplosion?: boolean;
    /** Cells findObstacles reports as taken. */
    obstructed?: string[];
    /** Cells that carry a raised bridge deck (tileElevation 4). */
    decks?: string[];
}

/** A house that fires the Mutator; `veteran` is what its canProduceVeteran answers. */
function house(name = 'yuri', veteran = false) {
    return { name, defeated: false, isCombatant() { return !this.defeated; }, canProduceVeteran: () => veteran };
}

function world(opts: WorldOpts = {}) {
    const general = generalRules(opts.animToInfantry, opts.mutateExplosion ?? true);
    const tiles = new Map<string, any>();
    for (let x = 0; x < 13; x++) {
        for (let y = 0; y < 13; y++) {
            tiles.set(x + ',' + y, makeTile(x, y));
        }
    }
    const key = (tile: any) => tile.rx + ',' + tile.ry;
    const obstructed = new Set(opts.obstructed ?? []);
    const decks = new Set(opts.decks ?? []);
    const objectsByTile = new Map<string, any[]>();
    const events: any[] = [];
    const created: any[] = [];
    const spawned: { obj: any; tile: any }[] = [];
    const destroyed: any[] = [];
    const civilian = { name: 'civilian', isCombatant: () => false };
    const animToInfantryTrait = new AnimToInfantryTrait();
    // [BRUTE] sets no Trainable=, so it keeps TechnoRules' infantry default of yes.
    const productRules = (name: string) => ({ name, type: ObjectType.Infantry, trainable: true });
    const game: any = {
        currentTick: 0,
        animToInfantryTrait,
        rules: {
            general,
            specialWeapons,
            audioVisual: { weaponNullifyAnim: 'IRONFX', weatherConBoltExplosion: 'EXPLOLB' },
            combatDamage: { maxDamage: 10000, splashList: ['H2O_EXP1'], c4Warhead: 'C4Warhead' },
            elevationModel: { getBonus: () => 0 },
            hasObject: (name: string, type: ObjectType) => type === ObjectType.Infantry && name === general.animToInfantry[0],
            getObject: (name: string) => productRules(name),
            getWarhead: (name: string) => new WarheadRules(ini.getSection(name)),
        },
        art: {
            hasObject: () => false,
            getAnimation: (name: string) => ({
                art: { getNumber: (_key: string, fallback: number) => fallback },
                makeInfantry: name === 'GENDEATH' ? 0 : -1,
            }),
        },
        map: {
            tiles: { getByMapCoords: (x: number, y: number) => tiles.get(x + ',' + y) },
            mapBounds: { isWithinBounds: () => true },
            tileOccupation: {
                getBridgeOnTile: (tile: any) => (decks.has(key(tile)) ? { tileElevation: 4 } : undefined),
                getObjectsOnTile: (tile: any) => objectsByTile.get(key(tile)) ?? [],
                getGroundObjectsOnTile: (tile: any) => objectsByTile.get(key(tile)) ?? [],
                calculateTilesForGameObject: (tile: any) => [tile],
            },
            terrain: {
                getPassableSpeed: () => 1,
                findObstacles: (node: any) => (obstructed.has(key(node.tile)) ? [{ obj: {}, static: true }] : []),
                // The GENDEATH cell hold (InfDeath.test.ts AC-9 pins it).
                reserveCell: () => undefined,
                releaseCell: () => undefined,
            },
            getObjectsOnTile: (tile: any) => objectsByTile.get(key(tile)) ?? [],
            getGroundObjectsOnTile: (tile: any) => objectsByTile.get(key(tile)) ?? [],
            getTileZone: () => ZoneType.Ground,
        },
        alliances: { areAllied: () => false },
        gameOpts: { destroyableBridges: true },
        mapRadiationTrait: { createRadSite: () => undefined },
        traits: { filter: () => [], get: () => ({ addSuperweaponActivatedEvent: () => undefined }) },
        events: { dispatch: (event: any) => events.push(event) },
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
        getCivilianPlayer: () => civilian,
        createUnitForPlayer: (rules: any, player: any) => {
            // The bridge-level fields a freshly constructed Infantry carries;
            // AnimToInfantryTrait writes all three before the spawn.
            const unit = {
                name: rules.name,
                rules,
                owner: player,
                onBridge: false,
                zone: ZoneType.Ground,
                position: { tileElevation: 0 },
                isInfantry: () => true,
                veteranLevel: 0,
                veteranTrait: { setVeteranLevel(level: number) { unit.veteranLevel = level; } },
            };
            created.push(unit);
            return unit;
        },
        spawnObject: (obj: any, tile: any) => spawned.push({ obj, tile }),
        destroyObject: (obj: any) => { obj.isDestroyed = true; destroyed.push(obj); },
        generateRandomInt: (min: number) => min,
    };
    const place = (obj: any) => {
        const list = objectsByTile.get(key(obj.tile)) ?? [];
        list.push(obj);
        objectsByTile.set(key(obj.tile), list);
        return obj;
    };
    const tick = (count: number) => {
        for (let i = 0; i < count; i++) {
            game.currentTick++;
            animToInfantryTrait[NotifyTick.onTick](game);
        }
    };
    return { game, tiles, events, created, spawned, destroyed, civilian, tick, place, obstructed, general };
}

function techno(kind: 'infantry' | 'vehicle' | 'building', tile: any, armor: ArmorType, strength: number) {
    const obj: any = {
        name: kind.toUpperCase(),
        tile,
        onBridge: false,
        tileElevation: 0,
        zone: ZoneType.Ground,
        isSpawned: true,
        isDisposed: false,
        isDestroyed: false,
        isCrashing: false,
        infDeathType: InfDeathType.None,
        stance: 0,
        isPanicked: false,
        crateBonuses: { armor: 1 },
        rules: {
            armor,
            strength,
            isHuman: true,
            jumpJet: false,
            fraidycat: false,
            insignificant: false,
            typeImmune: false,
            wall: false,
            immune: false,
            immuneToRadiation: false,
            immuneToPsionics: false,
            invisibleInGame: false,
            warpable: true,
            movementZone: 0,
            airRangeBonus: 0,
        },
        position: {
            tile,
            worldPosition: Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z),
            tileElevation: 0,
        },
        direction: 0,
        owner: { name: 'victim', isCombatant: () => true },
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false },
        moveTrait: { isIdle: () => true, reservedPathNodes: [] },
        unitOrderTrait: { hasTasks: () => false, addTask: () => undefined },
        getFoundation: () => ({ width: 1, height: 1 }),
        isTechno: () => true,
        isUnit: () => kind !== 'building',
        isInfantry: () => kind === 'infantry',
        isVehicle: () => kind === 'vehicle',
        isBuilding: () => kind === 'building',
        isAircraft: () => false,
        isOverlay: () => false,
        isTerrain: () => false,
        isBridge: () => false,
        onAttack: () => undefined,
        applyRocking: () => undefined,
    };
    obj.healthTrait = {
        health: 100,
        hitPoints: strength,
        getHitPoints() { return this.hitPoints; },
        inflictDamage(amount: number) {
            this.hitPoints = Math.max(0, this.hitPoints - amount);
            this.health = (this.hitPoints / strength) * 100;
        },
        healBy: () => undefined,
    };
    return obj;
}

/** Fire the Mutator, recording every Warhead.detonate that runs. */
function fire(game: any, owner: any, tile: any) {
    const calls: { warhead: string; damage: number; tile: any; player: any }[] = [];
    const original = Warhead.prototype.detonate;
    Warhead.prototype.detonate = function (this: any, ...args: any[]) {
        calls.push({ warhead: this.rules.name, damage: args[1], tile: args[2], player: args[8]?.player });
        return original.apply(this, args as any);
    } as any;
    try {
        new GeneticConverterEffect(undefined, owner, tile).onStart(game);
    }
    finally {
        Warhead.prototype.detonate = original;
    }
    return calls;
}

describe('AC-1 the Mutator keys parse from the sections retail states them in', () => {
    test('[SpecialWeapons] and [General] give the five values', () => {
        const general = generalRules();
        expect(specialWeapons.mutateWarhead).toBe('Mutate');
        expect(specialWeapons.mutateExplosionWarhead).toBe('MutateExplosion');
        expect(general.mutateExplosion).toBe(true);
        expect(general.infantryMutate).toBe('GENDEATH');
        expect(general.animToInfantry).toEqual(['BRUTE']);
        expect(general.ionBlast).toBe('RING1');
    });
});

describe('AC-2 MutateExplosion=yes applies 10000 with MutateExplosionWarhead', () => {
    test('one detonation, the literal 10000, on the target cell, sourced to the firer', () => {
        const { game, tiles } = world();
        const owner = house();
        const target = tiles.get('6,6');

        const calls = fire(game, owner, target);

        expect(calls).toHaveLength(1);
        expect(calls[0].warhead).toBe('MutateExplosion');
        expect(calls[0].damage).toBe(10000);
        expect(calls[0].tile).toBe(target);
        expect(calls[0].player).toBe(owner);
    });

    test('the launch animation is [General] IonBlast', () => {
        const { game, tiles, events } = world();

        fire(game, house(), tiles.get('6,6'));

        const anims = events.filter((event) => event.type === EventType.TriggerAnim).map((event) => event.name);
        expect(anims).toEqual(['RING1']);
    });

    test('the reach is [MutateExplosion] CellSpread=5, not a radius of 4', () => {
        const { game, tiles, place, destroyed } = world();
        // 10000 kills a 100-strength man at any falloff, so this pins the
        // reach (CellSpread) and says nothing about PercentAtMax.
        const atSpread = place(techno('infantry', tiles.get('11,6'), ArmorType.None, 100));
        const pastSpread = place(techno('infantry', tiles.get('12,6'), ArmorType.None, 100));

        fire(game, house(), tiles.get('6,6'));

        expect(destroyed).toEqual([atSpread]);
        expect(pastSpread.healthTrait.getHitPoints()).toBe(100);
    });
});

describe('AC-3 the Mutator leaves vehicles and buildings alone', () => {
    test('a vehicle and a building at the epicentre are untouched', () => {
        const { game, tiles, place, destroyed } = world();
        const epicentre = tiles.get('6,6');
        const victim = place(techno('infantry', epicentre, ArmorType.None, 100));
        const tank = place(techno('vehicle', epicentre, ArmorType.Heavy, 400));
        const structure = place(techno('building', epicentre, ArmorType.Concrete, 1000));

        fire(game, house(), epicentre);

        expect(destroyed).toEqual([victim]);
        expect(tank.healthTrait.getHitPoints()).toBe(400);
        expect(structure.healthTrait.getHitPoints()).toBe(1000);
    });

    test('an ImmuneToPsionics infantryman still mutates - the Verses decide, not a psionics test', () => {
        const { game, tiles, place, destroyed } = world();
        const epicentre = tiles.get('6,6');
        const victim = place(techno('infantry', epicentre, ArmorType.None, 100));
        victim.rules.immuneToPsionics = true;

        fire(game, house(), epicentre);

        expect(destroyed).toContain(victim);
        expect(victim.infDeathType).toBe(InfDeathType.Mutate);
    });
});

describe('AC-4 the product comes from the animation, owned by the firer', () => {
    test('an infantryman in the blast becomes a BRUTE owned by the firing house', () => {
        const { game, tiles, place, spawned, tick } = world();
        const epicentre = tiles.get('6,6');
        const owner = house();
        const victim = place(techno('infantry', epicentre, ArmorType.None, 100));

        fire(game, owner, epicentre);

        expect(victim.infDeathType).toBe(InfDeathType.Mutate);
        expect(spawned).toHaveLength(0);
        tick(61);
        expect(spawned).toHaveLength(1);
        expect(spawned[0].obj.name).toBe('BRUTE');
        expect(spawned[0].obj.owner).toBe(owner);
        expect(spawned[0].tile).toBe(epicentre);
    });
});

describe('AC-5 a blocked cell delays the product rather than dropping it', () => {
    test('the Brute appears late, exactly once', () => {
        const { game, tiles, place, spawned, created, tick, obstructed } = world({ obstructed: ['6,6'] });
        const epicentre = tiles.get('6,6');
        place(techno('infantry', epicentre, ArmorType.None, 100));

        fire(game, house(), epicentre);
        tick(63);
        expect(spawned).toHaveLength(0);

        obstructed.delete('6,6');
        tick(1);
        expect(spawned).toHaveLength(1);
        expect(created).toHaveLength(1);
        tick(10);
        expect(spawned).toHaveLength(1);
    });
});

describe('AC-5 owner re-asked on retry', () => {
    test('an owner defeated while a blocked cell delays the spawn hands a Civilian Brute', () => {
        const { game, tiles, place, spawned, tick, obstructed, civilian } = world({ obstructed: ['6,6'] });
        const epicentre = tiles.get('6,6');
        const owner = house('yuri', true);
        place(techno('infantry', epicentre, ArmorType.None, 100));

        fire(game, owner, epicentre);
        tick(63);
        expect(spawned).toHaveLength(0);
        owner.defeated = true;
        obstructed.delete('6,6');
        tick(1);

        expect(spawned).toHaveLength(1);
        expect(spawned[0].obj.owner).toBe(civilian);
        expect(spawned[0].obj.veteranLevel).toBe(VeteranLevel.None);
    });
});

describe('AC-6 no hardcoded product and no hardcoded radius', () => {
    test('AnimToInfantry=E1 makes an E1', () => {
        const { game, tiles, place, spawned, tick } = world({ animToInfantry: 'E1' });
        const epicentre = tiles.get('6,6');
        place(techno('infantry', epicentre, ArmorType.None, 100));

        fire(game, house(), epicentre);
        tick(61);

        expect(spawned).toHaveLength(1);
        expect(spawned[0].obj.name).toBe('E1');
    });

    test('MutateExplosion=no sweeps the 3x3 block with MutateWarhead at each victim Strength', () => {
        const { game, tiles, place, destroyed } = world({ mutateExplosion: false });
        const epicentre = tiles.get('6,6');
        const inside = place(techno('infantry', tiles.get('7,7'), ArmorType.None, 125));
        // Distance 2 is the first ring outside the 3x3 block.
        const atTwo = place(techno('infantry', tiles.get('8,6'), ArmorType.None, 100));
        const outside = place(techno('infantry', tiles.get('9,6'), ArmorType.None, 100));

        const calls = fire(game, house(), epicentre);

        // The manual branch never goes through DamageArea.
        expect(calls).toHaveLength(0);
        expect(destroyed).toEqual([inside]);
        expect(atTwo.healthTrait.getHitPoints()).toBe(100);
        expect(outside.healthTrait.getHitPoints()).toBe(100);
        expect(inside.infDeathType).toBe(InfDeathType.Mutate);
    });
});

describe('AC-7 a non-human killed by InfDeath=9 dies without a Brute', () => {
    test('[DOG] NotHuman=yes parses to a non-human type', () => {
        const dog = new TechnoRules(ObjectType.Infantry, ini.getSection('DOG') as any, 0, {} as any);
        expect(dog.isHuman).toBe(false);
    });

    test('a dog in the blast dies, the man beside it still mutates', () => {
        const { game, tiles, place, destroyed, spawned, tick } = world();
        const epicentre = tiles.get('6,6');
        const dog = place(techno('infantry', epicentre, ArmorType.None, 100));
        dog.rules.isHuman = false;
        const man = place(techno('infantry', tiles.get('7,6'), ArmorType.None, 100));

        fire(game, house(), epicentre);
        tick(61);

        expect(destroyed).toContain(dog);
        expect(destroyed).toContain(man);
        // One product, on the man's cell: the dog left nothing behind.
        expect(spawned).toHaveLength(1);
        expect(spawned[0].tile).toBe(tiles.get('7,6'));
    });
});

describe('AC-8 a grounded JumpJet infantryman killed by InfDeath=9 dies without a Brute', () => {
    test('[JUMPJET] JumpJet=yes parses (TechnoTypeClass+0xD94)', () => {
        const rocketeer = new TechnoRules(ObjectType.Infantry, ini.getSection('JUMPJET') as any, 0, {} as any);
        expect(rocketeer.jumpJet).toBe(true);
        expect(new TechnoRules(ObjectType.Infantry, ini.getSection('DOG') as any, 0, {} as any).jumpJet).toBe(false);
    });

    test('a landed Rocketeer explodes instead of mutating', () => {
        const { game, tiles, place, destroyed, spawned, tick } = world();
        const epicentre = tiles.get('6,6');
        const rocketeer = place(techno('infantry', epicentre, ArmorType.None, 125));
        rocketeer.rules.jumpJet = true;

        fire(game, house(), epicentre);
        tick(61);

        expect(destroyed).toEqual([rocketeer]);
        // Retail 0x517FA0.c:178-183 plays [General] InfantryExplode, which is
        // this engine's InfDeath=3 (ExplodeAlt), not the Die2 fallback.
        expect(rocketeer.infDeathType).toBe(InfDeathType.ExplodeAlt);
        expect(spawned).toHaveLength(0);
    });
});

describe('AC-9 the Brute is veteran when its owner can produce veteran infantry of that type', () => {
    test('a house that can train veteran Brutes gets a veteran Brute', () => {
        const { game, tiles, place, spawned, tick } = world();
        const epicentre = tiles.get('6,6');
        place(techno('infantry', epicentre, ArmorType.None, 100));

        fire(game, house('yuri', true), epicentre);
        tick(61);

        expect(spawned).toHaveLength(1);
        expect(spawned[0].obj.veteranLevel).toBe(VeteranLevel.Veteran);
    });

    test('a house that cannot gets a rookie Brute', () => {
        const { game, tiles, place, spawned, tick } = world();
        const epicentre = tiles.get('6,6');
        place(techno('infantry', epicentre, ArmorType.None, 100));

        fire(game, house('yuri', false), epicentre);
        tick(61);

        expect(spawned[0].obj.veteranLevel).toBe(VeteranLevel.None);
    });

    test('an owner defeated during the animation hands the Brute to the Civilian house', () => {
        const { game, tiles, place, spawned, tick, civilian } = world();
        const epicentre = tiles.get('6,6');
        const owner = house('yuri', true);
        place(techno('infantry', epicentre, ArmorType.None, 100));

        fire(game, owner, epicentre);
        owner.defeated = true;
        tick(61);

        expect(spawned).toHaveLength(1);
        expect(spawned[0].obj.owner).toBe(civilian);
        expect(spawned[0].obj.veteranLevel).toBe(VeteranLevel.None);
    });

    test('a defeated owner and no Civilian-side house: no Brute, the cell is released', () => {
        // map-houses 1.2a: a campaign map may hold no house of side Civilian,
        // so getCivilianPlayer answers undefined (MapHouses.test.ts AC-13).
        const { game, tiles, place, spawned, created, tick } = world();
        game.getCivilianPlayer = () => undefined;
        const released: any[] = [];
        game.map.terrain.releaseCell = (tile: any) => { released.push(tile); };
        const epicentre = tiles.get('6,6');
        const owner = house('yuri', true);
        place(techno('infantry', epicentre, ArmorType.None, 100));

        fire(game, owner, epicentre);
        owner.defeated = true;
        expect(() => tick(61)).not.toThrow();

        expect(created).toHaveLength(0);
        expect(spawned).toHaveLength(0);
        expect(released).toEqual([epicentre]);
        // The entry is finished with: later ticks neither retry nor release again.
        tick(5);
        expect(released).toHaveLength(1);
    });
});

describe('AC-10 the MutateExplosion=no sweep ignores defences and takes the deck layer', () => {
    test('a veteran, an Iron-Curtained and a 0%-Verses man each take their whole Strength', () => {
        const { game, tiles, place, destroyed } = world({ mutateExplosion: false });
        const epicentre = tiles.get('6,6');
        const veteran = place(techno('infantry', epicentre, ArmorType.None, 125));
        veteran.veteranTrait = { getVeteranArmorMultiplier: () => 1.5 };
        const curtained = place(techno('infantry', tiles.get('7,6'), ArmorType.None, 125));
        curtained.invulnerableTrait = { isActive: () => true };
        // An armour the warhead's Verses give 0% - IgnoreDefenses skips Verses too.
        const armoured = place(techno('infantry', tiles.get('5,6'), ArmorType.Light, 125));

        fire(game, house(), epicentre);

        expect(destroyed).toEqual(expect.arrayContaining([veteran, curtained, armoured]));
        expect(destroyed).toHaveLength(3);
    });

    test('on a bridge cell only the deck occupants are swept', () => {
        const { game, tiles, place, destroyed } = world({ mutateExplosion: false, decks: ['6,6'] });
        const epicentre = tiles.get('6,6');
        const onDeck = place(techno('infantry', epicentre, ArmorType.None, 125));
        onDeck.onBridge = true;
        const underneath = place(techno('infantry', epicentre, ArmorType.None, 125));

        fire(game, house(), epicentre);

        expect(destroyed).toEqual([onDeck]);
        expect(underneath.healthTrait.getHitPoints()).toBe(125);
    });
});

describe('AC-10 low bridge', () => {
    test('a man marked onBridge on a cell with no raised deck is swept like a ground man', () => {
        const { game, tiles, place, destroyed } = world({ mutateExplosion: false });
        const epicentre = tiles.get('6,6');
        const lowBridgeWalker = place(techno('infantry', epicentre, ArmorType.None, 125));
        lowBridgeWalker.onBridge = true;

        fire(game, house(), epicentre);

        expect(destroyed).toEqual([lowBridgeWalker]);
    });
});

describe('AC-11 the launch plays [AudioVisual] GeneticMutatorActivateSound at the target cell', () => {
    test('the key parses off [AudioVisual]', () => {
        const audioVisual = new AudioVisualRules().readIni(ini.getSection('AudioVisual') as any);
        expect(audioVisual.geneticMutatorActivateSound).toBe('GeneticMutatorActivate');
    });

    test('a Mutator activation plays the sound at the centre of the target cell', () => {
        const played: { key: any; position: any; player: any }[] = [];
        const worldSound = { playEffect: (key: any, position: any, player: any) => { played.push({ key, position, player }); } };
        const game = {
            rules: { audioVisual: { geneticMutatorActivateSound: 'GeneticMutatorActivate' } },
            map: { tileOccupation: { getBridgeOnTile: () => undefined } },
        };
        const handler = new SoundHandler(game, worldSound, { play: () => undefined }, undefined, undefined, undefined, undefined, undefined);
        const owner = house();
        const atTile = makeTile(6, 7);

        (handler as any).handleSuperWeaponActivateSound({
            type: EventType.SuperWeaponActivate, target: SuperWeaponType.GeneticConverter, owner, atTile, noSfxWarning: false,
        });

        expect(played).toHaveLength(1);
        expect(played[0].key).toBe('GeneticMutatorActivate');
        expect(played[0].position).toEqual(Coords.tile3dToWorld(6.5, 7.5, 0));
        expect(played[0].player).toBe(owner);
    });

    test('a cell with a raised deck plays the sound at the deck height', () => {
        const played: any[] = [];
        const worldSound = { playEffect: (key: any, position: any) => { played.push({ key, position }); } };
        const game = {
            rules: { audioVisual: { geneticMutatorActivateSound: 'GeneticMutatorActivate' } },
            map: { tileOccupation: { getBridgeOnTile: () => ({ tileElevation: 4 }) } },
        };
        const handler = new SoundHandler(game, worldSound, { play: () => undefined }, undefined, undefined, undefined, undefined, undefined);

        (handler as any).handleSuperWeaponActivateSound({
            type: EventType.SuperWeaponActivate, target: SuperWeaponType.GeneticConverter, owner: house(), atTile: makeTile(6, 7), noSfxWarning: false,
        });

        expect(played).toHaveLength(1);
        expect(played[0].position).toEqual(Coords.tile3dToWorld(6.5, 7.5, 4));
    });
});
