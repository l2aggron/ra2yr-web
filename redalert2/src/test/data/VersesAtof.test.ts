import { describe, expect, test } from 'bun:test';
// CrateGeneratorTrait sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { IniSection } from '@/data/IniSection';
import { X87Chop } from '@/game/math/X87Chop';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { PowerupsRules } from '@/game/rules/PowerupsRules';
import { PowerupType } from '@/game/type/PowerupType';
import { CrateGeneratorTrait } from '@/game/trait/CrateGeneratorTrait';
import { mergeMapIni } from '@/game/MapHouses';
import { locateGameRes, loadHeadlessEngine, loadMapFile } from '@/test/support/headlessGame';
import { CreateCrateExecutor } from '@/game/trigger/executor/CreateCrateExecutor';

// Task yr-verses-atof-doubles (yr-port 5.5cb).
//
// Verses: WarheadTypeClass::LoadFromINI 0x75D3A0 (asm:1481161-1481210). GetString with the default
// "100%,...,100%" x11, strtok(","), exactly 11 tokens; a token with '%' is atoi(token) loaded with
// fild and multiplied by the double 0.01 (0x7E3808) under chop; a token without '%' is atof(token);
// each result is stored with fstp qword.
//
// [Powerups]: RulesClass::ReadPowerupsSection 0x673E80 (asm:1079408-1079540). Fields by
// strtok(","): shares = Trim + atoi, anim = Trim + case-insensitive lookup, water = Trim + _strcmpi
// with yes/no, data = atof x 0.01 under chop when it holds '%', else Trim + atof; fstp qword.

function warhead(lines: string): WarheadRules {
    return new WarheadRules(new IniFile(`[WH]\n${lines}\n`).getSection('WH'));
}

/** The eleven armour slots of a warhead's Verses map, in ArmorType order. */
function verses(lines: string): Array<number | undefined> {
    const map = (warhead(lines) as any).verses as Map<number, number>;
    return Array.from({ length: 11 }, (_, i) => map.get(i));
}

const pct = (n: number) => X87Chop.mul(n, 0.01);

describe('Verses (retail WarheadTypeClass::LoadFromINI 0x75D3A0)', () => {
    test('AC-1: a % token is atoi(token) x 0.01 under chop', () => {
        const v = verses('Verses=1%,80%,50.5%,200%,0%,100%,25%,7%,3%,99%,150%');
        expect(v[0]).toBe(0.01);
        expect(v[1]).toBe(0.7999999999999999);
        expect(v[1]).toBe(pct(80));
        // atoi stops at the '.', so the fraction before '%' is dropped.
        expect(v[2]).toBe(0.5);
        expect(v[3]).toBe(pct(200));
        expect(v[4]).toBe(0);
        expect(v[5]).toBe(1);
        expect(v[6]).toBe(pct(25));
        expect(v[7]).toBe(pct(7));
        expect(v[8]).toBe(pct(3));
        expect(v[9]).toBe(pct(99));
        expect(v[10]).toBe(pct(150));
    });

    test('AC-2: a token without % is atof(token), a double', () => {
        const v = verses('Verses=0.33,0,0.5abc,abc,1.25,-0.5,2e-1,.75, 3.5,7.,1');
        expect(v[0]).toBe(0.33);
        expect(v[1]).toBe(0);
        expect(v[2]).toBe(0.5);
        expect(v[3]).toBe(0);
        expect(v[4]).toBe(1.25);
        expect(v[5]).toBe(-0.5);
        expect(v[6]).toBe(0.2);
        expect(v[7]).toBe(0.75);
        // atof skips leading whitespace.
        expect(v[8]).toBe(3.5);
        expect(v[9]).toBe(7);
        expect(v[10]).toBe(1);
    });

    test('AC-3: no Verses key holds 1.0 for all eleven armours', () => {
        expect(verses('InfDeath=1')).toEqual(Array(11).fill(1));
    });

    test('AC-4: consecutive commas are skipped, as strtok does', () => {
        const v = verses('Verses=10%,,20%,,,30%,40%,50%,60%,70%,80%,90%,100%,110%');
        expect(v).toEqual([10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110].map(pct));
    });

    test('AC-5: armours past the last token hold 1.0', () => {
        expect(verses('Verses=50%,0.25,10%')).toEqual([pct(50), 0.25, pct(10), 1, 1, 1, 1, 1, 1, 1, 1]);
    });

    test('extra tokens past the eleventh are ignored', () => {
        const v = verses('Verses=1%,2%,3%,4%,5%,6%,7%,8%,9%,10%,11%,12%,13%');
        expect(v).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(pct));
        expect((warhead('Verses=1%,2%,3%,4%,5%,6%,7%,8%,9%,10%,11%,12%,13%') as any).verses.size).toBe(11);
    });

    test('IniSection.getRetailVerses reads the same values', () => {
        const s = new IniSection('WH');
        s.set('Verses', '200%,0,50.5%');
        expect(s.getRetailVerses('Verses')).toEqual([2, 0, 0.5, 1, 1, 1, 1, 1, 1, 1, 1]);
        expect(new IniSection('WH').getRetailVerses('Verses')).toEqual(Array(11).fill(1));
    });

    test('AC-6: stock warheads read the retail doubles', () => {
        // Verbatim lines of kflow/sources/gamemd-decompile/cache/rulesmd.ini.
        // :27044-27045
        const hollowPoint = verses('Verses=200%,100%,100%,1%,1%,1%,1%,1%,1%,1%,100% ; see note in comments above about 1%');
        expect(hollowPoint[5]).toBe(0.01);
        expect(hollowPoint).toEqual([2, 1, 1, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 1]);
        // :27361-27363
        const electricAssault = verses('ElectricAssault=yes\nVerses=0%,0,0%,0%,0%,0%,100%,100%,100%,50%,100%\nInfDeath=5');
        expect(electricAssault[1]).toBe(0);
        expect(electricAssault).toEqual([0, 0, 0, 0, 0, 0, 1, 1, 1, 0.5, 1]);
        // :27175-27176 -- no Verses key.
        expect(verses('IvanBomb=yes')).toEqual(Array(11).fill(1));
    });
});

