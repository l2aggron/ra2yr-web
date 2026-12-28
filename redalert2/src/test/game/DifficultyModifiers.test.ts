import { describe, expect, test } from 'bun:test';
// Weapon / ReturnOreTask sit in the task-module import cycle; HarvesterTrait
// first gives the order the app's own entry point produces.
import { HarvesterTrait, HarvesterStatus } from '@/game/gameobject/trait/HarvesterTrait';
import { ReturnOreTask } from '@/game/gameobject/task/harvester/ReturnOreTask';
import { IniFile } from '@/data/IniFile';
import { Rules } from '@/game/rules/Rules';
import { AiRules } from '@/game/rules/AiRules';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { CountryRules } from '@/game/rules/CountryRules';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { PlayerFactory } from '@/game/player/PlayerFactory';
import { AiDifficulty } from '@/game/gameopts/GameOpts';
import { OBS_COUNTRY_ID } from '@/game/gameopts/constants';
import { Country } from '@/game/Country';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';
import { Warhead } from '@/game/Warhead';
import { FlhCoords } from '@/game/art/FlhCoords';
import { ObjectType } from '@/engine/type/ObjectType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';

// Task 5.4c yr-difficulty-modifiers, AC-1..AC-8. Research:
// kflow/wiki/audit-difficulty-modifiers.md. Spec: kflow/specs/difficulty.md.

/** Verbatim excerpt of kflow/sources/gamemd-decompile/cache/rulesmd.ini:3445-3481. */
const STOCK_DIFFICULTY_INI = `
[Easy]
Groundspeed=1.0
Airspeed=1.0
BuildTime=.8
Armor=1.2
ROF=.8
Cost=1.0
RepairDelay=.02
BuildDelay=.03
DestroyWalls=no
ContentScan=yes

[Normal]
Groundspeed=1.0
Airspeed=1.0
BuildTime=1
Armor=1.0
ROF=1.0
Cost=1.0
RepairDelay=.02
BuildDelay=.03
BuildSlowdown=yes
DestroyWalls=no
ContentScan=yes

[Difficult]
Groundspeed=1.0
Airspeed=1.0
BuildTime=1.0
Armor=.8
ROF=1.2
Cost=1.0
RepairDelay=.05
BuildDelay=.1
BuildSlowdown=yes
DestroyWalls=no
`;

/** rulesmd.ini:3129, verbatim. */
const STOCK_AI_INI = `[AI]
CompEasyBonus=no        ; When more than one human in game, computer player goes to "easy" mode?
`;

/**
 * rulesmd.ini:89, verbatim, after the keys GeneralRules.readIni refuses to go
 * without (irrelevant here).
 */
const STOCK_GENERAL_INI = `[General]
ParadropPlane=PDPLANE
PrerequisitePower=GAPOWR
PrerequisiteFactory=GAWEAP
PrerequisiteBarracks=GAPILE
PrerequisiteRadar=GADEPT
PrerequisiteTech=GATECH
PrerequisiteProc=GAREFN
AIVirtualPurifiers=4,2,0 ; h,m,e gs Normally at 25% each, this controls harvested money bonus except in Campaign (8,4,2)
`;

/** rulesmd.ini [Americans]: stock countries carry neither Firepower= nor ROF=. */
const AMERICANS_INI = `[Americans]
UIName=Name:Americans
Side=GDI
Multiplay=yes
`;

/**
 * new Rules(ini) with every section reader of Rules.init stubbed except the
 * named ones: the constructor still runs init(), and those readers are real.
 */
function rulesWith(ini: string, keep: string[]): Rules {
    const proto = Rules.prototype as any;
    const readers = Object.getOwnPropertyNames(proto)
        .filter((name) => /^(read|build)/.test(name) && !keep.includes(name) && typeof proto[name] === 'function');
    const saved = readers.map((name) => [name, proto[name]] as const);
    for (const name of readers) proto[name] = () => {};
    try {
        return new Rules(new IniFile(ini));
    } finally {
        for (const [name, fn] of saved) proto[name] = fn;
    }
}

function country(ini: string = AMERICANS_INI): Country {
    const section = new IniFile(ini).getSection('Americans') as any;
    return new Country(new CountryRules(0 as any).readIni(section) as any);
}

