// Read a live scenario the way the editor needs it: an ordered list of steps
// and the cast they build, with byte offsets back into the source for every
// number the editor is allowed to move.
//
// The scenarios are ordinary ESM driving a browser, so there is no runtime that
// could be asked what a scenario does without booting the game. The parse is
// therefore static and deliberately partial: it recognises the `lib/game.mjs`
// vocabulary the scenarios are written in, folds the constants those calls are
// spelled with, and treats everything else as an opaque `code` step rather than
// pretending to understand it. Nothing here throws on an unrecognised shape --
// a scenario the editor cannot fully read still has to open.
//
// `spans` are what makes editing safe: an offset the editor changes is written
// back to the exact literal it came from -- through a `const` when that is
// where it lives -- so a scenario keeps its comments, its formatting and the
// name it gave the number.
//
// A Member's placement fields, and how they relate:
//
//   offset  { dx, dy } | null  where the member stands, in the anchor's frame
//                              when `frame` is null, in the helper's frame when
//                              it is not
//   spans   { dx: [from, to], dy: [from, to], sharedWith: [], literal }
//                              the byte ranges an edit rewrites, and `literal`
//                              -- the number CURRENTLY WRITTEN at each of them.
//                              `literal` equals `offset` for a plain tuple and
//                              for a `const LIFTER = [0, 6]`; it is the call
//                              argument for a helper-built tuple, and the delta
//                              for a tile derived from another member. An edit
//                              therefore writes `literal + (to - from)`, never
//                              the new offset.
//   frame   string | null      the source line of the helper the tuple was
//                              spread from (`cell = (dx, dy) => [dx + LEAN,
//                              dy - LEAN]`), so a reader knows the run adds a
//                              term this parse cannot evaluate. null for an
//                              ordinary tuple.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { fileURLToPath } from 'node:url';
import { loadRules } from './rules.mjs';

const editorDir = path.dirname(fileURLToPath(import.meta.url));
/** `redalert2/`, the root `Model.file` is relative to. */
export const appRoot = path.resolve(editorDir, '..', '..');

/** ObjectType members a scenario can name, as their bare names. */
const OBJECT_TYPES = new Set([
    'None', 'Aircraft', 'Building', 'Infantry', 'Overlay', 'Smudge',
    'Terrain', 'Vehicle', 'Animation', 'Projectile', 'VoxelAnim', 'Debris',
]);

/** `lib/game.mjs` calls that become a typed step rather than opaque code. */
const RECOGNISED = new Set([
    'spawnCast', 'spawnOnTile', 'spawnAdjacentPair', 'spawnForEnemy', 'addToCast',
    'castAttack', 'castStop', 'castFreeze', 'castSelect', 'castRebind',
    'orderUnits', 'orderUnitsAtTile', 'boardTransport',
    'markAction', 'caption', 'section', 'expect',
    'frameCast', 'frameOn', 'revealCast',
]);

const CONTEXT_MAX = 60;

// ---------------------------------------------------------------- utilities

const squash = (text) => text.replace(/\s+/g, ' ').trim();

const clip = (text, max = CONTEXT_MAX) =>
    (text.length <= max ? text : `${text.slice(0, max - 1)}…`);

const lineOf = (sf, pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;

const lineRange = (sf, node) => ({
    from: lineOf(sf, node.getStart(sf)),
    to: lineOf(sf, node.getEnd()),
});

const spanOf = (sf, node) => [node.getStart(sf), node.getEnd()];

/** Strip one `//` marker and the decorative dashes a section banner uses. */
const stripComment = (line) =>
    line.replace(/^\/\/\s?/, '').replace(/^-+\s*/, '').replace(/\s*-+$/, '');

/** The `//` block ending on the line directly above `node`, slashes stripped. */
function leadingComment(sf, lines, node) {
    const startLine = lineOf(sf, node.getStart(sf));
    const block = [];
    for (let index = startLine - 2; index >= 0; index--) {
        const line = lines[index].trim();
        if (!line.startsWith('//')) break;
        block.unshift(stripComment(line));
    }
    return block.length ? block.join('\n').trim() : null;
}

// -------------------------------------------------------- constant folding
//
// Values are tagged records rather than raw JS, because a span matters as much
// as a number: `{ k: 'num', v: 6, node }` is what lets an edit land in the
// `6` of `const LIFTER = [0, 6]` instead of in the call that spread it.

const num = (v, node) => ({ k: 'num', v, node });

/**
 * Fold an expression against `scope`. Returns a tagged value or null; null is
 * the normal answer for anything with a runtime component (`cell(-6, -1)`).
 */
function fold(node, scope, sf) {
    if (!node) return null;
    switch (node.kind) {
        case ts.SyntaxKind.NumericLiteral:
            return num(Number(node.text), node);
        case ts.SyntaxKind.StringLiteral:
        case ts.SyntaxKind.NoSubstitutionTemplateLiteral:
            return { k: 'str', v: node.text, node };
        case ts.SyntaxKind.TrueKeyword:
            return { k: 'bool', v: true, node };
        case ts.SyntaxKind.FalseKeyword:
            return { k: 'bool', v: false, node };
        case ts.SyntaxKind.ParenthesizedExpression:
            return fold(node.expression, scope, sf);
        case ts.SyntaxKind.ArrowFunction:
        case ts.SyntaxKind.FunctionExpression:
            // Not a value the editor can print, but binding it is what lets a
            // tuple spread from `...cell(-5, 0)` find the helper it came from.
            return { k: 'fn', node };
        case ts.SyntaxKind.PrefixUnaryExpression: {
            if (node.operator !== ts.SyntaxKind.MinusToken) return null;
            const inner = fold(node.operand, scope, sf);
            // The span covers the sign: an editor rewriting -6 to 6 must own
            // the whole literal, not leave a stray minus behind.
            return inner?.k === 'num' ? num(-inner.v, node) : null;
        }
        case ts.SyntaxKind.Identifier:
            return scope.get(node.text) ?? null;
        case ts.SyntaxKind.ArrayLiteralExpression: {
            const items = [];
            for (const element of node.elements) {
                if (ts.isSpreadElement(element)) {
                    const spread = fold(element.expression, scope, sf);
                    // A spread that does not fold takes the whole tuple with
                    // it: the positions after it are unknowable.
                    if (spread?.k !== 'arr') return null;
                    items.push(...spread.items);
                    continue;
                }
                items.push(fold(element, scope, sf));
            }
            return { k: 'arr', items, node };
        }
        case ts.SyntaxKind.ObjectLiteralExpression: {
            const props = new Map();
            for (const property of node.properties) {
                if (!ts.isPropertyAssignment(property) || !property.name) continue;
                const name = ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)
                    ? property.name.text : null;
                if (name === null) continue;
                props.set(name, fold(property.initializer, scope, sf));
            }
            return { k: 'obj', props, node };
        }
        case ts.SyntaxKind.PropertyAccessExpression: {
            // ObjectType.Vehicle / OrderType.Move: the enum names are mapped,
            // not imported, so this file never pulls the engine into a parse.
            if (ts.isIdentifier(node.expression)
                && (node.expression.text === 'OrderType'
                    || (node.expression.text === 'ObjectType' && OBJECT_TYPES.has(node.name.text)))) {
                return { k: 'str', v: node.name.text, node };
            }
            const base = fold(node.expression, scope, sf);
            if (base?.k === 'obj') return base.props.get(node.name.text) ?? null;
            return null;
        }
        case ts.SyntaxKind.ElementAccessExpression: {
            const base = fold(node.expression, scope, sf);
            const index = fold(node.argumentExpression, scope, sf);
            if (base?.k === 'arr' && index?.k === 'num') return base.items[index.v] ?? null;
            if (base?.k === 'obj' && index?.k === 'str') return base.props.get(index.v) ?? null;
            return null;
        }
        case ts.SyntaxKind.BinaryExpression: {
            const left = fold(node.left, scope, sf);
            const right = fold(node.right, scope, sf);
            if (left?.k !== 'num' || right?.k !== 'num') return null;
            if (node.operatorToken.kind === ts.SyntaxKind.PlusToken) return num(left.v + right.v, node);
            if (node.operatorToken.kind === ts.SyntaxKind.MinusToken) return num(left.v - right.v, node);
            return null;
        }
        default:
            return null;
    }
}

