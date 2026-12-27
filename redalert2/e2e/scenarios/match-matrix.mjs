// Every side pairing, one full match each (task match-matrix; yr-port 5.7; the
// guard "Skirmish stays whole while the campaign is built"). The grouped grain:
// 12 cells of skirmish-full-match, played one after another in one browser, with
// the main menu between cells. The atomic tool for one cell is
// skirmish-full-match with its E2E_MATCH_* knobs.
//
//   cells 1-9    win:  Americans / Russians / YuriCountry vs each, bot Easy
//   cells 10-12  lose: (Russians, Americans) (YuriCountry, Russians)
//                      (Americans, YuriCountry), bot Normal            AC-1
//
// A cell never stops the matrix: a failed expectation or an exception is recorded
// in the cell's row and the next cell is played (AC-5, AC-6). After the last cell
// the table is printed and match-matrix.json written (AC-7), then one real
// expectation per cell decides the exit code (AC-8).
//
// Knobs (env): E2E_MATRIX_CELLS (1-based indexes, "3,1"; default all, in the listed
// order), E2E_MATRIX_BREAK=<n> (silences the engine's end check in cell n at the
// start of phase C; that cell must go red with "no end within budget"). The
// E2E_MATCH_WINDOW_TICKS / _BUDGET_TICKS / _LOSE_BUDGET_TICKS / _FORCE knobs of
// skirmish-full-match apply to every cell.
import fs from 'node:fs';
import path from 'node:path';
import { toMenu } from '../lib/browser.mjs';
import { actionMark } from '../lib/game.mjs';
import { playMatch, buildParams } from './skirmish-full-match.mjs';
import { MATRIX_CELLS, selectCells, cellLabel, cellRow, summary } from '../lib/matchMatrix.mjs';

export const description =
    'Every side pairing: 12 full skirmishes against the built-in bot at speed 6 (9 wins, 3 losses), each to the score screen, one verdict row per cell';
export const boot = 'menu';
// Three times the speed-6 budget (9 x 14,400 win ticks + 3 x 29,400 loss ticks at 60 ticks/s), rounded up.
export const wallLimitMinutes = 182;
export const map = 'riverram.map';

const stringify = (value) => (typeof value === 'string' ? value : JSON.stringify(value));

export async function run({ page, config, expect, table, section, log }) {
    const total = MATRIX_CELLS.length;
    const order = selectCells(process.env.E2E_MATRIX_CELLS);
    const breakCells = process.env.E2E_MATRIX_BREAK ? selectCells(process.env.E2E_MATRIX_BREAK, total, 'E2E_MATRIX_BREAK') : [];
    const breakAt = breakCells[0] ?? null;
    if (breakCells.length > 1) {
        throw new Error('E2E_MATRIX_BREAK takes one cell index');
    }
    if (breakAt !== null && !order.includes(breakAt)) {
        throw new Error(`E2E_MATRIX_BREAK ${breakAt} is not among the selected cells ${order.join(',')}`);
    }
    log(`  matrix cells ${order.join(',')} of ${total}${breakAt ? `; end check broken in cell ${breakAt}` : ''}`);

    const rows = [];
    for (const [i, n] of order.entries()) {
        const cell = MATRIX_CELLS[n - 1];
        const label = cellLabel(cell, n, total);
        section(label);
        const failures = [];
        // Same output format as report.mjs, but a failure is recorded and never thrown:
        // the matrix reports every cell, then decides.
        const cellExpect = (ok, what, detail) => {
            const tail = detail === undefined ? '' : `  (${stringify(detail)})`;
            console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${what}${tail}`);
            if (!ok) failures.push({ label: what, detail: detail === undefined ? '' : stringify(detail) });
        };
        let result = null;
        let error = null;
        try {
            if (i > 0) await toMenu(page);
            const params = buildParams({
                player: cell.player, bot: cell.bot, difficulty: cell.difficulty, outcome: cell.outcome,
                playerStart: cell.playerStart, botStart: cell.botStart, broken: breakAt === n ? 'end' : null,
            });
            result = await playMatch({ page, config, expect: cellExpect, table, section, log }, params, { label, mark: actionMark.at === null });
        } catch (e) {
            error = e;
            console.log(`  FAIL  ${label} threw -- ${String(e?.stack ?? e).split('\n').slice(0, 3).join(' | ')}`);
        }
        const row = cellRow(cell, n, total, { result, failures, error });
        rows.push(row);
        log(`  cell ${n}: ${row.verdict}${row.firstFailure ? ` -- ${row.firstFailure}` : ''}`);
    }

    section('match-matrix: one row per cell');
    table('  cells', rows, ['n', 'player', 'bot', 'outcome', 'difficulty', 'verdict', 'endTick', 'forceLeft', 'failed', 'firstFailure']);
    const report = { speed: config.gameSpeed, map: config.map ?? map, selected: order, summary: summary(rows), rows };
    fs.mkdirSync(config.outDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const file = path.join(config.outDir, `match-matrix-${stamp}.json`);
    fs.writeFileSync(file, JSON.stringify(report, null, 2));
    // The fixed name is the one the task doc and the README cite.
    fs.writeFileSync(path.join(config.outDir, 'match-matrix.json'), JSON.stringify(report, null, 2));
    log(`  wrote ${file} and match-matrix.json: ${JSON.stringify(report.summary)}`);

    section('match-matrix: verdicts');
    // Passing cells first: the real expect throws at the first failure, so every
    // verdict line prints only when the red cells come last.
    const ordered = [...rows.filter((r) => r.verdict === 'PASS'), ...rows.filter((r) => r.verdict !== 'PASS')];
    for (const row of ordered) expect(row.verdict === 'PASS', `cell ${row.n}: ${row.label} passed`, row.firstFailure ?? undefined);
}
