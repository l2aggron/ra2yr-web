import { test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import ts from 'typescript';
import { STATE_VERSION } from './stateVersion';

const cache = new Map<string, ts.SourceFile>();
function source(path: string) {
    if (!cache.has(path)) cache.set(path, ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest, true));
    return cache.get(path)!;
}

function tokens(node: ts.Node): string {
    const scanner = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.Standard, node.getText());
    const parts = [];
    while (scanner.scan() !== ts.SyntaxKind.EndOfFileToken) parts.push(scanner.getTokenText());
    return JSON.stringify(parts);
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
        const base = statement.heritageClauses?.find(c => c.token === ts.SyntaxKind.ExtendsKeyword)?.types[0];
        if (base) fields.add(JSON.stringify(shape(file, base.expression.getText())));
        for (const member of statement.members) {
            if (ts.getCombinedModifierFlags(member) & ts.ModifierFlags.Static) continue;
            if (ts.isPropertyDeclaration(member)) fields.add(member.name.getText() + (member.type ? tokens(member.type) : ''));
            if (ts.isConstructorDeclaration(member)) {
                for (const p of member.parameters) if (ts.isParameterPropertyDeclaration(p, member))
                    fields.add(p.name.getText() + (p.type ? tokens(p.type) : ''));
            }
            if (ts.isMethodDeclaration(member) && member.name.getText() === 'getHash') fields.add(tokens(member));
            assignments(member, fields);
        }
        return [name, ...Array.from(fields).sort()];
    }
    // The registry also names native buffers, collections and typed arrays.
    if (Object.prototype.hasOwnProperty.call(globalThis, name)) return [name];
    throw Error('Unresolved ' + name + ' in ' + file.fileName);
}

function assignments(node: ts.Node, fields: Set<string>) {
    if (ts.isClassLike(node)) return;
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        ts.isPropertyAccessExpression(node.left) && node.left.expression.kind === ts.SyntaxKind.ThisKeyword)
        fields.add(node.left.name.text);
    ts.forEachChild(node, child => assignments(child, fields));
}

function fingerprint() {
    const registry = source(resolve(import.meta.dir, 'classes.ts'));
    const index = source(resolve(import.meta.dir, 'index.ts'));
    const row = index.statements.find(s => ts.isVariableStatement(s) &&
        s.declarationList.declarations.some(d => d.name.getText() === 'VERSION'))!;
    const result = new Map<string, string>([['VERSION', tokens(row)]]);
    const privateClasses: Record<string, string> = {
        GuardExitTask: '../gameobject/unit/buildingExit', PlayerPair: '../Alliances', TypeArray: '../team/TeamData', FactoryDoorHoldTask: '../gameobject/trait/FactoryTrait',
    };
    function visit(node: ts.Node) {
        if (ts.isArrayLiteralExpression(node) && node.elements.length === 2 && ts.isStringLiteral(node.elements[0])) {
            const id = node.elements[0].text;
            const path = privateClasses[id];
            const fields = new Set<string>();
            if (id === 'MersenneTwister') assignments(source(require.resolve('mersenne-twister')), fields);
            const parts = id === 'MersenneTwister' ? [...fields].sort() : path ?
                shape(source(resolve(import.meta.dir, path + '.ts')), id) : shape(registry, node.elements[1].getText());
            result.set(id, createHash('sha256').update(JSON.stringify(parts)).digest('hex').slice(0, 24));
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
}, 10000);