const asNumber = (value) => (value?.k === 'num' ? value.v : null);
const asString = (value) => (value?.k === 'str' ? value.v : null);
const asStrings = (value) =>
    (value?.k === 'arr' ? value.items.map(asString).filter((each) => each !== null) : []);

// --------------------------------------------------------- symbolic tiles
//
// A scenario places a building relative to a cast member it already spawned:
//
//   const lifterTile = { rx: cast.lifter[2], ry: cast.lifter[3] };
//   const plantTile  = { rx: lifterTile.rx + PLANT_FROM_LIFTER[0], ... };
//
// `spawnCast`'s report is `[id, name, rx, ry, owner]`, so indexes 2 and 3 name
// the member's absolute tile -- a number that only exists at runtime. Carrying
// the member's KEY instead lets the offset be recomputed from the member's own
// offset, which is the number the editor can actually move.

/**
 * One coordinate of a symbolic tile: `{ member, delta, node }`, where `node` is
 * the literal holding `delta` (the thing an edit rewrites) or null when nothing
 * was added to the member's own coordinate.
 */
function foldTileComponent(node, scope, sf) {
    if (!node) return null;
    if (ts.isParenthesizedExpression(node)) return foldTileComponent(node.expression, scope, sf);
    if (ts.isElementAccessExpression(node)) {
        // cast.K[2] / cast.K[0][2] -- the report row of a member, or of one
        // unit inside an array-valued member.
        let base = node.expression;
        while (ts.isElementAccessExpression(base)) base = base.expression;
        if (ts.isPropertyAccessExpression(base) && ts.isIdentifier(base.expression)
            && /^cast/i.test(base.expression.text)) {
            return { member: base.name.text, delta: 0, node: null, literal: null };
        }
        return null;
    }
    if (ts.isPropertyAccessExpression(node)) {
        const base = fold(node.expression, scope, sf);
        if (base?.k === 'tile' && (node.name.text === 'rx' || node.name.text === 'ry')) {
            const horizontal = node.name.text === 'rx';
            return {
                member: base.member,
                delta: horizontal ? base.dx : base.dy,
                node: horizontal ? base.dxNode : base.dyNode,
                literal: horizontal ? base.dxLiteral : base.dyLiteral,
            };
        }
        return null;
    }
    if (ts.isBinaryExpression(node)) {
        const sign = node.operatorToken.kind === ts.SyntaxKind.PlusToken ? 1
            : node.operatorToken.kind === ts.SyntaxKind.MinusToken ? -1 : 0;
        if (!sign) return null;
        const left = foldTileComponent(node.left, scope, sf);
        const added = fold(node.right, scope, sf);
        if (!left || added?.k !== 'num') return null;
        // The added constant is the editable half; the member reference is not.
        // `literal` is what the node itself holds, which is the delta only when
        // nothing was added before it.
        return {
            member: left.member, delta: left.delta + sign * added.v,
            node: added.node, literal: added.v,
        };
    }
    return null;
}

