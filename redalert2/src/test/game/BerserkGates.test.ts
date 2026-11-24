import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { Warhead } from '@/game/Warhead';
import { Projectile } from '@/game/gameobject/Projectile';
import { WeaponType } from '@/game/WeaponType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { BerserkTrait } from '@/game/gameobject/trait/BerserkTrait';
import { Coords } from '@/game/Coords';
import { LandType } from '@/game/type/LandType';

// Task yr-berserk-retail-gates. The Psychedelic branch of
// TechnoClass::ReceiveDamage 0x701900 (.text:00701CD7..00701DBA) reads, in
// order: allied to the attacking house -> return; ImmuneToPsionics -> return;
// WhatAmI() == Building -> return; then BerzerkDurationLeft = the
// falloff-adjusted damage number and, only if not already berserk, clear the
// target and queue Mission::Hunt. It returns before the ordinary damage path,
// so no hit points are ever taken. Ini excerpts are verbatim from
// kflow/sources/gamemd-decompile/cache/rulesmd.ini.

// rulesmd.ini:26991 - the Chaos Drone's warhead. No Particle=, an AnimList
// instead: the cloud is an animation, not a damaging particle system.
const PSYCHGAS = `[PsychGasCreate]
CellSpread=3
PercentAtMax=1
Verses=100%,100%,100%,50%,50%,50%,0%,0%,0%,100%,100%
InfDeath=1
AnimList=CDGAS
Psychedelic=yes
`;

// rulesmd.ini:23498 - Damage=600 at 100 % is ~600 frames of berserk
const CHAOSATTACK = `[ChaosAttack]
Damage=600
ROF=30
Range=3
Projectile=InvisibleLow
Speed=30
Warhead=PsychGasCreate
Report=ChaosDroneAttack
OmniFire=yes
AreaFire=yes
`;

// rulesmd.ini:4326 - a plain infantry type, ImmuneToPsionics absent (so no)
const E2 = `[E2]
UIName=Name:E2
Name=Conscript
Category=Soldier
Primary=M1Carbine
Strength=125
Armor=flak
TechLevel=1
`;

// rulesmd.ini:8636 - ImmuneToPsionics=yes
const MIND = `[MIND]
UIName=Name:MasterMind
Name=Master Mind
Primary=MultipleMindControlTank
Strength=500
Category=AFV
Armor=heavy
TechLevel=2
ImmuneToPsionics=yes
SelfHealing=yes
Trainable=no
`;

// rulesmd.ini:10506 - an aircraft with neither immunity key
const SHAD = `[SHAD]
UIName=Name:SHAD
Name=Nighthawk Transport
Category=AirPower
Strength=200
Armor=light
TechLevel=5
Sight=8
Speed=12
`;

// rulesmd.ini:11649 - a building; the branch's only class exclusion
const GAPOWR = `[GAPOWR]
UIName=Name:GAPOWR
Name=Allied Power Plant
BuildCat=Power
Strength=750
Armor=wood
TechLevel=1
Power=200
ImmuneToPsionics=no ; defaults to yes for buildings, no for others
`;

function technoRules(type: ObjectType, ini: string, name: string): TechnoRules {
    return new TechnoRules(type, new IniFile(ini).getSection(name) as any, 0, {} as any);
}

const gasWarhead = () => new Warhead(new WarheadRules(new IniFile(PSYCHGAS).getSection('PsychGasCreate') as any));

const DETONATION_TILE: any = { rx: 0, ry: 0, z: 0, rampType: 0, landType: LandType.Clear };
const CENTRE = Coords.tile3dToWorld(0.5, 0.5, 0);

const YURI = { name: 'YuriCountry' };
const ALLY = { name: 'Russians' };
const ENEMY = { name: 'Allies' };

function fakeOrderTrait() {
    const calls = { clearOrders: 0, cancelAllTasks: 0 };
    return {
        calls,
        clearOrders: () => { calls.clearOrders++; },
        cancelAllTasks: () => { calls.cancelAllTasks++; },
        getCurrentTask: () => undefined,
        hasTasks: () => false,
        getTasks: () => [],
        addTask: () => undefined,
    };
}

type Kind = 'infantry' | 'vehicle' | 'aircraft' | 'building';

