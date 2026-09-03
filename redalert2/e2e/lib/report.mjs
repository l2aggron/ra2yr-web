// Assertion and reporting layer: a scenario prints tables of what it sampled
// and states its expectations; the first failed expectation aborts the
// scenario, which the runner turns into a non-zero exit.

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
    if (ok) {
        console.log(`  PASS  ${label}${detail === undefined ? '' : `  (${fmt(detail)})`}`);
        return;
    }
    console.log(`  FAIL  ${label}${detail === undefined ? '' : `  (${fmt(detail)})`}`);
    throw new ExpectationFailed(label, fmt(detail));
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