/** `{ rx: <component>, ry: <component> }` on one member -> a symbolic tile. */
function foldTile(node, scope, sf) {
    if (!node) return null;
    if (ts.isIdentifier(node)) {
        const bound = scope.get(node.text);
        return bound?.k === 'tile' ? bound : null;
    }
    if (!ts.isObjectLiteralExpression(node)) return null;
    const pick = (name) => node.properties.find((property) =>
        ts.isPropertyAssignment(property) && property.name && ts.isIdentifier(property.name)
        && property.name.text === name);
    const rx = pick('rx');
    const ry = pick('ry');
    if (!rx || !ry) return null;
    const x = foldTileComponent(rx.initializer, scope, sf);
    const y = foldTileComponent(ry.initializer, scope, sf);
    if (!x || !y || x.member !== y.member) return null;
    return {
        k: 'tile', member: x.member, dx: x.delta, dy: y.delta,
        dxNode: x.node, dyNode: y.node,
        dxLiteral: x.literal, dyLiteral: y.literal, node,
    };
}

// ------------------------------------------------------ helper-frame tuples
//
// Three scenarios build their cast through a local arrow:
//
//   const LEAN = 4 * map.lean;                       // decided in the page
//   const cell = (dx, dy) => [dx + LEAN, dy - LEAN];
//   fortress: ['BFRT', ObjectType.Vehicle, ...cell(-5, 0)],
//
// `LEAN` only exists once the game has booted, so the absolute tile is
// unknowable here -- but the numbers the author writes and reads, and the ones
// an editor has any business moving, are the ARGUMENTS. Folding the helper to
// its own frame gives the editor those numbers plus the helper's source line,
// which is what tells a reader that the run shifts the whole stage on top.

/** The two-element array literal a helper's body is, or returns; else null. */
function helperArray(fn) {
    let body = fn.body;
    if (!body) return null;
    if (ts.isBlock(body)) {
        const statements = body.statements.filter((each) => !ts.isEmptyStatement(each));
        if (statements.length !== 1 || !ts.isReturnStatement(statements[0])) return null;
        body = statements[0].expression;
    }
    while (body && ts.isParenthesizedExpression(body)) body = body.expression;
    if (!body || !ts.isArrayLiteralExpression(body)) return null;
    if (body.elements.length !== 2 || body.elements.some(ts.isSpreadElement)) return null;
    return body;
}

/**
 * Split `dx + LEAN - 1` into signed terms. Returns false for anything that is
 * not a sum or difference -- `2 * dx` scales the parameter, and a scaled
 * parameter is not a frame the editor can move a cell in.
 */
function signedTerms(node, sign, out) {
    if (ts.isParenthesizedExpression(node)) return signedTerms(node.expression, sign, out);
    if (ts.isBinaryExpression(node)) {
        const kind = node.operatorToken.kind;
        if (kind === ts.SyntaxKind.PlusToken) {
            return signedTerms(node.left, sign, out) && signedTerms(node.right, sign, out);
        }
        if (kind === ts.SyntaxKind.MinusToken) {
            return signedTerms(node.left, sign, out) && signedTerms(node.right, -sign, out);
        }
        return false;
    }
    if (ts.isPrefixUnaryExpression(node)) {
        if (node.operator === ts.SyntaxKind.MinusToken) return signedTerms(node.operand, -sign, out);
        if (node.operator === ts.SyntaxKind.PlusToken) return signedTerms(node.operand, sign, out);
        return false;
    }
    out.push({ node, sign });
    return true;
}

/**
 * Is `element` the parameter `name` plus terms that do not depend on any
 * parameter? Exactly one term must be `name` with coefficient +1 (so `dy` in
 * the dx slot, `2 * dx` and `dx + dx` are all refused); every other term is a
 * numeric literal or an identifier/property this parse treats as an unknown
 * but call-invariant constant.
 */
function slopeOneIn(element, name, parameters) {
    const terms = [];
    if (!signedTerms(element, 1, terms)) return false;
    let carried = 0;
    for (const term of terms) {
        const isName = ts.isIdentifier(term.node) && term.node.text === name;
        if (isName) {
            if (term.sign !== 1) return false;
            carried += 1;
            continue;
        }
        if (ts.isIdentifier(term.node)) {
            // Another parameter in this slot is a frame the editor cannot map
            // a cell onto; an unrelated identifier is a run-time constant.
            if (parameters.includes(term.node.text)) return false;
            continue;
        }
        if (ts.isNumericLiteral(term.node) || ts.isPropertyAccessExpression(term.node)) continue;
        return false;
    }
    return carried === 1;
}

/** A call argument the editor may own: a numeric literal, sign included. */
function argumentLiteral(node) {
    if (!node) return null;
    if (ts.isNumericLiteral(node)) return { value: Number(node.text), node };
    if (ts.isPrefixUnaryExpression(node) && node.operator === ts.SyntaxKind.MinusToken
        && ts.isNumericLiteral(node.operand)) {
        return { value: -Number(node.operand.text), node };
    }
    return null;
}

// ------------------------------------------------------- statement unwrapping

/**
 * The call a statement is really about: `const x = orFail(await f(...), 'why')`
 * and `(await g(...)).centre` both come back as the inner call.
 */
function primaryCall(node) {
    let current = node;
    for (let guard = 0; current && guard < 32; guard++) {
        if (ts.isAwaitExpression(current) || ts.isParenthesizedExpression(current)
            || ts.isNonNullExpression(current)) {
            current = current.expression;
            continue;
        }
        if (ts.isPropertyAccessExpression(current) || ts.isElementAccessExpression(current)) {
            current = current.expression;
            continue;
        }
        if (ts.isBinaryExpression(current) && current.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
            current = current.right;
            continue;
        }
        if (ts.isCallExpression(current)) {
            if (ts.isIdentifier(current.expression) && current.expression.text === 'orFail'
                && current.arguments.length) {
                current = current.arguments[0];
                continue;
            }
            return current;
        }
        return null;
    }
    return null;
}

const calleeName = (call) => {
    if (ts.isIdentifier(call.expression)) return call.expression.text;
    if (ts.isPropertyAccessExpression(call.expression)) return call.expression.name.text;
    return null;
};

const isPageEvaluate = (call) =>
    ts.isPropertyAccessExpression(call.expression) && call.expression.name.text === 'evaluate';

