"""Unit checks of skirmish-roster.py --apply-live and the AC-6 path check (task
skirmish-roster-live AC-14..AC-17), on temp copies of the roster page.

Run: python -I -m unittest scripts/tests/test_skirmish_roster.py  (from the repo root)
The rules file is gitignored, so the script finds the main tree itself.
"""
import contextlib
import importlib.util
import io
import json
import os
import re
import shutil
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
SCRIPT = os.path.join(os.path.dirname(HERE), "skirmish-roster.py")
PAGE = os.path.join(os.path.dirname(os.path.dirname(HERE)), "kflow", "wiki", "skirmish-roster.md")

spec = importlib.util.spec_from_file_location("skirmish_roster", SCRIPT)
sr = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sr)


def run(*argv):
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        code = sr.main(list(argv))
    return code, out.getvalue()


class Base(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, self.tmp, True)
        self.page = os.path.join(self.tmp, "wiki", "page.md")
        os.makedirs(os.path.dirname(self.page))
        shutil.copy(PAGE, self.page)
        # An existing file for the citation the script writes: this script itself.
        self.live = "scripts/skirmish-roster.py"
        self.repo = sr.find_repo(None, None)
        self.addCleanup(setattr, sr, "LIVE_PATH", sr.LIVE_PATH)
        sr.LIVE_PATH = self.live

    def roster_rows(self):
        rows = sr.parse_page(self.page)
        return {k: rows[k] for k in sr.LIVE_KINDS}

    def json(self, verdict_of=lambda rid: "pass", filters=None, drop=None):
        rows = []
        for kind, items in self.roster_rows().items():
            for _, cells in items:
                rid = cells[0].strip("` ")
                if rid == drop:
                    continue
                rows.append({"id": rid, "kind": kind, "verdict": verdict_of(rid), "reason": "test"})
        path = os.path.join(self.tmp, "live.json")
        with open(path, "w", encoding="utf-8") as fh:
            json.dump({"filters": filters or {"only": None, "side": None, "ids": None}, "rows": rows}, fh)
        return path

    def standings(self):
        out = {}
        for kind, items in sr.parse_page(self.page).items():
            for _, cells in items:
                out[cells[0].strip("` ")] = cells[3].strip("` *").lower()
        return out


class AcceptedDivergence(Base):
    def test_only_an_accepted_clause_excuses_a_diverging_row_with_no_task(self):
        with open(self.page, encoding="utf-8") as fh:
            text = fh.read()
        row = next(line for line in text.splitlines() if line.startswith("| `SUB` |"))
        self.assertIn("SPEC-CLK-23", row)
        code, out = run("--check", self.page, "--repo", self.repo)
        self.assertNotIn(" SUB is diverges", out)
        with open(self.page, "w", encoding="utf-8") as fh:
            fh.write(text.replace(row, row.replace("SPEC-CLK-23, ", "")))
        code, out = run("--check", self.page, "--repo", self.repo)
        self.assertEqual(code, 1)
        self.assertIn(" SUB is diverges and names no open task", out)


class LivePathCheck(Base):
    def test_ac14_works_row_naming_no_file_fails(self):
        code, _ = run("--check", self.page, "--repo", self.repo)
        self.assertEqual(code, 0, "the untouched page is green")
        with open(self.page, encoding="utf-8") as fh:
            text = fh.read()
        # First plain `works (desk)` table row becomes a works row citing a missing file.
        lines = text.splitlines()
        at = next(n for n, line in enumerate(lines) if line.startswith("| `") and "| works (desk) |" in line)
        lines[at] = lines[at].replace("| works (desk) |", "| works |", 1).rstrip(" |") + "; live: no/such/file.mjs (speed 6) |"
        text = "\n".join(lines) + "\n"
        with open(self.page, "w", encoding="utf-8") as fh:
            fh.write(text)
        code, out = run("--check", self.page, "--repo", self.repo)
        self.assertEqual(code, 1)
        self.assertRegex(out, r"FAIL AC-6 .*no/such/file\.mjs")


