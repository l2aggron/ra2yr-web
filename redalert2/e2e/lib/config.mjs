// Runtime knobs for the live scenarios. Nothing here is a per-session constant:
// every value comes from the environment so the same scenario runs against any
// agent's dev server, on any display scale, headed or headless.
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const num = (value, fallback) =>
    value === undefined || value === '' ? fallback : Number(value);
const bool = (value) => /^(1|true|yes|on)$/i.test(value ?? '');

const e2eDir = path.resolve(fileURLToPath(import.meta.url), '..', '..');
const repoRoot = path.resolve(e2eDir, '..', '..');

export const config = {
    host: process.env.E2E_HOST ?? 'localhost',
    port: num(process.env.E2E_PORT, 4060),
    // --force-device-scale-factor; unset means "whatever the OS says"
    dsf: process.env.E2E_DSF ? Number(process.env.E2E_DSF) : null,
    window: process.env.E2E_WINDOW ?? '1366,768',
    headless: bool(process.env.E2E_HEADLESS),
    // Persistent profiles keep the OPFS seed of gameres-export between runs
    // (?shell=1 reseeds from scratch otherwise, ~1 min per run).
    profilesDir: process.env.E2E_PROFILES_DIR ?? path.join(e2eDir, '.profiles'),
    // Boot from a cold profile has to unpack the game resources.
    bootTimeoutMs: num(process.env.E2E_BOOT_TIMEOUT_MS, 600_000),
    // Sampling period the scenarios use unless they override it.
    sampleMs: num(process.env.E2E_SAMPLE_MS, 1000),
    // Only used to print the dev-server command when the port does not answer.
    gameresDir: process.env.E2E_GAMERES_DIR ?? path.join(repoRoot, 'gameres-export'),
    repoRoot,
    e2eDir,
};

export const pageUrl = (query = '?shell=1') =>
    `http://${config.host}:${config.port}/${query}`;

export const serverCommand = () =>
    `RA2_HTTP=1 RA2_GAMERES_DIR="${config.gameresDir}" bun --bun vite --port ${config.port}`;
