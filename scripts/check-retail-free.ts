// bun scripts/check-retail-free.ts <retail directory> <worktree, directory, ZIP or file>...
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, lstatSync } from "node:fs";
import { join, relative } from "node:path";
import { inflateRawSync } from "node:zlib";
import { MixFile } from "../redalert2/src/data/MixFile";
import { VirtualFile } from "../redalert2/src/data/vfs/VirtualFile";

type Member = { name: string; bytes: Buffer };

function openMix(bytes: Buffer, name: string): Member[] | undefined {
    const named = /\.mix$/i.test(name);
    function invalid(reason: string): undefined {
        if (named) throw new Error("Unreadable MIX: " + reason);
        return undefined;
    }
    if (bytes.length < 10) return invalid("short header");
    // Hash-only members have no extension. Require an exact size for flagless probes.
    // ceiling: a damaged nested MIX is hashed as one plain file; name members from a file list to report it.
    const flags = bytes.readUInt32LE();
    const flagless = !!(flags & ~0x30000);
    let count: number | undefined;
    if (flagless || !(flags & 0x20000)) {
        const offset = flagless ? 0 : 4;
        count = bytes.readUInt16LE(offset);
        const size = offset + 6 + count * 12 + bytes.readUInt32LE(offset + 2);
        if (!count || size > bytes.length || (flagless && !named && size !== bytes.length)) {
            return invalid("invalid count or declared size");
        }
    }

    const log = console.log;
    let mix: MixFile;
    try {
        console.log = () => {};
        mix = new MixFile(VirtualFile.fromBytes(bytes, "scan.mix").stream);
    } catch (error) {
        return invalid(String(error));
    } finally {
        console.log = log;
    }
    // MixFile keeps only the last entry for a given hash.
    if (count !== undefined && mix["index"].size !== count) {
        throw new Error("Duplicate MIX member hash");
    }
    const members: Member[] = [];
    for (const entry of mix["index"].values()) {
        const start = mix["dataStart"] + entry.offset;
        const end = start + entry.length;
        if (end > bytes.length) return invalid("member " + entry.hash.toString(16) + " past end");
        members.push({ name: entry.hash.toString(16), bytes: bytes.subarray(start, end) });
    }
    return members.length ? members : invalid("empty index");
}

function targetMembers(bytes: Buffer, name: string): Iterable<Member> | undefined {
    const prefix = bytes.toString("hex", 0, 7);
    if (prefix.startsWith("504b0304") || prefix.startsWith("504b0506") || /\.zip$/i.test(name)) return zipMembers(bytes);
    const format = prefix.startsWith("1f8b") ? "gzip"
        : prefix.startsWith("377abcaf271c") ? "7z"
        : prefix.startsWith("526172211a07") ? "RAR"
        : prefix.startsWith("fd377a585a00") ? "xz"
        : prefix.startsWith("425a68") ? "bzip2"
        : bytes.toString("latin1", 257, 262) === "ustar" ? "tar" : undefined;
    if (format) throw new Error("Unsupported container " + format);
    return openMix(bytes, name);
}

