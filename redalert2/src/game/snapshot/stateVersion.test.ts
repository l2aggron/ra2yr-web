import '@/game/GameFactory';
import { botTables } from './hooks';
import { expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import ts from 'typescript';
import { Quadtree, Circle } from '@timohausmann/quadtree-ts';
import { PriorityQueue } from '@datastructures-js/priority-queue';
import { STATE_VERSION } from './stateVersion';

const cache = new Map<string, ts.SourceFile>();
// A checkout has CRLF on Windows and LF on Linux, and a token of a template literal can hold a line break.
function source(path: string) {
    if (!cache.has(path)) cache.set(path, ts.createSourceFile(path, readFileSync(path, 'utf8').replace(/\r\n/g, '\n'), ts.ScriptTarget.Latest, true));
    return cache.get(path)!;
}

/** A method in a type is no state: its signature may change with no change in a save. */
function tokens(node: ts.Node): string {
    const methods: ts.Node[] = [];
    (function find(n: ts.Node) {
        if (ts.isMethodSignature(n)) methods.push(n);
        else ts.forEachChild(n, find);
    })(node);
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, node.getText());
    const parts = [];
    while (scanner.scan() !== ts.SyntaxKind.EndOfFileToken) {
        const at = node.getStart() + scanner.getTokenStart();
        if (!methods.some(m => at >= m.getStart() && at < m.end)) parts.push(scanner.getTokenText());
    }
    return JSON.stringify(parts);
}

// Follow project imports without loading the whole compiler program or external libraries.
function declaration(file: ts.SourceFile, name: string, seen = new Set<ts.SourceFile>()): ts.Node | undefined {
    if (seen.has(file)) return;
    seen.add(file);
    for (const item of file.statements) {
        if ((ts.isInterfaceDeclaration(item) || ts.isTypeAliasDeclaration(item) ||
            ts.isFunctionDeclaration(item) || ts.isClassDeclaration(item)) && item.name?.text === name) return item;
        if (ts.isVariableStatement(item)) {
            const variable = item.declarationList.declarations.find(d => d.name.getText() === name);
            if (variable) return variable;
        }
        if (!ts.isImportDeclaration(item) && !ts.isExportDeclaration(item)) continue;
        const spec = item.moduleSpecifier;
        if (!spec || !ts.isStringLiteral(spec) || !/^(\.|@\/)/.test(spec.text)) continue;
        const bindings = ts.isImportDeclaration(item) ? item.importClause?.namedBindings : item.exportClause;
        const binding = bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings)) &&
            bindings.elements.find(b => b.name.text === name);
        if (!binding && !(ts.isExportDeclaration(item) && !bindings)) continue;
        const path = resolve(spec.text.startsWith('@/') ? resolve(import.meta.dir, '../..') : dirname(file.fileName),
            spec.text.replace(/^@\//, '').replace(/\.js$/, ''));
        const target = [path + '.ts', resolve(path, 'index.ts')].find(p => cache.has(p) || existsSync(p));
        if (target) {
            const found = declaration(source(target), binding ? binding.propertyName?.text ?? name : name, seen);
            if (found) return found;
        }
    }
}

// Calls on other objects cross the class boundary. Track their implementations on the owning class.
const hashMethods = new Set(['getHash', 'getHashFields', 'pushHash', 'pushTeamsHash', 'getSimulationFields']);
const hashInputs: Record<string, string[]> = {
    Team: ['flagMask'], Game: ['getAllPlayers'], World: ['getAllObjects'], PlayerList: ['getAll', 'getPlayerNumber'],
    Traits: ['getAll'], Prng: ['getLastRandom'],
    Player: ['getUnitsLost', 'getJustBuilt', 'getOwnedObjects'], FactoryDoorHoldTask: ['isReleased'],
};

function dependencies(owner: ts.ClassDeclaration, fields: Set<string>) {
    const seen = new Set<ts.Node>();
    function include(node: ts.Node | undefined) {
        if (!node || seen.has(node) || ts.isClassDeclaration(node)) return;
        seen.add(node);
        fields.add(tokens(node));
        if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) types(node);
        else calls(node);
    }
    function types(node: ts.Node) {
        const ref = ts.isTypeReferenceNode(node) ? node.typeName :
            ts.isExpressionWithTypeArguments(node) ? node.expression : undefined;
        if (ref && ts.isIdentifier(ref)) {
            const def = declaration(node.getSourceFile(), ref.text);
            if (def && (ts.isInterfaceDeclaration(def) || ts.isTypeAliasDeclaration(def))) include(def);
        }
        ts.forEachChild(node, types);
    }
    function calls(node: ts.Node) {
        if (ts.isCallExpression(node)) {
            const expr = node.expression;
            if (ts.isIdentifier(expr)) include(declaration(node.getSourceFile(), expr.text));
            if (ts.isPropertyAccessExpression(expr) && expr.expression.kind === ts.SyntaxKind.ThisKeyword)
                include(owner.members.find(m => m.name?.getText() === expr.name.text));
        }
        ts.forEachChild(node, calls);
    }
    return { types, include };
}

