#!/usr/bin/env python3
"""
Remove listed Westwood rank insignia and game mode tables by MIX name hash.
Keep Chrono Divide's edited tables, including MPMODESCD.INI and UI.INI.
Use check-retail-free.ts for a separate comparison against a retail install.

    python scripts/strip-retail-from-mix.py
"""
import binascii
import struct
import sys
from pathlib import Path

MIX = Path("redalert2/public/res/ra2cd.mix")
# Candidate names include files absent from some upstream archives.
RETAIL_MEMBERS = [
    # multiplayer rank insignia — used only by the online-ladder lobby, which
    # this offline build never shows
    "PRIVATE.PCX", "CORPORAL.PCX", "SERGEANT.PCX", "LIEUTENA.PCX", "MAJOR.PCX",
    "COLONEL.PCX", "BRIGGENR.PCX", "GENERAL.PCX", "STARGEN.PCX", "COMCHIEF.PCX",
    # gamemode tables that already arrive from the player's own ra2md.mix
    "MPFREEFORALLMD.INI", "MPTEAMMD.INI",
]


def read_index(data: bytes):
    """Returns (members, header_len). Handles the 4-byte flags prefix."""
    flags, = struct.unpack("<I", data[:4])
    off = 4 if (flags & 0x0000FFFF) == 0 else 0
    count, _datasize = struct.unpack("<HI", data[off:off + 6])
    off += 6
    entries = []
    for _ in range(count):
        h, o, s = struct.unpack("<IiI", data[off:off + 12])
        off += 12
        entries.append((h, o, s))
    return entries, off


def members(data: bytes):
    entries, body = read_index(data)
    for h, o, s in entries:
        yield h, data[body + o: body + o + s]


def build_mix(kept) -> bytes:
    """Minimal writer: flags=0, then count/datasize, index, body."""
    body, index, offset = bytearray(), bytearray(), 0
    for h, blob in kept:
        index += struct.pack("<IiI", h, offset, len(blob))
        body += blob
        offset += len(blob)
    head = struct.pack("<I", 0) + struct.pack("<HI", len(kept), len(body))
    return bytes(head + index + body)


def mix_hash(name: str) -> int:
    """RA2/TS name hash: uppercase, pad to whole 4-byte groups, CRC32."""
    n = name.upper().encode("ascii")
    remainder = len(n) % 4
    if remainder:
        pad = n[len(n) & ~3]
        n += bytes([remainder]) + bytes([pad]) * (3 - remainder)
    return binascii.crc32(n) & 0xFFFFFFFF


def main(path: Path = MIX) -> int:
    if not path.exists():
        print(f"error: {path} not found", file=sys.stderr)
        return 1

    strip = {mix_hash(n): n for n in RETAIL_MEMBERS}
    original = path.read_bytes()
    kept, dropped = [], []
    for h, blob in members(original):
        if h in strip:
            dropped.append((strip[h], len(blob)))
        else:
            kept.append((h, blob))
    for name, size in dropped:
        print(f"  dropped {name:22} {size:6,}B")

    removed = {name for name, _ in dropped}
    for name in strip.values():
        if name in removed:
            continue
        print(f"  not present {name}")

    rebuilt = build_mix(kept) if dropped else original
    if dropped:
        path.write_bytes(rebuilt)
    print(f"\n  dropped {len(dropped)} retail-derived members "
          f"({sum(sz for _n, sz in dropped):,} bytes)")
    print(f"  kept    {len(kept)} members")
    print(f"  {len(original):,}B -> {len(rebuilt):,}B")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
