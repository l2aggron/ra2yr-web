// Unit tests for the editor's pure render layer. No DOM, no server: the
// fixtures below are hand-written Models shaped exactly like extract.mjs
// promises, so the UI can be built and checked before the data half lands.
import { test, expect } from 'bun:test';
import { sceneAt, renderMap, describeStep, spanEdits, project, unproject } from './ui/render.mjs';

const member = (key, rules, name, dx, dy, extra = {}) => ({
    key,
    index: extra.index ?? null,
    rules,
    type: extra.type ?? 'Vehicle',
    house: extra.house ?? 'local',
    name,
    foundation: extra.foundation ?? { w: 1, h: 1 },
    offset: dx === null ? null : { dx, dy },
    tile: null,
    tileText: extra.tileText ?? null,
    ring: extra.ring ?? null,
    spans: extra.spans ?? { dx: [0, 1], dy: [2, 3], sharedWith: [] },
});

// magnetron-lifted-takes-fire, as extract.mjs would report it.
function liftedTakesFire() {
    const lifter = member('lifter', 'TELE', 'Magnetron', 0, 6);
    const victim = member('victim', 'HTNK', 'Apocalypse Tank', 9, 6);
    const gattling = [
        member('gattling', 'YTNK', 'Gattling Tank', 7, 8, { index: 0 }),
        member('gattling', 'YTNK', 'Gattling Tank', 8, 8, { index: 1 }),
        member('gattling', 'YTNK', 'Gattling Tank', 9, 8, { index: 2 }),
    ];
    const steps = [
        { id: 's0', kind: 'mark', line: { from: 24, to: 24 }, context: null, note: '', caption: null },
        { id: 's1', kind: 'spawn', line: { from: 25, to: 26 }, context: null, note: '', key: 'lifter', members: [lifter], via: 'spawnCast', freeze: [], merge: false, anchor: null },
        { id: 's2', kind: 'spawn', line: { from: 27, to: 28 }, context: null, note: '', key: 'victim', members: [victim], via: 'spawnCast', freeze: [], merge: true, anchor: null },
        { id: 's3', kind: 'spawn', line: { from: 29, to: 34 }, context: 'The Gattling Tank AGGattling projectile carries AA=yes.', note: '', key: 'gattling', members: gattling, via: 'spawnCast', freeze: [], merge: true, anchor: null },
        { id: 's4', kind: 'select', line: { from: 38, to: 38 }, context: null, note: '', keys: ['victim'] },
        { id: 's5', kind: 'attack', line: { from: 40, to: 40 }, context: null, note: '', from: 'lifter', to: 'victim' },
        { id: 's6', kind: 'section', line: { from: 50, to: 50 }, context: null, note: '', text: 'the victim while lifted' },
        { id: 's7', kind: 'expect', line: { from: 51, to: 51 }, context: null, note: '', text: 'the tank is hanging in the beam', ac: [] },
        { id: 's8', kind: 'expect', line: { from: 52, to: 52 }, context: null, note: '', text: 'and it is still in its cell while airborne', ac: [] },
        { id: 's9', kind: 'expect', line: { from: 53, to: 53 }, context: null, note: '', text: 'but out of the ground layer', ac: [] },
        { id: 's10', kind: 'attack', line: { from: 55, to: 55 }, context: null, note: '', from: 'gattling', to: 'victim' },
        { id: 's11', kind: 'section', line: { from: 64, to: 64 }, context: null, note: '', text: 'the AA fire lands' },
        { id: 's12', kind: 'expect', line: { from: 65, to: 66 }, context: null, note: '', text: 'the tank stays up long enough to be shot at', ac: ['AC-1'] },
        { id: 's13', kind: 'expect', line: { from: 69, to: 70 }, context: null, note: '', text: 'a lifted vehicle takes damage from an AA weapon', ac: [] },
        { id: 's14', kind: 'expect', line: { from: 71, to: 72 }, context: null, note: '', text: 'the damage lands while it is still airborne', ac: [] },
        { id: 's15', kind: 'expect', line: { from: 73, to: 74 }, context: null, note: '', text: 'it stays in its cell for the whole pull', ac: [] },
    ];
    return {
        name: 'magnetron-lifted-takes-fire',
        file: 'e2e/scenarios/magnetron-lifted-takes-fire.mjs',
        description: 'A tank hanging in the magnetic beam stays in its cell and takes damage from a Gattling Tank',
        map: null,
        boot: 'skirmish',
        frame: true,
        header: 'The Magnetron + Gattling combo.',
        anchor: { kind: 'mcv' },
        rules: { available: true, dir: 'gameres-export' },
        steps,
        cast: { lifter, victim, gattling: gattling[0] },
        warnings: [],
    };
}