function* zipMembers(zip: Buffer): Generator<Member> {
    // The end record can be followed by a comment of up to 65535 bytes.
    let end = zip.length - 22;
    const limit = Math.max(0, end - 65535);
    while (end >= limit && (zip.readUInt32LE(end) !== 0x06054b50 ||
        end + 22 + zip.readUInt16LE(end + 20) !== zip.length)) end--;
    if (end < limit) throw new Error("Missing ZIP end record");
    const count = zip.readUInt16LE(end + 10);
    let pos = zip.readUInt32LE(end + 16);
    if (zip.readUInt32LE(end + 4) || count === 65535 || pos === 0xffffffff) {
        throw new Error("Multi-disk and ZIP64 archives are unsupported");
    }
    for (let i = 0; i < count; i++) {
        if (zip.readUInt32LE(pos) !== 0x02014b50) throw new Error("Invalid central directory");
        const flags = zip.readUInt16LE(pos + 8);
        const method = zip.readUInt16LE(pos + 10);
        const compressed = zip.readUInt32LE(pos + 20);
        const size = zip.readUInt32LE(pos + 24);
        const nameLength = zip.readUInt16LE(pos + 28);
        const local = zip.readUInt32LE(pos + 42);
        const name = zip.toString("utf8", pos + 46, pos + 46 + nameLength);
        pos += 46 + nameLength + zip.readUInt16LE(pos + 30) + zip.readUInt16LE(pos + 32);
        if (name.endsWith("/")) continue;
        if ((flags & 1) || (method !== 0 && method !== 8)) throw new Error("Unsupported ZIP entry " + name);
        if (zip.readUInt32LE(local) !== 0x04034b50) throw new Error("Invalid local header " + name);
        const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
        if (start + compressed > zip.length) throw new Error("Truncated ZIP entry " + name);
        const raw = zip.subarray(start, start + compressed);
        const bytes = method === 8 ? inflateRawSync(raw) : raw;
        if (bytes.length !== size) throw new Error("Wrong ZIP entry size " + name);
        yield { name, bytes };
    }
}

function fingerprint(bytes: Buffer): string {
    return bytes.length + ":" + createHash("sha1").update(bytes).digest("hex");
}

function isText(bytes: Buffer): boolean {
    return !bytes.subarray(0, 4096).includes(0);
}

function longLines(text: string): string[] {
    return text.split(/\r?\n/).map(line => line.trim()).filter(line => line.length > 23);
}

