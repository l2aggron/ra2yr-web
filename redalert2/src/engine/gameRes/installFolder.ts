import { Crc32 } from "../../data/Crc32";
import { DataStream } from "../../data/DataStream";
import { MixFile } from "../../data/MixFile";
import { RealFileSystemDir } from "../../data/vfs/RealFileSystemDir";
import { FileNotFoundError } from "../../data/vfs/FileNotFoundError";
import { checksums, missingFiles, optionalFile, requiredFiles, tauntsDir, witnesses } from "./installFiles";
import { ChecksumError } from "./importError/ChecksumError";
import { MissingFilesError } from "./importError/MissingFilesError";

export async function validMix(name: string, file: File, crc = checksums) {
    if (!file.size) return false;
    // Outside the try: an unreadable file or a full memory is not a damaged archive.
    const bytes = await file.arrayBuffer();
    try {
        const mix = new MixFile(new DataStream(bytes), true);
        const witness = witnesses.get(name);
        if (witness && (!mix.containsFile(witness) || !mix.openFile(witness).getSize())) return false;
        const expected = crc.get(name);
        return !expected || expected.includes(Crc32.calculateCrc(new Uint8Array(bytes)).toString(16).toUpperCase());
    } catch (error) {
        console.warn(`Archive ${name} is damaged`, error);
        return false;
    }
}

export async function storeFile(root: RealFileSystemDir, name: string, file: File, crc = checksums) {
    let destination = name;
    try {
        const stored = await root.getRawFile(name);
        destination = stored.name;
        if (isArchive(name) ? await validMix(name, stored, crc) : stored.size > 0) return;
    } catch (error) {
        if (!(error instanceof FileNotFoundError)) throw error;
    }
    await root.writeBlob(destination, file);
}

const isArchive = (name: string) => !/\.wav$/i.test(name);

/** A file the game can do without: a damaged one or a failed write is skipped, the stored copy stays. */
export async function storeOptional(root: RealFileSystemDir, name: string, file: File) {
    try {
        if (isArchive(name) && !await validMix(name, file)) return;
        await storeFile(root, name, file);
    } catch (error) {
        console.warn(`Skipping optional file ${name}`, error);
    }
}

export async function installFolder(source: FileSystemDirectoryHandle, root: RealFileSystemDir, classic: boolean, crc = checksums,
    onFile: (name: string) => void = () => {}) {
    const files = new Map<string, File>();
    let taunts: FileSystemDirectoryHandle | undefined;
    const required = requiredFiles(classic);
    for await (const [entry, handle] of source.entries()) {
        const name = entry.toLowerCase();
        if (handle.kind === "directory" && name === tauntsDir) taunts = handle as FileSystemDirectoryHandle;
        if (handle.kind === "file" && (required.includes(name) || optionalFile(name, classic))) {
            files.set(name, await (handle as FileSystemFileHandle).getFile());
        }
    }
    const missing = missingFiles([...files.keys()], classic);
    const damaged: string[] = [];
    for (const name of required) {
        const file = files.get(name);
        if (file && !await validMix(name, file, crc)) damaged.push(name);
    }
    if (missing.length) throw new MissingFilesError(source.name, missing);
    if (damaged.length) throw new ChecksumError("Damaged archives", damaged.join(", "));
    const target = root.getNativeHandle();
    if (target === source || await target.isSameEntry?.(source).catch(() => false)) return;
    for (const [name, file] of files) {
        onFile(name);
        if (required.includes(name)) await storeFile(root, name, file, crc);
        else await storeOptional(root, name, file);
    }
    if (taunts) {
        onFile(tauntsDir);
        try {
            const dir = await root.getOrCreateDirectory(tauntsDir);
            for await (const file of new RealFileSystemDir(taunts).getRawFiles()) {
                if (/\.wav$/i.test(file.name)) await storeOptional(dir, file.name.toLowerCase(), file);
            }
        } catch (error) {
            console.warn("Skipping taunts", error);
        }
    }
}
