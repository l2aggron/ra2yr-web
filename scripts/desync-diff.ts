// Compares two desync reports (yr-port 8.2b): `bun scripts/desync-diff.ts a.json b.json`.
// Names the first differing turn, or the first differing object, trait and field.
// Exit 0: compared (a difference or none was printed). 1: the reports cannot be compared.
// 2: bad usage, or a file that is not a valid report (the message names the file).
import { readFileSync } from 'node:fs';
import { describeDesyncDiff, diffDesyncReports } from '../redalert2/src/network/desync/DesyncDiff';
import { parseDesyncReport } from '../redalert2/src/network/desync/DesyncReport';

function load(file: string) {
    try {
        return parseDesyncReport(readFileSync(file, 'utf8'));
    } catch (error) {
        console.error(`${file}: ${(error as Error).message}`);
        process.exit(2);
    }
}

const files = process.argv.slice(2);
if (files.length !== 2) {
    console.error('usage: bun scripts/desync-diff.ts <report-a.json> <report-b.json>');
    process.exit(2);
}
const diff = diffDesyncReports(load(files[0]), load(files[1]));
console.log(describeDesyncDiff(diff));
process.exit(diff.kind === 'incomparable' ? 1 : 0);
