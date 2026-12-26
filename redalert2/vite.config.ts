import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import basicSsl from '@vitejs/plugin-basic-ssl';
import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';
const devPort = 4000;
// The LAN handshake compares this id (src/network/lan/NetIdentity.ts): two peers on different
// builds refuse each other instead of playing into a desync.
// ceiling: a dirty tree gets the same id as its HEAD commit; commit before a network playtest.
const buildId = (() => {
    const { version } = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'));
    let sha = 'nogit';
    try {
        sha = execSync('git rev-parse --short HEAD', { cwd: __dirname, stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    }
    catch (e) {
        console.warn('[vite.config] git rev-parse failed, build id gets "nogit":', (e as Error).message);
    }
    return `${version}+${sha}`;
})();
// Mirrors the iOS shell's ra2app://app/gameres/ mount so the ?shell code path
// (first-launch asset seeding) is testable in a desktop browser.
// RA2_GAMERES_DIR lets a worktree serve the main tree's imported assets
// instead of duplicating the ~720MB tree per branch.
const gameResDir = process.env.RA2_GAMERES_DIR
    ? path.resolve(process.env.RA2_GAMERES_DIR)
    : path.resolve(__dirname, '../gameres-export');
const serveGameResDev = (): Plugin => ({
    name: 'serve-gameres-dev',
    configureServer(server) {
        server.middlewares.use('/gameres', (req, res, next) => {
            const relPath = decodeURIComponent((req.url ?? '/').split('?')[0]).replace(/^\/+/, '');
            const filePath = path.join(gameResDir, relPath);
            if (!filePath.startsWith(gameResDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
                next();
                return;
            }
            if (filePath.endsWith('.webm')) {
                const size = fs.statSync(filePath).size;
                res.setHeader('Content-Type', 'video/webm');
                res.setHeader('Accept-Ranges', 'bytes');
                const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
                if (range) {
                    const start = Number(range[1]);
                    const end = Math.min(Number(range[2] || size - 1), size - 1);
                    if (start > end) {
                        res.writeHead(416, { 'Content-Range': 'bytes */' + size }).end();
                        return;
                    }
                    res.writeHead(206, {
                        'Content-Range': "bytes " + start + "-" + end + "/" + size,
                        'Content-Length': end - start + 1,
                    });
                    fs.createReadStream(filePath, { start, end }).pipe(res);
                    return;
                }
            } else res.setHeader('Content-Type', filePath.endsWith('.json') ? 'application/json' : 'application/octet-stream');
            res.setHeader('Content-Length', fs.statSync(filePath).size);
            fs.createReadStream(filePath).pipe(res);
        });
    },
});
const manualHttpsConfig = fs.existsSync('./certs/server.key') && fs.existsSync('./certs/server.crt')
    ? { key: fs.readFileSync('./certs/server.key'), cert: fs.readFileSync('./certs/server.crt') }
    : undefined;
// http://localhost is still a secure context, so SharedArrayBuffer keeps working
// with the COOP/COEP headers below. Used for embedded-browser dev and the iOS shell.
const useHttp = !!process.env.RA2_HTTP;
export default defineConfig({
    define: { __RA2_BUILD_ID__: JSON.stringify(buildId) },
    plugins: [react(), serveGameResDev(), ...(manualHttpsConfig || useHttp ? [] : [basicSsl()])],
    server: {
        host: '0.0.0.0',
        port: devPort,
        strictPort: true,
        https: useHttp ? undefined : (manualHttpsConfig ?? {}),
        watch: {
            // The live scenarios park Chromium profiles and recordings INSIDE this
            // root, and a seeded profile is ~1 GB of OPFS in tens of thousands of
            // files that churn for as long as a browser is up. Watching that costs
            // the dev server its event loop, and the only symptom is the server
            // going slow: measured 2026-09-21, writing 20 000 files under
            // e2e/.profiles took this server from 323 MB/s to 3.75 MB/s on the same
            // file, and the server that ran a 42-scenario sweep sat at 1.67 MB/s
            // burning 285% of a core while idle. The 720 MB OPFS seed then needs
            // 7-12 minutes against a 300 s boot timeout, so every cold profile times
            // out mid-seed and leaves a partial one behind for the next scenario to
            // add to. Nothing under these paths is ever a source file.
            // The OPFS blob store (e2e/lib/profileStore.mjs) is the same bytes again,
            // hard-linked: a dedupe pass links hundreds of MB into it after every
            // scenario.
            // Globs mirror .gitignore's `e2e/.profiles*/`, `e2e/out*/` and `e2e/.opfs-blobs/`.
            ignored: ['**/e2e/.profiles*/**', '**/e2e/out*/**', '**/e2e/.opfs-blobs/**'],
        },
        headers: {
            'Cross-Origin-Embedder-Policy': 'require-corp',
            'Cross-Origin-Opener-Policy': 'same-origin',
        },
        fs: {
            allow: ['..']
        }
    },
    preview: {
        host: '0.0.0.0',
        port: devPort,
        strictPort: true,
    },
    resolve: {
        // Array form so `three` can match as an exact regex and leave `three/...` subpaths alone.
        // three.meshline's UMD wrapper does require('three'), which three's `exports` sends to
        // build/three.cjs while every import goes to build/three.module.js: two copies load.
        // Pinning the bare specifier to the module build keeps one instance (SPEC-BUN-1).
        alias: [
            { find: '@', replacement: '/src' },
            { find: /^three$/, replacement: path.resolve(__dirname, 'node_modules/three/build/three.module.js') }
        ]
    },
    optimizeDeps: {
        exclude: ['7z-wasm', '@ffmpeg/ffmpeg'],
        include: []
    },
    worker: {
        format: 'es'
    },
    assetsInclude: ['**/*.wasm']
});
