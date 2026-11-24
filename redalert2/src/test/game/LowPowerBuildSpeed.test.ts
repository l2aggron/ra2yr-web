import { describe, expect, test } from 'bun:test';
// Game/FactoryTrait sit in an import cycle; this order matches the app's entry point.
import '@/game/gameobject/trait/HarvesterTrait';
import { ProductionTrait } from '@/game/trait/ProductionTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { FactoryType, TechnoRules } from '@/game/rules/TechnoRules';
import { ProductionQueue, QueueStatus, QueueType } from '@/game/player/production/ProductionQueue';
import { NotifyPower } from '@/game/trait/interface/NotifyPower';

// Task yr-low-power-build-speed: retail HouseClass::CalcProductionSpeed 0x6F47A0
// (SPEC-PROD-29 low power, SPEC-PROD-30 MultipleFactory).

function makeTrait(general: Record<string, number> = {}) {
    const rules = {
        general: {
            buildSpeed: 0.7, multipleFactory: 1, wallBuildSpeedCoefficient: 1,
            lowPowerPenaltyModifier: 1, minLowPowerProductionSpeed: 0.5, maxLowPowerProductionSpeed: 0.9,
            ...general,
        },
        buildingRules: new Map(), infantryRules: new Map(), vehicleRules: new Map(), aircraftRules: new Map(),
    };
    return new ProductionTrait(rules as any, { value: false });
}

describe('low-power build speed factor (SPEC-PROD-29)', () => {
    test('AC-1: 75 % power -> 0.75', () => {
        expect(makeTrait().computeLowPowerBuildSpeedModifier(75, 100)).toBe(0.75);
    });
    test('AC-2: full power and zero drain -> 1', () => {
        const trait = makeTrait();
        expect(trait.computeLowPowerBuildSpeedModifier(100, 100)).toBe(1);
        expect(trait.computeLowPowerBuildSpeedModifier(150, 100)).toBe(1);
        expect(trait.computeLowPowerBuildSpeedModifier(0, 0)).toBe(1);
    });
    test('AC-3: a deep shortfall is clamped to MinLowPowerProductionSpeed', () => {
        expect(makeTrait().computeLowPowerBuildSpeedModifier(10, 100)).toBe(0.5);
    });
    test('a mild shortfall is clamped to MaxLowPowerProductionSpeed', () => {
        expect(makeTrait().computeLowPowerBuildSpeedModifier(95, 100)).toBe(0.9);
    });
    test('a factor of exactly 0 becomes 0.01f (flt_7F4E34), so a build never divides by zero', () => {
        const trait = makeTrait({ lowPowerPenaltyModifier: 2, minLowPowerProductionSpeed: 0 });
        expect(trait.computeLowPowerBuildSpeedModifier(50, 100)).toBe(Math.fround(0.01));
    });
});

describe('MultipleFactory steps (SPEC-PROD-30)', () => {
    test('AC-4: each step truncates; 3 factories differ from one pow step', () => {
        // 102 -> trunc(81.6) = 81 -> trunc(64.8) = 64; a single step gives trunc(102 * 0.64) = 65.
        expect(ProductionTrait.applyMultipleFactory(102, 0.8, 3)).toBe(64);
        expect(Math.trunc(102 * 0.8 ** 2)).toBe(65);
        expect(ProductionTrait.applyMultipleFactory(102, 0.8, 2)).toBe(81);
    });
    test('AC-4: one factory and MultipleFactory 0 leave the time alone', () => {
        expect(ProductionTrait.applyMultipleFactory(110, 0.85, 1)).toBe(110);
        expect(ProductionTrait.applyMultipleFactory(110, 0, 3)).toBe(110);
    });
});

