import { LocalPrefs, StorageKey } from '../LocalPrefs';
import { GameResSource } from '../engine/gameRes/GameResSource';

declare global {
    interface Window {
        __RA2_SHELL__?: { platform: string; version: string };
        __ra2seed?: SeedProgress;
    }
}

interface SeedManifest {
    files: { path: string; size: number }[];
}

/**
 * What the seed has copied so far, published for anything watching the boot.
 *
 * `copiedBytes` counts skipped files whole and streaming ones chunk by chunk, so
 * it advances while a single big file copies -- which matters because two files
 * carry 64% of the bundle (ra2.mix 269 MB, ra2md.mix 195 MB). A counter that only
 * moved between files stood still for minutes on those two, and a watcher could
 * not tell that from a hang. `at` is the wall clock of the last advance.
 */
export interface SeedProgress {
    copiedBytes: number;
    totalBytes: number;
    /** The file being copied, or null once the seed is done. */
    file: string | null;
    wroteFiles: number;
    done: boolean;
    at: number;
}

/**
 * Both debug channels below talk to a hardcoded dev host over plain HTTP: the
 * log mirror fires a fetch() per console call, and the REPL polls at 0.5 Hz for
 * the life of the process and eval()s whatever the LAN hands back. Neither may
 * survive into a build a player runs — quite apart from the eval, a forever
 * 0.5 Hz radio wakeup is ~20-70 mW of sustained average power that never lets
 * the Wi-Fi part reach its low-power state.
 *
 * Gate on build mode rather than an ambient env var, so no build path can
 * reship them by accident. Vite folds `import.meta.env.DEV` to `false` in a
 * production build, which lets rollup drop both function bodies (and the host
 * string literals with them, so grepping dist/ is a meaningful check).
 */
const DEBUG_NET_ALLOWED = !!(import.meta as any).env?.DEV
    || !!(import.meta as any).env?.VITE_DEBUG_NET_FORCE;

/**
 * Debug aid: mirrors console output to a dev machine over HTTP so WKWebView
 * logs are visible without attaching Safari's inspector. Silently inert when
 * no dev receiver is listening.
 */
export function installShellDebugLog(): void {
    if (!isNativeShell() || !DEBUG_NET_ALLOWED)
        return;
    // Only active when a receiver host was baked in at build time. Without
    // this gate, release builds fire one fetch() per console call at an
    // unreachable host — thousands of in-flight Requests retaining their
    // body strings during boot and world build, in the process that gets
    // jetsam-killed first.
    const host = (import.meta as any).env?.VITE_DEBUG_LOG_HOST;
    if (!host)
        return;
    const endpoint = `http://${host}:4100/log`;
    const safeArg = (a: unknown): string => {
        if (a instanceof Error)
            return `${a.name}: ${a.message}\n${a.stack ?? '(no stack)'}`;
        if (a === null || a === undefined)
            return String(a);
        if (typeof a !== 'object')
            return String(a).slice(0, 2000);
        // Never serialize binary blobs or huge structures over the wire.
        if (ArrayBuffer.isView(a) || a instanceof ArrayBuffer)
            return `[binary ${(a as any).byteLength ?? '?'}b]`;
        try {
            return JSON.stringify(a).slice(0, 2000);
        }
        catch {
            return Object.prototype.toString.call(a);
        }
    };
    const post = (level: string, args: unknown[]) => {
        try {
            const text = args.map(safeArg).join(' ').slice(0, 4000);
            void fetch(endpoint, { method: 'POST', body: `[${level}] ${text}` }).catch(() => { });
        }
        catch { }
    };
    for (const level of ['log', 'warn', 'error'] as const) {
        const original = console[level].bind(console);
        console[level] = (...args: unknown[]) => {
            original(...args);
            post(level, args);
        };
    }
    window.addEventListener('error', (e) => post('uncaught', [e.message, e.filename, e.lineno, (e.error?.stack ?? '')]));
    window.addEventListener('unhandledrejection', (e) => post('unhandledrejection', [e.reason]));
}

/**
 * Debug aid (VITE_DEBUG_REPL=1 builds only): polls the dev receiver for JS
 * snippets, evals them in page context and posts the result back. Gives a
 * full REPL into WKWebView builds (simulator or device) where no console
 * input channel exists. Inert unless the build flag is set AND a receiver
 * is listening.
 */
