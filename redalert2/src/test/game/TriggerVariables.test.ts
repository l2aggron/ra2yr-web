// yr-port row 1.4 trigger-houses, AC-12..AC-16: the local and the global trigger variables as
// retail seeds and bounds them. Locals: ScenarioClass 0x689B20 (c:539167-539204) reads the first
// 100 keys of the map's [VariableNames], slot = atoi(key), name = the first strtok token, value =
// atoi(second token) != 0. Globals: 0x689880 (c:539035-539064) and the start of a game
// (c:537296-537305) read the names of the first 50 keys of the rules [VariableNames]; the values
// start at 0. SetGlobal ignores an index >= 50 (0x689670 c:538952), GetGlobal one > 49
// (0x689760 c:538994), SetLocal one >= 100 (0x689910 c:539071).
// Spec: kflow/specs/triggers.md SPEC-TRIG-66; kflow/specs/houses-scenario.md SPEC-HSCN-63, -64.
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { MapFile } from '@/data/MapFile';
import { Rules } from '@/game/rules/Rules';
import { mergeMapIni } from '@/game/MapHouses';
import { TriggerManager } from '@/game/trigger/TriggerManager';

/** `MapFile.readVariableNames` over a bare [VariableNames] section (no other map section is needed). */
function mapVariables(lines: string[]): Map<number, any> {
    const map: any = new IniFile(['[VariableNames]', ...lines].join('\n'));
    Object.setPrototypeOf(map, MapFile.prototype);
    map.readVariableNames();
    return map.variables;
}

/** Rules with only `readGlobalVariableNames` real (every other reader stubbed, as in AboreusHarvest.test.ts). */
function rulesWithVariableNames(lines: string[]): any {
    const proto = Rules.prototype as any;
    const keep = ['readGlobalVariableNames'];
    const readers = Object.getOwnPropertyNames(proto)
        .filter((name) => /^(read|build)/.test(name) && !keep.includes(name) && typeof proto[name] === 'function');
    const saved = readers.map((name) => [name, proto[name]] as const);
    for (const name of readers) proto[name] = () => {};
    try {
        return new Rules(new IniFile(['[VariableNames]', ...lines].join('\n')));
    } finally {
        for (const [name, fn] of saved) proto[name] = fn;
    }
}

/** A TriggerManager initialised over a stub game with no triggers. */
function managerWith(locals: Map<number, any>, globalNames: string[]): any {
    const manager: any = new TriggerManager();
    manager.init({
        isCampaign: true,
        gameOpts: { campaign: { scenario: 'test.map', difficulty: 1 } },
        rules: { globalVariableNames: globalNames },
        map: { getCellTags: () => [], getVariables: () => locals, getTriggers: () => [], getTags: () => [] },
        world: { getAllObjects: () => [] },
        events: { subscribe: () => ({ dispose: () => undefined }) },
        getAllPlayers: () => [],
    });
    return manager;
}

describe('AC-12 a local variable starts with atoi(second token) != 0', () => {
    test('AC-12 `3=Name,1x` starts true; `4=Other,0` and `5=Bare` start false', () => {
        const variables = mapVariables(['3=Name,1x', '4=Other,0', '5=Bare']);
        expect([...variables].map(([index, v]) => [index, v.name, v.value])).toEqual([
            [3, 'Name', true], [4, 'Other', false], [5, 'Bare', false],
        ]);
        const manager = managerWith(variables, []);
        expect(manager.getLocalVariable(3)).toBe(true);
        expect(manager.getLocalVariable(4)).toBe(false);
    });

    test('AC-12 the slot is atoi(key): `07=Seven,2` fills slot 7 with true', () => {
        const variables = mapVariables(['07=Seven,2']);
        expect([...variables].map(([index, v]) => [index, v.name, v.value])).toEqual([[7, 'Seven', true]]);
    });
});

