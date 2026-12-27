#!/usr/bin/env python3
"""skirmish-roster.py -- the row list and the checker of kflow/wiki/skirmish-roster.md.

Queue item yr-port 5.1a (task kflow/tasks/ACTIVE/skirmish-roster-audit). The roster
page holds one row per object a skirmish player meets; this script builds the list of
rows from retail's own rules file instead of from memory, and checks the page against
it and against the knowledge layer.

Usage (stdlib only, run with ``python -I``):

    skirmish-roster.py --list  [--repo DIR]           # the rows rulesmd.ini defines
    skirmish-roster.py --check PAGE [--repo DIR]      # AC-1..AC-6; exit 1 on any failure
    skirmish-roster.py --apply-live JSON PAGE [--repo DIR] [--write] [--date YYYY-MM-DD]
                                                      # yr-port 5.1b: fold a live run into PAGE

``--repo`` is the main working tree (it holds ``kflow/`` and the extracted retail
``kflow/sources/gamemd-decompile/cache/rulesmd.ini``, which is gitignored and so absent
from a worktree). Without it the script tries, in order: the tree the page sits in
(``PAGE/../../..``), the tree the script sits in, and the main tree that git names as
the common dir of the script's tree. The first one holding both ``kflow/specs`` and the
rules file wins.

Rules of buildability (what "a skirmish player of any of the three sides can build"
means here) and where each comes from:

B1  Kinds. Candidates are the entries of ``[InfantryTypes]``, ``[VehicleTypes]``,
    ``[AircraftTypes]`` and ``[BuildingTypes]``. Each entry's own section is merged over
    duplicate headers, last value wins (INI semantics).
B2  Players. A skirmish player is one of the ``[Countries]`` with ``Multiplay=yes``;
    ``[Sides]`` maps them to the three sides (GDI = Allied: Americans, Alliance, French,
    Germans, British; Nod = Soviet: Russians, Africans, Confederation, Arabs;
    ThirdSide = Yuri: YuriCountry). ModEnc ``Multiplay``
    (https://modenc.renegadeprojects.com/Multiplay).
B3  Owner. The country must be listed in the type's ``Owner=``. ModEnc ``Owner``
    (https://modenc.renegadeprojects.com/Owner), section "RA2 and YR".
B4  TechLevel. ``0 <= TechLevel <= [MultiplayerDialogSettings] TechLevel`` (10 in stock
    rulesmd), or ``TechLevel <= -2``; ``-1`` is "built by the AI only, never by humans".
    ModEnc ``TechLevel`` (https://modenc.renegadeprojects.com/TechLevel), table
    "TechLevel limitations". The brief asked for 1..10; ModEnc's interval starts at 0.
    No stock type has 0 or <= -2, so both readings give the same rows.
B5  ``RequiredHouses`` (if set, the country must be in it) and ``ForbiddenHouses`` (the
    country must not be in it). ModEnc ``RequiredHouses``, ``ForbiddenHouses``.
B6  Prerequisites. Every entry of ``Prerequisite=`` must be owned; the group words
    ``POWER FACTORY BARRACKS RADAR TECH PROC`` expand to the ``[General]
    Prerequisite<Group>`` lists, and ``PROC`` also accepts ``PrerequisiteProcAlternate``
    (YR: the Slave Miner). Solved as a fixed point per country, starting from the
    ``[General] BaseUnit`` MCVs the country owns and the yards they deploy into.
    ModEnc ``Prerequisite`` and "The Prerequisite System" (Prerequisite Groups).
B7  Factory. An infantry/vehicle/aircraft type also needs an owned building with
    ``Factory=InfantryType|UnitType|AircraftType`` that the country may own. ModEnc
    ``Owner`` ("If a player owns a Factory=... building with at least 1 Owner= country
    that both factory and unit share").
B8  Deploy. A type reached by ``DeploysInto=`` from a buildable vehicle counts as
    buildable (the construction yards, the Slave Miner's refinery YAREFN).
B9  Stolen tech. ``RequiresStolen{Allied,Soviet,Third}Tech=yes`` types are kept: a
    skirmish player gets them by infiltrating a Battle Lab with a Spy. ModEnc
    ``RequiresStolenAlliedTech``. They are listed for every country their Owner names.
B10 Not used: ``PrerequisiteOverride`` (stock values name campaign buildings only:
    CAWA2A-D, CARUS03, CAWASH16, none capturable), ``AIBasePlanningSide`` (AI only),
    ``BuildLimit`` (limits a count, not access). ModEnc ``PrerequisiteOverride``.
    The Secret Lab boons (``[General] SecretInfantry/SecretUnits/SecretBuildings``) are
    all country-specific types that B1-B7 already admit; ``--list`` marks them.

Other row kinds:

R1  Superweapons: the entries of ``[SuperWeaponTypes]``.
R2  Tech buildings: a BuildingType with ``Capturable=yes`` and ``NeedsEngineer=yes``,
    with no ``Owner=``, that no skirmish country can build. ModEnc ``Capturable``
    (an Engineer=yes infantry captures it) and ``NeedsEngineer`` ("typically used for
    pre-placed tech buildings"; such buildings are usually in ``[AI]
    NeutralTechBuildings``). The bridge repair hut is not captured and is not a row.
R3  Crate powers: the keys of ``[Powerups]``. ModEnc ``Powerups``.
R4  Lobby options: the ``GUI:<Label>`` strings that the skirmish lobby form renders as
    player-slot columns and game options (``LobbyForm.tsx``), minus the labels of slot
    states and the host-only ``HostTeams`` box (not shown in a singleplayer lobby),
    plus ``Map`` and ``GameMode``, which ``SkirmishScreen.ts`` sets through the map
    selection screen.

Checks (``--check``), by acceptance criterion of the task:

AC-1/AC-2  every expected id has exactly one row under its kind's heading; no row names
           an id that is not expected for that kind.
AC-3       the standing cell is ``works (desk)``, ``works``, ``diverges``, ``absent`` or
           ``unknown``.
AC-4       every ``SPEC-...`` id in the spec cell is defined in ``kflow/specs/*.md``
           (as ``**ID**`` or a ``| ID |`` table cell); every slug in the task cell is a
           folder under ``kflow/tasks/{BACKLOG,ACTIVE,REVIEW,DONE}/``; a ``diverges`` or
           ``absent`` row names at least one of the two.
AC-5       a ``diverges`` or ``absent`` row names a task that is still open (BACKLOG,
           ACTIVE or REVIEW).
AC-6       a plain ``works`` row carries a live citation (``live: <path>`` in its note)
           and the path is a file under ``--repo``; the count of ``works (desk)`` rows is
           reported.

``--apply-live`` (queue item yr-port 5.1b, task skirmish-roster-live) reads the JSON that
``redalert2/e2e/scenarios/skirmish-roster-live.mjs`` writes and edits PAGE. It is a dry run
unless ``--write`` is given. It refuses (exit 1) a JSON written with a filter
(``E2E_ROSTER_ONLY``, ``E2E_ROSTER_SIDE``, ``E2E_ROSTER_IDS``) and a JSON that lacks a
roster id of the Infantry, Vehicles, Aircraft or Buildings kind. A row whose verdict is
``pass`` and whose standing is ``works (desk)`` or ``unknown`` becomes ``works`` and its
note gains ``; live: <scenario> (speed 6, <date>)``. A ``diverges`` or ``absent`` row is
never touched. The Counts table is rewritten from the rows. The ``fail`` and ``unjudged``
rows are listed; the page edit for them (a ``diverges`` row naming an open stub) is the
owner's, not the script's.
"""
import argparse
import datetime
import json
import os
import re
import subprocess
import sys

