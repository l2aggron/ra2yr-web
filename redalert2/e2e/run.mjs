#!/usr/bin/env bun
// Runner for the live scenarios: `bun run e2e [--list] [name ...]`.
//
// It drives a browser against a dev server it does NOT start -- the server is
// the operator's (or the agent's) and is shared with a live session, so the
// runner only checks that E2E_PORT answers and prints the command otherwise.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { config, pageUrl, serverCommand } from './lib/config.mjs';
import { launch, toMenu, toSkirmish } from './lib/browser.mjs';
import { sample } from './lib/game.mjs';
import { expect, table, section, log, ExpectationFailed } from './lib/report.mjs';

const scenariosDir = path.join(config.e2eDir, 'scenarios');

const discover = () =>
    fs.readdirSync(scenariosDir)
        .filter((file) => file.endsWith('.mjs'))
        .map((file) => ({ name: file.slice(0, -4), file: path.join(scenariosDir, file) }))
        .sort((a, b) => a.name.localeCompare(b.name));

const load = async (entry) => ({ ...entry, module: await import(pathToFileURL(entry.file).href) });

async function serverIsUp() {
    try {
        const response = await fetch(pageUrl(''), { signal: AbortSignal.timeout(5000) });
        return response.ok;
    } catch (error) {
        log(`  (${config.host}:${config.port} did not answer: ${error})`);
        return false;
    }
}

async function runScenario(entry) {
    const { name, module } = entry;
    const boot = module.boot ?? 'skirmish';
    console.log(`\n=== ${name} — ${module.description}`);
    const { context, page } = await launch({ profile: name, log: module.consoleFilter ?? null });
    try {
        if (boot !== 'none') {
            log(`  menu: ${(await toMenu(page)).slice(0, 100)}`);
            if (boot === 'skirmish') {
                await toSkirmish(page);
                log('  skirmish running');
            }
        }
        await module.run({ page, context, config, expect, table, section, log, sample });
        console.log(`=== ${name}: PASS`);
        return true;
    } catch (error) {
        const reason = error instanceof ExpectationFailed
            ? `expectation failed: ${error.message}`
            : `error: ${error?.stack ?? error}`;
        console.log(`=== ${name}: FAIL — ${reason}`);
        return false;
    } finally {
        await context.close();
    }
}

const argv = process.argv.slice(2);

if (argv.includes('--help') || argv.includes('-h')) {
    console.log(`usage: bun run e2e [--list] [scenario ...]

Runs live scenarios against a dev server on E2E_PORT (default ${config.port}).
No argument runs every scenario, one browser at a time.

env: E2E_PORT E2E_HOST E2E_DSF E2E_WINDOW E2E_HEADLESS E2E_SAMPLE_MS
     E2E_BOOT_TIMEOUT_MS E2E_PROFILES_DIR E2E_GAMERES_DIR`);
    process.exit(0);
}

const all = discover();

if (argv.includes('--list')) {
    for (const entry of await Promise.all(all.map(load))) {
        console.log(`${entry.name.padEnd(24)} ${entry.module.description}`);
    }
    process.exit(0);
}

const wanted = argv.filter((arg) => !arg.startsWith('-'));
const unknown = wanted.filter((name) => !all.some((entry) => entry.name === name));
if (unknown.length) {
    console.error(`unknown scenario(s): ${unknown.join(', ')}`);
    console.error(`known: ${all.map((entry) => entry.name).join(', ')}`);
    process.exit(2);
}

const selected = wanted.length ? all.filter((entry) => wanted.includes(entry.name)) : all;

console.log(`e2e: ${selected.length} scenario(s) against ${pageUrl('')} `
    + `(dsf=${config.dsf ?? 'os'}, window=${config.window}, headless=${config.headless})`);

if (!(await serverIsUp())) {
    console.error(`\nNo dev server on ${pageUrl('')}.`);
    console.error('Start one from redalert2/ (detached, stdout to a file) and re-run:\n');
    console.error(`  ${serverCommand()}\n`);
    console.error('Port 4000 is the operator\'s server; pick your own with E2E_PORT.');
    process.exit(1);
}

const failed = [];
for (const entry of selected) {
    const ok = await runScenario(await load(entry));
    if (!ok) failed.push(entry.name);
}

console.log(`\ne2e: ${selected.length - failed.length}/${selected.length} passed`
    + (failed.length ? `, failed: ${failed.join(', ')}` : ''));
process.exit(failed.length ? 1 : 0);
