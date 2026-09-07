// Write an offset back into a scenario by splicing the exact literal it came
// from, and refuse to write anything else.
//
// The alternative -- reprinting the AST -- would reformat a file whose comments
// carry the retail research the scenario exists to check, and would rewrite
// `...LIFTER` into two bare numbers. A span splice keeps the file byte for byte
// outside the numbers the editor moved, so a diff of an edit is two characters.
//
// The write is verified before it lands: the file is re-parsed from the edited
// text and the edited spans are read back. A splice into the wrong place (a
// stale span from a model built before someone else saved) produces a file that
// does not carry the value, and that is a throw, not a write.
import fs from 'node:fs';
import { extractText } from './extract.mjs';
import { loadRules } from './rules.mjs';

/**
 * Replace each `span` with `String(value)`.
 *
 * Applied from the highest offset down, so an earlier span's offsets are still
 * valid when it is spliced. Overlapping spans are a caller bug -- two edits
 * fighting over one literal -- and throw rather than silently losing one.
 */
export function applyEdits(text, edits) {
    const ordered = [...edits].sort((left, right) => right.span[0] - left.span[0]);
    for (let index = 1; index < ordered.length; index++) {
        const later = ordered[index - 1];
        const earlier = ordered[index];
        if (earlier.span[1] > later.span[0]) {
            throw new Error(`applyEdits: spans overlap -- [${earlier.span}] and [${later.span}]`);
        }
    }
    let result = text;
    for (const edit of ordered) {
        const [start, end] = edit.span;
        if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end > text.length || start >= end) {
            throw new Error(`applyEdits: span [${edit.span}] is not inside the text (length ${text.length})`);
        }
        result = result.slice(0, start) + String(edit.value) + result.slice(end);
    }
    return result;
}

/**
 * Where each edited span ends up once every edit has been applied: an edit is
 * shifted by the length change of every edit that started before it.
 */
function shiftedSpans(edits) {
    const ordered = [...edits].sort((left, right) => left.span[0] - right.span[0]);
    let delta = 0;
    const placed = new Map();
    for (const edit of ordered) {
        const written = String(edit.value);
        placed.set(edit, [edit.span[0] + delta, edit.span[0] + delta + written.length]);
        delta += written.length - (edit.span[1] - edit.span[0]);
    }
    return placed;
}

/**
 * Apply `edits` to `file` and return the re-extracted Model. The file is
 * written only when every edited span reads back as the value asked for.
 */
export function applyToFile(file, edits, { rules = loadRules({}) } = {}) {
    const original = fs.readFileSync(file, 'utf8');
    const edited = applyEdits(original, edits);

    const placed = shiftedSpans(edits);
    const wrong = [];
    for (const edit of edits) {
        const span = placed.get(edit);
        const found = edited.slice(...span);
        if (found !== String(edit.value)) {
            wrong.push(`[${edit.span}] -> wanted ${JSON.stringify(String(edit.value))}, found ${JSON.stringify(found)}`);
        }
    }

    const name = file.split(/[\\/]/).pop().replace(/\.mjs$/, '');
    let model;
    try {
        model = extractText(edited, { name, file, rules });
    } catch (error) {
        throw new Error(`applyToFile: ${file} would not re-parse after the edit (${error.message}); nothing written`);
    }
    // Reading the characters back is not enough: a splice that lands NEXT to a
    // literal rather than on it ("ObjectType.Vehicle, 9" spliced over the comma)
    // still reads back as the value asked for, and still parses. The check that
    // catches it is that the edited span is one the extractor now reports as an
    // offset literal -- i.e. the number the editor moved is the number the
    // scenario will spawn at.
    const known = new Set();
    for (const step of model.steps) {
        if (step.kind !== 'spawn') continue;
        for (const spawned of step.members) {
            if (!spawned.spans) continue;
            known.add(spawned.spans.dx.join(':'));
            known.add(spawned.spans.dy.join(':'));
        }
    }
    for (const edit of edits) {
        const span = placed.get(edit);
        if (!known.has(span.join(':'))) {
            wrong.push(`[${edit.span}] no longer reads as a cast offset after the edit`
                + ` (it landed at [${span}], which the parse does not report)`);
        }
    }
    if (model.warnings.length > extractText(original, { name, file, rules }).warnings.length) {
        wrong.push(`the edit added parse warnings: ${model.warnings.slice(-3).join(' | ')}`);
    }
    if (wrong.length) {
        throw new Error(`applyToFile: could not verify the edit to ${file}; nothing written\n  ${wrong.join('\n  ')}`);
    }

    fs.writeFileSync(file, edited);
    return model;
}
