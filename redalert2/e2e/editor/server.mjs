// The scenario editor's server: static UI out of ui/, and a small JSON api over
// the extractor. Run it with `bun run e2e:editor` (E2E_EDITOR_PORT, default 4070).
//
// Every scenario is re-extracted on the request that asks for it, so an edit
// made in an editor shows up on a reload without restarting anything.
//
// The data half (extract/rules/apply/prompt) is imported lazily: the server
// starts and serves the UI even before those modules exist, and an api call
// that needs them answers 503 naming the missing file rather than dying.
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, resolve, extname, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const UI_DIR = join(HERE, 'ui');
const E2E_DIR = resolve(HERE, '..');
const SCENARIOS_DIR = join(E2E_DIR, 'scenarios');
const REPO_DIR = resolve(E2E_DIR, '..');

const PORT = Number(process.env.E2E_EDITOR_PORT ?? 4070);

// The rules ini pair lives in the decompile cache of the MAIN checkout;
// rules.mjs resolves it (E2E_RULES_DIR overrides), so the server passes nothing.

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.ico': 'image/x-icon',
};

class HttpError extends Error {
    constructor(status, message) { super(message); this.status = status; }
}

const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
});

/** The data half, loaded on first use. Missing modules become a 503, not a crash. */
let dataHalf = null;
async function data() {
    if (dataHalf) return dataHalf;
    const need = async (file) => {
        try {
            return await import(`./${file}`);
        } catch (e) {
            throw new HttpError(503, `e2e/editor/${file} is not there yet (${e.message})`);
        }
    };
    const [extract, rulesMod, apply, prompt] = await Promise.all([
        need('extract.mjs'), need('rules.mjs'), need('apply.mjs'), need('prompt.mjs'),
    ]);
    const rules = await rulesMod.loadRules();
    dataHalf = { ...extract, ...apply, ...prompt, loadRules: rulesMod.loadRules, rules };
    return dataHalf;
}

/** Scenario names taken from the directory listing -- never from the request. */
async function scenarioNames() {
    const files = await readdir(SCENARIOS_DIR);
    return files.filter((f) => f.endsWith('.mjs')).map((f) => f.slice(0, -4)).sort();
}

async function scenarioFile(name) {
    const names = await scenarioNames();
    if (!names.includes(name)) throw new HttpError(404, `no scenario named "${name}"`);
    return join(SCENARIOS_DIR, `${name}.mjs`);
}

async function serveStatic(pathname) {
    const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/(ui\/)?/, '');
    const file = resolve(UI_DIR, rel);
    // Path traversal: anything resolving outside ui/ is a 403, and a directory
    // is never listed.
    if (file !== UI_DIR && !file.startsWith(UI_DIR + (process.platform === 'win32' ? '\\' : '/'))) {
        return json({ error: 'forbidden' }, 403);
    }
    let info;
    try {
        info = await stat(file);
    } catch {
        return json({ error: `no such file: ${rel}` }, 404);
    }
    if (info.isDirectory()) return json({ error: 'forbidden' }, 403);
    const body = await readFile(file);
    return new Response(body, {
        headers: {
            'content-type': TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream',
            'cache-control': 'no-store',
        },
    });
}

async function api(request, url) {
    const path = url.pathname;

    if (path === '/api/rules') {
        const { rules } = await data();
        return json({ available: !!rules.available, dir: rules.dir });
    }

    if (path === '/api/scenarios') {
        const { extractAll, rules } = await data();
        const models = await extractAll(SCENARIOS_DIR, { rules });
        return json(models.map((m) => ({
            name: m.name,
            description: m.description ?? '',
            steps: (m.steps ?? []).length,
            warnings: (m.warnings ?? []).length,
        })));
    }

    const one = path.match(/^\/api\/scenario\/([^/]+)$/);
    if (one && request.method === 'GET') {
        const { extractScenario, rules } = await data();
        const file = await scenarioFile(decodeURIComponent(one[1]));
        return json(await extractScenario(file, { rules }));
    }

    const applyRoute = path.match(/^\/api\/scenario\/([^/]+)\/apply$/);
    if (applyRoute && request.method === 'POST') {
        const { applyToFile, rules } = await data();
        const file = await scenarioFile(decodeURIComponent(applyRoute[1]));
        const body = await request.json().catch(() => { throw new HttpError(400, 'body is not JSON'); });
        const edits = body?.edits;
        if (!Array.isArray(edits) || edits.length === 0) throw new HttpError(400, 'edits: expected a non-empty array');
        for (const edit of edits) {
            if (!Array.isArray(edit?.span) || edit.span.length !== 2
                || !Number.isInteger(edit.span[0]) || !Number.isInteger(edit.span[1])) {
                throw new HttpError(400, `edit span must be [start, end] integers, got ${JSON.stringify(edit?.span)}`);
            }
            // Only an integer may land in a cell-offset literal; anything else
            // would be text spliced into a source file.
            if (!Number.isInteger(edit.value)) {
                throw new HttpError(400, `edit value must be an integer, got ${JSON.stringify(edit.value)}`);
            }
        }
        return json(await applyToFile(file, edits, { rules }));
    }

    const promptRoute = path.match(/^\/api\/scenario\/([^/]+)\/prompt$/);
    if (promptRoute && request.method === 'POST') {
        const { buildPrompt, extractScenario, rules } = await data();
        const file = await scenarioFile(decodeURIComponent(promptRoute[1]));
        const body = await request.json().catch(() => ({}));
        const model = await extractScenario(file, { rules });
        return json({ prompt: buildPrompt(model, { edits: body?.edits ?? [], notes: body?.notes ?? [] }) });
    }

    throw new HttpError(404, `no route for ${request.method} ${path}`);
}

const server = Bun.serve({
    port: PORT,
    hostname: '127.0.0.1',
    async fetch(request) {
        const url = new URL(request.url);
        try {
            if (url.pathname.startsWith('/api/')) return await api(request, url);
            if (request.method !== 'GET') throw new HttpError(405, `${request.method} not allowed`);
            return await serveStatic(url.pathname);
        } catch (e) {
            // Never let a bad request take the server down; the message is the answer.
            const status = e instanceof HttpError ? e.status : 500;
            if (status === 500) console.error('[editor]', e);
            return json({ error: e?.message ?? String(e) }, status);
        }
    },
});

console.log(`scenario editor on http://127.0.0.1:${server.port}/  (scenarios: ${SCENARIOS_DIR}; rules from rules.mjs)`);
