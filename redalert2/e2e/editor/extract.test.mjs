// The data half of the scenario editor, checked against the real scenarios
// rather than fixtures: the parse has to survive every shape the tree already
// contains, and the two Magnetron scenarios pin the numbers the editor moves.
//
// AC ids are the ones in the editor task doc; each test names the one it
// discharges.
import { test, expect } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { extractAll, extractScenario, extractText, appRoot } from './extract.mjs';
import { loadRules } from './rules.mjs';
import { buildPrompt } from './prompt.mjs';

const scenariosDir = path.join(appRoot, 'e2e', 'scenarios');
const rules = loadRules({});

const spawnsOf = (model) => model.steps.filter((step) => step.kind === 'spawn');
const membersOf = (model, key) =>
    spawnsOf(model).filter((step) => step.key === key).flatMap((step) => step.members);
const one = (model, key) => {
    const found = membersOf(model, key);
    expect(found.length).toBe(1);
    return found[0];
};

test('AC-1: every scenario extracts without throwing and yields at least one spawn or code step', () => {
    const models = extractAll(scenariosDir, { rules });
    expect(models.length).toBeGreaterThan(0);
    console.log(`\n  scenario inventory (${models.length} files, rules ${rules.available ? 'loaded' : 'absent'})`);
    for (const model of models) {
        const spawns = model.steps.filter((step) => step.kind === 'spawn').length;
        const code = model.steps.filter((step) => step.kind === 'code').length;
        console.log(`  ${model.name.padEnd(34)} steps ${String(model.steps.length).padStart(3)}`
            + `  spawns ${String(spawns).padStart(2)}  code ${String(code).padStart(2)}`
            + `  warnings ${model.warnings.length}`);
        expect(spawns + code).toBeGreaterThan(0);
    }
    // Sorted by name, as extractAll promises.
    expect(models.map((model) => model.name)).toEqual([...models.map((model) => model.name)].sort());
});

test('AC-2: magnetron-lifted-takes-fire yields the cast and the order of the two attacks', () => {
    const model = extractScenario(path.join(scenariosDir, 'magnetron-lifted-takes-fire.mjs'), { rules });
    expect(model.file).toBe('e2e/scenarios/magnetron-lifted-takes-fire.mjs');
    expect(model.anchor).toEqual({ kind: 'mcv' });

    const lifter = one(model, 'lifter');
    expect(lifter.rules).toBe('TELE');
    expect(lifter.type).toBe('Vehicle');
    expect(lifter.house).toBe('local');
    expect(lifter.offset).toEqual({ dx: 0, dy: 6 });

    const victim = one(model, 'victim');
    expect(victim.rules).toBe('HTNK');
    expect(victim.offset).toEqual({ dx: 9, dy: 6 });

    const gattling = membersOf(model, 'gattling');
    expect(gattling.map((member) => member.rules)).toEqual(['YTNK', 'YTNK', 'YTNK']);
    expect(gattling.map((member) => member.index)).toEqual([0, 1, 2]);
    expect(gattling.map((member) => member.offset)).toEqual([
        { dx: 7, dy: 8 }, { dx: 8, dy: 8 }, { dx: 9, dy: 8 },
    ]);

    // The order the editor replays: spawns, the select, then the two attacks.
    const attacks = model.steps.filter((step) => step.kind === 'attack');
    expect(attacks.map((step) => [step.from, step.to]))
        .toEqual([['lifter', 'victim'], ['gattling', 'victim']]);

    const select = model.steps.find((step) => step.kind === 'select');
    expect(select.keys).toEqual(['victim']);
    const lastSpawn = spawnsOf(model).at(-1);
    expect(select.id).toBeGreaterThan(lastSpawn.id);
    expect(select.id).toBeLessThan(attacks[0].id);
});

test('AC-3: magnetron-drop-on-building points its spans into the LIFTER const', () => {
    const file = path.join(scenariosDir, 'magnetron-drop-on-building.mjs');
    const text = fs.readFileSync(file, 'utf8');
    const model = extractScenario(file, { rules });

    const lifter = one(model, 'lifter');
    expect(lifter.offset).toEqual({ dx: 0, dy: 6 });
    // The literals live in `const LIFTER = [0, 6]`, not in the spawnCast tuple.
    expect(text.slice(...lifter.spans.dx)).toBe('0');
    expect(text.slice(...lifter.spans.dy)).toBe('6');
    const constLine = text.indexOf('const LIFTER = [0, 6];');
    expect(constLine).toBeGreaterThan(0);
    expect(lifter.spans.dx[0]).toBeGreaterThan(constLine);
    expect(lifter.spans.dy[1]).toBeLessThan(constLine + 'const LIFTER = [0, 6];'.length);

    const victim = one(model, 'victim');
    expect(victim.offset).toEqual({ dx: 9, dy: 6 });
    expect(victim.house).toBe('enemy');

    const spawnStep = spawnsOf(model).find((step) => step.key === 'victim');
    expect(spawnStep.freeze).toEqual(['victim']);
});