describe('AC-13 a key of 100 or above makes no local variable', () => {
    test('AC-13 `100=Over,1` and `250=Far,1` are dropped, `99=Last,1` is kept', () => {
        const variables = mapVariables(['99=Last,1', '100=Over,1', '250=Far,1']);
        expect([...variables.keys()]).toEqual([99]);
    });

    test('AC-13 only the first 100 keys are read: a 101st key makes no variable', () => {
        const lines = Array.from({ length: 100 }, (_, i) => `${150 + i}=Skip${i},1`);
        const variables = mapVariables([...lines, '5=Late,1']);
        expect([...variables.keys()]).toEqual([]);
    });
});

describe('AC-14 the global variable names are the first 50 keys of the rules [VariableNames]', () => {
    test('AC-14 52 keys give 50 names, slot = atoi(key)', () => {
        const lines = Array.from({ length: 52 }, (_, i) => `${i}=Global ${i}`);
        const rules = rulesWithVariableNames(lines);
        expect(rules.globalVariableNames.length).toBe(50);
        expect(rules.globalVariableNames[0]).toBe('Global 0');
        expect(rules.globalVariableNames[49]).toBe('Global 49');
    });

    test('AC-14 the map [VariableNames] (the locals) does not reach the rules list', () => {
        const rulesIni = new IniFile(['[VariableNames]', '0=<Alternate Start Location>', '1=Prisoners Freed'].join('\n'));
        const mapIni = new IniFile(['[VariableNames]', '0=Mastermind Exposed,0', '1=Base 1 Down,0', '2=Base 2 Down,0'].join('\n'));
        mergeMapIni(rulesIni, mapIni);
        expect([...rulesIni.getSection('VariableNames')!.entries]).toEqual([
            ['0', '<Alternate Start Location>'], ['1', 'Prisoners Freed'],
        ]);
    });
});

describe('AC-15 every global variable reads false when a game starts', () => {
    test('AC-15 the 50 globals are false after init, whatever the names', () => {
        const names = Array.from({ length: 50 }, (_, i) => `Global ${i}`);
        const manager = managerWith(new Map(), names);
        const values = Array.from({ length: 50 }, (_, i) => manager.getGlobalVariable(i));
        expect(values.every((value) => value === false)).toBe(true);
    });
});

describe('AC-16 a set past the bounds leaves the store unchanged', () => {
    test('AC-16 a global with index 50 (or -1) is not stored and reads false; the hash is unchanged', () => {
        const manager = managerWith(new Map(), ['A']);
        const before = { hash: manager.getHash(), state: manager.debugGetState() };
        manager.toggleGlobalVariable(50, true);
        manager.toggleGlobalVariable(-1, true);
        expect(manager.getGlobalVariable(50)).toBe(false);
        expect({ hash: manager.getHash(), state: manager.debugGetState() }).toEqual(before);
    });

    test('AC-16 a global with index 49 is stored', () => {
        const manager = managerWith(new Map(), []);
        manager.toggleGlobalVariable(49, true);
        expect(manager.getGlobalVariable(49)).toBe(true);
    });

    test('AC-16 a local with index 100 is not stored; the hash is unchanged', () => {
        const manager = managerWith(new Map(), []);
        const before = { hash: manager.getHash(), state: manager.debugGetState() };
        manager.toggleLocalVariable(100, true);
        expect(manager.getLocalVariable(100)).toBe(false);
        expect({ hash: manager.getHash(), state: manager.debugGetState() }).toEqual(before);
    });

    test('AC-16 a local with index 99 is stored', () => {
        const manager = managerWith(new Map(), []);
        manager.toggleLocalVariable(99, true);
        expect(manager.getLocalVariable(99)).toBe(true);
    });
});

describe('the trigger hash folds the slot of a variable (review of 1.4, SPEC-NET-HASHCOV-8)', () => {
    test('a global set true at slot 3 and one at slot 4 hash apart (the game passes numeric ids)', () => {
        const a = managerWith(new Map(), []);
        const b = managerWith(new Map(), []);
        a.toggleGlobalVariable(3, true);
        b.toggleGlobalVariable(4, true);
        expect(a.getHash()).not.toBe(b.getHash());
    });

    test('a local read from the map at slot 3 and one at slot 4 hash apart', () => {
        const a = managerWith(mapVariables(['3=Name,1']), []);
        const b = managerWith(mapVariables(['4=Name,1']), []);
        expect(a.getHash()).not.toBe(b.getHash());
    });
});
