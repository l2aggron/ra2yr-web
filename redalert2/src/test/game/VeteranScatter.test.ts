import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { IqRules } from '@/game/rules/IqRules';
import { DifficultyRules } from '@/game/rules/DifficultyRules';
import { Rules } from '@/game/rules/Rules';
import { PlayerFactory } from '@/game/player/PlayerFactory';
import { AiDifficulty } from '@/game/gameopts/GameOpts';
import { Country } from '@/game/Country';
import { SideType } from '@/game/SideType';
import { VeteranAbility } from '@/game/gameobject/unit/VeteranAbility';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { passesScatterContentFilter } from '@/game/gameobject/unit/crush';

// Task 5.3o yr-veteran-scatter-ability (AC-1..AC-3, AC-5..AC-8 at the filter).
// Research: kflow/wiki/audit-scatter-content-callers.md §1-2.

/** Verbatim excerpt of kflow/sources/gamemd-decompile/cache/rulesmd.ini:3157-3169. */
const IQ_INI = `
[IQ]
MaxIQLevels=5           ; the maximum number of discrete IQ levels
SuperWeapons=4          ; super weapons are automatically fired by computer
Production=5            ; building/unit production is automatically controlled by computer
GuardArea=2             ; newly produced units start in guard area mode
RepairSell=1            ; allowed to choose repair or sell of damaged buildings
AutoCrush=2             ; automatically try to crush antogonists if possible
Scatter=2               ; will scatter from incoming threats [grenades and such]
ContentScan=3           ; will consider contents of transport when picking good target
Aircraft=3              ; automatically replace aircraft
Harvester=2             ; automatically replace lost harvesters
SellBack=2              ; allowed to sell buildings
`;

describe('[IQ] is read (5.3o AC-1)', () => {
    test('AC-1: MaxIQLevels and Scatter parse off stock rulesmd as 5 and 2', () => {
        const iq = new IqRules().readIni(new IniFile(IQ_INI).getSection('IQ') as any);
        expect(iq.maxIqLevels).toBe(5);
        expect(iq.scatter).toBe(2);
    });

    test('AC-1: without the keys the RulesClass constructor defaults stand (5 and 3)', () => {
        // gamemd.exe.asm:1062757 (+0x1434 = 5) and :1062764 (+0x144C = 3).
        const iq = new IqRules();
        expect(iq.maxIqLevels).toBe(5);
        expect(iq.scatter).toBe(3);
        const empty = new IqRules().readIni(new IniFile('[IQ]\nProduction=5\n').getSection('IQ') as any);
        expect(empty.maxIqLevels).toBe(5);
        expect(empty.scatter).toBe(3);
        const tuned = new IqRules().readIni(new IniFile('[IQ]\nMaxIQLevels=7\nScatter=6\n').getSection('IQ') as any);
        expect(tuned.maxIqLevels).toBe(7);
        expect(tuned.scatter).toBe(6);
    });
});

describe('Rules reads [IQ] into rules.iq (5.3o AC-1)', () => {
    /**
     * new Rules(ini) with every other section reader of Rules.init stubbed:
     * the constructor still runs init(), and readIq is the one real reader.
     */
    function rulesWithOnlyIq(ini: string): Rules {
        const proto = Rules.prototype as any;
        const readers = Object.getOwnPropertyNames(proto)
            .filter((name) => /^(read|build)/.test(name) && name !== 'readIq' && typeof proto[name] === 'function');
        const saved = readers.map((name) => [name, proto[name]] as const);
        for (const name of readers) proto[name] = () => {};
        try {
            return new Rules(new IniFile(ini));
        } finally {
            for (const [name, fn] of saved) proto[name] = fn;
        }
    }

    test('AC-1: a Rules built off the stock [IQ] section carries MaxIQLevels 5 and Scatter 2', () => {
        const rules = rulesWithOnlyIq(IQ_INI);
        expect(rules.iq.maxIqLevels).toBe(5);
        expect(rules.iq.scatter).toBe(2);
    });

    test('AC-1: a Rules built off an ini with no [IQ] keeps the constructor values', () => {
        const rules = rulesWithOnlyIq('[General]\nName=x\n');
        expect(rules.iq.maxIqLevels).toBe(5);
        expect(rules.iq.scatter).toBe(3);
    });
});