test('AC-4: magnetron-drop-on-building resolves the plant relative to the lifter', () => {
    const model = extractScenario(path.join(scenariosDir, 'magnetron-drop-on-building.mjs'), { rules });
    const plant = one(model, 'plant');
    expect(plant.rules).toBe('GAPOWR');
    expect(plant.type).toBe('Building');
    expect(plant.house).toBe('enemy');
    // lifter +(0,6) plus PLANT_FROM_LIFTER (6,0).
    expect(plant.offset).toEqual({ dx: 6, dy: 6 });

    // addToCast renamed the spawnOnTile member rather than adding a second one.
    expect(spawnsOf(model).filter((step) => step.key === 'plant').length).toBe(1);
    expect(spawnsOf(model).some((step) => step.via === 'addToCast')).toBe(false);

    if (!rules.available) {
        console.log('  rules cache absent: skipping the display-name and foundation assertions');
        return;
    }
    expect(plant.name).toBe('Allied Power Plant');
    expect(plant.foundation).toEqual({ w: 2, h: 2 });
});

test('AC-6: mastermind-overload-visual reports its in-page spawns as commented code steps', () => {
    const model = extractScenario(path.join(scenariosDir, 'mastermind-overload-visual.mjs'), { rules });
    const inPage = model.steps.filter((step) => step.kind === 'code' && step.spawnsInPage);
    expect(inPage.length).toBeGreaterThan(0);
    const commented = inPage.filter((step) => step.comment && step.comment.length > 0);
    expect(commented.length).toBeGreaterThan(0);
    for (const step of commented) {
        expect(step.excerpt.length).toBeGreaterThan(0);
        expect(step.lines).toBeGreaterThan(1);
    }
});

test('a shared const spread into two tuples marks both members', () => {
    const source = `import { ObjectType, spawnCast } from '../lib/game.mjs';
const ROW = [3, 4];
export async function run({ page }) {
    await spawnCast(page, {
        a: ['TELE', ObjectType.Vehicle, ...ROW],
        b: ['HTNK', ObjectType.Vehicle, ...ROW],
    });
}
`;
    const model = extractText(source, { name: 'shared', rules: null });
    const a = one(model, 'a');
    const b = one(model, 'b');
    expect(a.offset).toEqual({ dx: 3, dy: 4 });
    expect(a.spans.dx).toEqual(b.spans.dx);
    expect(a.spans.sharedWith).toEqual(['b']);
    expect(b.spans.sharedWith).toEqual(['a']);
});

test('a negative literal keeps its sign inside the span, and an unresolved tuple never throws', () => {
    const source = `import { ObjectType, spawnCast, spawnOnTile } from '../lib/game.mjs';
const cell = (dx, dy) => [dx, dy];
export async function run({ page }) {
    // tune is decided in the page, so the helper's argument is not a literal
    // the editor can own -- unlike cell(-6, -1), which folds to its own frame.
    await spawnCast(page, {
        back: ['E1', ObjectType.Infantry, -6, -1],
        made: ['E1', ObjectType.Infantry, ...cell(-6, tune)],
    }, { anchor: { rx: 40, ry: 50 } });
    await spawnOnTile(page, 'NAWALL', ObjectType.Building, somewhere);
}
`;
    const model = extractText(source, { name: 'signs', rules: null });
    const back = one(model, 'back');
    expect(back.offset).toEqual({ dx: -6, dy: -1 });
    expect(source.slice(...back.spans.dx)).toBe('-6');
    expect(source.slice(...back.spans.dy)).toBe('-1');

    const made = one(model, 'made');
    expect(made.offset).toBeNull();
    expect(made.spans).toBeNull();
    expect(made.tileText).toContain('cell(-6, tune)');
    expect(model.warnings.length).toBeGreaterThan(0);

    expect(model.anchor).toEqual({ kind: 'tile', rx: 40, ry: 50, text: '{ rx: 40, ry: 50 }' });

    const wall = one(model, 'spawn2');
    expect(wall.offset).toBeNull();
    expect(wall.tile).toBeNull();
    expect(wall.tileText).toBe('somewhere');
});

test('a top-level helper is inlined at its call site with the helper as the context', () => {
    const model = extractScenario(path.join(scenariosDir, 'magnetron-drop-on-building.mjs'), { rules });
    const inlined = model.steps.filter((step) => step.context === 'waitForTouchdown()');
    expect(inlined.length).toBeGreaterThan(0);
    expect(inlined.every((step) => step.kind === 'code')).toBe(true);
});