RULES_REL = os.path.join("kflow", "sources", "gamemd-decompile", "cache", "rulesmd.ini")
LOBBY_FORM_REL = os.path.join("redalert2", "src", "gui", "screen", "mainMenu", "lobby",
                              "component", "LobbyForm.tsx")
SKIRMISH_SCREEN_REL = os.path.join("redalert2", "src", "gui", "screen", "mainMenu", "lobby",
                                   "SkirmishScreen.ts")
TASK_BUCKETS = ("BACKLOG", "ACTIVE", "REVIEW", "DONE")
OPEN_BUCKETS = ("BACKLOG", "ACTIVE", "REVIEW")
STANDINGS = ("works (desk)", "works", "diverges", "absent", "unknown")
LIVE_PATH = "redalert2/e2e/scenarios/skirmish-roster-live.mjs"
LIVE_KINDS = ("infantry", "vehicle", "aircraft", "building")

# Page heading -> kind. Order matters only for --list output.
KINDS = [
    ("Infantry", "infantry"),
    ("Vehicles", "vehicle"),
    ("Aircraft", "aircraft"),
    ("Buildings", "building"),
    ("Superweapons", "superweapon"),
    ("Tech buildings", "tech"),
    ("Crate powers", "crate"),
    ("Lobby options", "lobby"),
]
TYPE_LISTS = {"InfantryTypes": "infantry", "VehicleTypes": "vehicle",
              "AircraftTypes": "aircraft", "BuildingTypes": "building"}