describe('house IQ at the start of a skirmish (5.3o AC-2, AC-3)', () => {
    /** The rules PlayerFactory.createCombatant reads, with [IQ] read off `iqIni`. */
    function rules(iqIni: string) {
        const countryRules = {
            id: 'Americans', side: SideType.GDI, name: 'Americans', multiplay: true, multiplayPassive: false,
            veteranAircraft: [], veteranInfantry: [], veteranUnits: [],
            firepowerMult: 1, rofMult: 1,
            getCountry: () => countryRules,
        };
        const civilian = { ...countryRules, id: 'Neutral', name: 'Neutral', side: SideType.Civilian, multiplay: false, multiplayPassive: true };
        return {
            iq: new IqRules().readIni(new IniFile(iqIni).getSection('IQ') as any),
            // Stock [AI] CompEasyBonus=no and the reader defaults for the three
            // difficulty sections: PlayerFactory assigns the handicap (SPEC-DIFF-2..6).
            ai: { compEasyBonus: false },
            difficulty: [new DifficultyRules(), new DifficultyRules(), new DifficultyRules()],
            mpDialogSettings: { techLevel: 10 },
            general: { maximumQueuedObjects: 5 },
            countryRules: new Map([['Americans', countryRules], ['Neutral', civilian]]),
            colors: new Map(),
            country: new Country(countryRules as any),
        };
    }

    test('AC-2: every computer house gets IQ = MaxIQLevels, whatever its difficulty', () => {
        for (const iqIni of [IQ_INI, '[IQ]\nMaxIQLevels=7\n']) {
            const r = rules(iqIni);
            const factory = new PlayerFactory(r, {}, []);
            for (const difficulty of [AiDifficulty.Easy, AiDifficulty.Medium, AiDifficulty.Brutal]) {
                const bot = factory.createCombatant('bot', r.country, 1, 'Red', true, difficulty);
                expect(bot.isAi).toBe(true);
                expect(bot.iq).toBe(r.iq.maxIqLevels);
            }
        }
    });

    test('AC-3: a human house and the neutral house start at IQ 0', () => {
        const r = rules(IQ_INI);
        const factory = new PlayerFactory(r, {}, []);
        const human = factory.createCombatant('me', r.country, 0, 'Gold', false, undefined);
        expect(human.isAi).toBe(false);
        expect(human.iq).toBe(0);
        const neutral = factory.createNeutral(r, '@@NEUTRAL@@');
        expect(neutral.isNeutral).toBe(true);
        expect(neutral.iq).toBe(0);
    });
});

describe('CellClass::ScatterContent per-occupant filter, a4 == 0 (5.3o AC-4..AC-8)', () => {
    const STOCK_IQ_SCATTER = 2;
    /** A techno in the cell; `abilities` are what its VeteranTrait grants at its level. */
    function techno(level: VeteranLevel, iq: number, abilities: VeteranAbility[] = []) {
        return {
            isTechno: () => true,
            veteranLevel: level,
            owner: { iq },
            veteranTrait: { hasVeteranAbility: (ability: VeteranAbility) => abilities.includes(ability) },
        };
    }
    const overlay = { isTechno: () => false };

    test('AC-4: a rookie of an IQ 0 house alone in the cell does not pass (PlayerScatter=no)', () => {
        const occupant = techno(VeteranLevel.None, 0);
        expect(passesScatterContentFilter(occupant, [occupant, overlay], false, STOCK_IQ_SCATTER)).toBe(false);
        const veteran = techno(VeteranLevel.Veteran, 0);
        expect(passesScatterContentFilter(veteran, [veteran], false, STOCK_IQ_SCATTER)).toBe(false);
    });

    test('AC-5: an occupant with the SCATTER ability passes; another ability does not', () => {
        const scatter = techno(VeteranLevel.Veteran, 0, [VeteranAbility.SCATTER]);
        expect(passesScatterContentFilter(scatter, [scatter], false, STOCK_IQ_SCATTER)).toBe(true);
        const faster = techno(VeteranLevel.Veteran, 0, [VeteranAbility.FASTER]);
        expect(passesScatterContentFilter(faster, [faster], false, STOCK_IQ_SCATTER)).toBe(false);
    });

    test('AC-6: an elite techno in the cell lets every occupant pass, itself included', () => {
        const rookie = techno(VeteranLevel.None, 0);
        const elite = techno(VeteranLevel.Elite, 0);
        expect(passesScatterContentFilter(rookie, [rookie, elite], false, STOCK_IQ_SCATTER)).toBe(true);
        expect(passesScatterContentFilter(elite, [rookie, elite], false, STOCK_IQ_SCATTER)).toBe(true);
        // A veteran neighbour is not enough (VeterancyStruct >= 2.0, gamemd.exe.asm:220088-220092).
        const veteran = techno(VeteranLevel.Veteran, 0);
        expect(passesScatterContentFilter(rookie, [rookie, veteran], false, STOCK_IQ_SCATTER)).toBe(false);
        // An elite object somewhere else does not count: only the cell's list is walked.
        expect(passesScatterContentFilter(rookie, [rookie], false, STOCK_IQ_SCATTER)).toBe(false);
    });

    test('AC-7: an owner IQ at or above [IQ] Scatter passes, below it does not', () => {
        for (const [iq, passes] of [[5, true], [2, true], [1, false], [0, false]] as const) {
            const occupant = techno(VeteranLevel.None, iq);
            expect(passesScatterContentFilter(occupant, [occupant], false, STOCK_IQ_SCATTER)).toBe(passes);
        }
        const bot = techno(VeteranLevel.None, 5);
        expect(passesScatterContentFilter(bot, [bot], false, 6)).toBe(false);
    });

    test('AC-8: PlayerScatter=yes lets any occupant pass', () => {
        const occupant = techno(VeteranLevel.None, 0);
        expect(passesScatterContentFilter(occupant, [occupant], true, STOCK_IQ_SCATTER)).toBe(true);
    });
});