// Whole-frame build time through ProductionTrait.tickQueue, in retail 0x6F47A0 order with
// stock values parsed by the real rules readers. Stock lines verbatim from rulesmd.ini
// (kflow/sources/gamemd-decompile/cache/rulesmd.ini:41, 368-371, 420 and the unit sections).
const GENERAL_REQUIRED = [
    'ParadropPlane=PDPLANE',
    'PrerequisitePower=GAPOWR',
    'PrerequisiteFactory=GAWEAP',
    'PrerequisiteBarracks=GAPILE',
    'PrerequisiteRadar=GAAIRC',
    'PrerequisiteTech=GATECH',
    'PrerequisiteProc=GAREFN',
].join('\n');
const GENERAL_PRODUCTION = `BuildSpeed=.7           ; general build speed [time (in minutes) to produce a 1000 credit cost item]
MultipleFactory=0.8       ; Ick.  This is now a straight discount multiplier that is cumulative.
MinLowPowerProductionSpeed=.5   ; minimum production speed as result of low power (def=.5) ;gs applies after modifer below
MaxLowPowerProductionSpeed=.8 ; and since most of the time you will be short by only 10 or 20
LowPowerPenaltyModifier=1 ;gs "double penalty" or "half penalty".
WallBuildSpeedCoefficient=3.0  ;gs This is a multiplier to time, so it means SLOWER, duh, as in 5 times slower`;
const UNITS_INI = `[TANY]
Cost=1500
[MTNK]
Cost=700
BuildTimeMultiplier=1.5;Individual control of build time
[GAWALL]
Wall=yes
Cost=100 ; part of TSHACK, feel free to change, I'm just taking out of code gs
[FV]
Cost=600
[BIGCOST]
Cost=30000
`;

function stockTrait() {
    const general = new GeneralRules();
    general.readIni(new IniFile(`[General]\n${GENERAL_REQUIRED}\n${GENERAL_PRODUCTION}\n`).getSection('General') as any);
    const rules = { general, buildingRules: new Map(), infantryRules: new Map(), vehicleRules: new Map(), aircraftRules: new Map() };
    return new ProductionTrait(rules as any, { value: false });
}
const unitsIni = new IniFile(UNITS_INI);
function techno(type: ObjectType, name: string) {
    return new TechnoRules(type, unitsIni.getSection(name), 0, {});
}

/**
 * The build frames tickQueue works with for one item, read off getBuildTimeFrames while the
 * queue runs to Ready. The ticks to Ready are checked against it too: the credit-paying path
 * can need one extra tick when its floored per-tick payments fall a credit short.
 */
function framesToBuild(item: TechnoRules, queueType: QueueType, factoryCount: number, power?: { power: number; drain: number }) {
    const trait = stockTrait();
    const queue = new ProductionQueue(queueType, 10, 10);
    queue.push(item, 1, item.cost);
    const player: any = {
        credits: 1000000,
        production: { getFactoryTypeForQueueType: () => FactoryType.UnitType, getFactoryCount: () => factoryCount, buildSpeedModifier: 1 },
    };
    if (power) {
        player.powerTrait = power;
        trait[NotifyPower.onPowerLow](player);
    }
    const seen = new Set<number>();
    const getBuildTimeFrames = (trait as any).getBuildTimeFrames.bind(trait);
    (trait as any).getBuildTimeFrames = (...args: any[]) => {
        const frames = getBuildTimeFrames(...args);
        seen.add(frames);
        return frames;
    };
    const gameState = { events: { dispatch: () => undefined } };
    let ticks = 0;
    while (queue.status !== QueueStatus.Ready && ticks < 100000) {
        (trait as any).tickQueue(queue, player, gameState);
        ticks++;
    }
    expect(seen.size).toBe(1);
    const [frames] = seen;
    expect(ticks - frames).toBeGreaterThanOrEqual(0);
    expect(ticks - frames).toBeLessThanOrEqual(1);
    return frames;
}