export function installShellRepl(): void {
    if (!isNativeShell() || !DEBUG_NET_ALLOWED)
        return;
    if (!(import.meta as any).env?.VITE_DEBUG_REPL)
        return;
    const host = (import.meta as any).env?.VITE_DEBUG_LOG_HOST || '127.0.0.1';
    console.log(`[repl] polling http://${host}:4100/cmd`);
    let logged = false;
    const poll = async () => {
        try {
            // POST, not GET: WKWebView on-device silently drops the GETs here
            // while identical POSTs (the /log channel) go through.
            const response = await fetch(`http://${host}:4100/cmd`, { method: 'POST', body: 'poll' });
            if (!logged) {
                logged = true;
                console.log(`[repl] first poll status ${response.status}`);
            }
            if (response.status === 200) {
                const { id, code } = await response.json();
                let result: string;
                try {
                    // eslint-disable-next-line no-eval
                    result = String(await (0, eval)(code));
                }
                catch (error: any) {
                    result = `EVALERR: ${error?.message ?? error}\n${error?.stack ?? ''}`;
                }
                await fetch(`http://${host}:4100/result?id=${encodeURIComponent(id)}`, {
                    method: 'POST',
                    body: result.slice(0, 500000),
                }).catch(() => { });
            }
        }
        catch (error: any) {
            if (!logged) {
                logged = true;
                console.warn(`[repl] poll failed: ${error?.message ?? error}`);
            }
        }
        setTimeout(poll, 2000);
    };
    poll();
}

/**
 * The real native shell, as opposed to the `?shell=1` desktop dev aid below.
 * Only the shell's WKWebView is configured for gesture-free media playback, so
 * a path that assumes autoplay must gate on this, not on isNativeShell().
 */
export function isRealNativeShell(): boolean {
    return !!window.__RA2_SHELL__;
}

export function isNativeShell(): boolean {
    if (window.__RA2_SHELL__)
        return true;
    // Dev aid: lets a desktop browser exercise the shell code paths.
    return new URLSearchParams(window.location.search).has('shell');
}

/**
 * First-launch bootstrap for the native shell: copies the bundled, pre-imported
 * game resources (served by the shell at /gameres/) into origin-private storage,
 * then marks the import as complete exactly like GameResImporter would.
 *
 * Also runs on the desktop dev server, which mounts the same /gameres/ tree:
 * the launcher opens the plain URL, not `?shell=1`, so gating this on the shell
 * flag meant a re-import never reached the player — the browser kept serving
 * whatever had been copied into storage on the one visit that did carry the
 * flag. A page with no bundle behind it (a public web build) 404s the manifest
 * and this stays a no-op.
 */
export async function seedGameResFromShell(): Promise<void> {
    const manifest = await loadSeedManifest();
    if (!manifest) {
        return;
    }
    // Never trust the localStorage flag alone: the OS can purge origin storage
    // (iOS disk pressure) while localStorage survives, or vice versa. The seed
    // itself verifies per-file sizes and only copies what is missing or stale,
    // so running it on every launch is cheap and self-healing.
    let overlay: ReturnType<typeof createSeedOverlay> | undefined;
    let wroteFiles = 0;
    try {
        wroteFiles = await runSeed(manifest, (text) => {
            overlay ??= createSeedOverlay();
            overlay.setText(text);
        });
    }
    finally {
        overlay?.remove();
    }
    // Copying ~750MB into OPFS leaves the content process at a memory
    // high-water mark that the first game load then pushes over the jetsam
    // limit (observed on iPad mini: first Start Game killed the web process,
    // the shell rebooted, and only the second attempt survived). After a real
    // first-time seed, reload once up front so the process starts the session
    // clean instead of dying mid game-load.
    let reload = false;
    if (wroteFiles > 0) {
        try {
            reload = !sessionStorage.getItem('shellSeedReloaded');
            if (reload) sessionStorage.setItem('shellSeedReloaded', '1');
        } catch (error) {
            console.warn('[iosSeed] Cannot guard a seed reload', error);
            reload = false;
        }
    }
    if (reload) {
        console.log(`[iosSeed] Fresh seed wrote ${wroteFiles} files; reloading once to reset memory high-water`);
        window.location.reload();
        // Halt boot; the reload takes over.
        await new Promise(() => { });
    }
    // A fresh profile must still look fresh after the seed reload.
    LocalPrefs.browser().setItem(StorageKey.GameRes, String(GameResSource.Local));
}

