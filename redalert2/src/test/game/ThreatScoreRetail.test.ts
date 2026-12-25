import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { huntFixture } from './huntFixture';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { Player } from '@/game/Player';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { ObjectType } from '@/engine/type/ObjectType';
import { ArmorType } from '@/game/type/ArmorType';
import { VhpScan } from '@/game/type/VhpScan';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { IniFile } from '@/data/IniFile';

// Task yr-threat-score-retail (yr-port 5.4b). The threat score is retail
// TechnoClass::ThreatCoefficients @0x70CD10, read from gamemd.exe.asm:
// 1345053-1345393:
//
//   100000
//   + TargetEffectiveness x Verses[candidate's selected weapon][shooter armor]
//     (negated while the candidate targets the shooter)
//   + TargetSpecialThreat x candidate SpecialThreatValue
//   + MyEffectiveness x Verses[shooter weapon][candidate armor]
//   + TargetStrength x candidate health ratio
//   + TargetDistance x max(0, distance - Range), both in whole cells
//
// The weights are the shooter type's own (TechnoTypeClass+0x2C8..+0x2E8) while
// its house carries HouseClass+0x1FB, else [General] Dumb*.

const LEPTONS = 256;

// GeneralRules.readIni refuses a section without these; they are irrelevant here.
const REQUIRED = 'ParadropPlane=PDPLANE\nPrerequisitePower=GAPOWR\nPrerequisiteFactory=GAWEAP\n' +
    'PrerequisiteBarracks=GAPILE\nPrerequisiteRadar=GADEPT\nPrerequisiteTech=GATECH\nPrerequisiteProc=GAREFN\n';

// The stock values, rulesmd.ini [General] (lines 500-513 of the 1.001 file).
const STOCK_THREAT = `MyEffectivenessCoefficientDefault=200
TargetEffectivenessCoefficientDefault=-200
TargetSpecialThreatCoefficientDefault=200
TargetStrengthCoefficientDefault=-200
TargetDistanceCoefficientDefault=-10
DumbMyEffectivenessCoefficient=200
DumbTargetEffectivenessCoefficient=200
DumbTargetSpecialThreatCoefficient=200
DumbTargetStrengthCoefficient=200
DumbTargetDistanceCoefficient=-1
EnemyHouseThreatBonus=400
`;

/** The stock [General] with one key replaced. */
const stockWith = (key: string, value: number) =>
    STOCK_THREAT.replace(new RegExp(`^${key}=.*$`, 'm'), `${key}=${value}`);

const generalRules = (threatKeys = STOCK_THREAT): GeneralRules => {
    const rules = new GeneralRules();
    rules.readIni(new IniFile('[General]\n' + REQUIRED + threatKeys).getSection('General') as any);
    return rules;
};

const technoRules = (typeKeys: string, general: any = generalRules()): TechnoRules =>
    new TechnoRules(ObjectType.Vehicle, new IniFile('[SHOOTER]\n' + typeKeys).getSection('SHOOTER') as any, 0, general);

const worldPos = (x: number, y: number) => ({
    x, y, z: 0,
    distanceTo(other: any) {
        return Math.hypot(this.x - other.x, this.y - other.y, this.z - other.z);
    },
});

const tileOccupation: any = {
    calculateTilesForGameObject: (tile: any) => [tile],
    getBridgeOnTile: () => undefined,
};

const SMART = { name: 'Smart', isNeutral: false, isAi: true, hasThreatNode: true };
const DUMB = { name: 'Dumb', isNeutral: false, isAi: true, hasThreatNode: false };
const ENEMY = { name: 'Enemy', isNeutral: false, isAi: false, hasThreatNode: true };

const versus = (entries: Array<[ArmorType, number]>) => ({ rules: { verses: new Map(entries) } });

/** A weapon that hits every armour at `verses` and, unless `antiAirOnly`, every target. */
function weapon(range: number, verses: number, { antiAirOnly = false } = {}): any {
    return {
        range,
        minRange: 0,
        rules: { range, neverUse: false, drainWeapon: false, cellRangefinding: false },
        projectileRules: { isAntiAir: antiAirOnly },
        warhead: versus([[ArmorType.Heavy, verses], [ArmorType.Light, verses]]),
        targeting: { canTarget: (target: any) => !antiAirOnly || target.zone === ZoneType.Air },
    };
}

