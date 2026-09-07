// AC-5: an edit lands in the literal it came from and touches nothing else.
//
// The scenarios are hand-written, commented, reviewed source. An editor that
// rewrites one by reprinting an AST would silently reformat the file and lose
// the comments the retail research lives in, so the only supported write is a
// span splice -- and this file is what proves the splice stays inside its span.
import { test, expect } from 'bun:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { applyEdits, applyToFile } from './apply.mjs';
import { extractScenario, appRoot } from './extract.mjs';
import { loadRules } from './rules.mjs';

const scenariosDir = path.join(appRoot, 'e2e', 'scenarios');
const rules = loadRules({});

const member = (model, key) =>
    model.steps.filter((step) => step.kind === 'spawn' && step.key === key)
        .flatMap((step) => step.members)[0];

const tempCopy = (name) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ra2-editor-'));
    const file = path.join(dir, name);
    fs.copyFileSync(path.join(scenariosDir, name), file);
    return file;
};

test('AC-5: applyEdits splices the spans and leaves every other byte alone', () => {
    const text = 'const A = [0, 6];';
    const edited = applyEdits(text, [
        { span: [11, 12], value: 11 },
        { span: [14, 15], value: 4 },
    ]);
    expect(edited).toBe('const A = [11, 4];');
});

test('AC-5: applyEdits refuses overlapping spans', () => {
    expect(() => applyEdits('const A = [10, 6];', [
        { span: [11, 13], value: 1 },
        { span: [12, 14], value: 2 },
    ])).toThrow(/overlap/i);
});

test('AC-5: moving victim to +(11,4) changes only the two spans, and re-extracts', () => {
    const file = tempCopy('magnetron-lifted-takes-fire.mjs');
    const original = fs.readFileSync(file, 'utf8');
    const before = extractScenario(file, { rules });
    const victim = member(before, 'victim');
    expect(victim.offset).toEqual({ dx: 9, dy: 6 });

    const model = applyToFile(file, [
        { span: victim.spans.dx, value: 11 },
        { span: victim.spans.dy, value: 4 },
    ], { rules });

    const after = fs.readFileSync(file, 'utf8');
    // Everything before the first span and after the second is byte-identical.
    const [dxStart, dxEnd] = victim.spans.dx;
    const [dyStart, dyEnd] = victim.spans.dy;
    expect(after.slice(0, dxStart)).toBe(original.slice(0, dxStart));
    expect(after.slice(dxStart, dxStart + 2)).toBe('11');
    const middleFrom = dxStart + 2;
    const middleTo = middleFrom + (dyStart - dxEnd);
    expect(after.slice(middleFrom, middleTo)).toBe(original.slice(dxEnd, dyStart));
    expect(after.slice(middleTo, middleTo + 1)).toBe('4');
    expect(after.slice(middleTo + 1)).toBe(original.slice(dyEnd));

    expect(member(model, 'victim').offset).toEqual({ dx: 11, dy: 4 });
    expect(member(extractScenario(file, { rules }), 'victim').offset).toEqual({ dx: 11, dy: 4 });
    // Nothing else moved.
    expect(member(model, 'lifter').offset).toEqual({ dx: 0, dy: 6 });

    fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('AC-5: applyToFile refuses overlapping spans without writing', () => {
    const file = tempCopy('magnetron-lifted-takes-fire.mjs');
    const original = fs.readFileSync(file, 'utf8');
    const victim = member(extractScenario(file, { rules }), 'victim');
    expect(() => applyToFile(file, [
        { span: victim.spans.dx, value: 11 },
        { span: [victim.spans.dx[0], victim.spans.dx[1] + 1], value: 4 },
    ], { rules })).toThrow(/overlap/i);
    expect(fs.readFileSync(file, 'utf8')).toBe(original);
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('AC-5: a span that does not hold the value afterwards is a refusal, not a write', () => {
    const file = tempCopy('magnetron-lifted-takes-fire.mjs');
    const original = fs.readFileSync(file, 'utf8');
    // A span over `, ` rather than over a literal: the splice would produce
    // `[9-4 6]`, which must not reach the disk.
    const comma = original.indexOf("'HTNK', ObjectType.Vehicle, 9, 6") + "'HTNK', ObjectType.Vehicle".length;
    expect(() => applyToFile(file, [{ span: [comma, comma + 2], value: 4 }], { rules }))
        .toThrow(/verif/i);
    expect(fs.readFileSync(file, 'utf8')).toBe(original);
    fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('AC-5: CRLF line endings survive an edit', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ra2-editor-crlf-'));
    const file = path.join(dir, 'crlf.mjs');
    const source = [
        "import { ObjectType, spawnCast } from '../lib/game.mjs';",
        'export async function run({ page }) {',
        "    await spawnCast(page, { a: ['TELE', ObjectType.Vehicle, 1, 2] });",
        '}',
        '',
    ].join('\r\n');
    fs.writeFileSync(file, source);
    const a = member(extractScenario(file, { rules: null }), 'a');
    applyToFile(file, [{ span: a.spans.dx, value: 5 }], { rules: null });
    const after = fs.readFileSync(file, 'utf8');
    expect(after.split('\r\n').length).toBe(source.split('\r\n').length);
    expect(after).not.toContain('\n\n');
    expect(after).toContain('ObjectType.Vehicle, 5, 2');
    fs.rmSync(dir, { recursive: true, force: true });
});

test('AC-8: moving a helper-frame member rewrites the call argument and nothing else', () => {
    const file = tempCopy('battle-fortress-erase-credit.mjs');
    const original = fs.readFileSync(file, 'utf8');
    const before = extractScenario(file, { rules });
    const fortress = member(before, 'fortress');
    expect(fortress.offset).toEqual({ dx: -5, dy: 0 });
    // The span covers the sign, so the write is `-5` -> `-6`, not `5` -> `6`.
    expect(original.slice(...fortress.spans.dx)).toBe('-5');

    const model = applyToFile(file, [{ span: fortress.spans.dx, value: -6 }], { rules });

    const after = fs.readFileSync(file, 'utf8');
    const [start, end] = fortress.spans.dx;
    expect(after.slice(0, start)).toBe(original.slice(0, start));
    expect(after.slice(start, start + 2)).toBe('-6');
    expect(after.slice(start + 2)).toBe(original.slice(end));

    expect(member(model, 'fortress').offset).toEqual({ dx: -6, dy: 0 });
    const reread = extractScenario(file, { rules });
    expect(member(reread, 'fortress').offset).toEqual({ dx: -6, dy: 0 });
    expect(member(reread, 'fortress').spans.literal).toEqual({ dx: -6, dy: 0 });
    // Its neighbour, spread from its own call, did not move.
    expect(member(reread, 'legionnaire').offset).toEqual({ dx: -4, dy: 0 });

    fs.rmSync(path.dirname(file), { recursive: true, force: true });
});