class ApplyLive(Base):
    def test_ac15_pass_rows_become_works_and_check_is_green(self):
        before = self.standings()
        code, out = run("--apply-live", self.json(), self.page, "--repo", self.repo, "--write", "--date", "2026-11-24")
        self.assertEqual(code, 0, out)
        after = self.standings()
        turned = [rid for rid, was in before.items()
                  if rid in {c[0].strip("` ") for k in self.roster_rows().values() for _, c in k}
                  and was in ("works (desk)", "unknown")]
        self.assertTrue(turned)
        for rid in turned:
            self.assertEqual(after[rid], "works", rid)
        self.assertIn("live: %s (speed 6, 2026-11-24)" % self.live, open(self.page, encoding="utf-8").read())
        code, out = run("--check", self.page, "--repo", self.repo)
        self.assertEqual(code, 0, out)
        already = sum(was == "works" for was in before.values())
        self.assertIn(", works %d," % (already + len(turned)), out)

    def test_ac16_diverges_rows_are_unchanged(self):
        with open(self.page, encoding="utf-8") as fh:
            before = [l for l in fh.read().splitlines() if "| diverges |" in l]
        self.assertTrue(before)
        run("--apply-live", self.json(), self.page, "--repo", self.repo, "--write")
        with open(self.page, encoding="utf-8") as fh:
            after = [l for l in fh.read().splitlines() if "| diverges |" in l]
        self.assertEqual(before, after)

    def test_ac17_counts_table_equals_the_rows(self):
        run("--apply-live", self.json(), self.page, "--repo", self.repo, "--write")
        _, out = run("--check", self.page, "--repo", self.repo)
        summary = re.search(r"works \(desk\) (\d+), works (\d+), diverges (\d+), absent (\d+), unknown (\d+)", out)
        self.assertTrue(summary, out)
        text = open(self.page, encoding="utf-8").read()
        total = re.search(r"\| \*\*all\*\* \| \*\*(\d+)\*\* \| \*\*(\d+)\*\* \| \*\*(\d+)\*\* \| \*\*(\d+)\*\* \| \*\*(\d+)\*\* \| \*\*(\d+)\*\* \|", text)
        self.assertTrue(total, "all row")
        self.assertEqual(tuple(total.groups()[1:]), summary.groups())

    def test_dry_run_writes_nothing(self):
        before = open(self.page, encoding="utf-8").read()
        code, out = run("--apply-live", self.json(), self.page, "--repo", self.repo)
        self.assertEqual(code, 0)
        self.assertIn("dry run", out)
        self.assertEqual(before, open(self.page, encoding="utf-8").read())

    def test_filtered_json_is_refused(self):
        before = open(self.page, encoding="utf-8").read()
        code, out = run("--apply-live", self.json(filters={"only": None, "side": None, "ids": ["HTNK"]}),
                        self.page, "--repo", self.repo, "--write")
        self.assertEqual(code, 1)
        self.assertIn("REFUSED", out)
        self.assertEqual(before, open(self.page, encoding="utf-8").read())

    def test_json_without_filters_key_is_refused(self):
        path = self.json()
        with open(path, encoding="utf-8") as fh:
            doc = json.load(fh)
        del doc["filters"]
        with open(path, "w", encoding="utf-8") as fh:
            json.dump(doc, fh)
        before = open(self.page, encoding="utf-8").read()
        code, out = run("--apply-live", path, self.page, "--repo", self.repo, "--write")
        self.assertEqual(code, 1)
        self.assertIn("REFUSED", out)
        self.assertEqual(before, open(self.page, encoding="utf-8").read())

    def test_missing_id_is_refused(self):
        code, out = run("--apply-live", self.json(drop="HTNK"), self.page, "--repo", self.repo, "--write")
        self.assertEqual(code, 1)
        self.assertIn("HTNK", out)

    def test_fail_and_unjudged_rows_stay_and_are_listed(self):
        verdict = lambda rid: {"E1": "fail", "E2": "unjudged"}.get(rid, "pass")  # noqa: E731
        before = self.standings()
        code, out = run("--apply-live", self.json(verdict), self.page, "--repo", self.repo, "--write")
        self.assertEqual(code, 0)
        after = self.standings()
        self.assertEqual(after["E1"], before["E1"])
        self.assertEqual(after["E2"], before["E2"])
        self.assertIn("fail", out)
        self.assertIn("unjudged", out)


if __name__ == "__main__":
    unittest.main()