interface TechnoOptions {
    special?: number;
    health?: number;
    armor?: ArmorType;
    primary?: any;
    secondary?: any;
}

/** A ground techno on tile (rx, 0). Armed ones carry a real AttackTrait, as ObjectFactory gives them. */
function techno(owner: any, rx: number, { special = 0, health = 100, armor = ArmorType.Light, primary, secondary }: TechnoOptions = {}): any {
    return {
        name: 'MTNK',
        owner,
        tile: { rx, ry: 0, z: 0 },
        position: { tileElevation: 0, worldPosition: worldPos(rx * LEPTONS, 0) },
        zone: ZoneType.Ground,
        onBridge: false,
        rules: {
            civilian: false, insignificant: false, threatPosed: 10, specialThreatValue: special,
            harvester: false, armor, vhpScan: VhpScan.None, distributedFire: false, deployFire: false,
            guardRange: 0, airRangeBonus: 0, movementZone: undefined, detectDisguise: false,
            airstrikeTeamType: undefined,
        },
        // Strength 100, so `health` is both the hit points and the percentage.
        healthTrait: { health, maxHitPoints: 100, getHitPoints: () => health, getProjectedHitPoints: () => health },
        primaryWeapon: primary,
        secondaryWeapon: secondary,
        attackTrait: primary || secondary ? new AttackTrait({} as any, tileOccupation) : undefined,
        getFoundation: () => ({ width: 1, height: 1 }),
        isUnit: () => true, isBuilding: () => false, isInfantry: () => false, isVehicle: () => true,
        isAircraft: () => false, isTechno: () => true, isOverlay: () => false,
    };
}

/**
 * A heavy-armoured shooter at tile 0 with one weapon of `range` cells that hits
 * light armour at 100%. Its rules carry the coefficients a real TechnoRules
 * parsed for the type.
 */
function shooterOf(owner: any, typeKeys = '', range = 5, general: any = generalRules()): any {
    const unit = techno(owner, 0, { armor: ArmorType.Heavy, primary: weapon(range, 1) });
    unit.rules.threatCoefficients = (technoRules(typeKeys, general) as any).threatCoefficients;
    return unit;
}

function world(candidates: any[], general: any = generalRules()): any {
    return {
        areFriendly: (a: any, b: any) => a.owner === b.owner,
        isAlliedWithObject: (a: any, b: any) => a.owner === b.owner,
        isValidTarget: () => true,
        map: { technosByTile: { queryRange: () => candidates } },
        rules: { general, elevationModel: { getBonus: () => 0, bonusCap: 0 } },
    };
}

/** The guard-area scan: every candidate within 12 cells, line of sight not asked. */
const scan = (unit: any, candidates: any[], general: any = generalRules()) =>
    new AttackTrait({} as any, tileOccupation)
        .scanForTarget(unit, unit.primaryWeapon, world(candidates, general), 12, undefined, true).target;

/** The score of `candidate`, `cells` away, on the no-coordinates branch every scan but the hunt takes. */
const score = (unit: any, candidate: any, cells: number, general: any = generalRules()) =>
    new AttackTrait({} as any, tileOccupation)
        .computeThreat(candidate, unit, unit.primaryWeapon, cells * LEPTONS, world([candidate], general));

describe('the rules carry the keys ThreatCoefficients @0x70CD10 reads', () => {
    test('[General] Dumb* and EnemyHouseThreatBonus are read (RulesClass+0x1068..+0x1090)', () => {
        const threat: any = generalRules().threat;
        expect(threat.dumb).toEqual({
            myEffectiveness: 200, targetEffectiveness: 200, targetSpecialThreat: 200,
            targetStrength: 200, targetDistance: -1,
        });
        expect(threat.enemyHouseThreatBonus).toBe(400);
    });

    test('absent keys are 0.0, the RulesClass constructor value', () => {
        const threat: any = generalRules('').threat;
        expect(threat.dumb).toEqual({
            myEffectiveness: 0, targetEffectiveness: 0, targetSpecialThreat: 0,
            targetStrength: 0, targetDistance: 0,
        });
        expect(threat.enemyHouseThreatBonus).toBe(0);
    });

    test('a type with none of the five keys takes the [General] *Default values', () => {
        expect((technoRules('') as any).threatCoefficients).toEqual({
            myEffectiveness: 200, targetEffectiveness: -200, targetSpecialThreat: 200,
            targetStrength: -200, targetDistance: -10,
        });
    });

    test('a type key overrides its own default and leaves the other four', () => {
        expect((technoRules('TargetDistanceCoefficient=-3\nMyEffectivenessCoefficient=50\n') as any).threatCoefficients).toEqual({
            myEffectiveness: 50, targetEffectiveness: -200, targetSpecialThreat: 200,
            targetStrength: -200, targetDistance: -3,
        });
    });

    test('a house built from a country carries the threat-node flag; one without a country does not', () => {
        const country: any = { isPassive: () => false };
        expect(new Player('Human', country).hasThreatNode).toBe(true);
        expect(new Player('Observer').hasThreatNode).toBe(false);
    });
});

