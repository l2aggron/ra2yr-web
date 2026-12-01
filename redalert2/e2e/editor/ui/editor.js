// The browser half: fetches Models from the server, drives render.mjs, and
// turns drags into edits. Every geometric decision lives in render.mjs; this
// file only wires the DOM to it.
import { sceneAt, renderMap, describeStep, trayMembers, helperFrame, spanEdits, project, unproject }
    from './render.mjs';

const $ = (id) => document.getElementById(id);
const CELL = 60;

const state = {
    list: [],
    model: null,
    stepId: null,
    projection: 'iso',
    zoom: 1,
    edits: new Map(),   // `${key}#${index}` -> { key, index, from, to, spans }
};

// ---------------------------------------------------------------- utilities

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// `key` in a describeStep line becomes monospace; everything else is escaped.
const withCode = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>');
const memberId = (m) => `${m.key}#${m.index ?? ''}`;

async function api(path, init) {
    const res = await fetch(path, init);
    let body = null;
    try { body = await res.json(); } catch { /* an empty or non-JSON body: res.ok decides */ }
    if (!res.ok) throw new Error(body?.error ?? `${res.status} ${res.statusText}`);
    return body;
}

function banner(text) {
    const el = $('banner');
    el.hidden = !text;
    el.textContent = text ?? '';
}

// Notes live in this browser only, keyed by scenario and step.
const notesKey = (name) => `ra2-editor-notes:${name}`;
function loadNotes(name) {
    try { return JSON.parse(localStorage.getItem(notesKey(name)) ?? '{}'); } catch { return {}; }
}
function saveNote(name, stepId, text) {
    const all = loadNotes(name);
    if (text) all[stepId] = text; else delete all[stepId];
    localStorage.setItem(notesKey(name), JSON.stringify(all));
}

// --------------------------------------------------------------- scenarios

async function loadList() {
    try {
        state.list = await api('/api/scenarios');
        banner('');
    } catch (e) {
        // No stand-in data: an editor that draws something other than the
        // files would be worse than one that says why it cannot.
        state.list = [];
        banner(`could not list the scenarios: ${e.message}`);
    }
    renderList();
    if (state.list.length) selectScenario(state.list[0].name);
}

function renderList() {
    const needle = $('filter').value.trim().toLowerCase();
    const ul = $('scenarios');
    ul.innerHTML = '';
    for (const s of state.list) {
        if (needle && !`${s.name} ${s.description}`.toLowerCase().includes(needle)) continue;
        const li = document.createElement('li');
        li.className = s.name === state.model?.name ? 'on' : '';
        li.innerHTML = `<div class="s-name">${esc(s.name)}</div>`
            + `<div class="s-desc">${esc(s.description)}</div>`
            + (s.warnings ? `<div class="s-warn">${s.warnings} warning(s)</div>` : '');
        li.onclick = () => selectScenario(s.name);
        ul.append(li);
    }
}

async function selectScenario(name) {
    state.edits.clear();
    try {
        state.model = await api(`/api/scenario/${encodeURIComponent(name)}`);
    } catch (e) {
        banner(`could not read ${name}: ${e.message}`);
        return;
    }
    state.stepId = state.model.steps[0]?.id ?? null;
    renderAll();
}

// ------------------------------------------------------------------- steps

function renderSteps() {
    const ol = $('steps');
    ol.innerHTML = '';
    const notes = loadNotes(state.model.name);
    state.model.steps.forEach((step, i) => {
        const li = document.createElement('li');
        li.dataset.id = step.id;
        li.className = step.id === state.stepId ? 'on' : '';
        const chips = (step.ac ?? []).map((a) => `<span class="chip">${esc(a)}</span>`).join('');
        const note = notes[step.id] ? ' <span class="note-dot" title="has a note">note</span>' : '';
        li.innerHTML = `<span class="n">${i + 1}</span>`
            + `<span class="tag ${esc(step.kind)}">${esc(step.kind)}</span>`
            + `<span class="text">${chips}${withCode(describeStep(step, state.model))}${note}`
            + (step.context ? `<div class="ctx">${esc(step.context)}</div>` : '')
            + '</span>';
        li.onclick = () => selectStep(step.id);
        ol.append(li);
    });
}