function fakeVictim(rules: TechnoRules, owner: any, kind: Kind, opts: { berserkable?: boolean } = {}) {
    const damageTaken: number[] = [];
    const obj: any = {
        name: rules.name,
        rules,
        owner,
        isSpawned: true,
        isDisposed: false,
        isDestroyed: false,
        isCrashing: false,
        tile: DETONATION_TILE,
        position: { worldPosition: CENTRE.clone() },
        healthTrait: {
            health: 100,
            damageTaken,
            inflictDamage: (amount: number) => { damageTaken.push(amount); },
        },
        warpedOutTrait: { isInvulnerable: () => false, isActive: () => false },
        invulnerableTrait: { isActive: () => false },
        moveTrait: { reservedPathNodes: [] },
        crateBonuses: { armor: 1 },
        // A landed aircraft: the gas cloud is a ground effect, so an airborne
        // target is out of the detonation zone whatever its class.
        zone: ZoneType.Ground,
        onBridge: false,
        stance: 0,
        isTechno: () => true,
        isBuilding: () => kind === 'building',
        isInfantry: () => kind === 'infantry',
        isVehicle: () => kind === 'vehicle',
        isAircraft: () => kind === 'aircraft',
        isUnit: () => kind !== 'building',
        isOverlay: () => false,
        isTerrain: () => false,
        isSmudge: () => false,
    };
    obj.unitOrderTrait = fakeOrderTrait();
    // Retail gives every TechnoClass a BerzerkDurationLeft field; ObjectFactory
    // attaches the trait to everything but a building. `berserkable: true` on a
    // building is deliberate - it proves the branch's own Building exclusion is
    // what refuses it, not the missing trait.
    if (kind !== 'building' || opts.berserkable) {
        obj.berserkTrait = new BerserkTrait(obj);
    }
    return obj;
}

function fakeGame(objectsOnTile: any[], maxDamage = 10000) {
    return {
        map: {
            tiles: { getByMapCoords: (x: number, y: number) => (x === 0 && y === 0 ? DETONATION_TILE : undefined) },
            mapBounds: { isWithinBounds: () => true },
            tileOccupation: { getBridgeOnTile: () => undefined },
            getObjectsOnTile: () => objectsOnTile,
        },
        rules: { general: { prism: { type: 'GAPRIS' } }, combatDamage: { maxDamage } },
        gameOpts: { destroyableBridges: true },
        alliances: { areAllied: (a: any, b: any) => (a === YURI && b === ALLY) || (a === ALLY && b === YURI) },
        events: { dispatch: () => undefined },
        destroyObject: () => undefined,
    };
}

/** Detonate a Chaos Drone shot on the tile every victim is standing on. */
function gasBlast(objectsOnTile: any[], opts: { damage?: number; firedBy?: any; game?: any } = {}) {
    const game = opts.game ?? fakeGame(objectsOnTile);
    const drone = opts.firedBy ?? { name: 'CAOS', owner: YURI, isDestroyed: false, isUnit: () => true, isInfantry: () => false, isVehicle: () => true, isBuilding: () => false };
    const weaponRules = new IniFile(CHAOSATTACK).getSection('ChaosAttack');
    const projectile: any = Object.create(Projectile.prototype);
    projectile.rules = { shrapnelCount: 0, shrapnelWeapon: undefined };
    projectile.fromObject = drone;
    projectile.fromPlayer = drone.owner;
    projectile.fromWeapon = {
        type: WeaponType.Primary,
        // Weapon.damage is the per-shot base the projectile reads (garrison multiplier site).
        get damage() { return this.rules.damage; },
        rules: { rof: 30, damage: opts.damage ?? weaponRules!.getNumber('Damage'), limboLaunch: false },
        warhead: gasWarhead(),
    };
    projectile.baseDamageMultiplier = 1;
    projectile.veteranDamageMult = 1;
    projectile.position = { worldPosition: CENTRE.clone(), tileElevation: 0, tile: DETONATION_TILE };
    Object.defineProperty(projectile, 'tile', { get: () => DETONATION_TILE });
    Object.defineProperty(projectile, 'tileElevation', { get: () => 0 });
    projectile.collisionHelper = { computeDetonationZone: () => ZoneType.Ground };
    projectile.target = { obj: undefined, tile: DETONATION_TILE };
    projectile.detonate(game);
    return game;
}

const conscript = (owner: any) => fakeVictim(technoRules(ObjectType.Infantry, E2, 'E2'), owner, 'infantry');