FACTORY_OF = {"infantry": "InfantryType", "vehicle": "UnitType", "aircraft": "AircraftType"}
SIDE_NAMES = {"GDI": "Allied", "Nod": "Soviet", "ThirdSide": "Yuri"}
# R4: lobby labels that are slot states, not options; HostTeams is rendered only when
# lobbyType !== Singleplayer (LobbyForm.tsx), so a skirmish never shows it.
LOBBY_NOT_OPTIONS = {"Open", "OpenObserver", "Closed", "None", "HostTeams"}


def read_ini(path):
    """Parse an INI the way the game does for our purposes: ';' starts a comment,
    duplicate sections merge, a later key wins."""
    secs = {}
    order = {}
    cur = None
    with open(path, encoding="latin-1") as fh:
        for raw in fh:
            line = raw.split(";", 1)[0].strip()
            if not line:
                continue
            m = re.match(r"^\[([^\]]+)\]", line)
            if m:
                cur = m.group(1).strip()
                secs.setdefault(cur, {})
                order.setdefault(cur, [])
                continue
            if cur is not None and "=" in line:
                k, v = line.split("=", 1)
                k, v = k.strip(), v.strip()
                if k not in secs[cur]:
                    order[cur].append(k)
                secs[cur][k] = v
    return secs, order


def split_list(value):
    return [x.strip() for x in (value or "").split(",")
            if x.strip() and x.strip().lower() != "<none>"]


def is_true(value):
    return (value or "").strip()[:1].lower() in ("y", "t", "1")


def list_section(secs, order, name):
    """Values of a numbered list section ([InfantryTypes] 0=E1 ...), de-duplicated."""
    out = []
    for k in order.get(name, []):
        v = secs[name][k]
        if v and v not in out:
            out.append(v)
    return out


