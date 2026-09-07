// Pure rendering for the scenario editor: data in, string out. No DOM, no
// fetch, no globals -- everything here is unit-testable (e2e/editor/ui.test.mjs)
// and the browser layer (editor.js) only injects what these functions return.
//
// Projection follows the engine (src/engine/IsoCoords.ts:14-26):
//   screen.x = rx - ry, screen.y = (rx + ry) / 2
// scaled to a 60x30 px cell at zoom 1, so +rx runs down-right and +ry down-left.

const HALF = (cell) => cell / 2;
const QUARTER = (cell) => cell / 4;

const zero = (n) => (n === 0 ? 0 : n);

/** Cell (dx, dy) -> the centre of that cell in px, relative to the anchor cell. */
export function project(dx, dy, { projection = 'iso', cell = 60 } = {}) {
    if (projection === 'grid') return { x: zero(dx * cell), y: zero(dy * HALF(cell)) };
    return { x: zero((dx - dy) * HALF(cell)), y: zero((dx + dy) * QUARTER(cell)) };
}

/** The inverse: a point in px -> the cell under it. */
export function unproject(x, y, { projection = 'iso', cell = 60 } = {}) {
    if (projection === 'grid') {
        return { dx: zero(Math.round(x / cell)), dy: zero(Math.round(y / HALF(cell))) };
    }
    const a = x / HALF(cell);
    const b = y / QUARTER(cell);
    return { dx: zero(Math.round((b + a) / 2)), dy: zero(Math.round((b - a) / 2)) };
}

/** The keys a step acts on -- what the map highlights when it is selected. */
export function stepKeys(step) {
    if (!step) return [];
    switch (step.kind) {
        case 'spawn': return [step.key, ...(step.members ?? []).map((m) => m.key)];
        case 'attack': return [...asList(step.from), ...asList(step.to)];
        case 'order': return [...asList(step.who), ...(step.target?.key ? [step.target.key] : [])];
        case 'stop': case 'freeze': case 'select': return [...(step.keys ?? [])];
        case 'rebind': return [step.to, step.from].filter(Boolean);
        case 'board': return [step.passenger, step.transport].filter(Boolean);
        default: return [];
    }
}

const asList = (v) => (Array.isArray(v) ? v : v == null ? [] : [v]);
const uniq = (list) => [...new Set(list.filter(Boolean))];

/**
 * The state of the scene as of `stepId`: every member spawned by a step at or
 * before it, the selected step as the action, and the keys that step involves.
 */
export function sceneAt(model, stepId) {
    const steps = model?.steps ?? [];
    const at = steps.findIndex((s) => s.id === stepId);
    const upto = at === -1 ? steps.length - 1 : at;
    const members = [];
    for (let i = 0; i <= upto; i++) {
        const step = steps[i];
        if (step?.kind === 'spawn') members.push(...(step.members ?? []));
    }
    const action = at === -1 ? null : steps[at];
    const frozen = new Set();
    for (let i = 0; i <= upto; i++) {
        const step = steps[i];
        if (step?.kind === 'freeze') for (const k of step.keys ?? []) frozen.add(k);
        if (step?.kind === 'spawn') for (const k of step.freeze ?? []) frozen.add(k);
    }
    return {
        members,
        action,
        focus: uniq(stepKeys(action)),
        frozen: [...frozen],
        anchor: model?.anchor ?? { kind: 'mcv' },
        stepIndex: upto,
    };
}

/**
 * The span splices one pending drag asks for. `spans.literal` is the number
 * WRITTEN in the file, which is the member's offset only when the tuple states
 * it in the anchor's frame: through a helper it is the call argument, and for a
 * tile derived from another member it is the delta. The value written is
 * therefore the movement applied to the literal, never the new offset.
 */
export function spanEdits(edits) {
    const out = [];
    for (const edit of edits ?? []) {
        if (!edit.spans) continue;
        const base = edit.spans.literal ?? edit.from;
        out.push({ span: edit.spans.dx, value: base.dx + (edit.to.dx - edit.from.dx) });
        out.push({ span: edit.spans.dy, value: base.dy + (edit.to.dy - edit.from.dy) });
    }
    return out;
}

