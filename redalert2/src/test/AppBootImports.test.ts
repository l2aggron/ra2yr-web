import { expect, test } from 'bun:test';
import { join } from 'node:path';

// The other tests import single modules, each in its own order. Only the entry order of the page shows an import
// cycle that reads a class before its module has run (2026-12-25: 6092 green tests and a page that did not start).
test('the modules of the page load in the order of src/main.tsx', () => {
    const { stdout, stderr } = Bun.spawnSync([process.execPath, join(import.meta.dir, 'support/bootProbe.ts')], {
        cwd: join(import.meta.dir, '../..'),
    });
    const output = stdout.toString() + stderr.toString();
    expect(output.includes('boot: loaded') ? 'boot: loaded' : output.slice(-1500)).toBe('boot: loaded');
}, 60000);