class Roster:
    def __init__(self, repo):
        self.repo = repo
        self.secs, self.order = read_ini(os.path.join(repo, RULES_REL))
        s = self.secs
        self.types = {}
        for sec, kind in TYPE_LISTS.items():
            for t in list_section(s, self.order, sec):
                self.types.setdefault(t, kind)
        self.side_of = {}
        for side, countries in s.get("Sides", {}).items():
            for c in split_list(countries):
                self.side_of[c] = SIDE_NAMES.get(side, side)
        self.countries = [c for c in list_section(s, self.order, "Countries")
                          if is_true(s.get(c, {}).get("Multiplay"))]
        try:
            self.max_tech = int(s.get("MultiplayerDialogSettings", {}).get("TechLevel", "10"))
        except ValueError:
            self.max_tech = 10
        g = s.get("General", {})
        self.groups = {
            "POWER": split_list(g.get("PrerequisitePower")),
            "FACTORY": split_list(g.get("PrerequisiteFactory")),
            "BARRACKS": split_list(g.get("PrerequisiteBarracks")),
            "RADAR": split_list(g.get("PrerequisiteRadar")),
            "TECH": split_list(g.get("PrerequisiteTech")),
            "PROC": split_list(g.get("PrerequisiteProc")) + split_list(g.get("PrerequisiteProcAlternate")),
        }
        self.secret = set(split_list(g.get("SecretInfantry")) + split_list(g.get("SecretUnits"))
                          + split_list(g.get("SecretBuildings")))
        self.by_country = {c: self._solve(c) for c in self.countries}

    def sec(self, t):
        return self.secs.get(t, {})

    def _admits(self, t, country):
        d = self.sec(t)
        try:
            tl = int(d.get("TechLevel", "-1"))
        except ValueError:
            return False
        if not (0 <= tl <= self.max_tech or tl <= -2):  # B4
            return False
        if country not in split_list(d.get("Owner")):  # B3
            return False
        req = split_list(d.get("RequiredHouses"))  # B5
        if req and country not in req:
            return False
        if country in split_list(d.get("ForbiddenHouses")):
            return False
        return True

    def _solve(self, country):
        have, how = set(), {}
        g = self.sec("General")
        for mcv in split_list(g.get("BaseUnit")):  # B6 start
            if country in split_list(self.sec(mcv).get("Owner")):
                have.add(mcv)
                how[mcv] = "build"
                yard = self.sec(mcv).get("DeploysInto")
                if yard:
                    have.add(yard)
                    how.setdefault(yard, "deploy")
        changed = True
        while changed:
            changed = False
            for t, kind in self.types.items():
                if t in have or not self._admits(t, country):
                    continue
                d = self.sec(t)
                ok = all(any(o in have for o in self.groups.get(p.upper(), [p]))
                         for p in split_list(d.get("Prerequisite")))  # B6
                if ok and kind in FACTORY_OF:  # B7
                    ok = any(self.types.get(b) == "building"
                             and self.sec(b).get("Factory") == FACTORY_OF[kind]
                             and country in split_list(self.sec(b).get("Owner"))
                             for b in have)
                if not ok:
                    continue
                have.add(t)
                stolen = any(is_true(d.get(k)) for k in (
                    "RequiresStolenAlliedTech", "RequiresStolenSovietTech", "RequiresStolenThirdTech"))
                how[t] = "stolen tech" if stolen else "build"  # B9
                changed = True
                into = d.get("DeploysInto")  # B8
                if into and into not in have:
                    have.add(into)
                    how.setdefault(into, "deploy")
        return how

    def buildable_rows(self):
        rows = {}
        for c, how in self.by_country.items():
            for t, via in how.items():
                kind = self.types.get(t)
                if kind is None:
                    continue
                r = rows.setdefault(t, {"kind": kind, "countries": [], "via": set()})
                r["countries"].append(c)
                r["via"].add(via)
        for t, r in rows.items():
            if t in self.secret:
                r["via"].add("secret-lab boon")
        return rows

    def tech_buildings(self, buildable):  # R2
        out = []
        for t, kind in self.types.items():
            d = self.sec(t)
            if (kind == "building" and is_true(d.get("Capturable")) and is_true(d.get("NeedsEngineer"))
                    and not split_list(d.get("Owner")) and t not in buildable):
                out.append(t)
        return sorted(out)

    def superweapons(self):  # R1
        return list_section(self.secs, self.order, "SuperWeaponTypes")

    def crates(self):  # R3
        return list(self.order.get("Powerups", []))

    def lobby_options(self):  # R4
        form = os.path.join(self.repo, LOBBY_FORM_REL)
        screen = os.path.join(self.repo, SKIRMISH_SCREEN_REL)
        with open(form, encoding="utf-8") as fh:
            labels = re.findall(r'strings\.get\("GUI:([A-Za-z]+)"', fh.read())
        out = []
        for lab in labels:
            if lab not in LOBBY_NOT_OPTIONS and lab not in out:
                out.append(lab)
        with open(screen, encoding="utf-8") as fh:
            text = fh.read()
        if "MainMenuScreenType.MapSelection" in text:
            out.append("Map")
        if "gameModes" in text:
            out.append("GameMode")
        return out

    def sides(self, countries):
        return sorted({self.side_of.get(c, "?") for c in countries})

    def expected(self):
        """kind -> {id: info}"""
        rows = self.buildable_rows()
        exp = {k: {} for _, k in KINDS}
        for t, r in rows.items():
            exp[r["kind"]][t] = r
        for t in self.tech_buildings(rows):
            exp["tech"][t] = {"countries": [], "via": {"capture"}}
        for t in self.superweapons():
            exp["superweapon"][t] = {"countries": [], "via": set()}
        for t in self.crates():
            exp["crate"][t] = {"countries": [], "via": set()}
        for t in self.lobby_options():
            exp["lobby"][t] = {"countries": [], "via": set()}
        return exp


