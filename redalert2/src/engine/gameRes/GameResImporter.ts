import { Engine } from '../Engine';
import { ChecksumError } from './importError/ChecksumError';
import { ArchiveExtractionError } from './importError/ArchiveExtractionError';
import { InvalidArchiveError } from './importError/InvalidArchiveError';
import { RealFileSystemDir } from '../../data/vfs/RealFileSystemDir';
import { NoWebAssemblyError } from './importError/NoWebAssemblyError';
import { HttpRequest, DownloadError } from '../../network/HttpRequest';
import { ArchiveDownloadError } from './importError/ArchiveDownloadError';
import type { Config } from '../../Config';
import type { Strings } from '../../data/Strings';
import { MissingFilesError } from "./importError/MissingFilesError";
import { missingFiles, optionalFile, requiredFiles, tauntsDir } from "./installFiles";
import { installFolder, storeFile, storeOptional, validMix } from "./installFolder";
import { importMedia } from "./importMedia";

function formatBytes(bytes: number): string {
    return (bytes / 1024 / 1024).toFixed(2) + " MB";
}
export type ImportProgressCallback = (text?: string, backgroundImage?: Blob | string) => void;
export type ImportSource = URL | File | FileSystemDirectoryHandle | FileSystemFileHandle;
export class GameResImporter {
    constructor(private appConfig: Config, private strings: Strings) {}

    async import(source: ImportSource | undefined, root: RealFileSystemDir, onProgress: ImportProgressCallback) {
        const classic = Engine.isRedAlert2();
        const S = this.strings;
        onProgress(S.get("ts:import_preparing_for_import"));
        if (!source) throw Error("Missing source");
        if (source instanceof URL || source instanceof File || source.kind === "file") {
            if (typeof WebAssembly === "undefined") throw new NoWebAssemblyError("WebAssembly unavailable");
            let archiveData: Uint8Array;
            let archiveName: string;
            if (source instanceof URL) {
                let downloadedBytes = 0;
                const urlStr = source.toString();
                const corsProxy = this.appConfig.getCorsProxy?.(source.hostname);
                let effectiveUrl = urlStr;
                if (corsProxy) {
                    effectiveUrl = `${corsProxy}${encodeURIComponent(urlStr)}`;
                }
                try {
                    const buffer = await new HttpRequest().fetchBinary(effectiveUrl, undefined, {
                        onProgress: (delta, total) => {
                            downloadedBytes += delta;
                            const progressText = total
                                ? S.get("ts:downloadingpgsize", formatBytes(downloadedBytes), formatBytes(total), (downloadedBytes / total) * 100)
                                : S.get("ts:downloadingpgunkn", formatBytes(downloadedBytes));
                            onProgress(progressText);
                        },
                    });
                    archiveData = new Uint8Array(buffer);
                    archiveName = source.pathname.split('/').pop() || "archive.7z";
                }
                catch (e: any) {
                    if (downloadedBytes === 0 && e instanceof DownloadError) {
                        const error = new ArchiveDownloadError(urlStr, "Archive download failed at start");
                        Object.assign(error, {originalError: e});
                        throw error;
                    }
                    throw e;
                }
            }
            else if (source instanceof File) {
                archiveData = new Uint8Array(await source.arrayBuffer());
                archiveName = source.name;
            }
            else {
                const fileHandle = source;
                const file = await fileHandle.getFile();
                archiveData = new Uint8Array(await file.arrayBuffer());
                archiveName = file.name;
            }
            onProgress(S.get("ts:import_loading_archive"));
            const {default: create} = await import("7z-wasm");
            const paths: string[] = [];
            let listing = true;
            let status = 0;
            const zip = await create({
                locateFile: path => path === "7zz.wasm" ? "/7zz.wasm" : path,
                print: line => {
                    if (listing && line.startsWith("Path = ")) paths.push(line.slice(7));
                },
                quit: code => { status = code; },
            });
            const fs = zip.FS;
            fs.chdir("/tmp");
            const input = "/input.bin";
            const stream = fs.open(input, "w+");
            fs.write(stream, archiveData, 0, archiveData.length, 0, true);
            fs.close(stream);
            zip.callMain(["l", "-slt", "-ba", "-bsp0", input]);
            listing = false;
            if (status) throw new InvalidArchiveError(archiveName);
            const missing = missingFiles(paths, classic);
            if (missing.length) throw new MissingFilesError(archiveName, missing);
            // ceiling: a later corrupt entry can leave earlier verified files in storage.
            for (const path of paths) {
                const name = path.toLowerCase();
                const required = requiredFiles(classic).includes(name);
                const taunt = /^taunts[/\\][^/\\]+\.wav$/.test(name);
                if (!required && !optionalFile(name, classic) && !taunt) continue;
                onProgress(S.get("ts:import_extracting", path));
                const leaf = name.split(/[/\\]/).pop()!;
                const extracted = path.split(/[/\\]/).pop()!;
                status = 0;
                zip.callMain(["e", "-aoa", "-spd", "-o/tmp", input, "--", path]);
                if (status) {
                    if (required) throw new ArchiveExtractionError(path);
                    continue;
                }
                if (!fs.isFile(fs.lstat(extracted).mode)) throw new InvalidArchiveError(path);
                // ZIP entries can have no permission bits in MEMFS.
                fs.chmod(extracted, 0o600);
                const file = new File([fs.readFile(extracted).slice()], leaf);
                fs.unlink(extracted);
                if (required && !await validMix(name, file)) throw new ChecksumError("Damaged archive", name);
                if (required) await storeFile(root, leaf, file);
                else await storeOptional(taunt ? await root.getOrCreateDirectory(tauntsDir) : root, leaf, file);
            }
            fs.unlink(input);
        } else {
            await installFolder(source, root, classic, undefined, name => onProgress(S.get("ts:import_importing", name)));
        }
        return importMedia(root, classic, undefined, (name, percent) => onProgress(percent === undefined
            ? S.get("ts:import_importing_long", name)
            : S.get("ts:import_importing_pg", name, percent)));
    }
}
