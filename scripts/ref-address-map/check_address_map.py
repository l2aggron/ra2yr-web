"""Check the 1.000 -> 1.001 reference address map against our gamemd.exe (YR 1.001).

Reads kflow/sources/ref-address-map/address-map.json (built by build_table.py) and the exe, then:
  1. identity   - the exe is YR 1.001: size 0x497110 and PE timestamp 0x3BDF544E (2001-10-31 01:30:54 UTC)
  2. anchors    - every content anchor a row names (a quoted ini key / message string, a `*.CPP` debug
                  path) is located in the exe; its code references are found directly (imm32 = string VA)
                  and through pointer tables (imm32 = VA of a slot that holds the string VA)
  3. rows       - for each campaign function row:
                    anchored   its 1.001 lead is a function start and an anchor reference falls inside it
                    mismatch   its 1.001 lead has anchors but none of their references falls inside it
                    candidate  no 1.001 lead; the functions that reference every anchor of the row
                    lead-only  a 1.001 lead with no string anchor (call-graph anchors are not checked here)
                    no-anchor  neither
  4. tables     - the TAction.CPP path anchors TActionClass::Execute; the script finds the JMP [reg*4+table]
                  switch inside that function and counts its in-function targets (1.000: table 0x6DF35C,
                  indexed by kind-1). The team-script executor is found by its 1.000 shape
                  CMP EAX,0x40 / JA / JMP [EAX*4+table] (1.000: 0x6E89CB, table 0x6E94E4, 65 entries).
Function bounds come from kflow/sources/gamemd-decompile/resource-funcs.json (1.001 function starts).

Writes a JSON report (--out, refuses to overwrite without --force) and prints a summary.
Exit code: 0 all good, 1 identity failed or any row is `mismatch`, 2 usage error.

Usage:
  python -I scripts/ref-address-map/check_address_map.py [--exe <gamemd.exe>] [--out <report.json>] [--force]
"""
import argparse
import bisect
import json
import os
import re
import struct
import sys

REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
TABLE = os.path.join(REPO, "kflow", "sources", "ref-address-map", "address-map.json")
RESOURCE_FUNCS = os.path.join(REPO, "kflow", "sources", "gamemd-decompile", "resource-funcs.json")
DEFAULT_EXES = [
    os.path.join(REPO, "kflow", "sources", "gamemd-decompile", "cache", "gamemd.exe"),
    r"C:\Program Files (x86)\R.G. Mechanics\Red Alert 2\gamemd.exe",
]
EXPECT_SIZE = 0x497110
EXPECT_TIMESTAMP = 0x3BDF544E  # 2001-10-31T01:30:54Z, kflow/sources/gamemd-decompile/retail-address-labels.json
# Leads the item expects the script to settle (1.001 side, from YRpp via map-triggers.md "YRpp drift").
EXPECT_EXECUTE_1001 = 0x6DD8B0


class PE:
    def __init__(self, data):
        self.data = data
        pe = struct.unpack_from("<I", data, 0x3C)[0]
        if data[pe:pe + 4] != b"PE\0\0":
            raise ValueError("not a PE file")
        self.timestamp = struct.unpack_from("<I", data, pe + 8)[0]
        nsec = struct.unpack_from("<H", data, pe + 6)[0]
        opt_size = struct.unpack_from("<H", data, pe + 20)[0]
        opt = pe + 24
        self.image_base = struct.unpack_from("<I", data, opt + 28)[0]
        self.sections = []
        sh = opt + opt_size
        for i in range(nsec):
            o = sh + i * 40
            name = data[o:o + 8].rstrip(b"\0").decode("ascii", "replace")
            vsize, rva, rsize, rptr = struct.unpack_from("<IIII", data, o + 8)
            chars = struct.unpack_from("<I", data, o + 36)[0]
            self.sections.append({"name": name, "va": self.image_base + rva, "vsize": vsize,
                                  "raw": rptr, "rsize": rsize, "code": bool(chars & 0x20)})

    def off_to_va(self, off):
        for s in self.sections:
            if s["raw"] <= off < s["raw"] + s["rsize"]:
                return s["va"] + off - s["raw"]
        return None

    def va_to_off(self, va):
        for s in self.sections:
            if s["va"] <= va < s["va"] + s["rsize"]:
                return s["raw"] + va - s["va"]
        return None

    def code_ranges(self):
        return [(s["raw"], s["raw"] + s["rsize"]) for s in self.sections if s["code"]]

    def data_ranges(self):
        return [(s["raw"], s["raw"] + s["rsize"]) for s in self.sections if not s["code"]]