/** Members the map cannot place: no offset and no ring -- the run-time tray. */
export function trayMembers(scene) {
    return (scene.members ?? []).filter((m) => !m.offset && !m.ring);
}

const esc = (s) => String(s ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const memberId = (m) => (m.index == null ? m.key : `${m.key}[${m.index}]`);
const isBuilding = (m) => m.type === 'Building';
const round = (n) => Math.round(n * 100) / 100;

function bounds(members, anchor) {
    let minX = 0; let maxX = 0; let minY = 0; let maxY = 0;
    let any = false;
    for (const m of members) {
        if (!m.offset) continue;
        any = true;
        const w = isBuilding(m) ? (m.foundation?.w ?? 1) : 1;
        const h = isBuilding(m) ? (m.foundation?.h ?? 1) : 1;
        minX = Math.min(minX, m.offset.dx);
        maxX = Math.max(maxX, m.offset.dx + w - 1);
        minY = Math.min(minY, m.offset.dy);
        maxY = Math.max(maxY, m.offset.dy + h - 1);
    }
    const ring = Math.max(0, ...members.map((m) => m.ring?.max ?? 0));
    if (ring) {
        any = true;
        minX = Math.min(minX, -ring); maxX = Math.max(maxX, ring);
        minY = Math.min(minY, -ring); maxY = Math.max(maxY, ring);
    }
    if (!any) { minX = -1; maxX = 1; minY = -1; maxY = 1; }
    const margin = 3;
    return { minX: minX - margin, maxX: maxX + margin, minY: minY - margin, maxY: maxY + margin };
}

/** The px corners of a cell, so a viewBox covers whatever the projection did. */
function extent(box, opts) {
    const xs = []; const ys = [];
    for (const dx of [box.minX, box.maxX + 1]) {
        for (const dy of [box.minY, box.maxY + 1]) {
            const p = project(dx - 0.5, dy - 0.5, opts);
            xs.push(p.x); ys.push(p.y);
        }
    }
    return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
}

function cellShape(dx, dy, opts, cls) {
    const c = project(dx, dy, opts);
    if (opts.projection === 'grid') {
        const h = HALF(opts.cell);
        return `<rect class="${cls}" x="${round(c.x - HALF(opts.cell))}" y="${round(c.y - h / 2)}" `
            + `width="${opts.cell}" height="${round(h)}" />`;
    }
    const hw = HALF(opts.cell); const hh = QUARTER(opts.cell);
    const pts = [[c.x, c.y - hh], [c.x + hw, c.y], [c.x, c.y + hh], [c.x - hw, c.y]]
        .map(([x, y]) => `${round(x)},${round(y)}`).join(' ');
    return `<polygon class="${cls}" points="${pts}" />`;
}

function footprint(m, opts, cls, opacity) {
    const w = m.foundation?.w ?? 1; const h = m.foundation?.h ?? 1;
    const { dx, dy } = m.offset;
    const common = `data-key="${esc(m.key)}" data-index="${m.index ?? ''}" data-w="${w}" data-h="${h}"`;
    if (opts.projection === 'grid') {
        const p = project(dx, dy, opts);
        const x = round(p.x - HALF(opts.cell));
        const y = round(p.y - QUARTER(opts.cell));
        return `<rect ${common} class="${cls}" width="${round(w * opts.cell)}" `
            + `height="${round(h * HALF(opts.cell))}" x="${x}" y="${y}" opacity="${opacity}" />`;
    }
    // Iso: the footprint is the diamond spanning the w x h block of cells.
    const corners = [
        project(dx - 0.5, dy - 0.5, opts),
        project(dx + w - 0.5, dy - 0.5, opts),
        project(dx + w - 0.5, dy + h - 0.5, opts),
        project(dx - 0.5, dy + h - 0.5, opts),
    ].map((p) => `${round(p.x)},${round(p.y)}`).join(' ');
    return `<polygon ${common} class="${cls}" points="${corners}" opacity="${opacity}" />`;
}

function unitGlyph(m, opts, cls, opacity) {
    const p = project(m.offset.dx, m.offset.dy, opts);
    const w = opts.cell * 0.52; const h = opts.cell * 0.34;
    return `<rect data-key="${esc(m.key)}" data-index="${m.index ?? ''}" data-w="1" data-h="1" `
        + `class="${cls}" width="${round(w)}" height="${round(h)}" x="${round(p.x - w / 2)}" `
        + `y="${round(p.y - h / 2)}" rx="${round(h / 3)}" opacity="${opacity}" />`;
}

function label(m, opts, opacity) {
    const p = project(m.offset.dx, m.offset.dy, opts);
    const y = p.y + (isBuilding(m) ? QUARTER(opts.cell) * (m.foundation?.h ?? 1) : QUARTER(opts.cell)) + 10;
    return `<text class="glyph-label" x="${round(p.x)}" y="${round(y)}" text-anchor="middle" opacity="${opacity}">`
        + `<tspan class="glyph-key" x="${round(p.x)}">${esc(memberId(m))}${m.frame ? '~' : ''}</tspan>`
        + `<tspan class="glyph-name" x="${round(p.x)}" dy="11">${esc(m.name ?? m.rules)}</tspan></text>`;
}

function ringGlyph(m, opts, opacity) {
    const r = (cells) => cells * HALF(opts.cell);
    const parts = [];
    for (const cells of [m.ring.min, m.ring.max]) {
        parts.push(`<circle data-key="${esc(m.key)}" class="glyph ring" stroke-dasharray="6 5" `
            + `cx="0" cy="0" r="${round(r(cells))}" fill="none" opacity="${opacity}" />`);
    }
    const y = r(m.ring.max) + 12;
    parts.push(`<text class="glyph-label" x="0" y="${round(y)}" text-anchor="middle" opacity="${opacity}">`
        + `<tspan class="glyph-key" x="0">${esc(m.key)}</tspan>`
        + `<tspan class="glyph-name" x="0" dy="11">${esc(m.name ?? m.rules)} ring ${m.ring.min}-${m.ring.max}</tspan></text>`);
    return parts.join('');
}

function anchorPoint(scene, key, opts) {
    const hits = (scene.members ?? []).filter((m) => m.key === key && m.offset);
    return hits.map((m) => {
        const w = isBuilding(m) ? (m.foundation?.w ?? 1) : 1;
        const h = isBuilding(m) ? (m.foundation?.h ?? 1) : 1;
        return project(m.offset.dx + (w - 1) / 2, m.offset.dy + (h - 1) / 2, opts);
    });
}

function arrow(cls, from, to, p0, p1, extra = '') {
    return `<line class="arrow ${cls}" data-from="${esc(from)}" data-to="${esc(to)}" `
        + `x1="${round(p0.x)}" y1="${round(p0.y)}" x2="${round(p1.x)}" y2="${round(p1.y)}" `
        + `marker-end="url(#arrow-${cls})" ${extra}/>`;
}

function actionLayer(scene, opts) {
    const step = scene.action;
    if (!step) return '';
    const out = [];
    if (step.kind === 'attack') {
        const targets = anchorPoint(scene, Array.isArray(step.to) ? step.to[0] : step.to, opts);
        const target = targets[0];
        if (target) {
            for (const key of asList(step.from)) {
                for (const p0 of anchorPoint(scene, key, opts)) {
                    out.push(arrow('attack', key, Array.isArray(step.to) ? step.to[0] : step.to, p0, target));
                }
            }
        }
    } else if (step.kind === 'order') {
        let target = null;
        let toName = '';
        if (step.target?.key) {
            target = anchorPoint(scene, step.target.key, opts)[0] ?? null;
            toName = step.target.key;
        } else if (step.target && step.target.dx != null) {
            target = project(step.target.dx, step.target.dy, opts);
            toName = `+(${step.target.dx},${step.target.dy})`;
        }
        if (target) {
            for (const key of asList(step.who)) {
                for (const p0 of anchorPoint(scene, key, opts)) {
                    out.push(arrow('order', key, toName, p0, target));
                    const mid = { x: (p0.x + target.x) / 2, y: (p0.y + target.y) / 2 };
                    out.push(`<text class="arrow-label" x="${round(mid.x)}" y="${round(mid.y - 4)}" `
                        + `text-anchor="middle">${esc(step.order ?? 'order')}</text>`);
                }
            }
        }
    }
    return out.join('');
}

/**
 * The scene as one SVG string. `projection` picks iso (the game's view) or
 * grid (easier to read offsets off); `cell` is the cell width in px at zoom 1.
 */
export function renderMap(scene, { projection = 'iso', cell = 60 } = {}) {
    const opts = { projection, cell };
    const members = scene.members ?? [];
    const focus = new Set(scene.focus ?? []);
    const frozen = new Set(scene.frozen ?? []);
    const box = bounds(members, scene.anchor);
    const ext = extent(box, opts);
    const pad = 16;
    const vb = [round(ext.x0 - pad), round(ext.y0 - pad),
        round(ext.x1 - ext.x0 + pad * 2), round(ext.y1 - ext.y0 + pad * 2)];

    const grid = [];
    for (let dy = box.minY; dy <= box.maxY; dy++) {
        for (let dx = box.minX; dx <= box.maxX; dx++) {
            grid.push(cellShape(dx, dy, opts, dx === 0 && dy === 0 ? 'cell cell-origin' : 'cell'));
        }
    }

    const spawning = scene.action?.kind === 'spawn'
        ? new Set((scene.action.members ?? []).map(memberId)) : new Set();

    const glyphs = [];
    for (const m of members) {
        const dim = focus.size && !focus.has(m.key);
        const opacity = dim ? 0.35 : 1;
        const cls = ['glyph', isBuilding(m) ? 'building' : 'unit', `house-${m.house}`,
            frozen.has(m.key) ? 'frozen' : '', spawning.has(memberId(m)) ? 'spawning' : '',
            focus.has(m.key) ? 'focused' : ''].filter(Boolean).join(' ');
        if (m.offset) {
            glyphs.push(isBuilding(m) ? footprint(m, opts, cls, opacity) : unitGlyph(m, opts, cls, opacity));
            glyphs.push(label(m, opts, opacity));
        } else if (m.ring) {
            glyphs.push(ringGlyph(m, opts, opacity));
        }
    }

    // The highlight ring for the steps that name keys rather than move them.
    const highlight = [];
    if (['stop', 'freeze', 'select', 'rebind', 'board'].includes(scene.action?.kind)) {
        for (const key of scene.focus ?? []) {
            for (const p of anchorPoint(scene, key, opts)) {
                highlight.push(`<circle class="highlight" data-key="${esc(key)}" cx="${round(p.x)}" `
                    + `cy="${round(p.y)}" r="${round(cell * 0.45)}" fill="none" />`);
            }
        }
    }

    const anchorLabel = scene.anchor?.kind === 'mcv' ? 'MCV' : 'anchor';
    const a = project(0, 0, opts);
    const anchorGlyph = `<g class="anchor-marker"><circle cx="${round(a.x)}" cy="${round(a.y)}" r="7" />`
        + `<text class="anchor-label" x="${round(a.x)}" y="${round(a.y - 11)}" text-anchor="middle">`
        + `${esc(anchorLabel)}</text></g>`;

    return `<svg class="map map-${projection}" xmlns="http://www.w3.org/2000/svg" `
        + `viewBox="${vb.join(' ')}" data-projection="${projection}" data-cell="${cell}">`
        + '<defs>'
        + '<marker id="arrow-attack" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" class="head-attack" /></marker>'
        + '<marker id="arrow-order" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" class="head-order" /></marker>'
        + '</defs>'
        + `<g class="cells">${grid.join('')}</g>`
        + anchorGlyph
        + `<g class="glyphs">${glyphs.join('')}</g>`
        + `<g class="highlights">${highlight.join('')}</g>`
        + `<g class="action">${actionLayer(scene, opts)}</g>`
        + '</svg>';
}

/**
 * The helper a member's tuple was spread from, read back off its `frame` line:
 * the name it is called by and the terms the run adds that this parse could not
 * evaluate. `cell = (dx, dy) => [dx + LEAN, dy - LEAN]` -> `cell` and `+LEAN`,
 * one entry per identifier, signed the way it first appears.
 */
export function helperFrame(frame) {
    const line = String(frame ?? '').trim();
    if (!line) return null;
    const name = line.match(/^([A-Za-z_$][\w$]*)/)?.[1] ?? 'helper';
    const parameters = (line.match(/\(([^)]*)\)/)?.[1] ?? '')
        .split(',').map((each) => each.trim()).filter(Boolean);
    const terms = [];
    for (const term of line.match(/[+-]\s*[A-Za-z_$][\w$.]*/g) ?? []) {
        const sign = term[0];
        const id = term.slice(1).trim();
        if (parameters.includes(id)) continue;
        if (terms.some((each) => each.slice(1) === id)) continue;
        terms.push(`${sign}${id}`);
    }
    return { name, terms };
}