def find_repo(explicit, page):
    here = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    cands = []
    if explicit:
        cands.append(explicit)
    if page:
        cands.append(os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(page)))))
    cands.append(here)
    try:
        common = subprocess.run(["git", "-C", here, "rev-parse", "--path-format=absolute",
                                 "--git-common-dir"], capture_output=True, text=True, check=True).stdout.strip()
        if common:
            cands.append(os.path.dirname(common))
    except (OSError, subprocess.CalledProcessError) as e:
        print("[skirmish-roster] git common-dir lookup failed: %s" % e, file=sys.stderr)
    for c in cands:
        if os.path.isfile(os.path.join(c, RULES_REL)) and os.path.isdir(os.path.join(c, "kflow", "specs")):
            return c
    sys.exit("[skirmish-roster] no tree with %s and kflow/specs among: %s" % (RULES_REL, ", ".join(cands)))


def cmd_list(roster):
    exp = roster.expected()
    for heading, kind in KINDS:
        print("## %s (%d)" % (heading, len(exp[kind])))
        for t in sorted(exp[kind]):
            info = exp[kind][t]
            name = roster.sec(t).get("Name", "")
            sides = ",".join(roster.sides(info["countries"])) if info["countries"] else "-"
            only = ""
            if info["countries"]:
                per_side = {}
                for c in roster.countries:
                    per_side.setdefault(roster.side_of.get(c), []).append(c)
                full = all(set(per_side[s]) <= set(info["countries"]) for s in roster.sides(info["countries"]))
                if not full:
                    only = " only:" + ",".join(info["countries"])
            via = ",".join(sorted(info["via"])) if info["via"] else "-"
            print("%s\t%s\t%s%s\t%s\t%s" % (t, kind, sides, only, via, name))
    return 0


ROW_RE = re.compile(r"^\|(.+)\|\s*$")


def parse_page(path):
    """kind -> list of (lineno, cells). Rows are table lines under a '## <Kind>' heading."""
    heading_to_kind = {h.lower(): k for h, k in KINDS}
    out = {k: [] for _, k in KINDS}
    kind = None
    with open(path, encoding="utf-8") as fh:
        for n, line in enumerate(fh, 1):
            if line.startswith("## "):
                kind = heading_to_kind.get(line[3:].strip().lower())
                continue
            if line.startswith("# "):
                kind = None
                continue
            if kind is None:
                continue
            m = ROW_RE.match(line.rstrip("\n"))
            if not m:
                continue
            cells = [c.strip() for c in m.group(1).split("|")]
            first = cells[0].strip("` ").lower()
            if first == "id" or set(cells[0]) <= set("-: "):
                continue
            out[kind].append((n, cells))
    return out


def defined_clauses(specs_dir):
    ids = set()
    for f in os.listdir(specs_dir):
        if not f.endswith(".md"):
            continue
        with open(os.path.join(specs_dir, f), encoding="utf-8") as fh:
            text = fh.read()
        ids.update(re.findall(r"\*\*(SPEC-[A-Z0-9]+-\d+[a-z]?)\*\*", text))
        ids.update(re.findall(r"\|\s*(SPEC-[A-Z0-9]+-\d+[a-z]?)\s*\|", text))
    return ids


def task_index(tasks_dir):
    idx = {}
    for b in TASK_BUCKETS:
        d = os.path.join(tasks_dir, b)
        if not os.path.isdir(d):
            continue
        for s in os.listdir(d):
            if os.path.isdir(os.path.join(d, s)):
                idx[s] = b
    return idx


def accepted_clauses(repo):
    """The clauses whose divergence the owner accepted: no task has to own them."""
    path = os.path.join(repo, "kflow", "wiki", "accepted-retail-divergences.md")
    if not os.path.isfile(path):
        return set()
    with open(path, encoding="utf-8") as f:
        return set(re.findall(r"^\|[^|]*?(SPEC-[A-Z0-9]+-\d+[a-z]?)", f.read(), re.M))