function selectStep(id) {
    state.stepId = id;
    renderSteps();
    renderMapPane();
    renderNote();
    refreshPrompt();
    const li = $('steps').querySelector('li.on');
    li?.scrollIntoView({ block: 'nearest' });
}

function moveSelection(delta) {
    const steps = state.model?.steps ?? [];
    const at = steps.findIndex((s) => s.id === state.stepId);
    const next = steps[Math.min(steps.length - 1, Math.max(0, at + delta))];
    if (next) selectStep(next.id);
}

// --------------------------------------------------------------------- map

/** The scene with the pending edits folded in, so the map shows what a drag did. */
function currentScene() {
    const scene = sceneAt(state.model, state.stepId);
    scene.members = scene.members.map((m) => {
        const edit = state.edits.get(memberId(m));
        return edit ? { ...m, offset: { ...edit.to } } : m;
    });
    return scene;
}

function renderMapPane() {
    const scene = currentScene();
    const host = $('map');
    host.innerHTML = renderMap(scene, { projection: state.projection, cell: CELL });
    const svg = host.querySelector('svg');
    const [, , w, h] = svg.getAttribute('viewBox').split(' ').map(Number);
    svg.setAttribute('width', Math.round(w * state.zoom));
    svg.setAttribute('height', Math.round(h * state.zoom));

    // Say what can be dragged and what cannot, on the glyph itself.
    for (const el of svg.querySelectorAll('.glyph[data-key]')) {
        const m = memberOf(scene, el);
        if (!m) continue;
        const draggable = !!(m.offset && m.spans);
        el.classList.add(draggable ? 'draggable' : 'fixed');
        const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
        title.textContent = draggable
            ? `${m.key} — drag to move (rewrites the literals in the file)`
                + (m.frame ? `; the file says ${m.frame}, so the run shifts it further` : '')
            : 'position computed at run time — describe the change in the note';
        el.append(title);
    }
    renderTray(scene);
    renderDetail();
}

function memberOf(scene, el) {
    const key = el.getAttribute('data-key');
    const idxAttr = el.getAttribute('data-index');
    const index = idxAttr === '' || idxAttr === null ? null : Number(idxAttr);
    return scene.members.find((m) => m.key === key && (m.index ?? null) === index);
}

function renderTray(scene) {
    const tray = trayMembers(scene);
    $('tray').hidden = tray.length === 0;
    $('tray-list').innerHTML = tray.map((m) =>
        `<li>${esc(m.key)} · ${esc(m.rules)} · ${esc(m.tileText ?? 'computed at run time')}</li>`).join('');
}

function renderDetail() {
    const step = state.model.steps.find((s) => s.id === state.stepId);
    const parts = [];
    if (step?.kind === 'expect') {
        parts.push(`<h2>expect ${esc((step.ac ?? []).join(', '))}</h2><pre>${esc(step.text)}</pre>`);
    }
    if (step?.kind === 'code') {
        parts.push(`<h2>code — ${step.lines} lines${step.spawnsInPage ? ', spawns in-page' : ''}</h2>`);
        if (step.comment) parts.push(`<pre>${esc(step.comment)}</pre>`);
        if (step.excerpt) parts.push(`<pre>${esc(step.excerpt)}</pre>`);
    }
    if (step?.kind === 'spawn') {
        // A helper-frame member's offsets are the helper's numbers, not the
        // anchor's: say so where the drag happens, or a reader reads the map
        // as absolute cells.
        const framed = (step.members ?? []).filter((m) => m.frame);
        if (framed.length) {
            const frames = [...new Set(framed.map((m) => m.frame))];
            const terms = helperFrame(framed[0].frame)?.terms ?? [];
            parts.push(`<h2>helper frame</h2><pre>${esc(frames.join('\n'))}</pre>`);
            parts.push(`<p class="muted">the offsets on the map are this helper's arguments`
                + `${terms.length ? ` — the run adds ${esc(terms.join(' '))}` : ''}, `
                + 'and a drag rewrites them.</p>');
        }
    }
    if (step?.context) parts.push(`<h2>context</h2><pre>${esc(step.context)}</pre>`);
    $('detail').innerHTML = parts.join('');
    $('warnings').innerHTML = (state.model.warnings ?? []).map((w) => `<li>${esc(w)}</li>`).join('');
}

