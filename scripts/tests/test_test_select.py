import io
import json
import os
import subprocess
import sys
import time
import unittest
from contextlib import chdir, redirect_stdout
from pathlib import Path
from unittest.mock import patch

from test_test_chunks import A, B, C, Host, c, result, workspace

X = "redalert2/src/x.ts"
ALL = {A, B, C, c.TYPE}


class Fake(Host):
    version = "env1"
    red = None

    def env(self):
        return self.version

    def run(self, chunk, attempt):
        self.jobs.append(chunk)
        return result(chunk.files, int(self.red in chunk.files), failed=self.red) | dict(env=self.version)


class Selection(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        root = cls.enterClassContext(workspace())
        cls.enterClassContext(chdir(root))
        c.git("init", "-q", "-b", "master")
        c.git("config", "user.name", "test")
        c.git("config", "user.email", "test@example.org")
        Path("redalert2/src").mkdir(parents=True)
        for path, content in {A: "import '@/via'", B: "import './x.js'", C: "1",
                              "src/via.ts": "export * from './x'", "src/x.ts": "1"}.items():
            Path("redalert2", path).write_text(content)
        c.git("add", "redalert2")
        cls.base = c.git("commit-tree", c.git("write-tree"), "-m", "test fixture")
        c.git("update-ref", "HEAD", cls.base)

    def setUp(self):
        self.s = c.select
        self.host = Fake()
        self.root = Path(".git", self.id().split(".")[-1])
        self.root.mkdir()
        self.registry = self.root / "test-registry"
        self.enterContext(patch.object(c, "Remote", return_value=self.host))
        self.enterContext(patch.object(c.tempfile, "gettempdir", return_value=str(self.root.resolve())))
        self.enterContext(patch.object(c.helper, "snapshot", return_value=self.base))
        git = c.git
        self.enterContext(patch.object(c, "git", side_effect=lambda *a: str(self.root)
                                       if a[-1] == "--git-common-dir" else git(*a)))

    def change(self, path=X, text="2", base=None):
        index = {**os.environ, "GIT_INDEX_FILE": str(self.root / "index")}
        c.helper.git("read-tree", base or self.base, env=index)
        if text is None:
            c.helper.git("update-index", "--force-remove", path, env=index)
        else:
            blob = subprocess.check_output(["git", "hash-object", "-w", "--stdin"], input=text.encode()).decode().strip()
            c.helper.git("update-index", "--add", "--cacheinfo", f"100644,{blob},{path}", env=index)
        return c.git("commit-tree", c.helper.git("write-tree", env=index), "-p", base or self.base, "-m", "test")

    def drive(self, *args, code=0):
        self.host.jobs.clear()
        out = io.StringIO()
        out.reconfigure = lambda **kw: None
        with redirect_stdout(out), patch.object(sys, "argv", ["chunks", "--host", "laptop", *args]):
            self.assertEqual(c.main(), code, out.getvalue())
        self.jobs = {f for job in self.host.jobs for f in job.files}
        return out.getvalue()

    def test_pair(self):
        other = X + "x"
        sha = self.change(other)
        self.assertTrue({X, other} <= self.s.fingerprints(sha)[A].closure)

    def test_js_to_tsx(self):
        sha = self.change(X + "x", base=self.change(text=None))
        self.assertIn(X + "x", self.s.fingerprints(sha)[B].closure)

    def test_type_alias(self):
        sha = self.change(text="export type A = number\nimport { b } from './b'")
        self.assertIn("redalert2/src/b.ts", self.s.fingerprints(self.change("redalert2/src/b.ts", base=sha))[A].closure)

    def test_builtin(self):
        for name, broad in (("bun", True), ("node:net", True), ("node:path", False)):
            with self.subTest(name=name):
                sha = self.change(text=f"import {{ $ }} from '{name}'")
                self.assertEqual(self.s.fingerprints(sha)[A].broad, broad)

    def test_ac1_transitive(self):
        self.drive()
        c.helper.snapshot.return_value = self.change()
        self.drive("--affected")
        self.assertEqual(self.jobs, {A, B, c.TYPE})

    def test_ac2_broad(self):
        for text in ["require('fs')", "import('child_process')", "import(`./${name}`)", "require('x'+n)"]:
            sha = self.change(text=text)
            first = self.s.fingerprints(sha)[A]
            self.assertTrue(first.broad)
            self.assertNotEqual(first.hash, self.s.fingerprints(self.change("other", base=sha))[A].hash)

    def test_ac3_pin(self):
        sha = self.change(text="process.cwd()")
        pin = {X: dict(blob=self.s.tree(sha)[X], reads=["asset"], why="test")}
        sha = self.change("scripts/test-inputs.json", json.dumps(pin), sha)
        fp = self.s.fingerprints(sha)[A]
        self.assertFalse(fp.broad)
        self.assertIn("asset", fp.closure)
        with redirect_stdout(io.StringIO()) as out:
            self.assertTrue(self.s.fingerprints(self.change(text="__dirname", base=sha))[A].broad)
        self.assertIn("STALE PIN " + X, out.getvalue())

    def test_ac4_shared(self):
        before = self.s.fingerprints(self.base)
        for path in ("redalert2/package.json", "redalert2/bun.lock", "redalert2/package-lock.json",
                     "redalert2/tsconfig.json", "redalert2/bunfig.toml", ".gitattributes",
                     "redalert2/.gitignore", "scripts/lib/chunk_runner.py"):
            with self.subTest(path=path):
                after = self.s.fingerprints(self.change(path))
                for f in before:
                    self.assertNotEqual(before[f].hash, after[f].hash)

    def test_extra_tsconfig(self):
        self.drive()
        c.helper.snapshot.return_value = self.change("redalert2/tsconfig.foo.json")
        self.drive("--affected")
        self.assertEqual(self.jobs, ALL)

    def test_ac5_expiry(self):
        self.drive()
        self.drive("--affected")
        self.assertEqual(self.jobs, {c.TYPE})
        self.host.version = "other"
        self.drive("--affected")
        self.assertEqual(self.jobs, ALL)
        with patch.object(time, "time", return_value=time.time() + 8*86400):
            self.drive("--affected")
            self.assertEqual(self.jobs, ALL)

    def test_ac6_missing(self):
        self.drive()
        self.host.version = None
        self.drive("--affected")
        self.assertEqual(self.jobs, ALL)

    def test_bootstrap(self):
        c.helper.snapshot.return_value = self.change("redalert2/" + C)
        c.save(self.root / "test-chunks-history.json", {f: {"laptop": {"s": 9}} for f in (A, B, C)})
        self.drive("--quick")
        self.assertEqual(self.jobs, {C, c.TYPE})

    def test_ac7_quick(self):
        self.drive()
        c.helper.snapshot.return_value = self.change("redalert2/" + C, "edited", self.change())
        times = {f: {"laptop": {"s": t}} for f, t in zip((A, B, C), (9, 2, 8))}
        c.save(self.root / "test-chunks-history.json", times)
        out = self.drive("--quick")
        self.assertEqual(self.jobs, ALL - {A})
        self.assertIn("DEFERRED 1 files", out)
        self.assertIn(A, out)

    def test_quick_uses_the_slower_host(self):
        self.drive()
        c.helper.snapshot.return_value = self.change()
        c.save(self.root / "test-chunks-history.json", {f: {"laptop": {"s": .2}, "hermes": {"s": s}}
                                                        for f, s in zip((A, B, C), (45, 1, 1))})
        self.drive("--host", "hermes", "--quick")
        self.assertEqual(self.jobs, {B, c.TYPE})

    def test_ac8_signal(self):
        for flag in ("--quick", "--affected"):
            self.assertTrue(self.drive(flag).strip().endswith("SIGNAL ONLY - no landing verdict"))

    def missed(self):
        self.drive()
        self.host.red = A
        self.drive("--release", code=1)

    def test_red_cancels_green(self):
        self.missed()
        self.drive("--affected", code=1)
        self.assertEqual(self.jobs, {A, c.TYPE})
        self.drive(code=1)
        self.assertEqual(self.jobs, ALL)

    def test_partial_red_revokes_the_full_green(self):
        self.drive()
        self.host.red = A
        self.drive("--", A, code=1)
        self.host.red = None
        self.assertNotIn("ALREADY GREEN", self.drive())
        self.assertEqual(self.jobs, ALL)

    def test_no_data(self):
        self.assertIn("NO DATA", self.drive("--report"))

    def test_ac9_shadow(self):
        self.missed()
        self.assertEqual(self.s.load(self.registry)["runs"][-1]["missed"], [A])

    def test_ac10_report(self):
        self.missed()
        with patch.object(c, "Remote", side_effect=AssertionError):
            out = self.drive("--report")
        self.assertIn("NOT TRUSTED", out)
        self.assertIn(A, out)

    def test_ac11_reuse(self):
        self.drive()
        out = self.drive()
        self.assertIn("ALREADY GREEN", out)
        self.assertIn("typecheck errors: 0", out)
        self.assertFalse(self.jobs)
        self.host.version = "changed"
        self.drive()
        self.assertEqual(self.jobs, ALL)

    def test_ac12_release(self):
        self.drive()
        self.drive("--release")
        self.assertEqual(self.jobs, ALL)
        self.assertTrue(self.s.load(self.registry)["runs"][-1]["release"])
        c.helper.snapshot.return_value = self.change()
        self.drive("--release", code=2)
        self.assertFalse(self.jobs)

    def test_dirty(self):
        branch = self.change("extra")
        for args in [("--release",), ("--train", branch)]:
            with self.subTest(args=args):
                c.helper.snapshot.return_value = self.change("kflow/x.md")
                self.drive(*args)
                for path in (X, "redalert2/new.ts"):
                    c.helper.snapshot.return_value = self.change(path)
                    self.assertIn("dirty tree", self.drive(*args, code=2))

    def child(self, code, arg):
        setup = f"import sys; sys.path.insert(0, {str(Path(self.s.__file__).parents[1])!r}); "
        setup += "from pathlib import Path; from lib import test_select as s; p = Path(sys.argv[1]); "
        return subprocess.Popen([sys.executable, "-I", "-c", setup + code, str(arg)], stdout=subprocess.PIPE)

    def test_ac13_busy(self):
        self.registry.mkdir()
        key = self.s.suite_key(self.s.tree(self.base))
        path = self.registry / ("inflight-" + key)
        old = self.registry / "inflight-old"
        old.touch()
        os.utime(old, (1, 1))
        with self.child("lock = s.claim(p); print('ready', flush=True); s.time.sleep(60)", path) as child:
            try:
                self.assertEqual(child.stdout.readline().strip(), b"ready")
                self.assertIn(str(child.pid), self.drive(code=75))
                self.assertFalse(self.jobs)
            finally:
                child.kill()
        self.drive()
        self.assertEqual(self.jobs, ALL)
        self.assertTrue(path.exists())
        self.assertFalse(old.exists())

    def test_ac14_train(self):
        a, b = self.change(), self.change("extra")
        self.drive("--train", a, b)
        tree = self.s.tree(c.Remote.call_args.args[1])
        self.assertEqual(tree[X], self.s.tree(a)[X])
        self.assertIn("extra", tree)
        self.assertEqual(c.git("rev-parse", "HEAD"), self.base)
        self.assertIn(X, self.drive("--train", a, self.change(text="3"), code=2))
        self.assertFalse(self.jobs)

    def test_ac15_blame(self):
        self.host.red = A
        a, b = self.change(), self.change("extra")
        out = self.drive("--train", a, b, code=1)
        self.assertIn(f"RED {A}: {a}\n", out)

    def test_train_deleted_import(self):
        self.host.red = C
        a = self.change("redalert2/" + C, "import './x'")
        b = self.change(text=None)
        self.assertIn(f"RED {C}: {a} {b}\n", self.drive("--train", a, b, code=1))

    def test_deleted(self):
        fp = self.s.fingerprints
        self.assertNotEqual(fp(self.base)[A].hash, fp(self.change(text=None))[A].hash)

    def test_shadow_index(self):
        sha = self.change("redalert2/src/x/index.ts", base=self.change(text=None))
        fp = self.s.fingerprints
        self.assertNotEqual(fp(sha)[A].hash, fp(self.change(base=sha))[A].hash)

    def test_writers(self):
        code = "root = p.parent; [s.update(root, {}, {'id': i + int(p.name)}) for i in range(6)]"
        with self.child(code, self.registry / "0") as a, self.child(code, self.registry / "6") as b:
            for child in (a, b):
                self.assertEqual(child.wait(timeout=20), 0)
        self.assertTrue((self.registry / "lock").exists())
        self.assertEqual({r["id"] for r in self.s.load(self.registry)["runs"]}, set(range(12)))

    def test_broken(self):
        self.registry.mkdir()
        (self.registry / "state.json").write_text("{")
        with redirect_stdout(io.StringIO()) as out:
            self.assertEqual(self.s.load(self.registry), {"files": {}, "runs": []})
        self.assertIn("Unreadable registry", out.getvalue())
        self.assertEqual(next(self.registry.glob("state.json.bad-*")).read_text(), "{")

    def test_failure_and_dry_run(self):
        self.drive("--quick", "--dry-run")
        self.assertFalse(self.registry.exists())
        self.drive()
        with patch.object(self.s, "load", side_effect=OSError("denied")):
            self.drive("--quick", "0")
            self.assertEqual(self.jobs, ALL)
            self.host.red = C
            self.drive(code=1)
            self.assertEqual(self.jobs, ALL)
        self.drive("--release", code=1)
        self.assertEqual(self.jobs, ALL)

    def test_env(self):
        from lib import chunk_runner
        packet = dict(checkout=str(self.root), mode="env", bun=[sys.executable])

        def probe():
            out = io.StringIO()
            chunk_runner.main(packet, None, out)
            return json.loads(out.getvalue().removeprefix("RESULT "))["env"]

        with patch.object(subprocess, "check_output", side_effect=ValueError):
            self.assertIsNone(probe())
        before = probe()
        self.assertTrue(before)
        self.assertFalse((self.root / ".git").exists())
        folder = self.root / "gameres-export"
        folder.mkdir()
        (folder / "test.mix").touch()
        self.assertNotEqual(before, probe())

    def test_retry_final_env(self):
        def run(chunk, attempt):
            self.host.jobs.append(chunk)
            if A in chunk.files and sum(A in job.files for job in self.host.jobs) == 1:
                return result(code=1) | dict(env="failed")
            return result(chunk.files) | dict(env="final")

        self.host.run = run
        self.drive("--affected")
        self.assertEqual(sum(A in job.files for job in self.host.jobs), 2)
        records = self.s.load(self.registry)["files"][A]
        self.assertEqual([r["env"] for r in records.values()], ["final"])