describe('AC-1: the house that fired and its allies are exempt', () => {
    test('own and allied units stay sane; a third party goes berserk', () => {
        const own = conscript(YURI);
        const allied = conscript(ALLY);
        const enemy = conscript(ENEMY);
        gasBlast([own, allied, enemy]);
        expect(own.berserkTrait.isActive()).toBe(false);
        expect(allied.berserkTrait.isActive()).toBe(false);
        expect(enemy.berserkTrait.isActive()).toBe(true);
    });
});

describe('AC-2: ImmuneToPsionics is exempt', () => {
    test('a Mastermind in the cloud is unaffected', () => {
        const mastermind = fakeVictim(technoRules(ObjectType.Vehicle, MIND, 'MIND'), ENEMY, 'vehicle');
        const enemy = conscript(ENEMY);
        expect(mastermind.rules.immuneToPsionics).toBe(true);
        gasBlast([mastermind, enemy]);
        expect(mastermind.berserkTrait.isActive()).toBe(false);
        expect(enemy.berserkTrait.isActive()).toBe(true);
    });
});

describe('AC-3: the only class exclusion is Building', () => {
    test('an aircraft goes berserk, a building does not', () => {
        const aircraft = fakeVictim(technoRules(ObjectType.Aircraft, SHAD, 'SHAD'), ENEMY, 'aircraft');
        const plant = fakeVictim(technoRules(ObjectType.Building, GAPOWR, 'GAPOWR'), ENEMY, 'building', { berserkable: true });
        expect(plant.rules.immuneToPsionics).toBe(false);
        gasBlast([aircraft, plant]);
        expect(aircraft.berserkTrait.isActive()).toBe(true);
        expect(plant.berserkTrait.isActive()).toBe(false);
    });
});

describe('AC-4: a second hit overwrites the remaining duration', () => {
    test('600 frames then a 100-frame hit leaves 100, not 600', () => {
        const enemy = conscript(ENEMY);
        gasBlast([enemy]);
        // [ChaosAttack] Damage=600, [PsychGasCreate] Verses 100 % against flak,
        // PercentAtMax=1 and zero distance: 600 frames.
        expect(enemy.berserkTrait.getRemainingTicks()).toBe(600);
        gasBlast([enemy], { damage: 100 });
        expect(enemy.berserkTrait.getRemainingTicks()).toBe(100);
        // ...and upwards again, the same way.
        gasBlast([enemy], { damage: 250 });
        expect(enemy.berserkTrait.getRemainingTicks()).toBe(250);
    });

    test('the duration is clamped at [CombatDamage] MaxDamage', () => {
        const enemy = conscript(ENEMY);
        gasBlast([enemy], { damage: 20000, game: fakeGame([enemy], 10000) });
        expect(enemy.berserkTrait.getRemainingTicks()).toBe(10000);
    });
});

describe('AC-5: the gas takes no hit points', () => {
    test('every affected object keeps its health', () => {
        const enemy = conscript(ENEMY);
        const aircraft = fakeVictim(technoRules(ObjectType.Aircraft, SHAD, 'SHAD'), ENEMY, 'aircraft');
        gasBlast([enemy, aircraft]);
        expect(enemy.berserkTrait.isActive()).toBe(true);
        expect(enemy.healthTrait.damageTaken).toHaveLength(0);
        expect(enemy.healthTrait.health).toBe(100);
        expect(aircraft.healthTrait.damageTaken).toHaveLength(0);
        expect(aircraft.healthTrait.health).toBe(100);
    });
});

describe('AC-6: the target reset and hunt order fire on the rising edge only', () => {
    test('a second hit on an already berserk unit re-issues nothing', () => {
        const enemy = conscript(ENEMY);
        gasBlast([enemy]);
        const afterFirst = { ...enemy.unitOrderTrait.calls };
        expect(afterFirst.clearOrders).toBe(1);
        expect(afterFirst.cancelAllTasks).toBe(1);
        gasBlast([enemy], { damage: 100 });
        expect(enemy.unitOrderTrait.calls.clearOrders).toBe(1);
        expect(enemy.unitOrderTrait.calls.cancelAllTasks).toBe(1);
        // the hit still landed - it overwrote the duration
        expect(enemy.berserkTrait.getRemainingTicks()).toBe(100);
    });
});
