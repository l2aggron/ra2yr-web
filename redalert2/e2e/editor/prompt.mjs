// Turn an editing session into the prompt the operator hands back to an agent.
//
// The editor moves units and pins notes to steps; what it cannot do is change
// what a scenario MEANS -- a new assertion, a different order, a caption. So it
// ends by stating, in English, exactly what was changed and what was asked for,
// with each edit marked applied or not, so the agent picking it up knows which
// half is already on disk. English on purpose: the text is pasted into a task
// doc and a commit message, like a log line.

/** `victim` / `gattling[1]` -- how a member is named in the prompt. */
const label = (edit) => (edit.index === null || edit.index === undefined
    ? `\`${edit.key}\`` : `\`${edit.key}[${edit.index}]\``);

const at = (offset) => (offset ? `+(${offset.dx},${offset.dy})` : '(unplaced)');

/** `HTNK, Apocalypse Tank, enemy` -- what the member is, for a reader. */
function describe(model, edit) {
    const member = model.cast?.[edit.key];
    if (!member) return '';
    const parts = [member.rules, member.name, member.house]
        .filter((part) => part !== null && part !== undefined && part !== '');
    // The display name repeats the rules name when the rules cache was absent.
    const unique = parts.filter((part, index) => parts.indexOf(part) === index);
    return unique.length ? ` (${unique.join(', ')})` : '';
}

/**
 * `{ edits, notes }` -> the prompt, or `''` when there is nothing to say.
 * An empty prompt is the signal that the session changed nothing, so the
 * caller can skip the hand-off entirely.
 */
export function buildPrompt(model, { edits = [], notes = [] } = {}) {
    if (!edits.length && !notes.length) return '';
    const lines = [`Scenario edits for \`${model.file}\` (${model.name}):`, ''];
    for (const edit of edits) {
        lines.push(`- move ${label(edit)}${describe(model, edit)} from anchor ${at(edit.from)}`
            + ` to ${at(edit.to)} — ${edit.applied ? 'already applied to the file' : 'not applied, edit the file'}`);
    }
    for (const note of notes) {
        const step = model.steps?.find((candidate) => candidate.id === note.stepId);
        const where = step
            ? `step ${note.stepId} (${step.kind}, lines ${step.line.from}-${step.line.to})`
            : `step ${note.stepId}`;
        lines.push(`- note on ${where}: ${note.text}`);
    }
    return `${lines.join('\n')}\n`;
}