describe('AC-1: a house with the smart-targeting flag scores with the shooter type\'s own coefficients', () => {
    // [General] says special threat is worth +200 a point; this type says -200.
    const OWN = 'TargetSpecialThreatCoefficient=-200\n';

    test('the score uses the type\'s TargetSpecialThreatCoefficient, not the [General] default', () => {
        const unit = shooterOf(SMART, OWN);
        // 100000 + (-200 x 1 special) + 200 x 1.0 my verses - 200 x 1.0 health = 99800
        expect(score(unit, techno(ENEMY, 3, { special: 1 }), 3)).toBe(99800);
    });

    test('the scan picks the candidate the type\'s own coefficient favours', () => {
        const plain = techno(ENEMY, 3);
        const special = techno(ENEMY, 3, { special: 1 });
        expect(scan(shooterOf(SMART, OWN), [plain, special])).toBe(plain);
        // The same pair under a type with no key of its own: the [General] default, +200.
        expect(scan(shooterOf(SMART), [plain, special])).toBe(special);
    });
});

describe('AC-2: a house without the flag scores with the [General] Dumb* coefficients', () => {
    test('the score is built from the Dumb* set, whatever the type declares', () => {
        const unit = shooterOf(DUMB, 'TargetSpecialThreatCoefficient=-200\n');
        // Dumb*: 100000 + 200 x 1 special + 200 x 1.0 my verses + 200 x 0.5 health
        //        + (-1) x (8 - 5) cells = 100497
        expect(score(unit, techno(ENEMY, 8, { special: 1, health: 50 }), 8)).toBe(100497);
    });

    test('DumbTargetStrengthCoefficient=+200 makes the healthier candidate win; the smart set picks the weaker', () => {
        const healthy = techno(ENEMY, 3, { health: 100 });
        const hurt = techno(ENEMY, 3, { health: 50 });
        expect(scan(shooterOf(DUMB), [hurt, healthy])).toBe(healthy);
        // TargetStrengthCoefficientDefault=-200 on the smart path.
        expect(scan(shooterOf(SMART), [healthy, hurt])).toBe(hurt);
    });
});

describe('AC-3: inside the selected weapon\'s range the distance term is 0', () => {
    test('two candidates at 1 and 5 cells, Range 5, score the same', () => {
        const unit = shooterOf(SMART);
        // 100000 + 200 x 1.0 my verses - 200 x 1.0 health, and nothing for the distance.
        expect(score(unit, techno(ENEMY, 1), 1)).toBe(100000);
        expect(score(unit, techno(ENEMY, 5), 5)).toBe(100000);
    });

    test('the further of two in-range candidates wins on 5 points of special threat', () => {
        // Special threat is worth 5 a point here. Scored by raw distance at -10
        // a cell, the 4 extra cells would cost the far one 40 and it would lose.
        const general = generalRules(stockWith('TargetSpecialThreatCoefficientDefault', 5));
        const near = techno(ENEMY, 1);
        const far = techno(ENEMY, 5, { special: 1 });
        expect(scan(shooterOf(SMART, '', 5, general), [near, far], general)).toBe(far);
    });
});

