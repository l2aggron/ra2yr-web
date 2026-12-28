// bun scripts/check-retail-free.ts <retail directory> <worktree, directory, ZIP or file>...
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { inflateRawSync } from "node:zlib";
import { MixFile } from "../redalert2/src/data/MixFile";
import { VirtualFile } from "../redalert2/src/data/vfs/VirtualFile";

type Member = { name: string; bytes: Buffer };

function openMix(bytes: Buffer): Member[] | undefined {
    if (bytes.length < 10) return;
    // Hash-only members have no extension. Reject implausible headers before parsing.
    const flags = bytes.readUInt32LE();
    if (flags & ~0x30000) {
        const count = bytes.readUInt16LE();
        if (!count || 6 + count * 12 + bytes.readUInt32LE(2) !== bytes.length) return;
    } else if (!(flags & 0x20000)) {
        const count = bytes.readUInt16LE(4);
        if (!count || 10 + count * 12 + bytes.readUInt32LE(6) > bytes.length) return;
    }

    const log = console.log;
    try {
        console.log = () => {};
        const mix = new MixFile(VirtualFile.fromBytes(bytes, "scan.mix").stream);
        // MixFile exposes lookup by hash but no public iterator.
        const members: Member[] = [];
        for (const entry of mix["index"].values()) {
            const start = mix["dataStart"] + entry.offset;
            const end = start + entry.length;
            if (end > bytes.length) return;
            members.push({ name: entry.hash.toString(16), bytes: bytes.subarray(start, end) });
        }
        if (members.length) return members;
    } catch {
        return;
    } finally {
        console.log = log;
    }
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

function* walk(dir: string): Generator<string> {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) yield* walk(path);
        else if (entry.isFile()) yield path;
    }
}

function targetFiles(path: string): Iterable<string> {
    if (statSync(path).isFile()) return [path];
    if (!existsSync(join(path, ".git"))) return walk(path);
    const tracked = execFileSync("git", ["-C", path, "ls-files", "-z"], { encoding: "utf8" });
    return tracked.split("\0").filter(Boolean).map(file => join(path, file));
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

const retailFiles = new Map<string, string>();
const lines = new Set<string>();
let objects = 0, mixes = 0, skipped = 0, unreadable = 0;

function indexRetail(bytes: Buffer, name: string, depth = 0) {
    objects++;
    const key = fingerprint(bytes);
    if (!retailFiles.has(key)) retailFiles.set(key, name);
    const members = depth < 5 ? openMix(bytes) : undefined;
    if (members) {
        mixes++;
        for (const member of members) indexRetail(member.bytes, name + ">" + member.name, depth + 1);
    } else if (/\.mix$/i.test(name)) {
        unreadable++;
    } else if (bytes.length < 2e6 && isText(bytes)) {
        for (const line of longLines(bytes.toString("latin1"))) lines.add(line);
    }
}

function scan(target: string): number {
    let seen = 0, hits = 0;
    const shared: { matches: number; total: number; name: string }[] = [];
    function check(bytes: Buffer, name: string, depth = 0) {
        seen++;
        const children = /\.zip$/i.test(name) ? zipMembers(bytes) : openMix(bytes);
        if (children) {
            if (depth >= 32) throw new Error("Excessive nesting in " + name);
            for (const child of children) check(child.bytes, name + ">" + child.name, depth + 1);
        }
        if (bytes.length < 16) return;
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
    for (const file of targetFiles(target)) check(readFileSync(file), file);
    console.log(`== ${target}: objects ${seen}, HITS ${hits}`);
    for (const row of shared.sort((a, b) => b.matches - a.matches).slice(0, 15)) {
        console.log(`  shared retail lines ${row.matches}/${row.total} ${row.name}`);
    }
    return hits;
}

function main(retail: string, targets: string[]): number {
    if (!retail || !targets.length) throw new Error("Expected <retail directory> <path>...");
    for (const file of walk(retail)) {
        let bytes: Buffer;
        try {
            if (statSync(file).size >= 1.9e9) {
                skipped++;
                continue;
            }
            bytes = readFileSync(file);
        } catch {
            skipped++;
            continue;
        }
        indexRetail(bytes, relative(retail, file));
    }
    console.log(`retail ${retail}: objects ${objects}, opened mixes ${mixes}, text lines ${lines.size}, skipped ${skipped}, unreadable MIX files ${unreadable}`);
    if (objects < 1000 || !mixes) return 2;
    let hits = 0;
    for (const target of targets) hits += scan(target);
    return hits ? 1 : 0;
}

const [retail, ...targets] = process.argv.slice(2);
try {
    process.exitCode = main(retail, targets);
} catch (error) {
    console.error(error);
    process.exitCode = 2;
}