def find_all(data, needle, ranges):
    out = []
    for lo, hi in ranges:
        i = data.find(needle, lo, hi)
        while i != -1:
            out.append(i)
            i = data.find(needle, i + 1, hi)
    return out


def string_vas(pe, text):
    """VAs of NUL-terminated ASCII occurrences of text, also as the tail of a longer string (debug paths)."""
    needle = text.encode("latin-1") + b"\0"
    vas = []
    for off in find_all(pe.data, needle, pe.data_ranges()):
        start = off
        while start > 0 and 0x20 <= pe.data[start - 1] < 0x7F:
            start -= 1
        exact = start == off
        # A key like "Events" must start the string; a *.CPP path may sit at the tail of "D:\...\X.CPP".
        if exact or text.upper().endswith(".CPP"):
            vas.append(pe.off_to_va(start))
    return sorted(set(v for v in vas if v is not None))


def refs_to(pe, va):
    """(code refs, pointer-table slot VAs) for a VA."""
    imm = struct.pack("<I", va)
    code = [pe.off_to_va(o) for o in find_all(pe.data, imm, pe.code_ranges())]
    slots = [pe.off_to_va(o) for o in find_all(pe.data, imm, pe.data_ranges())]
    return [c for c in code if c], [s for s in slots if s]


class Funcs:
    def __init__(self, path):
        with open(path, encoding="utf-8") as fh:
            raw = json.load(fh)
        self.starts = sorted(int(k, 16) for k in raw)
        self.names = {int(k, 16): v[1] for k, v in raw.items()}

    def containing(self, va):
        i = bisect.bisect_right(self.starts, va) - 1
        return self.starts[i] if i >= 0 else None

    def end(self, start):
        i = bisect.bisect_right(self.starts, start)
        return self.starts[i] if i < len(self.starts) else start + 0x10000

    def is_start(self, va):
        return va in self.names


def row_anchors(row):
    text = row.get("anchor", "") + " " + row.get("role", "")
    found = re.findall(r'"([^"]{2,60})"', row.get("anchor", ""))
    found += re.findall(r"([A-Za-z]+\.CPP)", text)
    return sorted({a for a in found if not a.startswith("...")})


def anchor_funcs(pe, funcs, text, cache):
    """1.001 functions that reference the string, directly or through one pointer-table slot."""
    if text in cache:
        return cache[text]
    hits, detail = set(), []
    for sva in string_vas(pe, text):
        code, slots = refs_to(pe, sva)
        for c in code:
            hits.add(funcs.containing(c))
        for slot in slots:
            scode, _ = refs_to(pe, slot)
            for c in scode:
                hits.add(funcs.containing(c))
        detail.append({"string_va": "0x%06X" % sva, "code_refs": len(code), "slots": ["0x%06X" % s for s in slots]})
    hits.discard(None)
    cache[text] = (hits, detail)
    return cache[text]


def jump_tables(pe, funcs, fstart):
    """JMP [reg*4+imm32] (FF 24 85/8D/95/9D/AD/B5/BD + imm32) inside one function; targets counted while in it."""
    fend = funcs.end(fstart)
    lo, hi = pe.va_to_off(fstart), pe.va_to_off(fend)
    out = []
    if lo is None or hi is None:
        return out
    for i in range(lo, hi - 6):
        if pe.data[i] == 0xFF and pe.data[i + 1] == 0x24 and pe.data[i + 2] in (0x85, 0x8D, 0x95, 0x9D, 0xAD, 0xB5, 0xBD):
            tbl = struct.unpack_from("<I", pe.data, i + 3)[0]
            toff = pe.va_to_off(tbl)
            n = 0
            while toff is not None and toff + 4 * (n + 1) <= len(pe.data):
                tgt = struct.unpack_from("<I", pe.data, toff + 4 * n)[0]
                if not (fstart <= tgt < fend):
                    break
                n += 1
            out.append({"jmp_va": "0x%06X" % pe.off_to_va(i), "table_va": "0x%06X" % tbl, "entries_in_function": n})
    return out