function powerups(entries: Record<string, string>): any[] {
    return (new PowerupsRules().readIni(new Map(Object.entries(entries))) as any).powerups;
}

function powerup(key: string, value: string): any {
    const [entry] = powerups({ [key]: value });
    return entry;
}

describe('[Powerups] (retail RulesClass::ReadPowerupsSection 0x673E80)', () => {
    test('AC-7: a % data field is atof(field) x 0.01 under chop', () => {
        expect(powerup('Armor', '10,ARMOR,yes,150%').data).toBe(pct(150));
        // atof, not atoi: the fraction before '%' survives.
        expect(powerup('Armor', '10,ARMOR,yes,0.7%').data).toBe(X87Chop.mul(0.7, 0.01));
        expect(powerup('Armor', '10,ARMOR,yes,80%').data).toBe(0.7999999999999999);
    });

    test('AC-8: a data field without % is atof of the trimmed field, a number', () => {
        // Stock rulesmd.ini:30336-30339 (comments stripped by the parser).
        const stock = powerups({
            Armor: '10,ARMOR,yes,1.5',
            Firepower: '10,FIREPOWR,yes,2.0',
            Money: '20,MONEY,yes,2000',
            Speed: '10,SPEED,yes,1.2',
        });
        expect(stock.map((p) => p.data)).toEqual([1.5, 2, 2000, 1.2]);
        expect(powerup('Speed', '10,SPEED,yes,1.2x').data).toBe(1.2);
        expect(powerup('Speed', '10,SPEED,yes,abc').data).toBe(0);
    });

    test('AC-9: no data field stores 0', () => {
        const healBase = powerup('HealBase', '10,HEALALL,yes');
        expect(healBase.data).toBe(0);
    });

    test('AC-10: every field is trimmed', () => {
        const armor = powerup('Armor', '10, ARMOR, Yes, 1.5');
        expect(armor.probShares).toBe(10);
        expect(armor.animName).toBe('ARMOR');
        expect(armor.waterAllowed).toBe(true);
        expect(armor.data).toBe(1.5);
        expect(powerup('Unit', '20, <NONE> ,no').animName).toBeUndefined();
    });

    test('AC-11: the share field is atoi', () => {
        expect(powerup('Money', '10x,MONEY,yes,2000').probShares).toBe(10);
        expect(powerup('Money', '12.9,MONEY,yes,2000').probShares).toBe(12);
        expect(powerup('Money', 'abc,MONEY,yes,2000').probShares).toBe(0);
    });

    test('AC-12: the water field compares with yes without case', () => {
        expect(powerup('Money', '20,MONEY,YES,2000').waterAllowed).toBe(true);
        expect(powerup('Money', '20,MONEY,Yes,2000').waterAllowed).toBe(true);
        expect(powerup('Money', '20,MONEY,yes,2000').waterAllowed).toBe(true);
        expect(powerup('Money', '20,MONEY,NO,2000').waterAllowed).toBe(false);
        expect(powerup('Money', '20,MONEY,maybe,2000').waterAllowed).toBe(false);
    });
});