describe('stock production rules are float32 values (INIClass::ReadDouble parses "%f")', () => {
    test('BuildSpeed, MultipleFactory, Min/MaxLowPowerProductionSpeed, LowPowerPenaltyModifier, WallBuildSpeedCoefficient', () => {
        // ReadDouble 0x5283D0 (parse block 0x528540) sscanf(value, "%f") then fld dword: every one of them is the nearest
        // float32 of the ini text, even BuildSpeed, whose rules field (+0x1748) is a double.
        const general = stockTrait()['rules'].general;
        expect(general.buildSpeed).toBe(Math.fround(0.7));
        expect(general.buildSpeed).toBe(0.699999988079071);
        expect(general.multipleFactory).toBe(Math.fround(0.8));
        expect(general.minLowPowerProductionSpeed).toBe(0.5);
        expect(general.maxLowPowerProductionSpeed).toBe(Math.fround(0.8));
        expect(general.lowPowerPenaltyModifier).toBe(1);
        expect(general.wallBuildSpeedCoefficient).toBe(3);
    });
});

describe('build time in whole frames, retail 0x6F47A0 order under x87 chop', () => {
    // Every step below is a 53-bit product or quotient rounded toward zero (control word 0xE7F),
    // then truncated by _ftol 0x7C5F00. BuildSpeed = 0.7f = 0.699999988079071.
    test('Tanya, two barracks, full power -> 702', () => {
        // 1500 x 0.7f = 1049.9999821186066 (exact); x 0.9 -> 944.99998..., trunc 944;
        // trunc(944 x 0.8f = 755.2000112...) = 755; 755 / 54 = 13 stages.
        expect(framesToBuild(techno(ObjectType.Infantry, 'TANY'), QueueType.Infantry, 2)).toBe(702);
    });
    test('Grizzly, BuildTimeMultiplier 1.5, power 750/980, one factory -> 810', () => {
        // 700 x 0.7f x 0.9 -> 440.99999..., trunc 440; trunc(440 x 1.5f) = 660;
        // ratio = chop-float32(750/980) = 0.7653061; trunc(660 / ratio) = 862; 862 / 54 -> 15 stages.
        expect(framesToBuild(techno(ObjectType.Vehicle, 'MTNK'), QueueType.Vehicles, 1, { power: 750, drain: 980 })).toBe(810);
    });
    test('Grizzly at power 500/900 -> 1188: the power ratio is stored to float32 by truncation', () => {
        // ratio = 500/900 stored by fstp dword under chop: 0x3F0E38E3 = 0.55555552 (nearest is
        // 0x3F0E38E4 = 0.55555558). 660 / 0.55555552 = 1188.00007 -> 1188 = 22 stages;
        // with the nearest float32 it is 1187.9999 -> 1187 -> 21 stages = 1134.
        expect(framesToBuild(techno(ObjectType.Vehicle, 'MTNK'), QueueType.Vehicles, 1, { power: 500, drain: 900 })).toBe(1188);
    });
    test('Allied wall, two construction yards, power 670/1200 -> 216', () => {
        // trunc(100 x 0.7f x 0.9 = 62.99999...) = 62; ratio = 0.5583333; trunc(62 / ratio) = 111;
        // trunc(111 x 0.8f) = 88; wall last: trunc(88 x 3.0f) = 264; 264 / 54 -> 4 stages.
        expect(framesToBuild(techno(ObjectType.Building, 'GAWALL'), QueueType.Structures, 2, { power: 670, drain: 1200 })).toBe(216);
    });
    test('a Cost-600 unit, one factory, full power -> 324', () => {
        // 600 x 0.7f = 419.99999284744263 (exact); x 0.9 -> 377.99999..., trunc 377 -> 6 stages.
        expect(framesToBuild(techno(ObjectType.Vehicle, 'FV'), QueueType.Vehicles, 1)).toBe(324);
    });
    test('the stage count is capped at 255 (13770 frames)', () => {
        // trunc(30000 x 0.7f x 0.9) = 18899 -> 349 stages, clamped to 255 by FactoryClass 0x4C9FB0.
        expect(framesToBuild(techno(ObjectType.Vehicle, 'BIGCOST'), QueueType.Vehicles, 1)).toBe(13770);
    });
});