/** The rules PlayerFactory.createCombatant reads. */
function factoryRules(difficultyIni: string = STOCK_DIFFICULTY_INI, aiIni: string = STOCK_AI_INI) {
    const rules = rulesWith(difficultyIni, ['readDifficulty']);
    return {
        difficulty: rules.difficulty,
        ai: new AiRules().readIni(new IniFile(aiIni).getSection('AI') as any),
        iq: { maxIqLevels: 5 },
        mpDialogSettings: { techLevel: 10 },
        general: { maximumQueuedObjects: 5 },
        countryRules: new Map(),
        colors: new Map(),
    };
}

const human = (name: string) => ({ name, countryId: 0, colorId: 0, startPos: 0, teamId: 0 });

function bot(difficulty: AiDifficulty, opts: { humans?: any[]; aiIni?: string; difficultyIni?: string; countryIni?: string } = {}) {
    const r = factoryRules(opts.difficultyIni, opts.aiIni);
    const factory = new PlayerFactory(r, { humanPlayers: opts.humans ?? [human('me')], aiPlayers: [] }, []);
    return factory.createCombatant('bot', country(opts.countryIni), 1, 'Red', true, difficulty);
}

describe('AC-1: the three difficulty sections are read with the 0x66D270 defaults', () => {
    test('stock [Easy]/[Normal]/[Difficult] give float32 values; absent keys keep the reader default', () => {
        const rules = rulesWith(STOCK_DIFFICULTY_INI, ['readDifficulty']);
        const [easy, normal, difficult] = rules.difficulty;
        // ReadDouble holds the float32 of the text (SPEC-RULES-20).
        expect(easy.rof).toBe(Math.fround(0.8));
        expect(easy.rof).not.toBe(0.8);
        expect(easy.armor).toBe(Math.fround(1.2));
        expect(easy.buildTime).toBe(Math.fround(0.8));
        expect(normal.rof).toBe(1);
        expect(difficult.rof).toBe(Math.fround(1.2));
        expect(difficult.armor).toBe(Math.fround(0.8));
        expect(difficult.repairDelay).toBe(Math.fround(0.05));
        expect(difficult.buildDelay).toBe(Math.fround(0.1));
        expect(easy.repairDelay).toBe(Math.fround(0.02));
        // FirePower is absent from all three: the pushed 1.0.
        expect(easy.firePower).toBe(1);
        expect(normal.firePower).toBe(1);
        expect(difficult.firePower).toBe(1);
        // Bools: BuildSlowdown absent from [Easy] (default no), ContentScan
        // absent from [Difficult] (default no), DestroyWalls=no everywhere.
        expect(easy.buildSlowdown).toBe(false);
        expect(normal.buildSlowdown).toBe(true);
        expect(easy.contentScan).toBe(true);
        expect(difficult.contentScan).toBe(false);
        expect(easy.destroyWalls).toBe(false);
    });

    test('a missing section keeps every pushed default, the doubles 0.02 and 0.03 unrounded', () => {
        const rules = rulesWith('[Easy]\nROF=.5\n', ['readDifficulty']);
        expect(rules.difficulty[0].rof).toBe(Math.fround(0.5));
        const normal = rules.difficulty[1];
        expect(normal.firePower).toBe(1);
        expect(normal.rof).toBe(1);
        expect(normal.armor).toBe(1);
        expect(normal.repairDelay).toBe(0.02);
        expect(normal.buildDelay).toBe(0.03);
        expect(normal.buildSlowdown).toBe(false);
        expect(normal.destroyWalls).toBe(true);
        expect(normal.contentScan).toBe(false);
    });

    test('[AI] CompEasyBonus and [General] AIVirtualPurifiers are read', () => {
        expect(new AiRules().readIni(new IniFile(STOCK_AI_INI).getSection('AI') as any).compEasyBonus).toBe(false);
        // RulesClass constructor writes 1 to +0x17E3 (gamemd.exe.asm:1062768, :1062934).
        expect(new AiRules().readIni(new IniFile('[AI]\nBuildTech=GATECH\n').getSection('AI') as any).compEasyBonus).toBe(true);
        const general = new GeneralRules();
        general.readIni(new IniFile(STOCK_GENERAL_INI).getSection('General') as any);
        expect(general.aiVirtualPurifiers).toEqual([4, 2, 0]);
    });

    test('a country reads Firepower= and ROF= as float32 multipliers, default 1.0', () => {
        expect(country().firepowerMult).toBe(1);
        expect(country().rofMult).toBe(1);
        const modded = country(AMERICANS_INI + 'Firepower=1.1\nROF=.9\n');
        expect(modded.firepowerMult).toBe(Math.fround(1.1));
        expect(modded.rofMult).toBe(Math.fround(0.9));
    });
});