test('a step inside a loop carries the head of the innermost block as its context', () => {
    const model = extractScenario(path.join(scenariosDir, 'magnetron-lifted-takes-fire.mjs'), { rules });
    const looped = model.steps.filter((step) => step.context?.startsWith('for ('));
    expect(looped.length).toBeGreaterThan(0);
    for (const step of looped) expect(step.context.length).toBeLessThanOrEqual(60);
});

test('an expect step collects every AC id in its message', () => {
    const model = extractScenario(path.join(scenariosDir, 'magnetron-drop-on-building.mjs'), { rules });
    const expects = model.steps.filter((step) => step.kind === 'expect');
    expect(expects.length).toBeGreaterThan(0);
    expect(expects.some((step) => step.ac.includes('AC-1'))).toBe(true);
    expect(expects.some((step) => step.ac.includes('AC-2'))).toBe(true);
    expect(expects.some((step) => step.ac.includes('AC-5'))).toBe(true);
    expect(expects.every((step) => step.ac.every((id) => /^AC-\d+$/.test(id)))).toBe(true);
});

test('the model carries the file header and the exported description', () => {
    const model = extractScenario(path.join(scenariosDir, 'magnetron-lifted-takes-fire.mjs'), { rules });
    expect(model.description).toContain('Gattling Tank');
    expect(model.header.startsWith('The Magnetron + Gattling combo')).toBe(true);
    // A blank comment line survives as a blank line.
    expect(model.header).toContain('\n\n');
    expect(model.header).not.toContain('//');
});

test('section and caption keep their text, whichever argument holds it', () => {
    const model = extractScenario(path.join(scenariosDir, 'magnetron-drop-on-building.mjs'), { rules });
    const sections = model.steps.filter((step) => step.kind === 'section');
    // section(text) takes one argument, caption(page, text) takes two.
    expect(sections[0].text).toBe('the speed the harness set');
    expect(sections.every((step) => step.text.length > 0)).toBe(true);
    const captions = model.steps.filter((step) => step.kind === 'caption');
    expect(captions[0].text).toContain('Pulling the enemy Apocalypse');
    // A template literal keeps its interpolation raw rather than guessing.
    expect(captions.at(-1).text).toContain('${');
});

test('a missing rules directory is reported, not thrown, and the model says so', () => {
    const absent = loadRules({ dir: path.join(appRoot, 'e2e', 'editor', 'no-such-rules-dir') });
    expect(absent.available).toBe(false);
    expect(absent.name('GAPOWR')).toBe('GAPOWR');
    expect(absent.foundation('GAPOWR')).toEqual({ w: 1, h: 1 });

    const model = extractScenario(path.join(scenariosDir, 'magnetron-drop-on-building.mjs'), { rules: absent });
    expect(model.rules.available).toBe(false);
    const plant = one(model, 'plant');
    expect(plant.name).toBe('GAPOWR');
    expect(plant.foundation).toEqual({ w: 1, h: 1 });
    // The geometry does not depend on the rules being there.
    expect(plant.offset).toEqual({ dx: 6, dy: 6 });
});

test('prompt: an applied edit and a note read as one bullet each', () => {
    const model = {
        name: 'magnetron-lifted-takes-fire',
        file: 'e2e/scenarios/magnetron-lifted-takes-fire.mjs',
        steps: [{ id: 4, kind: 'attack', line: { from: 40, to: 40 } }],
        cast: {
            victim: {
                key: 'victim', index: null, rules: 'HTNK', name: 'Apocalypse Tank',
                type: 'Vehicle', house: 'enemy',
            },
        },
    };
    const prompt = buildPrompt(model, {
        edits: [{ key: 'victim', index: null, from: { dx: 9, dy: 6 }, to: { dx: 11, dy: 4 }, applied: true }],
        notes: [{ stepId: 4, text: 'the second attack should start later' }],
    });
    expect(prompt.split('\n')[0]).toContain('e2e/scenarios/magnetron-lifted-takes-fire.mjs');
    expect(prompt).toContain('- move `victim` (HTNK, Apocalypse Tank, enemy) from anchor +(9,6) to +(11,4)'
        + ' — already applied to the file');
    expect(prompt).toContain('- note on step 4 (attack, lines 40-40): the second attack should start later');

    const notApplied = buildPrompt(model, {
        edits: [{ key: 'victim', index: null, from: { dx: 9, dy: 6 }, to: { dx: 11, dy: 4 }, applied: false }],
        notes: [],
    });
    expect(notApplied).toContain('— not applied, edit the file');

    expect(buildPrompt(model, { edits: [], notes: [] })).toBe('');
});

// ---------------------------------------------------------- helper-frame casts
//
// Three scenarios build their tuples through a local `cell(dx, dy)` arrow whose
// body adds a run-time constant (`LEAN`, decided by which map corner the start
// location landed in). The numbers in the file are the helper's own frame, and
// that is what the editor moves.