/** The head of a compound statement, for a step's `context`. */
function blockHead(sf, node) {
    const body = node.statement ?? node.thenStatement ?? null;
    const end = body ? body.getStart(sf) : node.getEnd();
    return clip(squash(sf.text.slice(node.getStart(sf), end)).replace(/\s*\{$/, '').trim());
}

/** A string-ish argument as source-faithful text: a template keeps its `${}`. */
function stringish(node, sf) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) return node.text;
    if (ts.isTemplateExpression(node)) return sf.text.slice(node.getStart(sf) + 1, node.getEnd() - 1);
    if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.PlusToken) {
        return `${stringish(node.left, sf)}${stringish(node.right, sf)}`;
    }
    return squash(node.getText(sf));
}

// ------------------------------------------------------------------ the walk

class Extractor {
    constructor(text, name, file, rules) {
        this.text = text;
        this.lines = text.split(/\r?\n/);
        this.sf = ts.createSourceFile(name, text, ts.ScriptTarget.ES2022, true, ts.ScriptKind.JS);
        this.rules = rules;
        this.model = {
            name, file,
            description: null, map: null, boot: null, frame: null,
            header: '',
            anchor: { kind: 'mcv' },
            rules: { available: !!rules?.available, dir: rules?.dir ?? null },
            steps: [], cast: {}, warnings: [],
        };
        this.topConsts = new Map();
        this.topFunctions = new Map();
        this.libImports = new Set();
        /** variable name -> the spawn step it was assigned from, for addToCast. */
        this.spawnVars = new Map();
        this.anchorSeen = false;
        /** Set while a top-level helper is being inlined; wins over block heads. */
        this.inlineContext = null;
    }

    warn(message) {
        this.model.warnings.push(message);
    }

    // ---- prologue --------------------------------------------------------

    collectTop() {
        const sf = this.sf;
        for (const statement of sf.statements) {
            if (ts.isImportDeclaration(statement)) {
                const from = statement.moduleSpecifier.text ?? '';
                const bindings = statement.importClause?.namedBindings;
                if (!bindings || !ts.isNamedImports(bindings)) continue;
                if (!/^\.\.\/lib\/.*\.mjs$/.test(from)) continue;
                for (const element of bindings.elements) this.libImports.add(element.name.text);
                continue;
            }
            if (ts.isFunctionDeclaration(statement) && statement.name) {
                this.topFunctions.set(statement.name.text, statement);
                continue;
            }
            if (!ts.isVariableStatement(statement)) continue;
            for (const declaration of statement.declarationList.declarations) {
                if (!ts.isIdentifier(declaration.name)) continue;
                const initializer = declaration.initializer;
                // A top-level arrow is inlinable exactly like a declaration:
                // several scenarios spell their helpers that way.
                if (initializer && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) {
                    this.topFunctions.set(declaration.name.text, initializer);
                    continue;
                }
                const value = fold(initializer, this.topConsts, sf);
                if (value) this.topConsts.set(declaration.name.text, value);
            }
        }
        for (const key of ['description', 'map', 'boot', 'frame']) {
            const value = this.topConsts.get(key);
            if (value && (value.k === 'str' || value.k === 'bool' || value.k === 'num')) {
                this.model[key] = value.v;
            }
        }
        this.model.header = this.fileHeader();
    }

    /** The leading `//` block of the file: what the scenario says it is about. */
    fileHeader() {
        const block = [];
        for (const line of this.lines) {
            const trimmed = line.trim();
            if (!trimmed.startsWith('//')) break;
            block.push(trimmed.replace(/^\/\/\s?/, ''));
        }
        return block.join('\n').trim();
    }

