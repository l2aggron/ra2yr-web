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
const isTaunt = (path: string) => /^taunts[/\\][^/\\]+\.wav$/i.test(path);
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
            const extract = (files: string[]) => {
                status = 0;
                zip.callMain(["e", "-aoa", "-spd", "-o/tmp", input, "--", ...files]);
                return !status;
            };
            const take = (path: string) => {
                const extracted = path.split(/[/\\]/).pop()!;
                if (!fs.isFile(fs.lstat(extracted).mode)) throw new InvalidArchiveError(path);
                // ZIP entries can have no permission bits in MEMFS.
                fs.chmod(extracted, 0o600);
                const file = new File([fs.readFile(extracted).slice()], extracted.toLowerCase());
                fs.unlink(extracted);
                return file;
            };
            const required = paths.filter(path => requiredFiles(classic).includes(path.toLowerCase()));
            // Entries are unpacked into one flat folder: of several with the same name the last one counts.
            const optional = [...new Map(paths.filter(path => optionalFile(path, classic) || isTaunt(path))
                .map(path => [path.split(/[/\\]/).pop()!.toLowerCase(), path])).values()];
            // ceiling: a later corrupt entry can leave earlier verified files in storage.
            for (const path of required) {
                onProgress(S.get("ts:import_extracting", path));
                if (!extract([path])) throw new ArchiveExtractionError(path);
                const file = take(path);
                if (!await validMix(file.name, file)) throw new ChecksumError("Damaged archive", file.name);
                await storeFile(root, file.name, file);
            }
            // A solid 7z is unpacked from its start on every call, so the many small files share one call.
            // The large required files do not: together they would double the memory in use.
            if (optional.length) onProgress(S.get("ts:import_extracting", optional[0]));
            const together = optional.length > 0 && extract(optional);
            for (const path of optional) {
                // One damaged entry fails the shared call. Then each file is tried alone and the damaged one is skipped.
                // ceiling: in a solid 7z this is one pass over the archive per file; read the bad names from 7z's output if it matters.
                if (!together) {
                    onProgress(S.get("ts:import_extracting", path));
                    if (!extract([path])) continue;
                }
                const file = take(path);
                await storeOptional(isTaunt(path) ? await root.getOrCreateDirectory(tauntsDir) : root, file.name, file);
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