describe('AC-2: a human house takes index 1', () => {
    test('the human house holds [Normal] and its multipliers', () => {
        const r = factoryRules();
        const factory = new PlayerFactory(r, { humanPlayers: [human('me')], aiPlayers: [] }, []);
        const me = factory.createCombatant('me', country(), 0, 'Gold', false, undefined);
        expect(me.difficultyIndex).toBe(1);
        expect(me.rofMultiplier).toBe(1);
        expect(me.firepowerMultiplier).toBe(1);
    });
});

describe('AC-3: a bot house takes 0 for Brutal, 2 for Easy, 1 for every other slot value', () => {
    test('the slot value maps onto the section index', () => {
        expect(bot(AiDifficulty.Brutal).difficultyIndex).toBe(0);
        expect(bot(AiDifficulty.Easy).difficultyIndex).toBe(2);
        for (const d of [AiDifficulty.Medium, AiDifficulty.MediumSea, AiDifficulty.Normal, AiDifficulty.Custom]) {
            expect(bot(d).difficultyIndex).toBe(1);
        }
    });

    test('a Supalosa seat takes the index of its level', () => {
        const index = (id: string) => new PlayerFactory(factoryRules(), { humanPlayers: [human('me')], aiPlayers: [] }, [])
            .createCombatant('ai', country(), 0, 'Gold', true, AiDifficulty.Custom, id).difficultyIndex;
        expect(['supalosa-easy', 'supalosa-normal', 'supalosa-brutal', 'uploaded'].map(index)).toEqual([2, 1, 0, 1]);
    });

    test('the house ROF multiplier is ROF[d] x the country ROF', () => {
        expect(bot(AiDifficulty.Brutal).rofMultiplier).toBe(Math.fround(0.8));
        expect(bot(AiDifficulty.Easy).rofMultiplier).toBe(Math.fround(1.2));
        expect(bot(AiDifficulty.Normal).rofMultiplier).toBe(1);
        // AssignHandicap 0x4F6EC0: fld ROF[d]; fmul HouseType.ROF (asm:440154-440156).
        const modded = bot(AiDifficulty.Brutal, { countryIni: AMERICANS_INI + 'ROF=.5\n' });
        expect(modded.rofMultiplier).toBe(Math.fround(0.8) * Math.fround(0.5));
    });
});

describe('AC-4: CompEasyBonus steps a bot one index toward [Easy] when more than one human plays', () => {
    const BONUS = '[AI]\nCompEasyBonus=yes\n';
    const twoHumans = [human('a'), human('b')];

    test('with two humans every bot steps down by one, never below 0', () => {
        expect(bot(AiDifficulty.Brutal, { aiIni: BONUS, humans: twoHumans }).difficultyIndex).toBe(0);
        expect(bot(AiDifficulty.Normal, { aiIni: BONUS, humans: twoHumans }).difficultyIndex).toBe(0);
        expect(bot(AiDifficulty.Easy, { aiIni: BONUS, humans: twoHumans }).difficultyIndex).toBe(1);
        // The stepped index carries its section's multipliers.
        expect(bot(AiDifficulty.Easy, { aiIni: BONUS, humans: twoHumans }).rofMultiplier).toBe(1);
    });

    test('one human, or the stock CompEasyBonus=no, leaves the index alone', () => {
        expect(bot(AiDifficulty.Easy, { aiIni: BONUS, humans: [human('a')] }).difficultyIndex).toBe(2);
        expect(bot(AiDifficulty.Easy, { humans: twoHumans }).difficultyIndex).toBe(2);
        // An observer does not play.
        const observer = { ...human('obs'), countryId: OBS_COUNTRY_ID };
        expect(bot(AiDifficulty.Easy, { aiIni: BONUS, humans: [human('a'), observer] }).difficultyIndex).toBe(2);
    });
});

/** A bare firer whose weapon fires straight off the map edge (no bullet flight). */
function firer(owner: any): any {
    return {
        rules: {},
        owner,
        crateBonuses: { firepower: 1 },
        position: { getMapPosition: () => ({ x: 0, y: 0 }), tileElevation: 0 },
        isBuilding: () => false, isUnit: () => true, isAircraft: () => false,
        isInfantry: () => false, isVehicle: () => true, isTechno: () => true,
    };
}