export function main(retail: string, targets: string[], minimumObjects = 1000): number {
    const retailFiles = new Map<string, string>();
    const lines = new Set<string>();
    let objects = 0, mixes = 0, skipped = 0, unreadable = 0;

    const errors: string[] = [];
    let links = 0, untracked = 0, small = 0;

    function* files(path: string, git = false): Generator<string> {
        try {
            const stat = lstatSync(path);
            if (stat.isSymbolicLink()) {
                links++;
                errors.push(path + ": link not followed");
            } else if (stat.isFile()) {
                yield path;
            } else if (!stat.isDirectory()) {
                errors.push(path + ": unsupported file type");
            } else if (git && existsSync(join(path, ".git"))) {
                const list = (...args: string[]) => execFileSync("git",
                    ["-C", path, "ls-files", "-z", ...args], { encoding: "utf8", maxBuffer: 64 << 20 })
                    .split("\0").filter(Boolean);
                const extra = list("--others", "--exclude-standard");
                untracked += extra.length;
                // A tracked directory may have been replaced by a junction on disk.
                const directories = new Map<string, boolean>();
                for (const file of [...list(), ...extra]) {
                    let parent = path;
                    const parts = file.split("/");
                    const leaf = parts.pop()!;
                    for (const part of parts) {
                        parent = join(parent, part);
                        if (!directories.has(parent)) {
                            try {
                                const dir = lstatSync(parent);
                                directories.set(parent, dir.isDirectory());
                                if (!dir.isDirectory()) {
                                    if (dir.isSymbolicLink()) links++;
                                    errors.push(parent + ": expected directory, links not followed");
                                }
                            } catch (error) {
                                directories.set(parent, false);
                                errors.push(parent + ": " + error);
                            }
                        }
                        if (!directories.get(parent)) break;
                    }
                    if (parent === path || directories.get(parent)) yield* files(join(parent, leaf));
                }
            } else {
                for (const entry of readdirSync(path)) yield* files(join(path, entry));
            }
        } catch (error) {
            errors.push(path + ": " + error);
        }
    }

    function indexRetail(bytes: Buffer, name: string, depth = 0) {
        objects++;
        const key = fingerprint(bytes);
        if (!retailFiles.has(key)) retailFiles.set(key, name);
        let members: Member[] | undefined;
        try {
            members = openMix(bytes, name);
        } catch (error) {
            unreadable++;
            errors.push(name + ": " + error);
            return;
        }
        if (members) {
            if (depth >= 32) {
                errors.push(name + ": excessive MIX nesting");
                return;
            }
            mixes++;
            for (const member of members) indexRetail(member.bytes, name + ">" + member.name, depth + 1);
        } else if (bytes.length < 2e6 && isText(bytes)) {
            for (const line of longLines(bytes.toString("latin1"))) lines.add(line);
        }
    }

    function scan(target: string): number {
        let seen = 0, hits = 0;
        const shared: { matches: number; total: number; name: string }[] = [];
        function check(bytes: Buffer, name: string, depth = 0) {
            seen++;
            try {
                const children = targetMembers(bytes, name);
                if (children) {
                    if (depth >= 32) throw new Error("Excessive nesting");
                    let entries = 0;
                    for (const child of children) {
                        entries++;
                        check(child.bytes, name + ">" + child.name, depth + 1);
                    }
                    if (!entries) errors.push(name + ": empty archive");
                }
            } catch (error) {
                errors.push(name + ": " + error);
            }
            if (bytes.length < 16) {
                small++;
                return;
            }
            let match = retailFiles.get(fingerprint(bytes));
            if (isText(bytes)) {
                // Latin-1 preserves every byte while changing only line endings.
                const text = bytes.toString("latin1");
                const lf = text.replace(/\r\n/g, "\n");
                for (const variant of [lf, lf.replace(/\n/g, "\r\n")]) {
                    if (!match && variant !== text) match = retailFiles.get(fingerprint(Buffer.from(variant, "latin1")));
                }
                const candidates = longLines(lf);
                const matches = candidates.filter(line => lines.has(line)).length;
                if (matches > 2) shared.push({ matches, total: candidates.length, name });
            }
            if (match) {
                hits++;
                console.log(name + " = " + match);
            }
        }
        for (const file of files(target, true)) {
            try {
                check(readFileSync(file), file);
            } catch (error) {
                errors.push(file + ": " + error);
            }
        }
        if (!seen) errors.push(target + ": no files");
        console.log(`== ${target}: objects ${seen}, HITS ${hits}`);
        for (const row of shared.sort((a, b) => b.matches - a.matches).slice(0, 15)) {
            console.log(`  shared retail lines ${row.matches}/${row.total} ${row.name}`);
        }
        return hits;
    }

    if (!retail || !targets.length) throw new Error("Expected <retail directory> <path>...");
    for (const file of files(retail)) {
        let bytes: Buffer;
        try {
            if (lstatSync(file).size >= 1.9e9) {
                throw new Error("file exceeds scan size limit");
            }
            bytes = readFileSync(file);
        } catch (error) {
            errors.push(file + ": skipped: " + error);
            skipped++;
            continue;
        }
        indexRetail(bytes, relative(retail, file));
    }
    console.log(`retail ${retail}: objects ${objects}, opened mixes ${mixes}, text lines ${lines.size}, skipped ${skipped}, unreadable MIX files ${unreadable}`);
    if (objects < minimumObjects || !mixes) {
        errors.push(retail + ": expected at least " + minimumObjects + " objects and one MIX");
    }
    let hits = 0;
    for (const target of targets) hits += scan(target);
    console.log(`symlinks/junctions not followed ${links}, untracked files scanned ${untracked}, git-ignored files of a worktree are never scanned, target objects under 16 bytes ${small}`);
    for (const error of errors) console.error(error);
    return hits ? 1 : errors.length ? 2 : 0;
}

if (import.meta.main) {
    const [retail, ...targets] = process.argv.slice(2);
    try {
        process.exitCode = main(retail, targets);
    } catch (error) {
        console.error(error);
        process.exitCode = 2;
    }
}