// A second, smaller Model: a 2x2 building on an offset and a ring-spawned member.
function buildingAndRing() {
    const plant = member('plant', 'GAPOWR', 'Allied Power Plant', 6, 6, {
        type: 'Building', house: 'enemy', foundation: { w: 2, h: 2 },
    });
    const roamer = member('roamer', 'TELE', 'Magnetron', null, null, {
        ring: { min: 5, max: 9, gap: 2 }, spans: null, tileText: 'ringTile(anchor, 5, 9)',
    });
    const steps = [
        { id: 'b0', kind: 'spawn', line: { from: 10, to: 12 }, context: null, note: '', key: 'plant', members: [plant], via: 'spawnOnTile', freeze: [], merge: false, anchor: null },
        { id: 'b1', kind: 'spawn', line: { from: 13, to: 15 }, context: null, note: '', key: 'roamer', members: [roamer], via: 'spawnCast', freeze: ['roamer'], merge: true, anchor: null },
        { id: 'b2', kind: 'code', line: { from: 16, to: 27 }, context: null, note: '', comment: 'The controller sits 5-9 tiles from the anchor…', excerpt: 'const t = ringTile(anchor, 5, 9);', lines: 12, spawnsInPage: true },
        { id: 'b3', kind: 'stop', line: { from: 28, to: 28 }, context: null, note: '', keys: ['gattling'] },
        { id: 'b4', kind: 'caption', line: { from: 29, to: 29 }, context: null, note: '', text: 'the drop lands' },
    ];
    return {
        name: 'magnetron-drop-on-building', file: 'e2e/scenarios/magnetron-drop-on-building.mjs',
        description: 'A drop onto a building', map: null, boot: 'skirmish', frame: true,
        header: '', anchor: { kind: 'mcv' }, rules: { available: true, dir: 'gameres-export' },
        steps, cast: { plant, roamer }, warnings: ['no rules dir: foundations are guesses'],
    };
}

const countOf = (svg, needle) => svg.split(needle).length - 1;

test('sceneAt: no members before the first spawn, all five after the last step', () => {
    const model = liftedTakesFire();
    expect(sceneAt(model, 's0').members).toHaveLength(0);
    const end = sceneAt(model, 's15');
    expect(end.members).toHaveLength(5);
    expect(end.members.map((m) => m.key)).toEqual(['lifter', 'victim', 'gattling', 'gattling', 'gattling']);
});

test('sceneAt: the selected step is the action and its keys are the focus', () => {
    const model = liftedTakesFire();
    const scene = sceneAt(model, 's5');
    expect(scene.action.id).toBe('s5');
    expect(scene.focus.slice().sort()).toEqual(['lifter', 'victim']);
    expect(scene.members).toHaveLength(5);
});

test('renderMap: one arrow at the lifter->victim attack, three at the gattling volley', () => {
    const model = liftedTakesFire();
    const one = renderMap(sceneAt(model, 's5'), { projection: 'iso', cell: 60 });
    expect(countOf(one, 'data-from=')).toBe(1);
    expect(one).toContain('data-from="lifter"');
    expect(one).toContain('data-to="victim"');
    const three = renderMap(sceneAt(model, 's10'), { projection: 'iso', cell: 60 });
    expect(countOf(three, 'data-from="gattling"')).toBe(3);
    expect(countOf(three, 'data-to="victim"')).toBe(3);
});

test('renderMap: a 2x2 building is a rect two cells wide, a ring member a dashed circle', () => {
    const model = buildingAndRing();
    const svg = renderMap(sceneAt(model, 'b1'), { projection: 'grid', cell: 60 });
    expect(svg).toContain('data-w="2"');
    expect(svg).toMatch(/<rect[^>]*class="glyph building[^"]*"[^>]*width="120"/);
    expect(svg).toMatch(/<circle[^>]*class="glyph ring"[^>]*stroke-dasharray/);
    expect(svg).toContain('roamer');
});

test('describeStep: the exact lines the step list shows', () => {
    const model = liftedTakesFire();
    const line = (id) => describeStep(model.steps.find((s) => s.id === id), model);
    expect(line('s1')).toBe('spawn `lifter` — Magnetron (TELE), local, at anchor +(0,6)');
    expect(line('s5')).toBe('`lifter` attacks `victim`');
    expect(line('s11')).toBe('section: the AA fire lands');
    expect(line('s12')).toBe('expect AC-1: the tank stays up long enough to be shot at');

    const other = buildingAndRing();
    const bline = (id) => describeStep(other.steps.find((s) => s.id === id), other);
    expect(bline('b2')).toBe('code (12 lines, spawns in-page): The controller sits 5-9 tiles from the anchor…');
    expect(bline('b3')).toBe('stop `gattling`');
    expect(bline('b4')).toBe('caption: the drop lands');
});

test('project: the iso projection puts +rx down-right and +ry down-left', () => {
    const o = project(0, 0, { projection: 'iso', cell: 60 });
    const rx = project(1, 0, { projection: 'iso', cell: 60 });
    const ry = project(0, 1, { projection: 'iso', cell: 60 });
    expect([rx.x - o.x, rx.y - o.y]).toEqual([30, 15]);
    expect([ry.x - o.x, ry.y - o.y]).toEqual([-30, 15]);
});