function weapon(gameObject: any, overrides: any = {}, type: WeaponType = WeaponType.Primary): Weapon {
    const rules: any = {
        name: 'Test', rof: 50, damage: 30, range: 6, minimumRange: 0, burst: 1,
        projectile: 'InvisibleLow', warhead: 'SA', iniSpeed: 100, ...overrides,
    };
    return new Weapon(type, gameObject, rules, { rules: {} } as any,
        { name: 'InvisibleLow', iniRot: 0 } as any, new FlhCoords(), {} as any);
}

describe('AC-5: the last shot of a burst waits trunc(ROF x the house ROF multiplier)', () => {
    test('a Brutal bot waits 40 frames on ROF 50, an Easy bot 60, a Normal bot 50', () => {
        for (const [d, frames] of [[AiDifficulty.Brutal, 40], [AiDifficulty.Easy, 60], [AiDifficulty.Normal, 50]] as const) {
            const w = weapon(firer(bot(d)));
            expect(w.rof).toBe(frames);
            w.resetCooldown({ generateRandomInt: () => 0 });
            expect(w.getCooldownTicks()).toBe(frames);
        }
    });

    test('the multiplier is truncated once before the later steps', () => {
        // ROF 7 x 0.8f = 5.6000000834 -> 5 (a nearest-rounding reader would give 6).
        expect(weapon(firer(bot(AiDifficulty.Brutal)), { rof: 7 }).rof).toBe(5);
        // ROF 7 x 1.2f = 8.4000003338 -> 8.
        expect(weapon(firer(bot(AiDifficulty.Easy)), { rof: 7 }).rof).toBe(8);
    });

    test('an IsSonic weapon keeps its raw ROF on a Brutal bot (retail GetROF early return)', () => {
        // Stock DLPH SonicZap: ROF=120, IsSonic=yes. asm:1320135-1320137 -> loc_6FD1FA.
        const w = weapon(firer(bot(AiDifficulty.Brutal)), { rof: 120, isSonic: true });
        expect(w.rof).toBe(120);
    });
});

describe('AC-6: the damage of a shot includes the house FirePower multiplier', () => {
    const FIREPOWER2 = STOCK_DIFFICULTY_INI.replace('[Normal]\n', '[Normal]\nFirePower=2\n');

    test('a modded [Normal] FirePower=2 doubles a human house shot', () => {
        const r = factoryRules(FIREPOWER2);
        const factory = new PlayerFactory(r, { humanPlayers: [human('me')], aiPlayers: [] }, []);
        const me = factory.createCombatant('me', country(), 0, 'Gold', false, undefined);
        expect(me.firepowerMultiplier).toBe(2);
        const gameObject = firer(me);
        const projectile: any = { isAircraft: () => false };
        const engine: any = {
            generateRandomInt: () => 0,
            map: { isWithinHardBounds: () => false },
            createProjectile: () => projectile,
            events: { dispatch: () => undefined },
        };
        weapon(gameObject).fire({}, engine);
        expect(projectile.baseDamageMultiplier).toBe(2);
        // The crate bonus multiplies in the same expression (house x techno).
        gameObject.crateBonuses.firepower = 1.5;
        weapon(gameObject).fire({}, engine);
        expect(projectile.baseDamageMultiplier).toBe(3);
    });

    test('a negative-damage weapon is not scaled by FirePower 2 (retail damage > 0 gate)', () => {
        // RepairBullet Damage=-50: retail skips house x crate on damage <= 0
        // (asm:1321406-1321407, 1322113-1322114).
        const r = factoryRules(FIREPOWER2);
        const factory = new PlayerFactory(r, { humanPlayers: [human('me')], aiPlayers: [] }, []);
        const me = factory.createCombatant('me', country(), 0, 'Gold', false, undefined);
        expect(me.firepowerMultiplier).toBe(2);
        const gameObject = firer(me);
        gameObject.crateBonuses.firepower = 1.5;
        const projectile: any = { isAircraft: () => false };
        const engine: any = {
            generateRandomInt: () => 0,
            map: { isWithinHardBounds: () => false },
            createProjectile: () => projectile,
            events: { dispatch: () => undefined },
        };
        weapon(gameObject, { damage: -50 }).fire({}, engine);
        expect(projectile.baseDamageMultiplier).toBe(1);
    });

    /** The projectile multiplier of one shot by a FirePower=2 human house with a 1.5 crate bonus. */
    function firepower2Shot(overrides: any, type: WeaponType = WeaponType.Primary): number {
        const r = factoryRules(FIREPOWER2);
        const factory = new PlayerFactory(r, { humanPlayers: [human('me')], aiPlayers: [] }, []);
        const me = factory.createCombatant('me', country(), 0, 'Gold', false, undefined);
        expect(me.firepowerMultiplier).toBe(2);
        const gameObject = firer(me);
        gameObject.crateBonuses.firepower = 1.5;
        const projectile: any = { isAircraft: () => false };
        const engine: any = {
            generateRandomInt: () => 0,
            map: { isWithinHardBounds: () => false },
            createProjectile: () => projectile,
            events: { dispatch: () => undefined },
        };
        weapon(gameObject, overrides, type).fire({}, engine);
        return projectile.baseDamageMultiplier;
    }

    test('an IsSonic weapon is not scaled by FirePower 2 (retail zeroes its damage before the multiplier)', () => {
        // TechnoClass::Fire: IsSonic (WeaponType+0x130) -> xor edi,edi and a
        // jump past the house x crate product (asm:1322097-1322109).
        expect(firepower2Shot({ isSonic: true })).toBe(1);
        expect(firepower2Shot({ isSonic: false })).toBe(3);
    });

    test('a death weapon is not scaled by FirePower 2 (0x70D690 has no house term)', () => {
        // The death weapon fires through 0x70D690: fild Damage; fmul
        // DeathWeaponDamageModifier; RoundToInt (asm:1346151-1346153), no
        // house multiplier and no crate bonus.
        expect(firepower2Shot({}, WeaponType.DeathWeapon)).toBe(1);
        expect(firepower2Shot({}, WeaponType.Primary)).toBe(3);
    });

    test('stock FirePower leaves every house at 1.0', () => {
        for (const d of [AiDifficulty.Brutal, AiDifficulty.Easy, AiDifficulty.Normal]) {
            expect(bot(d).firepowerMultiplier).toBe(1);
        }
    });
});