describe('AC-4: beyond the range the distance term is (distance - Range) x TargetDistanceCoefficient', () => {
    test('8 cells against Range 5 costs 3 cells, not 8', () => {
        const unit = shooterOf(SMART);
        // 100000 + 200 - 200 + (-10) x (8 - 5) = 99970
        expect(score(unit, techno(ENEMY, 8), 8)).toBe(99970);
    });

    test('both sides are cut to whole cells: 8.9 cells against Range 5.5 is still 3', () => {
        const unit = shooterOf(SMART, '', 5.5);
        // trunc(round(2278.4 leptons) / 256) = 8, trunc(Range 5.5) = 5
        expect(score(unit, techno(ENEMY, 8), 8.9)).toBe(99970);
    });

    test('a candidate 1 cell out of range beats an in-range one worth 30 points less', () => {
        // Special threat is worth 30 a point here. Out by 1 cell: -10 + 30 = +20
        // against 0. Scored by raw distance it would be 4 cells behind
        // (-40 + 30) and lose.
        const general = generalRules(stockWith('TargetSpecialThreatCoefficientDefault', 30));
        const inside = techno(ENEMY, 2);
        const outside = techno(ENEMY, 6, { special: 1 });
        expect(scan(shooterOf(SMART, '', 5, general), [inside, outside], general)).toBe(outside);
    });
});

describe('AC-6: the target-effectiveness term uses the weapon the candidate selects against the shooter', () => {
    test('an anti-air-only secondary is not scored against a ground shooter', () => {
        const unit = shooterOf(SMART);
        const flak = techno(ENEMY, 3, { primary: weapon(5, 0.25), secondary: weapon(8, 1, { antiAirOnly: true }) });
        // 100000 + (-200 x 0.25 primary verses) + 200 - 200 = 99950; the
        // secondary's 100% would have made it 99800.
        expect(score(unit, flak, 3)).toBe(99950);
    });

    test('a primary that cannot reach the shooter is still the slot retail scores', () => {
        // SelectWeapon 0x6F3330 has no fallback: against a ground shooter no
        // branch picks this secondary (it is not AA, the target is not in the
        // air), so the answer is slot 0 even though the primary cannot fire.
        // 100000 + (-200 x 1.0) + 200 - 200 = 99800, not the secondary's 99950.
        const unit = shooterOf(SMART);
        const aegis = techno(ENEMY, 3, { primary: weapon(8, 1, { antiAirOnly: true }), secondary: weapon(5, 0.25) });
        expect(score(unit, aegis, 3)).toBe(99800);
    });

    test('with no weapon that can fire, retail SelectWeapon answers slot 0 and the primary is scored', () => {
        const unit = shooterOf(SMART);
        const aaOnly = techno(ENEMY, 3, { primary: weapon(8, 1, { antiAirOnly: true }) });
        // 100000 + (-200 x 1.0) + 200 - 200 = 99800
        expect(score(unit, aaOnly, 3)).toBe(99800);
    });

    test('an unarmed candidate has no target-effectiveness term', () => {
        expect(score(shooterOf(SMART), techno(ENEMY, 3), 3)).toBe(100000);
    });

    test('the scan prefers the candidate whose usable weapon is the weaker', () => {
        const flak = techno(ENEMY, 3, { primary: weapon(5, 0.25), secondary: weapon(8, 1, { antiAirOnly: true }) });
        const tank = techno(ENEMY, 3, { primary: weapon(5, 0.5) });
        // flak -50 against tank -100. By the larger of its two Verses the flak
        // would be -200 and lose.
        expect(scan(shooterOf(SMART), [tank, flak])).toBe(flak);
    });

    test('SPEC-TGT-23 still holds: the term is negated while the candidate targets the shooter', () => {
        const unit = shooterOf(SMART);
        const tank = techno(ENEMY, 3, { primary: weapon(5, 0.5) });
        tank.attackTrait.currentTarget = { obj: unit };
        // 100000 - (-200 x 0.5) + 200 - 200 = 100100
        expect(score(unit, tank, 3)).toBe(100100);
    });
});

// Fix pass 1. Every float-to-int conversion in this chain goes through retail
// Math::RoundToInt @0x7C5F00, which loads the chop control word (dword_822D80)
// before `fistp` (gamemd.exe.asm:1659697-1659726): it truncates toward zero
// (kflow/wiki/hypothesis-fpu-chop-mode.md).

/** A weapon whose projectile is AA (WeaponTypeClass::AllowedThreats bit 4) and that still fires at the ground. */
function flakCannon(range: number, verses: number): any {
    const gun = weapon(range, verses);
    gun.projectileRules = { isAntiAir: true };
    return gun;
}