test('unproject: inverts the projection back to the cell under a point', () => {
    for (const projection of ['iso', 'grid']) {
        for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [9, 6], [-3, 4]]) {
            const p = project(dx, dy, { projection, cell: 60 });
            expect(unproject(p.x, p.y, { projection, cell: 60 })).toEqual({ dx, dy });
        }
    }
});

// A member whose tuple was built through a `cell(dx, dy)` helper: the offsets
// are the helper's own frame, and a run-time term is added on top of them.
function helperFramed() {
    const fortress = member('fortress', 'BFRT', 'Battle Fortress', -5, 0, {
        spans: { dx: [10, 12], dy: [14, 15], sharedWith: [], literal: { dx: -5, dy: 0 } },
    });
    fortress.frame = 'cell = (dx, dy) => [dx + LEAN, dy - LEAN]';
    const plain = member('plink', 'HTNK', 'Apocalypse Tank', 2, 3);
    plain.frame = null;
    plain.spans.literal = { dx: 2, dy: 3 };
    const steps = [
        { id: 'f0', kind: 'spawn', line: { from: 10, to: 10 }, context: null, note: '', key: 'fortress', members: [fortress], via: 'spawnCast', freeze: [], merge: false, anchor: null },
        { id: 'f1', kind: 'spawn', line: { from: 11, to: 11 }, context: null, note: '', key: 'plink', members: [plain], via: 'spawnCast', freeze: [], merge: true, anchor: null },
    ];
    return {
        name: 'battle-fortress-erase-credit', file: 'e2e/scenarios/battle-fortress-erase-credit.mjs',
        description: 'A ridden Battle Fortress', map: null, boot: 'skirmish', frame: true,
        header: '', anchor: { kind: 'mcv' }, rules: { available: true, dir: 'gameres-export' },
        steps, cast: { fortress, plink: plain }, warnings: [],
    };
}

test('a helper-frame member is labelled with a ~ and described in the helper call', () => {
    const model = helperFramed();
    const line = (id) => describeStep(model.steps.find((s) => s.id === id), model);
    expect(line('f0')).toBe('spawn `fortress` — Battle Fortress (BFRT), local, '
        + 'at cell(-5, 0) — +LEAN at run time');
    // A plain member keeps the wording the rest of the editor was built on.
    expect(line('f1')).toBe('spawn `plink` — Apocalypse Tank (HTNK), local, at anchor +(2,3)');

    const svg = renderMap(sceneAt(model, 'f1'), { projection: 'grid', cell: 60 });
    expect(svg).toContain('>fortress~<');
    expect(svg).toContain('>plink<');
    expect(svg).not.toContain('>plink~<');
});

test('spanEdits writes the movement onto the literal in the file, not the new offset', () => {
    // A helper-frame member: the literal IS the offset, so the two agree.
    const framed = {
        key: 'fortress', index: null, spans: { dx: [10, 12], dy: [14, 15], sharedWith: [], literal: { dx: -5, dy: 0 } },
        from: { dx: -5, dy: 0 }, to: { dx: -6, dy: 0 },
    };
    expect(spanEdits([framed])).toEqual([
        { span: [10, 12], value: -6 },
        { span: [14, 15], value: 0 },
    ]);

    // A tile derived from another member: the span holds the DELTA, so a move
    // of +1 cell writes delta+1 rather than the member's absolute offset.
    const derived = {
        key: 'plant', index: null, spans: { dx: [20, 21], dy: [23, 24], sharedWith: [], literal: { dx: 6, dy: 0 } },
        from: { dx: 6, dy: 6 }, to: { dx: 7, dy: 6 },
    };
    expect(spanEdits([derived])).toEqual([
        { span: [20, 21], value: 7 },
        { span: [23, 24], value: 0 },
    ]);

    // A model from before `literal` existed still moves to the new offset.
    const legacy = {
        key: 'victim', index: null, spans: { dx: [30, 31], dy: [33, 34], sharedWith: [] },
        from: { dx: 9, dy: 6 }, to: { dx: 11, dy: 4 },
    };
    expect(spanEdits([legacy])).toEqual([
        { span: [30, 31], value: 11 },
        { span: [33, 34], value: 4 },
    ]);
    expect(spanEdits([{ key: 'x', spans: null, from: { dx: 0, dy: 0 }, to: { dx: 1, dy: 0 } }])).toEqual([]);
});

// The theme is one block: every colour the editor paints is a :root variable,
// and the page declares itself dark so the browser paints scrollbars and form
// controls to match. A literal colour outside :root would escape a palette change.
test('editor.css is a dark theme whose colours all live in :root', async () => {
    const css = await Bun.file(new URL('./ui/editor.css', import.meta.url)).text();
    const root = css.match(/:root\s*\{([^}]*)\}/);
    expect(root).not.toBeNull();
    expect(root[1]).toMatch(/color-scheme:\s*dark/);
    const rest = css.replace(root[0], '').replace(/\/\*[\s\S]*?\*\//g, '');
    const literals = rest.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(|:\s*(?:white|black)\b/g) ?? [];
    expect(literals).toEqual([]);
});