    findRun() {
        for (const statement of this.sf.statements) {
            if (ts.isFunctionDeclaration(statement) && statement.name?.text === 'run') return statement;
            if (!ts.isVariableStatement(statement)) continue;
            for (const declaration of statement.declarationList.declarations) {
                const initializer = declaration.initializer;
                if (ts.isIdentifier(declaration.name) && declaration.name.text === 'run' && initializer
                    && (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))) {
                    return initializer;
                }
            }
        }
        return null;
    }

    // ---- step emission ---------------------------------------------------

    push(kind, node, context, fields) {
        const step = {
            id: this.model.steps.length,
            kind,
            line: lineRange(this.sf, node),
            context: this.inlineContext ?? context ?? null,
            note: '',
            ...fields,
        };
        this.model.steps.push(step);
        return step;
    }

    walkBlock(statements, scope, context, depth) {
        for (const statement of statements) {
            try {
                this.walkStatement(statement, scope, context, depth);
            } catch (error) {
                // An unrecognised shape is a finding, not a crash: the editor
                // still has to open a scenario it cannot fully read.
                this.warn(`line ${lineOf(this.sf, statement.getStart(this.sf))}: ${error.message}`);
            }
        }
    }

    walkStatement(statement, scope, context, depth) {
        const sf = this.sf;
        // Compound statements contribute their head as the context of whatever
        // they contain, and no step of their own.
        if (ts.isBlock(statement)) {
            this.walkBlock(statement.statements, scope, context, depth);
            return;
        }
        if (ts.isIfStatement(statement) || ts.isForStatement(statement)
            || ts.isForOfStatement(statement) || ts.isForInStatement(statement)
            || ts.isWhileStatement(statement) || ts.isDoStatement(statement)) {
            const head = blockHead(sf, statement);
            const body = statement.statement ?? statement.thenStatement;
            if (body) this.walkStatement(body, scope, head, depth);
            if (statement.elseStatement) this.walkStatement(statement.elseStatement, scope, head, depth);
            return;
        }
        if (ts.isTryStatement(statement)) {
            this.walkBlock(statement.tryBlock.statements, scope, 'try', depth);
            if (statement.catchClause) this.walkBlock(statement.catchClause.block.statements, scope, 'catch', depth);
            if (statement.finallyBlock) this.walkBlock(statement.finallyBlock.statements, scope, 'finally', depth);
            return;
        }
        if (ts.isLabeledStatement(statement)) {
            this.walkStatement(statement.statement, scope, context, depth);
            return;
        }

        let expression = null;
        let target = null;
        if (ts.isVariableStatement(statement)) {
            const declaration = statement.declarationList.declarations[0];
            expression = declaration?.initializer ?? null;
            target = declaration && ts.isIdentifier(declaration.name) ? declaration.name.text : null;
            // Learn the binding whether or not the statement is also a step:
            // `const lifterTile = { rx: cast.lifter[2], ... }` is not a step
            // and is the whole reason the plant's offset can be computed.
            for (const each of statement.declarationList.declarations) {
                if (!ts.isIdentifier(each.name)) continue;
                const value = foldTile(each.initializer, scope, sf) ?? fold(each.initializer, scope, sf);
                if (value) scope.set(each.name.text, value);
                else scope.delete(each.name.text);
            }
        } else if (ts.isExpressionStatement(statement)) {
            expression = statement.expression;
            if (ts.isBinaryExpression(expression)
                && expression.operatorToken.kind === ts.SyntaxKind.EqualsToken
                && ts.isIdentifier(expression.left)) {
                target = expression.left.text;
            }
        } else if (ts.isReturnStatement(statement)) {
            expression = statement.expression ?? null;
        } else {
            return;
        }

        const call = expression ? primaryCall(expression) : null;
        if (call) this.emit(call, statement, scope, context, depth, target);
    }

    emit(call, statement, scope, context, depth, target) {
        const sf = this.sf;
        const name = calleeName(call);

        if (isPageEvaluate(call)) {
            this.codeStep(statement, context);
            return;
        }
        if (!name) return;
        if (RECOGNISED.has(name)) {
            this.recognised(name, call, statement, scope, context, target);
            return;
        }
        if (this.topFunctions.has(name)) {
            if (depth >= 3) {
                this.warn(`line ${lineOf(sf, statement.getStart(sf))}: ${name}() nested too deep to inline`);
                return;
            }
            const body = this.topFunctions.get(name).body;
            if (body && ts.isBlock(body)) {
                // Inlined steps carry the helper's name rather than the head of
                // a loop inside it: which helper ran is what the reader wants,
                // so the inline context wins over every block head below it.
                const outer = this.inlineContext;
                this.inlineContext = `${name}()`;
                try {
                    this.walkBlock(body.statements, new Map(scope), `${name}()`, depth + 1);
                } finally {
                    this.inlineContext = outer;
                }
                return;
            }
            // A concise arrow (`const read = (page, key) => page.evaluate(...)`)
            // has no statements to inline. The call site is the step, and the
            // helper's body is what decides whether it spawns in the page.
            if (body) this.codeStep(statement, context, body.getText(sf));
            return;
        }
        if (this.libImports.has(name)) this.codeStep(statement, context);
    }

    codeStep(statement, context, bodyText = '') {
        const text = statement.getText(this.sf);
        const lines = text.split(/\r?\n/);
        this.push('code', statement, context, {
            comment: this.commentFor(statement),
            excerpt: lines.slice(0, 3).map((line) => line.trim()).join('\n').trim(),
            lines: lines.length,
            // `bodyText` is the body of a concise-arrow helper called here: the
            // spawn it performs is in the helper, not in this statement.
            spawnsInPage: /spawnObject\(|createUnitForPlayer\(/.test(text + bodyText),
        });
    }

    /**
     * The `//` block above the statement -- and, when a `section(...)` heading
     * sits between them, the block above THAT. A scenario writes
     * `// ---- Phase 3` above `section('phase 3: ...')` above the code the
     * comment describes; the comment belongs to the code either way, and
     * dropping it would leave the editor's biggest steps unlabelled.
     */
    commentFor(statement) {
        const direct = leadingComment(this.sf, this.lines, statement);
        if (direct) return direct;
        const previous = this.model.steps[this.model.steps.length - 1];
        if (previous?.kind !== 'section') return null;
        if (previous.line.to !== lineOf(this.sf, statement.getStart(this.sf)) - 1) return null;
        const block = [];
        for (let index = previous.line.from - 2; index >= 0; index--) {
            const line = this.lines[index].trim();
            if (!line.startsWith('//')) break;
            block.unshift(stripComment(line));
        }
        return block.length ? block.join('\n').trim() : null;
    }

    // ---- the recognised vocabulary --------------------------------------

    recognised(name, call, statement, scope, context, target) {
        const sf = this.sf;
        const args = call.arguments;
        const text = (index) => (args[index] ? squash(args[index].getText(sf)) : null);
        const value = (index) => fold(args[index], scope, sf);

        switch (name) {
            case 'spawnCast': return this.spawnCast(call, statement, scope, context);
            case 'spawnOnTile': return this.spawnOnTile(call, statement, scope, context, target);
            case 'spawnAdjacentPair': return this.spawnAdjacentPair(call, statement, scope, context, target);
            case 'spawnForEnemy': return this.spawnForEnemy(call, statement, scope, context, target);
            case 'addToCast': return this.addToCast(call, statement, scope, context);
            case 'castAttack':
                this.push('attack', statement, context, {
                    from: asString(value(1)) ?? text(1), to: asString(value(2)) ?? text(2),
                });
                return;
            case 'castStop': case 'castFreeze': case 'castSelect': {
                const kind = name === 'castStop' ? 'stop' : name === 'castFreeze' ? 'freeze' : 'select';
                const who = value(1);
                const keys = who?.k === 'str' ? [who.v] : asStrings(who);
                this.push(kind, statement, context, { keys: keys.length ? keys : [text(1)] });
                return;
            }
            case 'castRebind': {
                const to = asString(value(1)) ?? text(1);
                const from = asString(value(2)) ?? text(2);
                this.push('rebind', statement, context, { to, from });
                if (this.model.cast[from]) this.model.cast[to] = this.model.cast[from];
                return;
            }
            case 'orderUnits':
                this.push('order', statement, context, {
                    who: text(1), order: asString(value(2)) ?? text(2), target: { text: text(3) },
                });
                return;
            case 'orderUnitsAtTile': {
                const tile = foldTile(args[3], scope, sf);
                let destination = { text: text(3) };
                if (tile) {
                    destination = (tile.dx === 0 && tile.dy === 0)
                        ? { key: tile.member } : { dx: tile.dx, dy: tile.dy };
                }
                this.push('order', statement, context, {
                    who: text(1), order: asString(value(2)) ?? text(2), target: destination,
                });
                return;
            }
            case 'boardTransport':
                this.push('board', statement, context, {
                    passenger: asString(value(1)) ?? text(1), transport: asString(value(2)) ?? text(2),
                });
                return;
            case 'section': case 'caption': {
                // `caption(page, text)` comes from lib/game.mjs, `section(text)`
                // from lib/report.mjs through run()'s own parameters: the text
                // is the last argument either way.
                const line = args[args.length - 1];
                this.push(name, statement, context, { text: line ? stringish(line, sf) : '' });
                return;
            }
            case 'markAction': {
                const options = args[1] && ts.isObjectLiteralExpression(args[1]) ? args[1] : null;
                const line = options?.properties.find((property) =>
                    ts.isPropertyAssignment(property) && property.name
                    && ts.isIdentifier(property.name) && property.name.text === 'caption');
                this.push('mark', statement, context, {
                    caption: line ? stringish(line.initializer, sf) : null,
                });
                return;
            }
            case 'frameCast': case 'frameOn': case 'revealCast':
                this.push('frame', statement, context, { via: name });
                return;
            case 'expect': {
                const message = args[1] ? stringish(args[1], sf) : '';
                this.push('expect', statement, context, {
                    text: message,
                    ac: [...new Set(message.match(/AC-\d+/g) ?? [])],
                });
                return;
            }
            default:
                this.warn(`line ${lineOf(sf, statement.getStart(sf))}: ${name}() recognised but not handled`);
        }
    }

    // ---- the spawn family ------------------------------------------------

    /** The rules-derived half of a member: display name and footprint. */
    decorate(member) {
        const available = this.rules?.available && typeof member.rules === 'string';
        member.name = available ? this.rules.name(member.rules) : member.rules;
        member.foundation = available ? this.rules.foundation(member.rules) : { w: 1, h: 1 };
        return member;
    }

    remember(step) {
        for (const member of step.members) this.model.cast[member.key] = member;
    }

    /**
     * The arrow or function a name is bound to here, with the declaration the
     * `frame` line is read off. A local `const cell = ...` shadows a top-level
     * one, which is why the scope is asked first.
     */
    resolveHelper(name, scope) {
        const bound = scope.get(name);
        const node = bound?.k === 'fn' ? bound.node : this.topFunctions.get(name);
        if (!node) return null;
        const declaration = node.parent && ts.isVariableDeclaration(node.parent) ? node.parent : node;
        return { node, declaration };
    }

    /**
     * `['BFRT', ObjectType.Vehicle, ...cell(-5, 0), 'enemy']` -> the tuple as
     * the helper's own frame, or null when the helper does not translate its
     * parameters one cell for one cell. The spread's two slots become the call
     * arguments -- the literals in the file -- so the rest of `tupleMember`
     * reads a helper-built tuple exactly like a plain one.
     */
    foldHelperSpread(node, scope) {
        const sf = this.sf;
        if (!ts.isArrayLiteralExpression(node)) return null;
        const spreads = node.elements.filter(ts.isSpreadElement);
        if (spreads.length !== 1) return null;
        const call = spreads[0].expression;
        if (!ts.isCallExpression(call) || !ts.isIdentifier(call.expression)) return null;
        if (call.arguments.length !== 2) return null;

        const helper = this.resolveHelper(call.expression.text, scope);
        if (!helper) return null;
        const parameters = helper.node.parameters ?? [];
        if (parameters.length !== 2 || parameters.some((each) => !ts.isIdentifier(each.name))) return null;
        const names = parameters.map((each) => each.name.text);
        const body = helperArray(helper.node);
        if (!body) return null;
        if (!body.elements.every((element, at) => slopeOneIn(element, names[at], names))) return null;

        const literals = call.arguments.map(argumentLiteral);
        if (literals.some((each) => each === null)) return null;

        const items = [];
        for (const element of node.elements) {
            if (element === spreads[0]) {
                for (const literal of literals) items.push(num(literal.value, literal.node));
                continue;
            }
            items.push(fold(element, scope, sf));
        }
        return {
            value: { k: 'arr', items, node },
            frame: clip(squash(helper.declaration.getText(sf)), 120),
        };
    }

    /** `['TELE', ObjectType.Vehicle, 0, 6, 'enemy']` -> a Member. */
    tupleMember(node, key, index, scope) {
        const sf = this.sf;
        const member = {
            key, index,
            rules: null, type: null, house: 'local', name: null,
            foundation: { w: 1, h: 1 },
            offset: null, tile: null, tileText: null, ring: null, spans: null, frame: null,
        };
        let value = fold(node, scope, sf);
        const source = squash(node.getText(sf));
        if (value?.k !== 'arr') {
            const helper = this.foldHelperSpread(node, scope);
            if (helper) {
                value = helper.value;
                member.frame = helper.frame;
            }
        }
        if (value?.k !== 'arr') {
            // A tuple built through a helper (`...cell(-6, -1)`) has no offsets
            // this parse can move, but the type and the house sit BEFORE the
            // spread and are still readable -- an editor that showed such a
            // member as an unnamed blob would be useless on half the tree.
            member.tileText = source;
            const elements = ts.isArrayLiteralExpression(node) ? node.elements : [];
            member.rules = asString(fold(elements[0], scope, sf)) ?? source;
            member.type = asString(fold(elements[1], scope, sf));
            member.house = elements.some((element) =>
                asString(fold(element, scope, sf)) === 'enemy') ? 'enemy' : 'local';
            this.warn(`cast '${key}': ${source} does not fold to a spawn tuple`);
            return this.decorate(member);
        }
        const [rules, type, dx, dy, house] = value.items;
        member.rules = asString(rules) ?? source;
        member.type = asString(type);
        member.house = asString(house) === 'enemy' ? 'enemy' : 'local';
        if (dx?.k === 'num' && dy?.k === 'num') {
            member.offset = { dx: dx.v, dy: dy.v };
            member.spans = {
                dx: spanOf(sf, dx.node), dy: spanOf(sf, dy.node), sharedWith: [],
                // Both the plain tuple and the helper call write the offset
                // itself: the helper's frame is the frame `offset` is stated in.
                literal: { dx: dx.v, dy: dy.v },
            };
        } else {
            member.tileText = source;
        }
        return this.decorate(member);
    }

    spawnCast(call, statement, scope, context) {
        const sf = this.sf;
        const spec = call.arguments[1];
        const options = call.arguments[2] && ts.isObjectLiteralExpression(call.arguments[2])
            ? call.arguments[2] : null;
        const folded = options ? fold(options, scope, sf) : null;
        const merge = folded?.props?.get('merge')?.v === true;
        const freeze = asStrings(folded?.props?.get('freeze'));
        const anchor = this.anchorFrom(options, scope);
        if (!this.anchorSeen) {
            this.model.anchor = anchor ?? { kind: 'mcv' };
            this.anchorSeen = true;
        }
        if (!spec || !ts.isObjectLiteralExpression(spec)) {
            this.warn(`line ${lineOf(sf, statement.getStart(sf))}: spawnCast spec is not an object literal`);
            this.codeStep(statement, context);
            return;
        }
        for (const property of spec.properties) {
            if (!ts.isPropertyAssignment(property) || !property.name) {
                this.warn(`line ${lineOf(sf, statement.getStart(sf))}: spawnCast entry is not a plain key`);
                continue;
            }
            const key = ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)
                ? property.name.text : squash(property.name.getText(sf));
            const initializer = property.initializer;
            const nested = ts.isArrayLiteralExpression(initializer)
                && initializer.elements.some((element) => ts.isArrayLiteralExpression(element));
            const members = nested
                ? initializer.elements.map((element, index) => this.tupleMember(element, key, index, scope))
                : [this.tupleMember(initializer, key, null, scope)];
            const step = this.push('spawn', statement, context, {
                key, members, via: 'spawnCast', freeze, merge, anchor: anchor ?? this.model.anchor,
            });
            this.remember(step);
        }
    }

    anchorFrom(options, scope) {
        if (!options) return null;
        const property = options.properties.find((each) =>
            ts.isPropertyAssignment(each) && each.name && ts.isIdentifier(each.name)
            && each.name.text === 'anchor');
        if (!property) return null;
        const node = property.initializer;
        if (node.kind === ts.SyntaxKind.NullKeyword) return null;
        const text = squash(node.getText(this.sf));
        const value = fold(node, scope, this.sf);
        const rx = asNumber(value?.props?.get('rx'));
        const ry = asNumber(value?.props?.get('ry'));
        if (rx !== null && ry !== null) return { kind: 'tile', rx, ry, text };
        return { kind: 'expr', text };
    }

    spawnOnTile(call, statement, scope, context, target) {
        const sf = this.sf;
        const args = call.arguments;
        const houseOption = args[4] ? fold(args[4], scope, sf) : null;
        const key = target ?? `spawn${this.model.steps.length}`;
        const member = {
            key, index: null,
            rules: asString(fold(args[1], scope, sf)) ?? squash(args[1]?.getText(sf) ?? '?'),
            type: asString(fold(args[2], scope, sf)),
            house: asString(houseOption?.props?.get('house')) === 'enemy' ? 'enemy' : 'local',
            name: null, foundation: { w: 1, h: 1 },
            offset: null, tile: null, tileText: squash(args[3]?.getText(sf) ?? ''),
            ring: null, spans: null, frame: null,
        };
        const tile = args[3] ? foldTile(args[3], scope, sf) : null;
        if (tile) {
            const base = this.model.cast[tile.member];
            if (base?.offset) {
                member.offset = { dx: base.offset.dx + tile.dx, dy: base.offset.dy + tile.dy };
            }
            if (tile.dxNode && tile.dyNode) {
                member.spans = {
                    dx: spanOf(sf, tile.dxNode), dy: spanOf(sf, tile.dyNode), sharedWith: [],
                    // The span holds the delta from the other member, not the
                    // member's own offset: an edit adds the change to THIS.
                    literal: { dx: tile.dxLiteral, dy: tile.dyLiteral },
                };
            }
        } else {
            const literal = args[3] ? fold(args[3], scope, sf) : null;
            const rx = asNumber(literal?.props?.get('rx'));
            const ry = asNumber(literal?.props?.get('ry'));
            if (rx !== null && ry !== null) member.tile = { rx, ry };
        }
        this.decorate(member);
        const step = this.push('spawn', statement, context, {
            key, members: [member], via: 'spawnOnTile', freeze: [], merge: true, anchor: null,
        });
        this.remember(step);
        if (target) this.spawnVars.set(target, step);
    }

    spawnAdjacentPair(call, statement, scope, context, target) {
        const props = fold(call.arguments[1], scope, this.sf)?.props ?? new Map();
        const ring = {
            min: asNumber(props.get('minRing')) ?? 2,
            max: asNumber(props.get('maxRing')) ?? 8,
            gap: asNumber(props.get('gap')) ?? 1,
        };
        const type = asString(props.get('objectType'));
        const key = target ?? 'pair';
        const members = [
            { rules: asString(props.get('own')) ?? '?', house: 'local', index: 0 },
            { rules: asString(props.get('enemy')) ?? '?', house: 'enemy', index: 1 },
        ].map((each) => this.decorate({
            key, index: each.index, rules: each.rules, type, house: each.house,
            name: null, foundation: { w: 1, h: 1 },
            offset: null, tile: null, tileText: null, ring, spans: null, frame: null,
        }));
        const step = this.push('spawn', statement, context, {
            key, members, via: 'spawnAdjacentPair', freeze: [], merge: true, anchor: null,
        });
        this.remember(step);
    }

    spawnForEnemy(call, statement, scope, context, target) {
        const sf = this.sf;
        const args = call.arguments;
        const props = (args[3] ? fold(args[3], scope, sf) : null)?.props ?? new Map();
        const key = target ?? `spawn${this.model.steps.length}`;
        const member = this.decorate({
            key, index: null,
            rules: asString(fold(args[1], scope, sf)) ?? squash(args[1]?.getText(sf) ?? '?'),
            type: asString(fold(args[2], scope, sf)), house: 'enemy',
            name: null, foundation: { w: 1, h: 1 },
            offset: null, tile: null, tileText: null,
            ring: {
                min: asNumber(props.get('minRing')) ?? 3,
                max: asNumber(props.get('maxRing')) ?? 12,
                gap: null,
            },
            spans: null, frame: null,
        });
        const step = this.push('spawn', statement, context, {
            key, members: [member], via: 'spawnForEnemy', freeze: [], merge: true, anchor: null,
        });
        this.remember(step);
        if (target) this.spawnVars.set(target, step);
    }

    /**
     * `addToCast(page, 'plant', spawned.id)` names the object a preceding
     * `spawnOnTile` produced. That is a rename, not a second spawn -- emitting
     * a step for it would put a phantom unit on the editor's map.
     */
    addToCast(call, statement, scope, context) {
        const sf = this.sf;
        const args = call.arguments;
        const key = asString(fold(args[1], scope, sf)) ?? squash(args[1]?.getText(sf) ?? '?');
        let source = args[2];
        while (source && (ts.isPropertyAccessExpression(source) || ts.isElementAccessExpression(source)
            || ts.isAwaitExpression(source) || ts.isParenthesizedExpression(source))) {
            source = source.expression;
        }
        const origin = source && ts.isIdentifier(source) ? this.spawnVars.get(source.text) : null;
        if (origin) {
            delete this.model.cast[origin.key];
            origin.key = key;
            for (const member of origin.members) member.key = key;
            this.remember(origin);
            return;
        }
        // No spawn to attach to: the object came from an id this parse cannot
        // trace, so the member is a placeholder with the key as its label.
        const member = this.decorate({
            key, index: null, rules: squash(args[2]?.getText(sf) ?? '?'), type: null, house: 'local',
            name: null, foundation: { w: 1, h: 1 },
            offset: null, tile: null, tileText: null, ring: null, spans: null, frame: null,
        });
        const step = this.push('spawn', statement, context, {
            key, members: [member], via: 'addToCast', freeze: [], merge: true, anchor: null,
        });
        this.remember(step);
    }

    /**
     * Mark every span shared by more than one member. A `const` spread into two
     * tuples means moving one member moves the other, which the editor has to
     * warn about rather than discover after the write.
     */
    linkSharedSpans() {
        const bySpan = new Map();
        for (const step of this.model.steps) {
            if (step.kind !== 'spawn') continue;
            for (const member of step.members) {
                if (!member.spans) continue;
                const label = member.index === null ? member.key : `${member.key}[${member.index}]`;
                for (const axis of ['dx', 'dy']) {
                    const id = `${axis}:${member.spans[axis].join(':')}`;
                    if (!bySpan.has(id)) bySpan.set(id, []);
                    bySpan.get(id).push({ member, label });
                }
            }
        }
        for (const holders of bySpan.values()) {
            if (holders.length < 2) continue;
            for (const holder of holders) {
                for (const other of holders) {
                    if (other.member === holder.member) continue;
                    if (!holder.member.spans.sharedWith.includes(other.label)) {
                        holder.member.spans.sharedWith.push(other.label);
                    }
                }
            }
        }
    }

    extract() {
        this.collectTop();
        const run = this.findRun();
        if (!run) {
            this.warn('no exported run() found');
            return this.model;
        }
        if (run.body && ts.isBlock(run.body)) {
            this.walkBlock(run.body.statements, new Map(this.topConsts), null, 0);
        }
        this.linkSharedSpans();
        return this.model;
    }
}

// ------------------------------------------------------------------- the api

/** Parse scenario source. The unit the tests drive; never touches the disk. */
export function extractText(text, { name, file, rules = null } = {}) {
    return new Extractor(text, name ?? 'scenario.mjs', file ?? name ?? 'scenario.mjs', rules).extract();
}

/** Parse one scenario file. `file` in the Model is relative to `redalert2/`. */
export function extractScenario(file, { rules = loadRules({}) } = {}) {
    const absolute = path.resolve(file);
    return extractText(fs.readFileSync(absolute, 'utf8'), {
        name: path.basename(absolute).replace(/\.mjs$/, ''),
        file: path.relative(appRoot, absolute).split(path.sep).join('/'),
        rules,
    });
}

/** Every `*.mjs` under `scenariosDir`, by name. */
export function extractAll(scenariosDir, { rules = loadRules({}) } = {}) {
    return fs.readdirSync(scenariosDir)
        .filter((entry) => entry.endsWith('.mjs'))
        .map((entry) => entry.slice(0, -'.mjs'.length))
        .sort() // without the extension: "a-b.mjs" sorts before "a.mjs"
        .map((name) => extractScenario(path.join(scenariosDir, name + '.mjs'), { rules }));
}
