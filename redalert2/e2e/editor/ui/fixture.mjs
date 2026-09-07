// A hand-written Model shaped exactly like extract.mjs promises, so the UI is
// usable (and was built) before the data half exists. It is served only when
// the api answers that a module is missing; the banner says so.
const m = (key, rules, name, dx, dy, extra = {}) => ({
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

const lifter = m('lifter', 'TELE', 'Magnetron', 0, 6);
const victim = m('victim', 'HTNK', 'Apocalypse Tank', 9, 6);
const gattling = [
    m('gattling', 'YTNK', 'Gattling Tank', 7, 8, { index: 0 }),
    m('gattling', 'YTNK', 'Gattling Tank', 8, 8, { index: 1 }),
    m('gattling', 'YTNK', 'Gattling Tank', 9, 8, { index: 2 }),
];
const plant = m('plant', 'GAPOWR', 'Allied Power Plant', 6, 6, {
    type: 'Building', house: 'enemy', foundation: { w: 2, h: 2 },
});
const roamer = m('roamer', 'TELE', 'Magnetron', null, null, {
    ring: { min: 5, max: 9, gap: 2 }, spans: null, tileText: 'ringTile(anchor, 5, 9)',
});

export const fixtureModels = [
    {
        name: 'magnetron-lifted-takes-fire (fixture)',
        file: 'e2e/scenarios/magnetron-lifted-takes-fire.mjs',
        description: 'A tank hanging in the magnetic beam takes damage from a Gattling Tank',
        map: null, boot: 'skirmish', frame: true,
        header: 'The Magnetron + Gattling combo: a vehicle hanging in a magnetic beam is a\nnormal airborne target and must take fire from anything with an AA weapon\n(SPEC-MAG-18/20).',
        anchor: { kind: 'mcv' },
        rules: { available: false, dir: '(fixture)' },
        cast: { lifter, victim, gattling: gattling[0] },
        warnings: ['fixture model: the extractor is not wired up yet'],
        steps: [
            { id: 's0', kind: 'mark', line: { from: 24, to: 24 }, context: null, note: '', caption: null },
            { id: 's1', kind: 'spawn', line: { from: 25, to: 26 }, context: null, note: '', key: 'lifter', members: [lifter], via: 'spawnCast', freeze: [], merge: false, anchor: null },
            { id: 's2', kind: 'spawn', line: { from: 27, to: 28 }, context: null, note: '', key: 'victim', members: [victim], via: 'spawnCast', freeze: [], merge: true, anchor: null },
            { id: 's3', kind: 'spawn', line: { from: 29, to: 34 }, context: 'The Gattling Tank AGGattling projectile carries AA=yes.', note: '', key: 'gattling', members: gattling, via: 'spawnCast', freeze: [], merge: true, anchor: null },
            { id: 's4', kind: 'select', line: { from: 38, to: 38 }, context: null, note: '', keys: ['victim'] },
            { id: 's5', kind: 'attack', line: { from: 40, to: 40 }, context: null, note: '', from: 'lifter', to: 'victim' },
            { id: 's6', kind: 'section', line: { from: 50, to: 50 }, context: null, note: '', text: 'the victim while lifted' },
            { id: 's7', kind: 'expect', line: { from: 51, to: 51 }, context: null, note: '', text: 'the tank is hanging in the beam', ac: [] },
            { id: 's8', kind: 'attack', line: { from: 55, to: 55 }, context: null, note: '', from: 'gattling', to: 'victim' },
            { id: 's9', kind: 'section', line: { from: 64, to: 64 }, context: null, note: '', text: 'the AA fire lands' },
            { id: 's10', kind: 'expect', line: { from: 69, to: 70 }, context: null, note: '', text: 'a lifted vehicle takes damage from an AA weapon', ac: ['AC-1'] },
        ],
    },
    {
        name: 'magnetron-drop-on-building (fixture)',
        file: 'e2e/scenarios/magnetron-drop-on-building.mjs',
        description: 'A tank dropped onto a power plant dies; the plant takes its hit points',
        map: null, boot: 'skirmish', frame: true,
        header: 'A Magnetron drop onto a building: the faller dies, the building takes the\nfaller hit points.',
        anchor: { kind: 'mcv' },
        rules: { available: false, dir: '(fixture)' },
        cast: { plant, roamer },
        warnings: ['fixture model: the extractor is not wired up yet'],
        steps: [
            { id: 'b0', kind: 'spawn', line: { from: 10, to: 12 }, context: null, note: '', key: 'plant', members: [plant], via: 'spawnOnTile', freeze: [], merge: false, anchor: null },
            { id: 'b1', kind: 'spawn', line: { from: 13, to: 15 }, context: null, note: '', key: 'roamer', members: [roamer], via: 'spawnCast', freeze: ['roamer'], merge: true, anchor: null },
            { id: 'b2', kind: 'code', line: { from: 16, to: 27 }, context: null, note: '', comment: 'The controller sits 5-9 tiles from the anchor…', excerpt: 'const t = ringTile(anchor, 5, 9);', lines: 12, spawnsInPage: true },
            { id: 'b3', kind: 'expect', line: { from: 28, to: 29 }, context: null, note: '', text: 'the tank set down on a building is destroyed on touchdown', ac: ['AC-1'] },
        ],
    },
];