const placement = (m) => {
    if (m.offset && m.frame) {
        const helper = helperFrame(m.frame);
        const added = helper.terms.length ? ` — ${helper.terms.join(' ')} at run time` : '';
        return `at ${helper.name}(${m.offset.dx}, ${m.offset.dy})${added}`;
    }
    if (m.offset) return `at anchor +(${m.offset.dx},${m.offset.dy})`;
    if (m.tile) return `at tile (${m.tile.rx},${m.tile.ry})`;
    if (m.ring) return `in a ring ${m.ring.min}-${m.ring.max} cells from the anchor`;
    if (m.tileText) return `at ${m.tileText} (computed at run time)`;
    return 'at a position computed at run time';
};

const clip = (text, max = 60) => {
    const line = String(text ?? '').split('\n')[0].trim();
    return line.length > max ? `${line.slice(0, max - 1)}…` : line;
};

const keyList = (keys) => (keys ?? []).map((k) => `\`${k}\``).join(', ');

/** One human-readable line per step, for the middle pane's list. */
export function describeStep(step, model) {
    if (!step) return '';
    switch (step.kind) {
        case 'spawn': {
            const members = step.members ?? [];
            const first = members[0];
            if (!first) return `spawn \`${step.key}\``;
            const count = members.length > 1 ? `${members.length}x ` : '';
            const where = members.length > 1 && members.every((m) => m.offset && !m.frame)
                ? `at anchor ${members.map((m) => `+(${m.offset.dx},${m.offset.dy})`).join(' ')}`
                : placement(first);
            const frozen = (step.freeze ?? []).includes(step.key) ? ', frozen' : '';
            return `spawn \`${step.key}\` — ${count}${first.name ?? first.rules} (${first.rules}), `
                + `${first.house}${frozen}, ${where}`;
        }
        case 'attack': {
            const from = asList(step.from).map((k) => `\`${k}\``).join(' and ');
            return `${from} attacks \`${step.to}\``;
        }
        case 'order': {
            const who = asList(step.who).map((k) => `\`${k}\``).join(' and ');
            const t = step.target?.key ? `\`${step.target.key}\``
                : step.target?.dx != null ? `+(${step.target.dx},${step.target.dy})`
                    : step.target?.text ?? '?';
            return `${who} ordered ${step.order} at ${t}`;
        }
        case 'stop': return `stop ${keyList(step.keys)}`;
        case 'freeze': return `freeze ${keyList(step.keys)}`;
        case 'select': return `select ${keyList(step.keys)}`;
        case 'rebind': return `rebind \`${step.to}\` from \`${step.from}\``;
        case 'board': return `\`${step.passenger}\` boards \`${step.transport}\``;
        case 'section': return `section: ${step.text}`;
        case 'caption': return `caption: ${step.text}`;
        case 'mark': return step.caption ? `mark the action — ${step.caption}` : 'mark the action';
        case 'frame': return `frame the cast (${step.via})`;
        case 'expect': {
            const ac = (step.ac ?? []).length ? ` ${step.ac.join(', ')}` : '';
            // The message usually opens with its own "AC-1: " -- the ids are
            // already in front, so the prefix is dropped rather than doubled.
            const text = (step.text ?? '').replace(/^(?:AC-\d+(?:,\s*)?)+:\s*/, '');
            return `expect${ac}: ${text}`;
        }
        case 'code': {
            const spawns = step.spawnsInPage ? ', spawns in-page' : '';
            const head = clip(step.comment || step.excerpt || '');
            return `code (${step.lines} lines${spawns})${head ? `: ${head}` : ''}`;
        }
        default: return `${step.kind}${step.text ? `: ${step.text}` : ''}`;
    }
}
