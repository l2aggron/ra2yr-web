import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, gzipSync } from "node:zlib";
import { main } from "../../../../scripts/check-retail-free";

const planted = Buffer.from("synthetic planted file\r\nsecond line\r\n");
let root: string, retail: string, target: string;

function mix(data: Buffer, duplicate = false) {
    const count = duplicate ? 2 : 1;
    const header = Buffer.alloc(6 + 12 * count);
    header.writeUInt16LE(count);
    header.writeUInt32LE(data.length, 2);
    for (let i = 6; i < header.length; i += 12) {
        header.writeUInt32LE(123, i);
        header.writeUInt32LE(data.length, i + 8);
    }
    return Buffer.concat([header, data]);
}

// One stored entry named x.
function zip(data: Buffer) {
    const local = Buffer.alloc(31);
    local.writeUInt32LE(0x04034b50);
    local.writeUInt16LE(20, 4);
    local.writeUInt32LE(crc32(data), 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(1, 26);
    local.write("x", 30);
    const central = Buffer.alloc(47);
    central.writeUInt32LE(0x02014b50);
    local.copy(central, 6, 4, 30);
    central.write("x", 46);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50);
    end.writeUInt16LE(1, 8);
    end.writeUInt16LE(1, 10);
    end.writeUInt32LE(central.length, 12);
    end.writeUInt32LE(local.length + data.length, 16);
    return Buffer.concat([local, data, central, end]);
}

beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "check-retail-test-"));
    mkdirSync(retail = join(root, "retail"));
    mkdirSync(target = join(root, "target"));
    writeFileSync(join(retail, "fixture.mix"), mix(Buffer.from("unrelated")));
    writeFileSync(join(retail, "reference"), planted);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function scan() {
    return main(retail, [target], 1);
}

for (const [file, bytes] of Object.entries({
    raw: planted,
    lf: Buffer.from(planted.toString().replaceAll("\r\n", "\n")),
    "single.mix": mix(planted),
    "nested.mix": mix(mix(planted)),
    "padded.mix": Buffer.concat([mix(planted), Buffer.alloc(1)]),
    "archive.zip": zip(planted),
    "archive.bin": zip(planted),
})) {
    test("detects " + file, () => {
        writeFileSync(join(target, file), bytes);
        expect(scan()).toBe(1);
    });
}

const pastEnd = mix(planted);
pastEnd.writeUInt32LE(1, 10);
for (const [file, bytes] of Object.entries({
    "short.mix": mix(planted).subarray(0, 12),
    "offset.mix": pastEnd,
    "broken.zip": Buffer.from("not an archive, no end record"),
    "duplicate.mix": mix(Buffer.from("clean"), true),
    "archive.tar.gz": gzipSync(planted),
    tar: Buffer.concat([Buffer.alloc(257), Buffer.from("ustar")]),
    seven: Buffer.from("377abcaf271c", "hex"),
    rar: Buffer.from("526172211a0700", "hex"),
    xz: Buffer.from("fd377a585a00", "hex"),
    bzip: Buffer.from("BZh9"),
})) {
    test("rejects " + file, () => {
        writeFileSync(join(target, file), bytes);
        expect(scan()).toBe(2);
    });
}

test("empty target", () => expect(scan()).toBe(2));

test("unreadable retail MIX", () => {
    writeFileSync(join(retail, "bad.mix"), "broken");
    writeFileSync(join(target, "clean"), "clean");
    expect(scan()).toBe(2);
});

test("a hit takes precedence over incomplete coverage", () => {
    writeFileSync(join(target, "bad.mix"), "broken");
    writeFileSync(join(target, "hit"), planted);
    expect(scan()).toBe(1);
});

test("clean target", () => {
    writeFileSync(join(target, "clean"), "clean");
    expect(scan()).toBe(0);
});