function shape(file: ts.SourceFile, name: string): string[] {
    if (name.startsWith('THREE.')) {
        const local = name.slice(6);
        const dir = local === 'CurvePath' ? 'extras/core' : local.includes('Curve') ? 'extras/curves' : 'math';
        return shape(source(require.resolve('three/src/' + dir + '/' + local + '.js')), local);
    }
    for (const statement of file.statements) {
        if (ts.isImportDeclaration(statement)) {
            const bindings = statement.importClause?.namedBindings;
            const item = bindings && ts.isNamedImports(bindings) && bindings.elements.find(e => e.name.text === name);
            if (!item) continue;
            const path = (statement.moduleSpecifier as ts.StringLiteral).text;
            if (path === 'three') return shape(file, 'THREE.' + (item.propertyName?.text ?? name));
            const target =
                resolve(path.startsWith('@/') ? resolve(import.meta.dir, '../..') : dirname(file.fileName),
                    path.replace(/^@\//, '').replace(/\.js$/, '') + (file.fileName.endsWith('.js') ? '.js' : '.ts'));
            return shape(source(target), item.propertyName?.text ?? name);
        }
        if (!ts.isClassDeclaration(statement) || statement.name?.text !== name) continue;
        const fields = new Set<string>();
        const deps = dependencies(statement, fields);
        const base = statement.heritageClauses?.find(c => c.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
        if (base) fields.add(JSON.stringify(shape(file, base.expression.getText())));
        for (const member of statement.members) {
            if (ts.getCombinedModifierFlags(member) & ts.ModifierFlags.Static) continue;
            if (ts.isPropertyDeclaration(member)) {
                fields.add(member.name.getText() + (member.type ? tokens(member.type) : ''));
                if (member.type) deps.types(member.type);
            }
            if (ts.isConstructorDeclaration(member)) {
                for (const p of member.parameters) if (ts.isParameterPropertyDeclaration(p, member)) {
                    fields.add(p.name.getText() + (p.type ? tokens(p.type) : ''));
                    if (p.type) deps.types(p.type);
                }
            }
            if (ts.isMethodDeclaration(member) && (hashMethods.has(member.name.getText()) ||
                hashInputs[name]?.includes(member.name.getText()))) deps.include(member);
            assignments(member, fields);
        }
        return [name, ...Array.from(fields).sort()];
    }
    // The registry also names native buffers, collections and typed arrays.
    if (Object.prototype.hasOwnProperty.call(globalThis, name)) return [name];
    const exported = declaration(file, name);
    if (exported && ts.isClassDeclaration(exported) && exported.getSourceFile() !== file) {
        return shape(exported.getSourceFile(), exported.name!.text);
    }
    throw Error('Unresolved ' + name + ' in ' + file.fileName);
}

function assignments(node: ts.Node, fields: Set<string>) {
    if (ts.isClassLike(node)) return;
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) && node.left.expression.kind === ts.SyntaxKind.ThisKeyword)
        fields.add(node.left.name.text);
    ts.forEachChild(node, child => assignments(child, fields));
}

function digest(parts: unknown) {
    return createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24);
}