/** A plane at tile (rx, 0): AircraftClass, airborne unless `landed`. */
function aircraft(owner: any, rx: number, { landed = false } = {}): any {
    const plane = techno(owner, rx);
    plane.name = 'ORCA';
    plane.zone = landed ? ZoneType.Ground : ZoneType.Air;
    plane.isVehicle = () => false;
    plane.isAircraft = () => true;
    return plane;
}

/** The hunt scan, GreatestThreat @0x6F8DF0 with flags 0. */
const hunt = (unit: any, candidates: any[], general: any = generalRules()) =>
    unit.attackTrait.findGreatestThreat(unit,
        huntFixture(world(candidates, general), unit, [unit, ...candidates], unit.attackTrait)).target;

describe('fix 1: the distance is truncated, not rounded (0x70CD10 sqrt then RoundToInt @0x7C5F00)', () => {
    test('cells branch: 1279.6 leptons is 4 cells, so Range 4 leaves no distance term', () => {
        const unit = shooterOf(SMART, '', 4);
        const trait = new AttackTrait({} as any, tileOccupation);
        const target = techno(ENEMY, 5);
        // trunc(1279.6) = 1279, 1279 >> 8 = 4, max(0, 4 - 4) = 0 -> 100000.
        // Rounded, 1280 >> 8 = 5 would cost -10.
        expect(trait.computeThreat(target, unit, unit.primaryWeapon, 1279.6, world([target]))).toBe(100000);
    });

    test('coordinates branch (hunt): 2560.6 leptons stays 2560', () => {
        const unit = shooterOf(SMART);
        const trait = new AttackTrait({} as any, tileOccupation);
        const target = techno(ENEMY, 10);
        // 100000 + 200 - 200 + (-10) x (2560 - 5) = 74450; rounded it would be 74440.
        expect(trait.computeThreat(target, unit, unit.primaryWeapon, 2560.6, world([target]), true)).toBe(74450);
    });
});

describe('fix 2: CanAutoTargetObject @0x6F7CA0 truncates the score to an int and the first of equal scores wins', () => {
    // A health of 33.3% scores 100000 + 200 - 200 x 0.333 = 100133.4, 33.4% scores
    // 100133.2. Both truncate to 100133 (RoundToInt at 0x6F870B,
    // gamemd.exe.asm:1312818), and the callers keep the first of equal ints.
    test('the passive scan keeps the first of two candidates whose scores truncate equal', () => {
        const first = techno(ENEMY, 3, { health: 33.4 });
        const second = techno(ENEMY, 3, { health: 33.3 });
        expect(scan(shooterOf(SMART), [first, second])).toBe(first);
    });

    test('the hunt keeps the first of two such candidates too', () => {
        const first = techno(ENEMY, 3, { health: 33.4 });
        const second = techno(ENEMY, 3, { health: 33.3 });
        expect(hunt(shooterOf(SMART), [first, second])).toBe(first);
    });

    test('the auto-target score is the truncated int', () => {
        const unit = shooterOf(SMART);
        const target = techno(ENEMY, 3, { health: 33.3 });
        const trait: any = new AttackTrait({} as any, tileOccupation);
        expect(trait.autoTargetScore(target, unit, unit.primaryWeapon, 3 * LEPTONS, world([target]))).toBe(100133);
    });
});

describe('fix 3: the hunt walks the aircraft list in cells and the Ground layer in leptons (0x6F8DF0)', () => {
    test('for a shooter with an AA weapon a plane 10 cells off is scored in cells and beats a tank 3 cells off', () => {
        const unit = shooterOf(SMART);
        unit.primaryWeapon = flakCannon(5, 1);
        const tank = techno(ENEMY, 3);
        const plane = aircraft(ENEMY, 10);
        // Plane: 100000 + 200 - 200 + (-10) x (10 - 5) = 99950 (cells).
        // Tank: (-10) x (768 - 5) = -7630 -> 92370 (leptons).
        expect(hunt(unit, [tank, plane])).toBe(plane);
    });

    test('an airborne techno that is not an aircraft is in neither list', () => {
        const unit = shooterOf(SMART);
        unit.primaryWeapon = flakCannon(5, 1);
        const jumpjet = techno(ENEMY, 3);
        jumpjet.zone = ZoneType.Air;
        expect(hunt(unit, [jumpjet])).toBeUndefined();
    });

    test('a shooter with no AA weapon skips the aircraft loop: a landed plane is scored in leptons like a tank', () => {
        const unit = shooterOf(SMART);
        const plane = aircraft(ENEMY, 3, { landed: true });
        const far = techno(ENEMY, 4, { special: 30 });
        // Both on the Ground layer, both in leptons: the plane 768 leptons off
        // scores 92370, the tank 1024 off scores 89810 + 200 x 30 = 95810. Had the
        // plane been scored in cells it would have 100000 and won.
        expect(hunt(unit, [plane, far])).toBe(far);
    });
});