// ------------------------------------------------------------------ drag

function svgPoint(svg, evt) {
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const p = new DOMPoint(evt.clientX, evt.clientY).matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
}

function startDrag(evt) {
    const el = evt.target.closest?.('.glyph[data-key]');
    if (!el) return;
    // The map is re-rendered on every move, so the SVG element is re-read each
    // time: a detached node answers getScreenCTM() with null and the drag would
    // silently jump to the origin.
    const svg = () => $('map').querySelector('svg');
    const scene = currentScene();
    const m = memberOf(scene, el);
    if (!m || !m.offset || !m.spans) return;

    const opts = { projection: state.projection, cell: CELL };
    const at = (e) => { const p = svgPoint(svg(), e); return unproject(p.x, p.y, opts); };
    const grabbed = at(evt);
    const origin = { ...m.offset };
    const base = state.edits.get(memberId(m))?.from ?? origin;
    evt.preventDefault();

    const move = (e) => {
        const now = at(e);
        const to = { dx: origin.dx + (now.dx - grabbed.dx), dy: origin.dy + (now.dy - grabbed.dy) };
        recordEdit(m, base, to);
        renderMapPane();
    };
    const up = () => {
        window.removeEventListener('pointermove', move);
        window.removeEventListener('pointerup', up);
        renderEdits();
        refreshPrompt();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
}

function recordEdit(m, from, to) {
    const id = memberId(m);
    if (to.dx === from.dx && to.dy === from.dy) state.edits.delete(id);
    else state.edits.set(id, { key: m.key, index: m.index ?? null, from, to, spans: m.spans });
    renderEdits();
}

function renderEdits() {
    const ul = $('edits');
    const items = [...state.edits.values()];
    $('apply').disabled = items.length === 0;
    if (!items.length) {
        ul.innerHTML = '<li class="muted">drag a member on the map</li>';
        return;
    }
    ul.innerHTML = items.map((e) => {
        const shared = e.spans?.sharedWith?.length
            ? `<div class="warn">the same literal places ${e.spans.sharedWith.join(', ')}</div>` : '';
        const who = e.index == null ? e.key : `${e.key}[${e.index}]`;
        return `<li>${esc(who)}: +(${e.from.dx},${e.from.dy}) → +(${e.to.dx},${e.to.dy})${shared}</li>`;
    }).join('');
}

// The rule lives in render.mjs so it is unit-tested (ui.test.mjs) rather than
// re-derived here.
const editPayload = () => spanEdits([...state.edits.values()]);

async function applyEdits() {
    $('apply-error').textContent = '';
    try {
        const model = await api(`/api/scenario/${encodeURIComponent(state.model.name)}/apply`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ edits: editPayload() }),
        });
        state.model = model;
        state.edits.clear();
        renderAll();
    } catch (e) {
        // The server's message verbatim: it names the literal it could not rewrite.
        $('apply-error').textContent = e.message;
    }
}

// ------------------------------------------------------------------ prompt

// The prompt comes from the server (POST /api/scenario/:name/prompt), so the
// wording lives in prompt.mjs alone and is never re-implemented here. The local
// fallback below is used only while that module is missing, and says so.
async function refreshPrompt() {
    const notes = loadNotes(state.model.name);
    const edits = [...state.edits.values()];
    // notes go over as a list (buildPrompt iterates them), each carrying the
    // step it belongs to and the line the step reads as.
    const noteList = Object.entries(notes).map(([stepId, text]) => ({
        stepId, text, step: describeStep(state.model.steps.find((s) => s.id === stepId), state.model),
    }));
    try {
        const { prompt } = await api(`/api/scenario/${encodeURIComponent(state.model.name)}/prompt`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ edits, notes: noteList }),
        });
        $('prompt').textContent = prompt;
    } catch (e) {
        $('prompt').textContent = localPrompt(edits, notes, e.message);
    }
}

