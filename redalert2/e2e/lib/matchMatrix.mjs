// Pure helpers of the match-matrix scenario (yr-port 5.7): the 12 cells, the
// force each side owns, the cell selector and the verdict rows. No browser, so
// matchMatrix.test.mjs judges them directly.
import { SideType } from '../../src/game/SideType.ts';

const win = (player, bot) => ({ player, bot, outcome: 'win', difficulty: 'easy' });
const lose = (player, bot) => ({ player, bot, outcome: 'lose', difficulty: 'normal' });

/** Win cells first (player x AI house over the three countries), then one lose cell per AI side. Start 0 = player, 1 = bot. */
export const MATRIX_CELLS = Object.freeze([
    win('Americans', 'Americans'), win('Americans', 'Russians'), win('Americans', 'YuriCountry'),
    win('Russians', 'Americans'), win('Russians', 'Russians'), win('Russians', 'YuriCountry'),
    win('YuriCountry', 'Americans'), win('YuriCountry', 'Russians'), win('YuriCountry', 'YuriCountry'),
    lose('Russians', 'Americans'), lose('YuriCountry', 'Russians'), lose('Americans', 'YuriCountry'),
].map((cell) => Object.freeze({ ...cell, playerStart: 0, botStart: 1 })));

/** The decisive force and the home guard each side may own (`Owner=` in rulesmd.ini), as [unit, count] pairs. */
export const SIDE_FORCES = Object.freeze({
    allied: { force: [['SREF', 6], ['MTNK', 8]], guard: [['MTNK', 6]] },
    soviet: { force: [['APOC', 6], ['HTNK', 8]], guard: [['APOC', 3], ['HTNK', 3]] },
    // Yuri is larger: 10 LTNK + 6 YTNK died to a Russians bot's Tesla Troopers before
    // razing its base (match-matrix cell 8, 2026-12-06); an Attack order on a building
    // does not answer infantry, and a short game never makes the infantry a target.
    yuri: { force: [['LTNK', 14], ['YTNK', 10]], guard: [['LTNK', 3], ['YTNK', 3]] },
});

/** The country of each cell's player -> its side key. */
export const COUNTRY_SIDE = Object.freeze({ Americans: 'allied', Russians: 'soviet', YuriCountry: 'yuri' });

const SIDE_KEY = { [SideType.GDI]: 'allied', [SideType.Nod]: 'soviet', [SideType.Yuri]: 'yuri' };

/** `{ key, force, guard }` for a country's engine SideType (Country.side). */
export function sideForces(sideType) {
    const key = SIDE_KEY[sideType];
    if (!key) throw new Error(`no force table for SideType ${sideType}`);
    return { key, ...SIDE_FORCES[key] };
}

/** `"APOC:6,HTNK:8"` -> `[['APOC', 6], ['HTNK', 8]]`; anything else throws. */
export function parseForce(text) {
    const pairs = String(text).split(',').map((part) => part.trim()).filter(Boolean).map((part) => {
        const m = /^([A-Za-z0-9_]+):(\d+)$/.exec(part);
        if (!m || Number(m[2]) < 1) throw new Error(`E2E_MATCH_FORCE: "${part}" is not UNIT:COUNT (e.g. APOC:6,HTNK:8)`);
        return [m[1].toUpperCase(), Number(m[2])];
    });
    if (!pairs.length) throw new Error('E2E_MATCH_FORCE: no UNIT:COUNT pair');
    return pairs;
}

/** The 1-based matrix indexes `E2E_MATRIX_CELLS` names, in the listed order; unset or empty = all. */
export function selectCells(envValue, total = MATRIX_CELLS.length, knob = 'E2E_MATRIX_CELLS') {
    const text = String(envValue ?? '').trim();
    if (!text) return Array.from({ length: total }, (_, i) => i + 1);
    return text.split(',').map((part) => {
        const n = Number(part.trim());
        if (!Number.isInteger(n) || n < 1 || n > total) {
            throw new Error(`${knob}: "${part.trim()}" is not a cell index from 1 to ${total}`);
        }
        return n;
    });
}

export const cellLabel = (cell, n, total) =>
    `match-matrix ${n}/${total}: ${cell.player} vs ${cell.bot} (${cell.outcome})`;

/**
 * One table row. `failures` are the cell's recorded expectations ({label, detail}),
 * `error` the exception that ended it (or null), `result` playMatch's return (or null).
 */
export function cellRow(cell, n, total, { result = null, failures = [], error = null } = {}) {
    const errorText = error ? `error: ${String(error?.message ?? error).split('\n')[0]}` : null;
    // The first recorded failure is the cause; a later exception is usually its fallout.
    const first = failures[0] ? `${failures[0].label}${failures[0].detail ? ` (${failures[0].detail})` : ''}` : errorText;
    return {
        n, label: cellLabel(cell, n, total), player: cell.player, bot: cell.bot, outcome: cell.outcome,
        difficulty: cell.difficulty, verdict: first === null ? 'PASS' : 'FAIL', firstFailure: first, error: errorText,
        failed: failures.length + (error ? 1 : 0), endTick: result?.endTick ?? null,
        forceLeft: result?.forceLeft ?? null,
    };
}

export const summary = (rows) => ({
    cells: rows.length,
    passed: rows.filter((r) => r.verdict === 'PASS').length,
    failed: rows.filter((r) => r.verdict === 'FAIL').length,
});