def script_executor_sites(pe):
    """CMP EAX,0x40 ; JA rel ; JMP [EAX*4+table] - the 1.000 team-script executor shape.

    1.001 schedules two MOVs between the CMP and the JA (TeamClass__Update, asm:1287204-1287208:
    cmp eax,40h / mov ecx,[ecx+4] / mov [esp+..],ecx / ja / jmp ds:jpt_6E945B[eax*4]), so up to
    12 bytes may sit between them.
    """
    pats = [re.compile(rb"\x83\xF8\x40.{0,12}?\x0F\x87....\xFF\x24\x85(....)", re.S),
            re.compile(rb"\x83\xF8\x40.{0,12}?\x77.\xFF\x24\x85(....)", re.S)]
    out = []
    for lo, hi in pe.code_ranges():
        for p in pats:
            for m in p.finditer(pe.data, lo, hi):
                tbl = struct.unpack("<I", m.group(1))[0]
                toff = pe.va_to_off(tbl)
                ok = toff is not None and all(
                    pe.va_to_off(struct.unpack_from("<I", pe.data, toff + 4 * k)[0]) is not None for k in range(65))
                out.append({"site_va": "0x%06X" % pe.off_to_va(m.start()), "table_va": "0x%06X" % tbl,
                            "65_entries_resolve": ok})
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--exe")
    ap.add_argument("--out")
    ap.add_argument("--force", action="store_true")
    args = ap.parse_args()
    exe = args.exe or next((p for p in DEFAULT_EXES if os.path.exists(p)), None)
    if not exe or not os.path.exists(exe):
        print("[check_address_map] gamemd.exe not found; pass --exe", file=sys.stderr)
        return 2
    if args.out and os.path.exists(args.out) and not args.force:
        print("[check_address_map] %s exists; pass --force" % args.out, file=sys.stderr)
        return 2

    with open(exe, "rb") as fh:
        pe = PE(fh.read())
    with open(TABLE, encoding="utf-8") as fh:
        table = json.load(fh)
    funcs = Funcs(RESOURCE_FUNCS)
    report = {"exe": exe, "identity": {"size": "0x%X" % len(pe.data), "timestamp": "0x%08X" % pe.timestamp,
                                       "ok": len(pe.data) == EXPECT_SIZE and pe.timestamp == EXPECT_TIMESTAMP}}

    cache, rows, counts = {}, [], {}
    for row in table["campaign_functions"]:
        anchors = row_anchors(row)
        leads = [int(a, 16) for a in row.get("addr_1001", [])]
        per_anchor = {a: anchor_funcs(pe, funcs, a, cache) for a in anchors}
        hit_sets = [h for h, _ in per_anchor.values()]
        if leads and anchors:
            good = [l for l in leads if funcs.is_start(l) and any(l in h for h in hit_sets)]
            verdict = "anchored" if good else "mismatch"
            cand = []
        elif leads:
            verdict = "lead-only" if all(funcs.is_start(l) for l in leads) else "mismatch"
            cand = []
        elif anchors:
            common = set.intersection(*hit_sets) if hit_sets else set()
            verdict = "candidate"
            cand = ["0x%06X %s" % (c, funcs.names.get(c, "")[:80]) for c in sorted(common)]
        else:
            verdict, cand = "no-anchor", []
        counts[verdict] = counts.get(verdict, 0) + 1
        rows.append({"addr_1000": row["addr_1000"], "addr_1001": row.get("addr_1001", []),
                     "source": row["source"], "anchors": anchors, "verdict": verdict, "candidates_1001": cand,
                     "anchor_detail": {a: d for a, (_, d) in per_anchor.items()}})
    report["rows"] = rows
    report["row_verdicts"] = counts

    taction_hits, taction_detail = anchor_funcs(pe, funcs, "TAction.CPP", cache)
    report["taction"] = {"strings": taction_detail,
                         "functions": ["0x%06X" % f for f in sorted(taction_hits)],
                         "execute_is_expected": EXPECT_EXECUTE_1001 in taction_hits,
                         "jump_tables": jump_tables(pe, funcs, EXPECT_EXECUTE_1001)}
    report["script_executor"] = script_executor_sites(pe)
    report["simdiff_function_leads_are_starts"] = {
        r["name"]: {a: funcs.is_start(int(a, 16)) for a in r["addr_1001"]}
        for r in table["simdiff_1_1"] if r["addr_1001"] and int(r["addr_1001"][0], 16) < 0x800000}

    text = json.dumps(report, indent=1, ensure_ascii=False)
    if args.out:
        with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
            fh.write(text)
    print("[check_address_map] identity ok=%s; rows %s; TAction.CPP -> Execute 0x%06X: %s; Execute jump tables %s; "
          "script executor sites %d" % (report["identity"]["ok"], counts, EXPECT_EXECUTE_1001,
                                        report["taction"]["execute_is_expected"],
                                        [(t["table_va"], t["entries_in_function"]) for t in report["taction"]["jump_tables"]],
                                        len(report["script_executor"])))
    bad = (not report["identity"]["ok"]) or counts.get("mismatch", 0) > 0 or not report["taction"]["execute_is_expected"]
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
