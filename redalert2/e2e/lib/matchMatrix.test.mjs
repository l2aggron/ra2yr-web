import { describe, test, expect } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import {
    MATRIX_CELLS, SIDE_FORCES, COUNTRY_SIDE, parseForce, selectCells, cellLabel, cellRow, summary, sideForces,
} from './matchMatrix.mjs';

// Task match-matrix (yr-port 5.7): the cell list, the selector, the force table
// and the verdict rows, judged without a browser.

// The retail Owner= lists of the units the forces use. A fixed copy, so the
// check holds without the decompile cache (rulesmd.ini, gitignored).
const OWNERS = {
    SREF: ['British', 'French', 'Germans', 'Americans', 'Alliance'],
    MTNK: ['British', 'French', 'Germans', 'Americans', 'Alliance'],
    APOC: ['Russians', 'Confederation', 'Africans', 'Arabs'],
    HTNK: ['Russians', 'Confederation', 'Africans', 'Arabs'],
    LTNK: ['YuriCountry'],
    YTNK: ['YuriCountry'],
};
const SIDE_COUNTRY = { allied: 'Americans', soviet: 'Russians', yuri: 'YuriCountry' };

describe('MATRIX_CELLS (AC-1)', () => {
    test('has 12 cells: 9 win pairings then the 3 lose cells', () => {
        expect(MATRIX_CELLS.length).toBe(12);
        const countries = ['Americans', 'Russians', 'YuriCountry'];
        const wins = countries.flatMap((p) => countries.map((b) => [p, b]));
        expect(MATRIX_CELLS.slice(0, 9).map((c) => [c.player, c.bot])).toEqual(wins);
        expect(MATRIX_CELLS.slice(0, 9).every((c) => c.outcome === 'win' && c.difficulty === 'easy')).toBe(true);
        expect(MATRIX_CELLS.slice(9).map((c) => [c.player, c.bot, c.outcome, c.difficulty])).toEqual([
            ['Russians', 'Americans', 'lose', 'normal'],
            ['YuriCountry', 'Russians', 'lose', 'normal'],
            ['Americans', 'YuriCountry', 'lose', 'normal'],
        ]);
        expect(MATRIX_CELLS.every((c) => c.playerStart === 0 && c.botStart === 1)).toBe(true);
    });
});