function localPrompt(edits, notes, why) {
    const lines = [`(local fallback — prompt.mjs unavailable: ${why})`, '',
        `Scenario ${state.model.name} (${state.model.file}):`];
    for (const e of edits) {
        const who = e.index == null ? e.key : `${e.key}[${e.index}]`;
        lines.push(`- move ${who} from +(${e.from.dx},${e.from.dy}) to +(${e.to.dx},${e.to.dy})`);
    }
    for (const [id, text] of Object.entries(notes)) {
        const step = state.model.steps.find((s) => s.id === id);
        lines.push(`- at "${describeStep(step, state.model)}": ${text}`);
    }
    if (!edits.length && !Object.keys(notes).length) lines.push('- (no edits and no notes yet)');
    return lines.join('\n');
}

function renderNote() {
    const notes = loadNotes(state.model.name);
    // The step's number in the list (1-based), not its internal id, which counts from 0.
    const at = state.model.steps.findIndex((s) => s.id === state.stepId);
    $('note-step').textContent = at < 0 ? '—' : String(at + 1);
    $('note').value = notes[state.stepId] ?? '';
}

// ------------------------------------------------------------------ render

function renderAll() {
    $('scenario-name').textContent = state.model.name;
    $('header-comment').textContent = state.model.header ?? '';
    renderList();
    renderSteps();
    renderMapPane();
    renderEdits();
    renderNote();
    refreshPrompt();
}

function setProjection(p) {
    state.projection = p;
    $('proj-iso').classList.toggle('on', p === 'iso');
    $('proj-grid').classList.toggle('on', p === 'grid');
    renderMapPane();
}

function setZoom(z) {
    state.zoom = Math.min(3, Math.max(0.25, Math.round(z * 100) / 100));
    $('zoom-level').textContent = `${Math.round(state.zoom * 100)}%`;
    renderMapPane();
}

// -------------------------------------------------------------------- wire

$('filter').addEventListener('input', renderList);
$('why-toggle').addEventListener('click', () => {
    const pre = $('header-comment');
    pre.hidden = !pre.hidden;
    $('why-toggle').setAttribute('aria-expanded', String(!pre.hidden));
});
$('proj-iso').addEventListener('click', () => setProjection('iso'));
$('proj-grid').addEventListener('click', () => setProjection('grid'));
$('zoom-in').addEventListener('click', () => setZoom(state.zoom * 1.25));
$('zoom-out').addEventListener('click', () => setZoom(state.zoom / 1.25));
$('map').addEventListener('pointerdown', startDrag);
$('apply').addEventListener('click', applyEdits);
$('copy-prompt').addEventListener('click', async () => {
    await refreshPrompt();
    try {
        await navigator.clipboard.writeText($('prompt').textContent);
        $('apply-error').textContent = '';
    } catch (e) {
        // Clipboard access can be refused; the <pre> is selectable, so say that.
        $('apply-error').textContent = `clipboard refused (${e.message}) — select the text below`;
    }
});
$('note').addEventListener('input', () => {
    if (!state.model || !state.stepId) return;
    saveNote(state.model.name, state.stepId, $('note').value.trim());
    renderSteps();
    refreshPrompt();
});
document.addEventListener('keydown', (e) => {
    if (e.target.matches('input, textarea')) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); moveSelection(1); }
    if (e.key === 'ArrowUp') { e.preventDefault(); moveSelection(-1); }
});

api('/api/rules')
    .then((r) => { $('rules-state').textContent = `rules: ${r.available ? r.dir : 'unavailable'}`; })
    .catch((e) => { $('rules-state').textContent = `rules: ${e.message}`; });

loadList();

// Exposed for hand-poking in the console; nothing in the UI reads it.
window.__editor = { state, project, unproject, sceneAt, renderMap, describeStep };