test('AC-7: a cast built through a cell() helper folds to the numbers in the file', () => {
    const file = path.join(scenariosDir, 'battle-fortress-erase-credit.mjs');
    const text = fs.readFileSync(file, 'utf8');
    const model = extractScenario(file, { rules });
    expect(model.warnings.filter((w) => /does not fold/.test(w))).toEqual([]);

    const fortress = one(model, 'fortress');
    expect(fortress.rules).toBe('BFRT');
    expect(fortress.type).toBe('Vehicle');
    expect(fortress.offset).toEqual({ dx: -5, dy: 0 });
    expect(fortress.frame).toContain('LEAN');
    expect(fortress.frame).toBe('cell = (dx, dy) => [dx + LEAN, dy - LEAN]');
    expect(fortress.spans.literal).toEqual({ dx: -5, dy: 0 });
    // The spans are the ARGUMENTS of the call, sign included.
    expect(text.slice(...fortress.spans.dx)).toBe('-5');
    expect(text.slice(...fortress.spans.dy)).toBe('0');

    // A tuple with the house after the spread still reads its house.
    const ridden = one(model, 'ridden1');
    expect(ridden.offset).toEqual({ dx: -11, dy: 0 });
    expect(ridden.house).toBe('enemy');
});

test('AC-7: yuri-power-garrison folds its array-valued gis rows through the helper', () => {
    const model = extractScenario(path.join(scenariosDir, 'yuri-power-garrison.mjs'), { rules });
    expect(model.warnings.filter((w) => /does not fold/.test(w))).toEqual([]);

    const gis = membersOf(model, 'gis');
    expect(gis.length).toBeGreaterThanOrEqual(3);
    const offsets = gis.map((member) => member.offset);
    expect(offsets).toContainEqual({ dx: -6, dy: -1 });
    expect(offsets).toContainEqual({ dx: -6, dy: 0 });
    expect(offsets).toContainEqual({ dx: -6, dy: 1 });
    for (const member of gis) {
        expect(member.frame).toContain('LEAN');
        expect(member.spans.literal).toEqual(member.offset);
    }
});

test('AC-7: a helper called with run-time tiles stays unresolved and keeps the warning', () => {
    const model = extractScenario(path.join(scenariosDir, 'battle-fortress-passenger-range.mjs'), { rules });
    expect(model.warnings.some((w) => /does not fold/.test(w))).toBe(true);
    const fort = one(model, 'emptyFort');
    expect(fort.offset).toBeNull();
    expect(fort.spans).toBeNull();
    expect(fort.frame).toBeNull();
    expect(fort.rules).toBe('BFRT');
});

test('AC-7: a helper that is not slope-1 in its parameter is not folded', () => {
    const source = `import { ObjectType, spawnCast } from '../lib/game.mjs';
export async function run({ page }) {
    const scaled = (dx, dy) => [2 * dx, dy];
    const swapped = (dx, dy) => [dy + K, dx];
    const twice = (dx, dy) => [dx + dx, dy];
    const plain = (dx, dy) => [dx + K, dy - K];
    await spawnCast(page, {
        a: ['E1', ObjectType.Infantry, ...scaled(1, 2)],
        b: ['E1', ObjectType.Infantry, ...swapped(1, 2)],
        c: ['E1', ObjectType.Infantry, ...twice(1, 2)],
        d: ['E1', ObjectType.Infantry, ...plain(1, 2)],
    });
}
`;
    const model = extractText(source, { name: 'slopes', rules: null });
    for (const key of ['a', 'b', 'c']) {
        expect(one(model, key).offset).toBeNull();
        expect(one(model, key).frame).toBeNull();
    }
    expect(model.warnings.filter((w) => /does not fold/.test(w))).toHaveLength(3);
    const d = one(model, 'd');
    expect(d.offset).toEqual({ dx: 1, dy: 2 });
    expect(d.frame).toBe('plain = (dx, dy) => [dx + K, dy - K]');
});

test('AC-7: a plain tuple carries frame null and the literal it was read from', () => {
    const model = extractScenario(path.join(scenariosDir, 'magnetron-lifted-takes-fire.mjs'), { rules });
    const victim = one(model, 'victim');
    expect(victim.frame).toBeNull();
    expect(victim.spans.literal).toEqual({ dx: 9, dy: 6 });

    // The plant's spans point at the delta from the lifter, not at its offset.
    const drop = extractScenario(path.join(scenariosDir, 'magnetron-drop-on-building.mjs'), { rules });
    const plant = one(drop, 'plant');
    expect(plant.offset).toEqual({ dx: 6, dy: 6 });
    expect(plant.spans.literal).toEqual({ dx: 6, dy: 0 });
});