describe('crate consumers read the number', () => {
    test('AC-13: a Money crate with no data field starts its sum at 0 credits', () => {
        const trait = new CrateGeneratorTrait(false) as any;
        const player = { credits: 100 };
        const gameState = { generateRandomInt: (min: number, max: number) => { expect(max - min).toBe(900); return min; } };
        expect(trait.grantMoneyPowerup(powerup('Money', '20,MONEY,yes'), player, gameState)).toBe(true);
        expect(player.credits).toBe(100);
        expect(trait.grantMoneyPowerup(powerup('Money', '20,MONEY,yes,2000'), player, gameState)).toBe(true);
        expect(player.credits).toBe(2100);
    });

    test('AC-14: the trigger-made Money crate keeps its own sum and is marked for the campaign sum', () => {
        let spawned: any;
        const game = {
            map: { getTileAtWaypoint: () => ({ rx: 1, ry: 1 }) },
            rules: { powerups: new PowerupsRules().readIni(new Map([['Money', '20,MONEY,yes,2000']])) },
            crateGeneratorTrait: { findCrateTile: (_game: unknown, tile: unknown) => tile, spawnCrateAt: (_tile: any, p: any) => { spawned = p; } },
        };
        new CreateCrateExecutor({ params: [0, '0', 0, 0, 0, 0, '1'] }, { name: 'T' }).execute(game);
        expect(spawned.type).toBe(PowerupType.Money);
        expect(spawned.data).toBe(2000);
        expect(spawned.solo).toBe(true);
    });
});

describe('5.5da: the map pass reads a warhead section again', () => {
    const verses = (map: string) => {
        const rules = new IniFile('[Oil]\nVerses=150%,50%\nCellSpread=1\n');
        mergeMapIni(rules, new IniFile(map));
        const section = rules.getSection('Oil')!;
        return [section.getRetailVerses('Verses').slice(0, 2), section.getString('CellSpread')];
    };

    test('AC-1: a section without Verses resets the table and keeps the other keys', () => {
        expect(verses('[Oil]\nWall=yes\n')).toEqual([[1, 1], '1']);
    });

    test('AC-2: a section with Verses sets them; no section changes nothing', () => {
        const percent = (n: number) => X87Chop.mul(n, 0.01);
        expect(verses('[Oil]\nVerses=200%,25%\n')).toEqual([[percent(200), percent(25)], '1']);
        expect(verses('[Other]\nWall=yes\n')).toEqual([[percent(150), percent(50)], '1']);
    });

    const gameRes = locateGameRes();
    test.skipIf(!gameRes.dir)('AC-3: the oil derrick blast of the stock Soviet mission 2 does 100% to every armour', async () => {
        const engine = await loadHeadlessEngine(gameRes.dir!);
        const { Engine } = await import('@/engine/Engine');
        const read = (name?: string) => {
            const rules = Engine.rules!.clone();
            if (name) mergeMapIni(rules, loadMapFile(engine, name) as any);
            return rules.getSection('OilExplosionWH')!.getRetailVerses('Verses');
        };
        expect(read()[6]).toBeGreaterThan(1.9);
        expect(read('sov02smd.map')).toEqual(Array(11).fill(1));
    });
});
