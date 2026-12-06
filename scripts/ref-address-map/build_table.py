"""Build the 1.000 -> 1.001 reference address map from a clone of omarelarab/ra2-engine.

Reads, at the pinned commit:
  docs/re/simdiff-harness.md  section 1.1 (globals + functions, 1.000 -> 1.001 pairs)
  docs/re/map-triggers.md, campaign.md, ai-team.md, ai-trigger.md
      - their "Located functions" tables (1.000 address, role, how found = the content anchor)
      - their "YRpp drift" paragraphs (YRpp = 1.001 address -> 1.000 address)
and our own 1.001 function list kflow/sources/gamemd-decompile/resource-funcs.json
(RA2YR_ReSource dump of 1.001: address -> signature; names are unreliable, addresses hold).

Writes kflow/sources/ref-address-map/address-map.json. Pure text extraction: it never
reads gamemd.exe; check_address_map.py does that.

Usage:
  python -I scripts/ref-address-map/build_table.py <ra2-engine clone> [--out <json>] [--force]
"""
import argparse
import json
import os
import re
import subprocess
import sys

PINNED_COMMIT = "a8cfdccfef8592c13a6517c3fb76d834b1534027"
REPO = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DEFAULT_OUT = os.path.join(REPO, "kflow", "sources", "ref-address-map", "address-map.json")
RESOURCE_FUNCS = os.path.join(REPO, "kflow", "sources", "gamemd-decompile", "resource-funcs.json")

CAMPAIGN_DOCS = ["map-triggers", "campaign", "ai-team", "ai-trigger"]
ADDR = r"0x[0-9A-Fa-f]{6}"
FUN = r"FUN_00([0-9a-fA-F]{6})"
ARROW = r"\s*(?:→|->)\s*(?:real entry\s+)?"


def norm(a):
    return "0x%06X" % int(a, 16)


def section(text, heading_re, stop_re=r"^#{1,3} "):
    """Lines from the heading matching heading_re up to the next heading of any level."""
    lines = text.splitlines()
    out, inside = [], False
    for ln in lines:
        if re.match(heading_re, ln):
            inside = True
            continue
        if inside and re.match(stop_re, ln):
            break
        if inside:
            out.append(ln)
    return out


def table_rows(lines):
    rows = []
    for ln in lines:
        if not ln.startswith("|") or re.match(r"^\|[\s\-|]+\|$", ln):
            continue
        cells = [c.strip() for c in ln.strip().strip("|").split("|")]
        rows.append(cells)
    return rows


def addrs_in(cell):
    found = [norm(m) for m in re.findall(FUN, cell)]
    found += [norm(m) for m in re.findall(ADDR, cell)]
    seen, out = set(), []
    for a in found:
        if a not in seen:
            seen.add(a)
            out.append(a)
    return out


def simdiff_pairs(text):
    rows = []
    for cells in table_rows(section(text, r"^### 1\.1 ")):
        if len(cells) < 3 or cells[0] in ("Object", "Function"):
            continue
        a1000, a1001 = addrs_in(cells[1]), addrs_in(cells[2])
        if not a1000:
            continue
        rows.append({
            "source": "simdiff-harness.md §1.1",
            "name": cells[0].replace("`", ""),
            "addr_1000": a1000,
            "addr_1001": a1001,
            "addr_1001_basis": "simdiff §1.1 (their verification mark: %s)" % (cells[4] if len(cells) > 4 else ""),
            "anchor": cells[3] if len(cells) > 3 else "",
        })
    return rows


def drift_pairs(text, doc):
    body = "\n".join(section(text, r"^#{2,3} .*YRpp drift"))
    pairs = []
    pat = re.compile(r"`?([A-Za-z_~][\w:~ ]*?)\s+(" + ADDR + r")`?" + ARROW + r"\**`?(" + ADDR + r")`?\**")
    for m in pat.finditer(body):
        pairs.append({"doc": doc + ".md", "name": m.group(1).strip(),
                      "yrpp_1001": norm(m.group(2)), "addr_1000": norm(m.group(3))})
    return pairs


def located_rows(text, doc):
    rows = []
    for cells in table_rows(section(text, r"^#{2,3} (§\d+ )?Located functions")):
        if len(cells) < 3 or cells[0].lower() == "function":
            continue
        a1000 = addrs_in(cells[0])
        if not a1000:
            continue
        rows.append({"source": doc + ".md Located functions", "addr_1000": a1000,
                     "role": cells[1], "anchor": cells[2]})
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("clone")
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--force", action="store_true", help="overwrite an existing output file")
    args = ap.parse_args()

    if os.path.exists(args.out) and not args.force:
        sys.exit("[build_table] %s exists; pass --force to overwrite" % args.out)
    head = subprocess.run(["git", "-C", args.clone, "rev-parse", "HEAD"],
                          capture_output=True, text=True).stdout.strip()
    if head != PINNED_COMMIT:
        sys.exit("[build_table] clone HEAD %r is not the pinned %s" % (head, PINNED_COMMIT))

    re_dir = os.path.join(args.clone, "docs", "re")
    read = lambda n: open(os.path.join(re_dir, n + ".md"), encoding="utf-8").read()
    with open(RESOURCE_FUNCS, encoding="utf-8") as fh:
        resource = {norm(k): v[1] for k, v in json.load(fh).items()}

    drift = []
    for d in CAMPAIGN_DOCS:
        drift += drift_pairs(read(d), d)
    by_1000 = {}
    for p in drift:
        by_1000.setdefault(p["addr_1000"], []).append(p)

    functions = []
    for d in CAMPAIGN_DOCS:
        for r in located_rows(read(d), d):
            hits = [p for a in r["addr_1000"] for p in by_1000.get(a, [])]
            r["addr_1001"] = sorted({p["yrpp_1001"] for p in hits})
            r["addr_1001_basis"] = ("their YRpp drift note (%s); unverified on our decompile"
                                    % "; ".join("%s %s" % (p["doc"], p["name"]) for p in hits)) if hits else None
            r["resource_1001"] = {a: resource.get(a) for a in r["addr_1001"]}
            functions.append(r)

    globals_and_core = simdiff_pairs(read("simdiff-harness"))
    for r in globals_and_core:
        r["resource_1001"] = {a: resource.get(a) for a in r["addr_1001"]}
    for p in drift:
        p["resource_at_yrpp"] = resource.get(p["yrpp_1001"])

    out = {
        "version": 1,
        "producer": "scripts/ref-address-map/build_table.py",
        "reference": {"repo": "https://github.com/omarelarab/ra2-engine", "commit": PINNED_COMMIT,
                      "license": "0BSD", "their_exe": "gamemd.exe YR 1.000 (size 0x496110)",
                      "our_exe": "gamemd.exe YR 1.001 (size 0x497110)"},
        "rule": "A 1.000 address is a lead, never a citation. A row's 1.001 address counts as ours only "
                "after check_address_map.py finds its content anchor inside the function at that address.",
        "simdiff_1_1": globals_and_core,
        "yrpp_drift": drift,
        "campaign_functions": functions,
    }
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    with open(args.out, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(out, fh, indent=1, ensure_ascii=False)
    print("[build_table] simdiff %d, drift %d, campaign functions %d (with a 1.001 lead: %d) -> %s" % (
        len(globals_and_core), len(drift), len(functions),
        sum(1 for f in functions if f["addr_1001"]), args.out))


if __name__ == "__main__":
    main()