describe('AC-7: a computer house adds [General] AIVirtualPurifiers[d] purifiers', () => {
    /**
     * One harvester with 10 ore bales (25 each) on its first unload pass at a
     * refinery; returns the credits gained. Both retail paths add the virtual
     * purifiers (SPEC-DIFF-7): a vehicle harvester dumps one ore type through
     * ReturnOreTask.dumpOneOreType (Mission_Unload 0x73D630: 250, then
     * trunc(25 x float32(n x .25 x 10))), an infantry slave pays its load in
     * one step by the same formula per ore type (0x522D50, SPEC-SLAV-57).
     */
    function unload(owner: any, purifiers: number[], infantry: boolean): number {
        const refinery: any = {
            owner, isSpawned: true, warpedOutTrait: { isActive: () => false },
            dockTrait: {},
        };
        const game: any = {
            rules: { general: { purifierBonus: 0.25, harvesterDumpRate: 0.016, aiVirtualPurifiers: purifiers }, getTiberium: () => ({ value: 25 }) },
            map: { tileOccupation: {} },
            areFriendly: () => true,
        };
        const unit: any = {
            harvesterTrait: new HarvesterTrait(10),
            unitOrderTrait: { getTasks: () => [] },
            isInfantry: () => infantry,
        };
        (unit.harvesterTrait as any).ore = 10;
        unit.harvesterTrait.status = HarvesterStatus.Unloading;
        const task: any = new ReturnOreTask(game, refinery);
        task.target = refinery;
        const before = owner.credits;
        task.onTick(unit);
        return owner.credits - before;
    }
    const house = (isAi: boolean, aiDifficulty: AiDifficulty | undefined, difficultyIndex: number) =>
        ({ isAi, aiDifficulty, difficultyIndex, credits: 0, buildings: [], powerTrait: undefined });
    /** Vehicle dump: 250 + trunc(25 x n x .25 x 10); n x 2.5 bales is exact in float32 here. */
    const vehicle = (n: number) => 250 + Math.trunc(25 * n * 2.5);

    test('a modded 7,5,3 list, vehicle harvester: 250 + trunc(25 x n x .25 x 10) for n = 7, 5, 3', () => {
        const list = [7, 5, 3];
        expect(unload(house(true, AiDifficulty.Brutal, 0), list, false)).toBe(vehicle(7));
        expect(unload(house(true, AiDifficulty.Medium, 1), list, false)).toBe(vehicle(5));
        expect(unload(house(true, AiDifficulty.Easy, 2), list, false)).toBe(vehicle(3));
        expect(vehicle(7)).toBe(687);
    });

    test('a modded 7,5,3 list, infantry slave: 250 + trunc(250 x 0.25 x n) for n = 7, 5, 3', () => {
        const list = [7, 5, 3];
        expect(unload(house(true, AiDifficulty.Brutal, 0), list, true)).toBe(250 + 437);
        expect(unload(house(true, AiDifficulty.Medium, 1), list, true)).toBe(250 + 312);
        expect(unload(house(true, AiDifficulty.Easy, 2), list, true)).toBe(250 + 187);
    });

    test('a human house gets no virtual purifier', () => {
        expect(unload(house(false, undefined, 1), [7, 5, 3], false)).toBe(250);
        expect(unload(house(false, undefined, 1), [7, 5, 3], true)).toBe(250);
    });
});