function fingerprint() {
    const registry = source(resolve(import.meta.dir, 'classes.ts'));
    const index = source(resolve(import.meta.dir, 'index.ts'));
    const row = index.statements.find(s => ts.isVariableStatement(s) &&
        s.declarationList.declarations.some(d => d.name.getText() === 'VERSION'))!;
    const result = new Map<string, string>([['VERSION', tokens(row)]]);
    // Paths into Maps and arrays use positions. Keep keys and ids in traversal order.
    for (const [name, table] of Object.entries(botTables)) {
        const data = table instanceof Map ? [...table] : table;
        result.set('botTables/' + name, digest(data));
    }
    const logic = '../ai/thirdpartbot/builtIn/bot/logic/';
    for (const path of ['../bot/DummyBot', '../api/EventsApi', logic + 'common/utils',
        logic + 'mission/missions/squads/combatSquad', logic + 'mission/missions/engineerMission',
        logic + 'mission/missions/attackMission']) {
        for (const statement of source(resolve(import.meta.dir, path + '.ts')).statements) {
            if (ts.isEnumDeclaration(statement)) {
                result.set('botEnums/' + statement.name.text, digest(tokens(statement)));
            }
        }
    }
    const privateClasses: Record<string, string> = {
        GuardExitTask: '../gameobject/unit/buildingExit', PlayerPair: '../Alliances', TypeArray: '../team/TeamData', FactoryDoorHoldTask: '../gameobject/trait/FactoryTrait',
    };
    // External classes expose their state as own fields, including heap internals.
    const queue = new PriorityQueue<number>((a, b) => a - b);
    const samples = new Map<string, object>([
        ['PriorityQueue', queue], ['ScoutHeap', (queue as any)._heap],
        ['Quadtree', new Quadtree({ width: 1, height: 1 })],
        ['Circle', new Circle({ x: 0, y: 0, r: 1, data: 0 })],
    ]);
    function visit(node: ts.Node) {
        if (ts.isArrayLiteralExpression(node) && node.elements.length === 2 && ts.isStringLiteral(node.elements[0])) {
            const id = node.elements[0].text;
            const path = privateClasses[id];
            const fields = new Set<string>();
            if (id === 'MersenneTwister') assignments(source(require.resolve('mersenne-twister')), fields);
            const sample = samples.get(id);
            const parts = sample ? Object.keys(sample).sort() : id === 'MersenneTwister' ? [...fields].sort() : path ?
                shape(source(resolve(import.meta.dir, path + '.ts')), id) : shape(registry, node.elements[1].getText());
            result.set(id, digest(parts));
        } else ts.forEachChild(node, visit);
    }
    for (const statement of registry.statements)
        if (ts.isVariableStatement(statement) && statement.declarationList.declarations[0].name.getText() === 'classes')
            visit(statement);
    return Object.fromEntries([...result].sort());
}

test('state fingerprint', () => {
    const path = resolve(import.meta.dir, 'stateVersion.json');
    const actual = fingerprint();
    const saved: { version: number; fingerprint: Record<string, string> } = JSON.parse(readFileSync(path, 'utf8'));
    if (process.env.UPDATE_SNAPSHOT_VERSION && STATE_VERSION > saved.version) {
        writeFileSync(path, JSON.stringify({ version: STATE_VERSION, fingerprint: actual }, null, 2) + '\n');
        return;
    }
    const changed = Object.keys({ ...saved.fingerprint, ...actual }).filter(id => saved.fingerprint[id] !== actual[id]);
    if (changed.length || saved.version !== STATE_VERSION)
        throw Error('Raise STATE_VERSION and commit the new fingerprint. Changed classes: ' + changed.join(', '));
}, 120000); // Parsing the sources takes over 10 s on a busy machine.

for (const [label, template] of Object.entries({
    'nested interface': 'interface Inner { next?: Outer; value: TYPE } interface Outer { items: Inner[] } class Root { data: Outer }',
    alias: 'type A = { value: TYPE }; type B = A[]; class Root { data: B }',
    'base class': 'class Base { value: TYPE } class Root extends Base {}',
    'constructor parameter': 'class Root { constructor(public value: TYPE) {} }',
    assignment: 'class Root { set() { this.TYPE = 1 } }',
    'hash helper': 'class Root { getHash() { return this.fold() } fold() { return this.TYPE } }',
})) test('fingerprint detects ' + label, () => {
    function sample(value: string) {
        const file = ts.createSourceFile('fixture.ts', template.replace('TYPE', value), ts.ScriptTarget.Latest, true);
        return shape(file, 'Root');
    }
    expect(sample('number')).not.toEqual(sample('string'));
});

test('fingerprint follows imported types and hash functions', () => {
    const path = resolve('fixture-deps.ts');
    const file = ts.createSourceFile(resolve('fixture.ts'), `
        import { Item as Child, fold } from './fixture-deps';
        class Root { items: Child[]; getHash() { return fold(this.items) } }
    `, ts.ScriptTarget.Latest, true);
    function sample(type: string, value: number) {
        cache.set(path, ts.createSourceFile(path, `
            export interface Item { field: Value }
            type Value = ${type};
            export function fold(items: Item[]) { return items.length + ${value} }
        `, ts.ScriptTarget.Latest, true));
        return shape(file, 'Root');
    }
    try {
        expect(sample('number', 1)).not.toEqual(sample('number', 2));
        expect(sample('number', 1)).not.toEqual(sample('string', 1));
    } finally {
        cache.delete(path);
    }
});

test('fingerprint ignores methods of a type and keeps its data', () => {
    const sample = (member: string) => shape(ts.createSourceFile('fixture.ts',
        `interface Item { trait?: { ${member} } } class Root { items: Item[] }`, ts.ScriptTarget.Latest, true), 'Root');
    expect(sample('isMoving(): boolean')).toEqual(sample('isMoving(): boolean; isDisabled?(): boolean'));
    expect(sample('isMoving(): boolean')).not.toEqual(sample('isMoving(): boolean; disabled: boolean'));
});
