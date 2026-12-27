// Assertion and reporting layer: a scenario prints tables of what it sampled
// and states its expectations; the first failed expectation aborts the
// scenario, which the runner turns into a non-zero exit. With E2E_KEEP_GOING=1
// a failed expectation is recorded and the scenario carries on, so ONE run shows
// every expectation a broken mechanism turns red.
import { config } from './config.mjs';
import { AsyncLocalStorage } from 'node:async_hooks';
import { updateCrash } from './staging.mjs';

// Imported assertion helpers also belong to the run that started them.
const runs = new AsyncLocalStorage();
export async function runGuarded(run, args, closeContext) {
    const state = {};
    const contexts = new Set();
    const crash = Promise.withResolvers();
    const watch = page => updateCrash(page).then(error => {
        state.error = error;
        crash.reject(error);
    });
    if (args.page) watch(args.page);
    const launch = async options => {
        if (state.error) throw state.error;
        const opened = await args.launch(options);
        if (state.error) {
            await closeContext(opened.context);
            throw state.error;
        }
        contexts.add(opened.context);
        watch(opened.page);
        return opened;
    };
    try {
        return await Promise.race([crash.promise, runs.run(state, async () => run({ ...args, launch }))]);
    } finally {
        if (state.error) await Promise.all([...contexts].map(context => closeContext(context)));
    }
}

export class ExpectationFailed extends Error {
    constructor(label, detail) {
        super(detail === undefined ? label : `${label} -- ${detail}`);
        this.name = 'ExpectationFailed';
        this.label = label;
        this.detail = detail;
    }
}

export const log = (...parts) => console.log(...parts);

export const section = (title) => console.log(`\n-- ${title}`);

/**
 * Assert one observable fact. `detail` should carry the numbers that decided
 * it, so a failure line is readable without re-running the scenario.
 */
export function expect(ok, label, detail) {
    if (runs.getStore()?.error) return;
    if (ok) {
        console.log(`  PASS  ${label}${detail === undefined ? '' : `  (${fmt(detail)})`}`);
        return;
    }
    console.log(`  FAIL  ${label}${detail === undefined ? '' : `  (${fmt(detail)})`}`);
    if (config.keepGoing) {
        failures.push({ label, detail: fmt(detail) });
        return;
    }
    throw new ExpectationFailed(label, fmt(detail));
}

const failures = [];

/** Return the expectations recorded in keep-going mode since the last call, and clear the list. */
export const takeFailures = () => failures.splice(0);

const failureReason = (error) => error instanceof ExpectationFailed
    ? `expectation failed: ${error.message}`
    // With Playwright loaded under Bun a stack can open with a bare "Error", its message lost.
    : `error: ${error?.stack?.includes(error.message) ? error.stack : [String(error), error?.stack].filter(Boolean).join('\n')}`;

/**
 * The scenario's verdict from what ended it (`error`, or null) and the
 * keep-going failures it recorded. Pure, so a unit test needs no browser.
 */
export function scenarioVerdict(name, error, recorded) {
    const labels = recorded.map((f) => f.label).join('; ');
    if (error) {
        const earlier = recorded.length
            ? ` (${recorded.length} earlier expectation(s) failed: ${labels})` : '';
        return { ok: false, line: `=== ${name}: FAIL — ${failureReason(error)}${earlier}` };
    }
    if (recorded.length) {
        return { ok: false, line: `=== ${name}: FAIL — ${recorded.length} expectation(s) failed: ${labels}` };
    }
    return { ok: true, line: `=== ${name}: PASS` };
}

const fmt = (value) => {
    if (value === undefined) return '';
    if (value === null) return '-';
    if (typeof value === 'string') return value;
    return JSON.stringify(value);
};

const cell = (value) => {
    if (value === undefined || value === null) return '-';
    if (typeof value === 'boolean') return value ? 'yes' : 'no';
    if (typeof value === 'object') return JSON.stringify(value);
    return String(value);
};

/**
 * Print rows of sampled state as an aligned table. Columns are the union of
 * the rows' keys in first-seen order, unless `columns` names a subset.
 */
export function table(title, rows, columns) {
    if (!rows.length) {
        console.log(`${title}: (no samples)`);
        return;
    }
    const keys = columns ?? [...new Set(rows.flatMap((row) => Object.keys(row)))];
    const body = rows.map((row) => keys.map((key) => cell(row[key])));
    const widths = keys.map((key, i) =>
        Math.max(key.length, ...body.map((cells) => cells[i].length)));
    const line = (cells) =>
        '  ' + cells.map((text, i) => text.padEnd(widths[i])).join('  ').trimEnd();
    console.log(`${title}`);
    console.log(line(keys));
    console.log(line(widths.map((width) => '-'.repeat(width))));
    for (const cells of body) console.log(line(cells));
}

/**
 * `expect` for a measured quantity: the pixel-scale scenarios compare device
 * pixels and ratios, where an exact equality would fail on rounding alone.
 */
export const expectClose = (actual, expected, tolerance, label) =>
    expect(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance, label,
        { actual, expected, tolerance });

/** `expect` for a value or a small array/object, compared structurally. */
export const expectEqual = (actual, expected, label) =>
    expect(Object.is(actual, expected) || JSON.stringify(actual) === JSON.stringify(expected), label,
        { actual, expected });