describe('AC-8: the seven inert keys change no gameplay value', () => {
    // Stock [Easy] with the seven inert keys pushed far off their stock values.
    const INERT = STOCK_DIFFICULTY_INI.replace(
        'Groundspeed=1.0\nAirspeed=1.0\nBuildTime=.8\nArmor=1.2\nROF=.8\nCost=1.0\nRepairDelay=.02\nBuildDelay=.03\n',
        'Groundspeed=3\nAirspeed=3\nBuildTime=4\nArmor=5\nROF=.8\nCost=4\nRepairDelay=.02\nBuildDelay=4\nBuildSlowdown=yes\n');

    test('the keys are read and stored', () => {
        const easy = rulesWith(INERT, ['readDifficulty']).difficulty[0];
        expect(easy.armor).toBe(5);
        expect(easy.groundspeed).toBe(3);
        expect(easy.cost).toBe(4);
        expect(easy.buildTime).toBe(4);
        expect(easy.buildDelay).toBe(4);
        expect(easy.buildSlowdown).toBe(true);
    });

    test('[Easy] Armor=5 leaves the damage to a Brutal bot unit unchanged', () => {
        const stockBot = bot(AiDifficulty.Brutal);
        const inertBot = bot(AiDifficulty.Brutal, { difficultyIni: INERT });
        expect(inertBot.difficultyIndex).toBe(0);
        expect(inertBot.firepowerMultiplier).toBe(stockBot.firepowerMultiplier);
        expect(inertBot.rofMultiplier).toBe(stockBot.rofMultiplier);
        const warhead = new Warhead(new WarheadRules(new IniFile('[AP]\nVerses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%\n').getSection('AP') as any));
        const tank = new TechnoRules(ObjectType.Vehicle, new IniFile('[HTNK]\nArmor=heavy\nStrength=400\n').getSection('HTNK') as any, 0, {} as any);
        const target = (owner: any): any => ({
            rules: tank, owner, isSpawned: true, isDestroyed: false, zone: ZoneType.Ground, onBridge: false,
            healthTrait: { health: 100 }, invulnerableTrait: { isActive: () => false },
            warpedOutTrait: { isInvulnerable: () => false }, crateBonuses: { armor: 1 },
            isTechno: () => true, isInfantry: () => false, isVehicle: () => true, isBuilding: () => false,
            isUnit: () => true, isAircraft: () => false, isOverlay: () => false, isTerrain: () => false,
        });
        const world: any = { rules: {}, gameOpts: { destroyableBridges: true } };
        expect(warhead.computeDamage(100, target(inertBot), world)).toBe(warhead.computeDamage(100, target(stockBot), world));
        expect(warhead.computeDamage(100, target(inertBot), world)).toBe(100);
    });
});

describe('campaign AC-14: a campaign house adds no AIVirtualPurifiers', () => {
    test('a computer house unloading in a campaign counts only real purifiers; outside it counts the list', () => {
        const owner: any = { isAi: true, difficultyIndex: 0, credits: 0, buildings: [], powerTrait: undefined };
        const count = (isCampaign: boolean): number => {
            const game: any = { isCampaign, map: { tileOccupation: {} }, rules: { general: { aiVirtualPurifiers: [4, 2, 0] } } };
            return (ReturnOreTask as any).purifierCount(game, owner);
        };
        expect(count(true)).toBe(0);
        expect(count(false)).toBe(4);
    });
});