describe('fix 4: retaliation scores the 3D distance between the two GetCoords (CanRetaliate @0x7087C0)', () => {
    /** A 3x3 building whose top-left cell is (rx, 0); its position is the foundation centre, as ObjectFactory sets it. */
    function building(owner: any, rx: number): any {
        const b = techno(owner, rx);
        // World x and z span the map plane, y is the height.
        b.position.worldPosition = worldPos(rx * LEPTONS + 384, 0);
        b.position.worldPosition.z = 384;
        b.getFoundation = () => ({ width: 3, height: 3 });
        b.isUnit = () => false;
        b.isVehicle = () => false;
        b.isBuilding = () => true;
        return b;
    }
    const footprint: any = {
        calculateTilesForGameObject: (tile: any, obj: any) => {
            const { width, height } = obj.getFoundation();
            const tiles = [];
            for (let x = 0; x < width; x++) {
                for (let y = 0; y < height; y++) {
                    tiles.push({ rx: tile.rx + x, ry: tile.ry + y, z: 0 });
                }
            }
            return tiles;
        },
        getBridgeOnTile: () => undefined,
    };

    test('a building is measured from its centre: 9 cells, not the 8 to its nearest foundation cell', () => {
        const unit = shooterOf(SMART);
        const target = building(ENEMY, 8);
        const trait: any = new AttackTrait({} as any, footprint);
        // hypot(2432, 384) = 2462.1 -> 2462 >> 8 = 9; 100000 + 200 - 200 + (-10) x (9 - 5) = 99960.
        expect(trait.threatCoefficients(unit, target, world([target]))).toBe(99960);
    });

    test('the height counts: a target 3 cells off and 3 cells up is 4 cells away', () => {
        const unit = shooterOf(SMART, '', 1);
        const target = techno(ENEMY, 3);
        target.position.worldPosition.y = 3 * LEPTONS; // world y is the height
        const trait: any = new AttackTrait({} as any, tileOccupation);
        // hypot(768, 768) = 1086.1 -> 1086 >> 8 = 4; (-10) x (4 - 1) = -30 -> 99970.
        expect(trait.threatCoefficients(unit, target, world([target]))).toBe(99970);
    });

    test('CanRetaliate compares the raw doubles: 100133.4 against 100133.2 keeps the current target', () => {
        // Retail stores the current target's score with `fstp` and `fcomp`s the
        // attacker's against it (gamemd.exe.asm:1338314-1338324); no RoundToInt,
        // no VHPScan. Truncated, both would be 100133 and the attacker would win.
        const unit = shooterOf(SMART);
        const current = techno(ENEMY, 3, { health: 33.3 });
        const attacker = techno(ENEMY, 3, { health: 33.4 });
        const trait: any = new AttackTrait({} as any, tileOccupation);
        trait.currentTarget = { obj: current };
        expect(trait.canDropCurrentTarget(unit, attacker, world([current, attacker]))).toBe(false);
    });
});

