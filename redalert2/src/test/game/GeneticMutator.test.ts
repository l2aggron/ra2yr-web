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

// Task yr-genetic-mutator-retail: the Mutator is a MutateExplosionWarhead blast
// for a literal 10000, and the Brute arrives through InfDeath=9 and the
// GENDEATH animation's MakeInfantry -> [General] AnimToInfantry hook.

// Verbatim from kflow/sources/gamemd-decompile/cache/rulesmd.ini: [General]
// lines 146, 258, 484-489, 530 and 559-561; [SpecialWeapons] 582-590;
// [MutateExplosion] 27236-27240 and [Mutate] 27232-27234.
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
    const objectsByTile = new Map<string, any[]>();
    const events: any[] = [];
    const created: any[] = [];
    const spawned: { obj: any; tile: any }[] = [];
    const destroyed: any[] = [];
    const civilian = { name: 'civilian', isCombatant: () => false };
    const animToInfantryTrait = new AnimToInfantryTrait();
    const productRules = (name: string) => ({ name, type: ObjectType.Infantry });
    const game: any = {
        currentTick: 0,
        animToInfantryTrait,
        rules: {
            general,
            specialWeapons,
            audioVisual: { weaponNullifyAnim: 'IRONFX', weatherConBoltExplosion: 'EXPLOLB' },
            combatDamage: { splashList: ['H2O_EXP1'], c4Warhead: 'C4Warhead' },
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
                getBridgeOnTile: () => undefined,
                getObjectsOnTile: (tile: any) => objectsByTile.get(key(tile)) ?? [],
                getGroundObjectsOnTile: (tile: any) => objectsByTile.get(key(tile)) ?? [],
                calculateTilesForGameObject: (tile: any) => [tile],
            },
            terrain: {
                getPassableSpeed: () => 1,
                findObstacles: (node: any) => (obstructed.has(key(node.tile)) ? [{ obj: {}, static: true }] : []),
            },
            getObjectsOnTile: (tile: any) => objectsByTile.get(key(tile)) ?? [],
            getGroundObjectsOnTile: (tile: any) => objectsByTile.get(key(tile)) ?? [],
            getTileZone: () => ZoneType.Ground,
        },
        alliances: { areAllied: () => false },
        gameOpts: { destroyableBridges: true },
        mapRadiationTrait: { createRadSite: () => undefined },
        traits: { filter: () => [] },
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
        const owner = { name: 'yuri', isCombatant: () => true };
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

        fire(game, { name: 'yuri', isCombatant: () => true }, tiles.get('6,6'));

        const anims = events.filter((event) => event.type === EventType.TriggerAnim).map((event) => event.name);
        expect(anims).toEqual(['RING1']);
    });

    test('the blast reaches [MutateExplosion] CellSpread=5, not a radius of 4', () => {
        const { game, tiles, place, destroyed } = world();
        // PercentAtMax=1, so the far edge takes the same damage as the centre.
        const atSpread = place(techno('infantry', tiles.get('11,6'), ArmorType.None, 100));
        const pastSpread = place(techno('infantry', tiles.get('12,6'), ArmorType.None, 100));

        fire(game, { name: 'yuri', isCombatant: () => true }, tiles.get('6,6'));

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

        fire(game, { name: 'yuri', isCombatant: () => true }, epicentre);

        expect(destroyed).toEqual([victim]);
        expect(tank.healthTrait.getHitPoints()).toBe(400);
        expect(structure.healthTrait.getHitPoints()).toBe(1000);
    });

    test('an ImmuneToPsionics infantryman still mutates - the Verses decide, not a psionics test', () => {
        const { game, tiles, place, destroyed } = world();
        const epicentre = tiles.get('6,6');
        const victim = place(techno('infantry', epicentre, ArmorType.None, 100));
        victim.rules.immuneToPsionics = true;

        fire(game, { name: 'yuri', isCombatant: () => true }, epicentre);

        expect(destroyed).toContain(victim);
        expect(victim.infDeathType).toBe(InfDeathType.Mutate);
    });
});

describe('AC-4 the product comes from the animation, owned by the firer', () => {
    test('an infantryman in the blast becomes a BRUTE owned by the firing house', () => {
        const { game, tiles, place, spawned, tick } = world();
        const epicentre = tiles.get('6,6');
        const owner = { name: 'yuri', isCombatant: () => true };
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

        fire(game, { name: 'yuri', isCombatant: () => true }, epicentre);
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

describe('AC-6 no hardcoded product and no hardcoded radius', () => {
    test('AnimToInfantry=E1 makes an E1', () => {
        const { game, tiles, place, spawned, tick } = world({ animToInfantry: 'E1' });
        const epicentre = tiles.get('6,6');
        place(techno('infantry', epicentre, ArmorType.None, 100));

        fire(game, { name: 'yuri', isCombatant: () => true }, epicentre);
        tick(61);

        expect(spawned).toHaveLength(1);
        expect(spawned[0].obj.name).toBe('E1');
    });

    test('MutateExplosion=no sweeps the 3x3 block with MutateWarhead at each victim Strength', () => {
        const { game, tiles, place, destroyed } = world({ mutateExplosion: false });
        const epicentre = tiles.get('6,6');
        const inside = place(techno('infantry', tiles.get('7,7'), ArmorType.None, 125));
        const outside = place(techno('infantry', tiles.get('9,6'), ArmorType.None, 100));

        const calls = fire(game, { name: 'yuri', isCombatant: () => true }, epicentre);

        // The manual branch never goes through DamageArea.
        expect(calls).toHaveLength(0);
        expect(destroyed).toEqual([inside]);
        expect(outside.healthTrait.getHitPoints()).toBe(100);
        expect(inside.infDeathType).toBe(InfDeathType.Mutate);
    });
});
