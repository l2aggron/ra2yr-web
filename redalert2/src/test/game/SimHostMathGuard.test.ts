import { describe, expect, test } from 'bun:test';
import fs from 'fs';
import path from 'path';

// SPEC-NETPLAY-DET (task net-determinism-gate): host-dependent Math functions give different
// last bits per JS engine, so code under src/game must use GameMath instead. Math.sqrt is
// correctly rounded under IEEE 754 and stays allowed.

const GAME_DIR = path.resolve(__dirname, '../../game');
const HOST_MATH = /(?<![\w$.])Math\.(sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|cbrt|hypot|random)\s*\(/g;
// Computed access (Math['sin'](x)) and destructuring (const { sin } = Math) dodge the call pattern above.
// The stripper blanks string contents, so a computed key is seen as `Math[` followed by blanks.
const HOST_MATH_ALIAS = /(?<![\w$.])Math\s*\[|=\s*Math\s*;|\}\s*=\s*Math\b/g;
const EXEMPT = new Set(['math/GameMath.ts']);

function listTs(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        return entry.isDirectory() ? listTs(full) : entry.name.endsWith('.ts') ? [full] : [];
    });
}

/**
 * Blanks comments and string contents, keeping line breaks so line numbers survive.
 * A simple scanner: template `${}` expressions and regex literals are not parsed.
 */
export function stripCommentsAndStrings(source: string): string {
    let out = '';
    let i = 0;
    const blank = (text: string) => text.replace(/[^\n]/g, ' ');
    while (i < source.length) {
        const two = source.slice(i, i + 2);
        const ch = source[i];
        if (two === '//') {
            const end = source.indexOf('\n', i);
            const stop = end < 0 ? source.length : end;
            out += blank(source.slice(i, stop));
            i = stop;
        }
        else if (two === '/*') {
            const end = source.indexOf('*/', i + 2);
            const stop = end < 0 ? source.length : end + 2;
            out += blank(source.slice(i, stop));
            i = stop;
        }
        else if (ch === '"' || ch === "'" || ch === '`') {
            let j = i + 1;
            while (j < source.length && source[j] !== ch) {
                j += source[j] === '\\' ? 2 : 1;
            }
            out += ch + blank(source.slice(i + 1, j)) + ch;
            i = j + 1;
        }
        else {
            out += ch;
            i++;
        }
    }
    return out;
}

function findings(): string[] {
    const found: string[] = [];
    for (const file of listTs(GAME_DIR)) {
        const rel = path.relative(GAME_DIR, file).replace(/\\/g, '/');
        if (EXEMPT.has(rel)) {
            continue;
        }
        const text = stripCommentsAndStrings(fs.readFileSync(file, 'utf-8'));
        text.split('\n').forEach((line, index) => {
            for (const match of line.matchAll(HOST_MATH_ALIAS)) {
                found.push(`src/game/${rel}:${index + 1} ${match[0].trim()}`);
            }
            for (const match of line.matchAll(HOST_MATH)) {
                // The one guarded branch: GameApi throws before it in a network game.
                if (rel === 'api/GameApi.ts' && match[1] === 'random') {
                    continue;
                }
                found.push(`src/game/${rel}:${index + 1} Math.${match[1]}`);
            }
        });
    }
    return found;
}

describe('simulation host-math guard', () => {
    test('AC-13: nothing under src/game calls a host-dependent Math function', () => {
        expect(findings()).toEqual([]);
    }, 30000);

    test('AC-13: GameApi keeps exactly one Math.random, behind the network-game throw', () => {
        const text = stripCommentsAndStrings(fs.readFileSync(path.join(GAME_DIR, 'api/GameApi.ts'), 'utf-8'));
        expect(text.match(/Math\.random\s*\(/g)).toHaveLength(1);
    });

    test('AC-13: nothing under src/game imports getRandomInt from @/util/math', () => {
        const offenders = listTs(GAME_DIR).filter((file) => {
            const text = fs.readFileSync(file, 'utf-8');
            return /import\s*\{[^}]*\bgetRandomInt\b[^}]*\}\s*from\s*['"]@\/util\/math['"]/.test(text);
        });
        expect(offenders.map((f) => path.relative(GAME_DIR, f))).toEqual([]);
    });

    test('AC-13: the scanner sees calls but ignores comments, strings and GameMath', () => {
        const sample = ['// Math.sin(1)', '/* Math.cos(1)', 'Math.tan(1) */', 'const a = "Math.exp(1)";', 'const b = GameMath.sin(1);', 'const c = Math.hypot(1, 2);'].join('\n');
        const hits = Array.from(stripCommentsAndStrings(sample).matchAll(HOST_MATH)).map((m) => m[1]);
        expect(hits).toEqual(['hypot']);
    });

    test('AC-13: the scanner sees computed access and destructuring from Math', () => {
        const sample = ["const a = Math['sin'](1);", 'const { cos } = Math;', 'const f = Math;', 'const ok = Math.max(1, 2);', "// Math['x']"].join('\n');
        expect(Array.from(stripCommentsAndStrings(sample).matchAll(HOST_MATH_ALIAS))).toHaveLength(3);
    });
});