describe('selectCells (AC-2)', () => {
    test('unset or empty selects every cell in order', () => {
        expect(selectCells(undefined)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
        expect(selectCells('  ')).toEqual(selectCells(''));
    });
    test('plays the listed cells in the listed order', () => {
        expect(selectCells('5, 2,12')).toEqual([5, 2, 12]);
    });
    test('an unknown or malformed index throws naming it', () => {
        expect(() => selectCells('1,13')).toThrow(/"13".*1 to 12/);
        expect(() => selectCells('0')).toThrow(/"0"/);
        expect(() => selectCells('2,x')).toThrow(/"x"/);
        expect(() => selectCells('1.5')).toThrow(/"1.5"/);
        expect(() => selectCells('13', 12, 'E2E_MATRIX_BREAK')).toThrow(/^E2E_MATRIX_BREAK: "13"/);
    });
});

describe('parseForce', () => {
    test('reads UNIT:COUNT pairs in order', () => {
        expect(parseForce('apoc:6,HTNK:8')).toEqual([['APOC', 6], ['HTNK', 8]]);
    });
    test('rejects a pair without a count, a zero count and an empty list', () => {
        expect(() => parseForce('APOC')).toThrow(/UNIT:COUNT/);
        expect(() => parseForce('APOC:0')).toThrow(/UNIT:COUNT/);
        expect(() => parseForce(',')).toThrow(/no UNIT:COUNT/);
    });
});

describe('SIDE_FORCES (AC-3)', () => {
    test('the table is the one the plan fixes, with more than 10 force units and 4 guard units', () => {
        expect(SIDE_FORCES.allied).toEqual({ force: [['SREF', 6], ['MTNK', 8]], guard: [['MTNK', 6]] });
        expect(SIDE_FORCES.soviet).toEqual({ force: [['APOC', 6], ['HTNK', 8]], guard: [['APOC', 3], ['HTNK', 3]] });
        expect(SIDE_FORCES.yuri).toEqual({ force: [['LTNK', 14], ['YTNK', 10]], guard: [['LTNK', 3], ['YTNK', 3]] });
        for (const { force, guard } of Object.values(SIDE_FORCES)) {
            expect(force.reduce((n, [, c]) => n + c, 0)).toBeGreaterThanOrEqual(10);
            expect(guard.reduce((n, [, c]) => n + c, 0)).toBeGreaterThanOrEqual(4);
        }
    });
    test('every unit of a side force and guard lists the side country as an owner (pinned Owner= table)', () => {
        for (const [side, { force, guard }] of Object.entries(SIDE_FORCES)) {
            for (const [unit] of [...force, ...guard]) {
                expect(OWNERS[unit], `${unit} has no pinned Owner= list`).toBeDefined();
                expect(OWNERS[unit], `${unit} of ${side}`).toContain(SIDE_COUNTRY[side]);
            }
        }
    });
    test('every cell player country maps to a side with a table', () => {
        for (const cell of MATRIX_CELLS) expect(SIDE_FORCES[COUNTRY_SIDE[cell.player]]).toBeDefined();
    });
    test('the pinned Owner= lists still match the retail rulesmd.ini when the cache is present', () => {
        const root = path.resolve(import.meta.dir, '../../..');
        const candidates = [
            path.join(root, 'kflow/sources/gamemd-decompile/cache/rulesmd.ini'),
            path.resolve(root, '../../ra2yr-web/kflow/sources/gamemd-decompile/cache/rulesmd.ini'),
        ];
        const file = candidates.find((c) => fs.existsSync(c));
        if (!file) {
            console.log(`skipped: rulesmd.ini cache not found (${candidates.join(' | ')}); the pinned table above still holds`);
            return;
        }
        const ini = fs.readFileSync(file, 'latin1').split(/\r?\n/);
        for (const [unit, owners] of Object.entries(OWNERS)) {
            const start = ini.findIndex((l) => l.trim() === `[${unit}]`);
            expect(start, `[${unit}] in rulesmd.ini`).toBeGreaterThanOrEqual(0);
            let line;
            for (let i = start + 1; i < ini.length && !ini[i].startsWith('['); i++) {
                if (ini[i].startsWith('Owner=')) { line = ini[i]; break; }
            }
            expect(line?.slice(6).split(';')[0].split(',').map((s) => s.trim()), unit).toEqual(owners);
        }
        // A unit the country may not build: RequiredHouses= without it, or ForbiddenHouses= with it.
        const keyOf = (unit, key) => {
            const at = ini.findIndex((l) => l.trim() === `[${unit}]`);
            for (let i = at + 1; i < ini.length && !ini[i].startsWith('['); i++) {
                if (ini[i].startsWith(`${key}=`)) return ini[i].slice(key.length + 1).split(';')[0].split(',').map((s) => s.trim()).filter(Boolean);
            }
            return null;
        };
        for (const [side, { force, guard }] of Object.entries(SIDE_FORCES)) {
            for (const [unit] of [...force, ...guard]) {
                const required = keyOf(unit, 'RequiredHouses');
                if (required) expect(required, `${unit} RequiredHouses`).toContain(SIDE_COUNTRY[side]);
                expect(keyOf(unit, 'ForbiddenHouses') ?? [], `${unit} ForbiddenHouses`).not.toContain(SIDE_COUNTRY[side]);
            }
        }
    });
});

describe('sideForces', () => {
    test('maps the engine SideType numbers (GDI 0, Nod 1, Yuri 4)', () => {
        expect(sideForces(0).key).toBe('allied');
        expect(sideForces(1).key).toBe('soviet');
        expect(sideForces(4).force).toEqual(SIDE_FORCES.yuri.force);
        expect(() => sideForces(2)).toThrow(/SideType 2/);
    });
});

describe('rows and summary', () => {
    const cell = MATRIX_CELLS[0];
    test('a cell with no failure is PASS', () => {
        const row = cellRow(cell, 1, 12, { result: { endTick: 8000, forceLeft: 9 } });
        expect(row).toMatchObject({ n: 1, verdict: 'PASS', firstFailure: null, failed: 0, endTick: 8000, forceLeft: 9 });
        expect(cellLabel(cell, 1, 12)).toBe('match-matrix 1/12: Americans vs Americans (win)');
    });
    test('the first recorded failure names the cell failure', () => {
        const row = cellRow(cell, 2, 12, { failures: [{ label: 'no end within budget: x', detail: '{}' }, { label: 'later', detail: '' }] });
        expect(row.verdict).toBe('FAIL');
        expect(row.firstFailure).toBe('no end within budget: x ({})');
        expect(row.failed).toBe(2);
    });
    test('a recorded failure outranks a later exception; the error stays in its own field', () => {
        const row = cellRow(cell, 4, 12, { failures: [{ label: 'no end within budget: x', detail: '' }], error: new Error('null deref') });
        expect(row.firstFailure).toBe('no end within budget: x');
        expect(row.error).toBe('error: null deref');
        expect(row.failed).toBe(2);
    });
    test('an exception is a FAIL with its first line', () => {
        const row = cellRow(cell, 3, 12, { error: new Error('boom\nstack') });
        expect(row).toMatchObject({ verdict: 'FAIL', firstFailure: 'error: boom', failed: 1 });
    });
    test('summary counts passed and failed', () => {
        const rows = [cellRow(cell, 1, 12), cellRow(cell, 2, 12, { error: new Error('x') })];
        expect(summary(rows)).toEqual({ cells: 2, passed: 1, failed: 1 });
    });
});
