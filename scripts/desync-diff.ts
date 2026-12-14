// Compares two desync reports (yr-port 8.2b): `bun scripts/desync-diff.ts a.json b.json`.
// Names the first differing turn, or the first differing object, trait and field.
// Exit 0: compared (a difference or none was printed). 1: the reports cannot be compared.
// 2: bad usage, or a file that is not a valid report (the message names the file).
import { readFileSync, statSync } from 'node:fs';
import { describeDesyncDiff, diffDesyncReports } from '../redalert2/src/network/desync/DesyncDiff';
import { parseDesyncReport } from '../redalert2/src/network/desync/DesyncReport';

const MAX_FILE_BYTES = 64 * 1024 * 1024;

// Everything printed can carry text from another player's file: C0/C1 controls, line and
// paragraph separators, direction marks and bidi overrides are shown as \uXXXX so the terminal never acts on them.
const TERMINAL_UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g;
const forTerminal = (text: string) =>
    text.replace(TERMINAL_UNSAFE, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);

function load(file: string) {
    try {
        if (statSync(file).size > MAX_FILE_BYTES) {
            throw new Error('the file is larger than 64 MiB, not a desync report');
        }
        return parseDesyncReport(readFileSync(file, 'utf8'));
    } catch (error) {
        console.error(forTerminal(`${file}: ${(error as Error).message}`));
        process.exit(2);
    }
}

const files = process.argv.slice(2);
if (files.length !== 2) {
    console.error('usage: bun scripts/desync-diff.ts <report-a.json> <report-b.json>');
    process.exit(2);
}
const diff = diffDesyncReports(load(files[0]), load(files[1]));
console.log(forTerminal(describeDesyncDiff(diff)));
process.exit(diff.kind === 'incomparable' ? 1 : 0);