def cmd_check(roster, page):
    exp = roster.expected()
    rows = parse_page(page)
    clauses = defined_clauses(os.path.join(roster.repo, "kflow", "specs"))
    tasks = task_index(os.path.join(roster.repo, "kflow", "tasks"))
    accepted = accepted_clauses(roster.repo)
    fails = []
    counts = {}
    desk = 0
    total = 0
    for heading, kind in KINDS:
        seen = {}
        for n, cells in rows[kind]:
            total += 1
            if len(cells) < 7:
                fails.append("AC-3 %s:%d row has %d cells, expected 7" % (heading, n, len(cells)))
                continue
            rid = cells[0].strip("` ")
            standing = cells[3].strip("` *").lower()
            if rid in seen:
                fails.append("AC-1 %s: %s has two rows (lines %d, %d)" % (heading, rid, seen[rid], n))
            seen[rid] = n
            if rid not in exp[kind]:
                fails.append("AC-1/AC-2 extra %s:%d %s is not a %s row by rulesmd.ini/lobby code" % (heading, n, rid, kind))
            if standing not in STANDINGS:
                fails.append("AC-3 %s:%d %s has standing '%s'" % (heading, n, rid, cells[3]))
            counts[standing] = counts.get(standing, 0) + 1
            if standing == "works (desk)":
                desk += 1
            spec_ids = re.findall(r"SPEC-[A-Z0-9]+-\d+[a-z]?", cells[4])
            slugs = [s for s in re.findall(r"[a-z0-9]+(?:-[a-z0-9]+)+", cells[5])]
            for sid in spec_ids:
                if sid not in clauses:
                    fails.append("AC-4 %s:%d %s names %s, not defined under kflow/specs/" % (heading, n, rid, sid))
            for s in slugs:
                if s not in tasks:
                    fails.append("AC-4 %s:%d %s names task %s, no such folder under kflow/tasks/" % (heading, n, rid, s))
            if standing in ("diverges", "absent"):
                if not spec_ids and not slugs:
                    fails.append("AC-4 %s:%d %s is %s and names no clause and no task" % (heading, n, rid, standing))
                if not any(tasks.get(s) in OPEN_BUCKETS for s in slugs) and not accepted.intersection(spec_ids):
                    fails.append("AC-5 %s:%d %s is %s and names no open task (BACKLOG/ACTIVE/REVIEW) and no accepted divergence" % (heading, n, rid, standing))
            if standing == "works":
                cite = re.search(r"live:\s*([^\s;,)`]+)", cells[6])
                if not cite:
                    fails.append("AC-6 %s:%d %s reads 'works' with no live citation" % (heading, n, rid))
                elif not os.path.isfile(os.path.join(roster.repo, cite.group(1))):
                    fails.append("AC-6 %s:%d %s cites live: %s, which is no file under %s"
                                 % (heading, n, rid, cite.group(1), roster.repo))
        for rid in sorted(set(exp[kind]) - set(seen)):
            fails.append("AC-1/AC-2 missing %s: %s" % (heading, rid))
    for f in fails:
        print("FAIL " + f)
    summary = ", ".join("%s %d" % (s, counts.get(s, 0)) for s in STANDINGS)
    expected_total = sum(len(v) for v in exp.values())
    print("rows %d (expected %d); %s; works (desk) rows awaiting 5.1b: %d" % (total, expected_total, summary, desk))
    if fails:
        print("RED: %d failure(s)" % len(fails))
        return 1
    print("GREEN: page matches rulesmd.ini, the lobby code, kflow/specs and kflow/tasks")
    return 0