function createSeedOverlay(): { setText: (text: string) => void; remove: () => void } {
    const el = document.createElement('div');
    el.style.cssText =
        'position:fixed;inset:0;background:#000;color:#c00;display:flex;' +
        'align-items:center;justify-content:center;z-index:99999;' +
        'font:16px monospace;text-align:center;';
    el.textContent = 'Preparing game files...';
    document.body.appendChild(el);
    return {
        setText: (text) => { el.textContent = text; },
        remove: () => el.remove(),
    };
}

/**
 * The bundle manifest, or undefined when this page is not served with one.
 * In the real shell a missing manifest is a broken build and stays an error;
 * in a browser it just means there is no bundle to seed from.
 */
async function loadSeedManifest(): Promise<SeedManifest | undefined> {
    let response: Response;
    try {
        response = await fetch('/gameres/manifest.json');
    }
    catch (e) {
        if (isRealNativeShell()) {
            throw e;
        }
        console.info('[iosSeed] No bundled game resources behind this page', e);
        return undefined;
    }
    if (!response.ok) {
        if (isRealNativeShell()) {
            throw new Error(`Shell seed manifest missing (${response.status})`);
        }
        return undefined;
    }
    return await response.json();
}

/** Redrawing the overlay on every chunk is thousands of layouts per big file. */
const PROGRESS_REDRAW_MS = 200;

async function runSeed(manifest: SeedManifest, onProgress: (text: string) => void): Promise<number> {
    const totalBytes = manifest.files.reduce((sum, f) => sum + f.size, 0);
    let copiedBytes = 0;
    let wroteFiles = 0;
    let drawnAt = 0;
    const publish = (file: string | null, done = false) => {
        window.__ra2seed = { copiedBytes, totalBytes, file, wroteFiles, done, at: Date.now() };
    };
    const report = (file: string | null, force: boolean) => {
        publish(file);
        const now = Date.now();
        if (!force && now - drawnAt < PROGRESS_REDRAW_MS) {
            return;
        }
        drawnAt = now;
        onProgress(
            `Preparing game files... ${(copiedBytes / 1048576).toFixed(0)} / ${(totalBytes / 1048576).toFixed(0)} MB`,
        );
    };
    publish(manifest.files[0]?.path ?? null);
    const root = await navigator.storage.getDirectory();
    for (const file of manifest.files) {
        const segments = file.path.split('/');
        const fileName = segments.pop()!;
        let dir = root;
        for (const segment of segments) {
            dir = await dir.getDirectoryHandle(segment, { create: true });
        }
        const existing = await dir
            .getFileHandle(fileName)
            .then((h) => h.getFile())
            .catch(() => undefined);
        if (existing && existing.size === file.size) {
            copiedBytes += file.size;
            publish(file.path);
            continue;
        }
        const response = await fetch(`/gameres/${file.path}`);
        if (!response.ok) {
            throw new Error(`Failed to fetch bundled resource "${file.path}" (${response.status})`);
        }
        const handle = await dir.getFileHandle(fileName, { create: true });
        const writable = await handle.createWritable();
        // Count the bytes as they pass rather than after the file lands: the
        // progress this publishes is the only thing that separates a stuck seed
        // from one working through a 269 MB file, for the harness and for whoever
        // is watching the window.
        const started = copiedBytes;
        const counted = new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
                copiedBytes += chunk.byteLength;
                report(file.path, false);
                controller.enqueue(chunk);
            },
        });
        await response.body!.pipeThrough(counted).pipeTo(writable);
        // The manifest size is the truth; chunk arithmetic only has to be live.
        copiedBytes = started + file.size;
        wroteFiles++;
        report(file.path, true);
    }
    publish(null, true);
    console.log(`[iosSeed] Seeded ${manifest.files.length} files (${totalBytes} bytes, ${wroteFiles} written) from shell bundle`);
    return wroteFiles;
}