describe('the score is computed the way 0x70CD10 computes it', () => {
    test('a Range=-2 weapon is -2 cells: a candidate 9 cells away costs (9 + 2) x -10', () => {
        // WeaponRules keeps Range=-2 as Infinity. Retail stores -512 leptons
        // (gamemd.exe.asm:1310800-1310801) and cuts it to -2 cells
        // (1345256, 1345269-1345272): 100000 + 200 - 200 + (-10) x 11 = 99890.
        const unit = shooterOf(SMART, '', Number.POSITIVE_INFINITY);
        expect(score(unit, techno(ENEMY, 9), 9)).toBe(99890);
    });

    test('every multiply and add rounds toward zero: 200 x 70% - 200 is 99939, not 99940', () => {
        // Retail runs under control word 0xE7F (kflow/wiki/hypothesis-fpu-chop-mode.md):
        // 200 x 0.7 is 139.99999999999997, so the sum ends just under 99940
        // and RoundToInt truncates it to 99939. Round-to-nearest makes it 99940.
        const unit = shooterOf(SMART);
        unit.primaryWeapon = weapon(5, 0.7);
        expect(Math.trunc(score(unit, techno(ENEMY, 3), 3))).toBe(99939);
    });

    test('the health ratio is one chop division Health / Strength: 1 of 5 hit points scores 100239', () => {
        // GetHealthRatio @0x5F5C60 is `fild Health / fdivr Strength`
        // (gamemd.exe.asm:873477-873489): 1 / 5 rounds toward zero to just
        // under 0.2. Dumb set: 100000 + 200 x 1.0 + 200 x 0.19999999999999998
        // = 100239.99999999999 -> 100239. Through the percentage (20 / 100 =
        // 0.2, above the real 0.2) the sum is 100240.
        const unit = shooterOf(DUMB);
        const candidate = techno(ENEMY, 3);
        candidate.healthTrait = { health: 20, maxHitPoints: 5, getHitPoints: () => 1, getProjectedHitPoints: () => 1 };
        expect(Math.trunc(score(unit, candidate, 3))).toBe(100239);
    });

    test('the eleven coefficient keys are read as float32, the way INIClass::ReadDouble stores them (SPEC-RULES-20)', () => {
        const f32 = Math.fround(0.7);
        expect(f32).not.toBe(0.7);
        const dumb: any = generalRules(stockWith('DumbTargetStrengthCoefficient', 0.7)).threat;
        expect(dumb.dumb.targetStrength).toBe(f32);
        expect((generalRules(stockWith('EnemyHouseThreatBonus', 0.7)) as any).threat.enemyHouseThreatBonus).toBe(f32);
        expect((technoRules('MyEffectivenessCoefficient=0.7\n') as any).threatCoefficients.myEffectiveness).toBe(f32);
        // A type without its own key takes the [General] *Default, read the same way.
        const general = generalRules(stockWith('TargetDistanceCoefficientDefault', 0.7));
        expect((technoRules('', general) as any).threatCoefficients.targetDistance).toBe(f32);
    });
});

describe('SPEC-TGT-22: [General] EnemyHouseThreatBonus for the shooter house\'s enemy (task yr-house-anger-nodes)', () => {
    // 0x70CD10 adds RulesClass+0x1090 right after the special-threat term when
    // Owner+0x5600 (EnemyHouseIndex) is the candidate owner's ArrayIndex
    // (gamemd.exe.asm:1345215-1345227). Player.enemyHouse is that index.
    const OTHER = { name: 'Other', isNeutral: false, isAi: false, hasThreatNode: true };
    const angry = { ...SMART, enemyHouse: ENEMY };

    /** A smart shooter whose weapon hits light armour at 30%, so the later terms are fractions. */
    const shooter = (owner: any) => {
        const unit = shooterOf(owner);
        unit.primaryWeapon = weapon(5, 0.3);
        return unit;
    };

    test('SPEC-TGT-22: the enemy house gains 400', () => {
        // 400 lands right after the special-threat term (0 here), then
        // 200 x 0.3 = 59.99999999999999 and -200 x 1.0 and 100000 follow, each
        // chopped: 100259.99999999999, which the scans truncate to 100259.
        // The bonus added last would give exactly 100260.
        const value = score(shooter(angry), techno(ENEMY, 3), 3);
        expect(value).toBe(100259.99999999999);
        expect(Math.trunc(value)).toBe(100259);
        expect(score(shooter(SMART), techno(ENEMY, 3), 3)).toBe(99860);
    });

    test('SPEC-TGT-22: other houses gain nothing', () => {
        expect(score(shooter(angry), techno(OTHER, 3), 3)).toBe(99860);
        // A house with no enemy adds nothing to anyone.
        expect(score(shooter({ ...SMART, enemyHouse: undefined }), techno(ENEMY, 3), 3)).toBe(99860);
    });

    test('SPEC-TGT-22: the scan prefers the enemy house over an equal candidate of another house', () => {
        const other = techno(OTHER, 3);
        const enemy = techno(ENEMY, 3);
        expect(scan(shooter(angry), [other, enemy])).toBe(enemy);
        expect(scan(shooter(SMART), [other, enemy])).toBe(other);
    });
});