def cmd_apply_live(roster, json_path, page, write, date):
    """Fold a live run's verdicts into the page (see the module docstring)."""
    with open(json_path, encoding="utf-8") as fh:
        doc = json.load(fh)
    if "filters" not in doc:
        print("REFUSED: the JSON has no `filters` key; it was not written by the live scenario")
        return 1
    filters = {k: v for k, v in (doc["filters"] or {}).items() if v}
    if filters:
        print("REFUSED: the JSON was written with a filter %s; only an unfiltered run covers the roster" % filters)
        return 1
    verdicts = {r["id"]: r for r in doc.get("rows", [])}
    exp = roster.expected()
    missing = sorted("%s:%s" % (k, t) for k in LIVE_KINDS for t in exp[k] if t not in verdicts)
    if missing:
        print("REFUSED: the JSON has no row for %d roster id(s): %s" % (len(missing), ", ".join(missing)))
        return 1
    heading_to_kind = {h.lower(): k for h, k in KINDS}
    cite = "live: %s (speed 6, %s)" % (LIVE_PATH, date)
    with open(page, encoding="utf-8", newline="") as fh:
        lines = fh.read().splitlines(keepends=True)
    kind = None
    changed = []
    other = []
    counts = {k: {s: 0 for s in STANDINGS} for _, k in KINDS}
    for i, raw in enumerate(lines):
        line = raw.rstrip("\r\n")
        eol = raw[len(line):]
        if line.startswith("## "):
            kind = heading_to_kind.get(line[3:].strip().lower())
            continue
        if line.startswith("# "):
            kind = None
            continue
        m = ROW_RE.match(line) if kind else None
        if not m:
            continue
        parts = m.group(1).split("|")
        cells = [c.strip() for c in parts]
        if cells[0].strip("` ").lower() == "id" or set(cells[0]) <= set("-: ") or len(cells) < 7:
            continue
        rid = cells[0].strip("` ")
        standing = cells[3].strip("` *").lower()
        verdict = verdicts.get(rid) if kind in LIVE_KINDS else None
        if verdict and verdict.get("verdict") == "pass" and standing in ("works (desk)", "unknown") \
                and "live:" not in cells[6]:
            parts[3] = " works "
            parts[6] = " %s; %s " % (cells[6].rstrip(), cite) if cells[6] else " %s " % cite
            lines[i] = "|" + "|".join(parts) + "|" + eol
            changed.append((rid, standing))
            standing = "works"
        elif verdict and verdict.get("verdict") in ("fail", "unjudged"):
            other.append((rid, kind, standing, verdict["verdict"], verdict.get("reason", "")))
        if standing in STANDINGS:
            counts[kind][standing] += 1
    # Rewrite the Counts table from the rows.
    start = next((i for i, l in enumerate(lines) if l.startswith("## Counts")), None)
    if start is None:
        print("REFUSED: the page has no '## Counts' heading")
        return 1
    first = next(i for i in range(start, len(lines)) if lines[i].startswith("|---"))
    last = first + 1
    while last < len(lines) and lines[last].startswith("|"):
        last += 1
    eol = "\r\n" if lines[first].endswith("\r\n") else "\n"
    table = []
    totals = {s: 0 for s in STANDINGS}
    for heading, k in KINDS:
        row = counts[k]
        for s in STANDINGS:
            totals[s] += row[s]
        table.append("| %s | %d | %s |%s" % (heading, sum(row.values()), " | ".join(str(row[s]) for s in STANDINGS), eol))
    table.append("| **all** | **%d** | %s |%s" % (sum(totals.values()), " | ".join("**%d**" % totals[s] for s in STANDINGS), eol))
    lines[first + 1:last] = table
    print("%d row(s) %s to 'works' with %s" % (len(changed), "turned" if write else "would turn", cite))
    for rid, was in changed:
        print("  works  %-26s (was %s)" % (rid, was))
    print("%d row(s) with a live verdict other than pass:" % len(other))
    for rid, k, standing, v, reason in other:
        print("  %-10s %-26s page standing %-12s %s" % (v, rid, standing, reason))
    print("counts: " + ", ".join("%s %d" % (s, totals[s]) for s in STANDINGS))
    if write:
        with open(page, "w", encoding="utf-8", newline="") as fh:
            fh.write("".join(lines))
        print("wrote " + page)
    else:
        print("dry run: nothing written (add --write)")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    g = ap.add_mutually_exclusive_group(required=True)
    g.add_argument("--list", action="store_true", help="print the rows rulesmd.ini defines")
    g.add_argument("--check", metavar="PAGE", help="check the roster page (AC-1..AC-6)")
    g.add_argument("--apply-live", nargs=2, metavar=("JSON", "PAGE"),
                   help="fold the skirmish-roster-live JSON into PAGE (dry run unless --write)")
    ap.add_argument("--repo", help="main working tree (holds kflow/ and the retail rulesmd.ini)")
    ap.add_argument("--write", action="store_true", help="with --apply-live: write the page")
    ap.add_argument("--date", default=None, help="with --apply-live: the date cited (default today)")
    a = ap.parse_args(argv)
    page = a.check or (a.apply_live[1] if a.apply_live else None)
    repo = find_repo(a.repo, page)
    roster = Roster(repo)
    if a.list:
        return cmd_list(roster)
    if a.apply_live:
        return cmd_apply_live(roster, a.apply_live[0], a.apply_live[1], a.write,
                              a.date or datetime.date.today().isoformat())
    return cmd_check(roster, a.check)


if __name__ == "__main__":
    sys.exit(main())
