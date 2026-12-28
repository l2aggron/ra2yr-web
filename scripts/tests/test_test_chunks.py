import base64
import io
from contextlib import redirect_stdout
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import uuid
import shutil
from contextlib import contextmanager
import time
import unittest
import zlib

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("chunks", ROOT / "test-chunks.py")
c = importlib.util.module_from_spec(spec)
spec.loader.exec_module(c)
A, B, C = "src/a.test.ts", "src/b.test.ts", "src/c.test.ts"


def result(files=(), code=0, output="", failed=None):
    xml = "".join(f'<testsuite file="{f}" tests="2" failures="{int(f == failed)}" skipped="1">'
                  '<testsuite tests="2"/></testsuite>' for f in files)
    return dict(state="done", code=code, seconds=5, peak_mb=900,
                junit=f"<testsuites>{xml}</testsuites>" if files else "",
                timings={"files": dict.fromkeys(files, 500)},
                output=base64.b64encode(zlib.compress(output.encode())).decode())


class Host:
    def __init__(self, *states, mb=10000):
        self.states = iter(states)
        self.jobs = []
        self.mb = mb
        self.queries = []

    def budget(self):
        return self.mb, 4

    def run(self, chunk, attempt):
        self.jobs.append(chunk)
        return next(self.states, result(chunk.files))

    def query(self, attempt):
        self.queries.append(attempt)
        return next(self.states)


@contextmanager
def workspace():
    # Inherit the sandbox ACL. Windows rejects the private ACL of mkdtemp.
    path = Path(tempfile.gettempdir()) / uuid.uuid4().hex
    path.mkdir()
    try:
        yield path
    finally:
        shutil.rmtree(path, onexc=lambda remove, name, _: (os.chmod(name, 0o700), remove(name)))  # git objects are read-only


class Suite(unittest.TestCase):
    def setUp(self):
        self.log = self.enterContext(redirect_stdout(io.StringIO()))
        self.folder = self.enterContext(workspace())
        self.history = {A: {"x": {"s": 40}}, B: {"x": {"s": 2}}, C: {"x": {"s": 3}}}

    def drive(self, host, files=(A,), full=False, **others):
        return c.schedule(dict(x=host, **others), files, set(), self.history, self.folder,
                          self.folder / "history", full, 2, sleep=lambda _: time.sleep(.001))

    def test_limits(self):
        remote = object.__new__(c.Remote)
        remote.sent = True
        remote.request = lambda mode, attempt, **job: job
        self.history[B] = {"other": {"s": 201}}
        self.history[C] = {"x": {"mb": 900}}
        for file, expected in [(A, 600), (B, 804), (C, 1800), (c.TYPE, 600)]:
            with self.subTest(file=file):
                chunk = c.pick([file], "x", (5000, 4), self.history, set(), {})
                self.assertEqual(remote.run(chunk, 1)["limit"], expected)

    def test_start(self):
        self.history[A]["x"]["s"] = 1
        host = Host()
        run = host.run
        def observe(chunk, attempt):
            host.start = self.log.getvalue()
            return run(chunk, attempt)
        host.run = observe
        self.assertEqual(self.drive(host, [A, B, C]), 0)
        self.assertRegex(host.start, r"\d\d:\d\d:\d\d #1 x light src/c\.test\.ts src/b\.test\.ts \+1 files")

    def test_hung(self):
        output = "discard\n" + "\n".join(f"line {i}" for i in range(25))
        host = Host(dict(state="hung", seconds=601, output=result(output=output)["output"]))
        before = json.dumps(self.history)
        self.assertEqual(self.drive(host, [B, C]), 1)
        self.assertEqual(len(host.jobs), 1)
        self.assertEqual(json.dumps(self.history), before)
        self.assertEqual((self.folder / "1-x.log").read_text(), output)
        self.assertIn(f"{C} {B} hung after 601 s on x\n" + output.split("\n", 1)[1], self.log.getvalue())
        self.assertNotIn("discard", self.log.getvalue())
        self.assertIn("2 fail", self.log.getvalue())

    def test_hung_typecheck(self):
        host = Host(dict(state="hung", seconds=600, output=result(output="error TS123")["output"]))
        self.assertEqual(self.drive(host, [], full=True), 1)
        self.assertIn(f"{c.TYPE} hung after 600 s on x", self.log.getvalue())

    def test_sizes(self):
        def pick(mb, files, heavy=set()):
            return c.pick(files, "x", (mb, 4), self.history, heavy, {})
        self.assertEqual(pick(5000, [A, B, C, "unknown"]).files, [A])
        self.assertEqual(pick(3500, [B, C]).workers, 2)
        self.assertEqual(pick(1800, [B, C]).workers, 1)
        self.assertIsNone(pick(900, [B]))
        self.assertEqual(pick(5000, [B], {B}).kind, "medium")
        self.assertEqual(pick(5000, ["unknown"]).kind, "single")

    def test_busy_and_fit(self):
        busy, free = Host(), Host()
        busy.budget = lambda: None
        self.assertEqual(self.drive(busy, [A, B, C], True, other=free), 0)
        self.assertFalse(busy.jobs)
        self.assertEqual(len(free.jobs), 3)
        self.history[A]["x"]["mb"] = 6000
        small, big = Host(mb=4000), Host()
        self.assertEqual(self.drive(small, other=big), 0)
        self.assertEqual(len(big.jobs), 1)
        self.assertFalse(small.jobs)

    def test_defer_lost_unknown(self):
        host = Host({"state": "deferred"}, None, {"state": "lost"}, None,
                    {"state": "running"}, result([A]))
        self.assertEqual(self.drive(host), 0)
        self.assertEqual(len(host.jobs), 3)
        self.assertEqual(host.queries, [2, 3, 3])
        self.assertEqual(self.drive(Host(*[{"state": "lost"}] * 3)), 1)

    def test_deferrals_are_no_retries(self):
        host = Host(*[{"state": "deferred"}] * 5)
        self.assertEqual(self.drive(host), 0)
        self.assertEqual(len(host.jobs), 6)
        self.assertNotIn("lost", self.log.getvalue())
        self.assertIn("RETRIES\nsrc/a.test.ts 1 skip", self.log.getvalue())  # nothing between them

    def test_host_that_never_starts_is_retired(self):
        self.assertEqual(self.drive(Host(*[{"state": "never-started"}] * 9)), 3)
        self.assertIn("RETIRED", self.log.getvalue())

    def test_typecheck_that_never_ran_is_no_green(self):
        self.assertEqual(self.drive(Host(*[{"state": "lost"}] * 3), [], True), 1)

    def test_memory_failure_does_not_hide_a_neighbour(self):
        r = result([B, C], 1, "src\\b.test.ts:\n✗ src\\b.test.ts (worker crashed: SIGKILL)\n"
                   "src\\c.test.ts:\n(pass) x\n# Unhandled error between tests\nerror: boom", B)
        verdicts = c.judge([B, C], r)
        self.assertEqual((verdicts[B].kind, verdicts[C].kind, verdicts[C].fail), ("memory", "red", 1))
        self.assertEqual(self.drive(Host(r), [B, C]), 1)

    def test_exhausted_attempts_do_not_seed_history(self):
        self.assertEqual(self.drive(Host(*[{"state": "lost"}] * 3)), 1)
        self.assertEqual(self.history[A]["x"]["s"], 40)
        self.assertIn("lost", self.log.getvalue())

    def test_stop_and_retirement(self):
        host = Host({"state": "setup-failed"}, {"state": "setup-failed"})
        self.assertEqual(self.drive(host), 3)
        self.assertIn("RETIRED", self.log.getvalue())
        times = iter([0, 3, 3])
        self.assertEqual(c.schedule({"x": Host(mb=1)}, [A], set(), {}, self.folder,
                                    self.folder / "history", False, 2, clock=lambda: next(times)), 3)
        self.assertIn("INCOMPLETE", self.log.getvalue())

    def test_history_and_coverage(self):
        self.history[B]["x"]["mb"] = 300
        self.history[B]["x"]["single"] = True
        self.assertEqual(self.drive(Host(), [B, C]), 0)
        self.assertEqual(self.history[B]["x"]["mb"], 300)
        self.assertEqual(self.drive(Host(result([B])), [B, C]), 3)
        self.assertIn("report mismatch", self.log.getvalue())

    def test_memory(self):
        oom = result([B, C], 1, "src\\b.test.ts:\nRangeError: Out of memory\n(fail) a", B)
        host = Host(oom)
        self.assertEqual(self.drive(host, [B, C]), 0)
        self.assertEqual(host.jobs[1].files, [B])
        self.assertGreaterEqual(host.jobs[1].mb, 3500)
        host = Host(result(code=1), result(code=1))
        self.assertEqual(self.drive(host), 1)
        self.assertEqual(len(host.jobs), 2)
        self.assertIn("src/a.test.ts x memory", self.log.getvalue())

    def test_transport(self):
        host = c.Remote("laptop", "sha", "run")
        host.call = lambda *args: (255, ['STARTED', 'RESULT {"state":'])
        self.assertIsNone(host.request("run", 1))
        host.call = lambda *args: (255, ['{"admit":false}'])
        self.assertEqual(host.request("run", 2)["state"], "deferred")
        host.call = lambda *args: (75, ["STARTED"])
        self.assertIsNone(host.request("run", 3))
        host.call = lambda *args: (1, ["REFUSED"])
        with self.assertRaises(RuntimeError):
            host.request("run", 4)
        host.call = lambda *args: (0, ['{"admit":true,"job_commit_budget_bytes":1048576000,"pool_cpu":8}'])
        self.assertEqual(host.budget(), (1000, 4))
        host.call = lambda *args: (0, ["a line of ssh"])
        self.assertIsNone(host.budget())
        host = c.Remote("hermes", "sha", "run")
        host.call = lambda *args: (0, ["READY MemAvailable=8965 MiB / 14683 MiB (...)", "8"])
        self.assertEqual(host.budget(), (8965 - .2 * 14683, 7))

    def test_reports(self):
        r = result([A], 1, "✗ src\\a.test.ts (worker crashed: SIGKILL)", A)
        self.assertEqual(c.judge([A], r)[A].kind, "memory")
        with self.assertRaises(ValueError):
            c.judge([A, B], r)
        with self.assertRaises(ValueError):
            c.judge([B], r)
        r = result([A], 1, "src/b.test.ts:\n# Unhandled error between tests")
        r["timings"]["files"][B] = 2
        self.assertEqual(c.judge([A, B], r)[B].kind, "red")
        self.assertEqual(c.judge([A], result([A]))[A], (1, 1, 0, "ok"))
        empty = result([A])
        empty["junit"] = f'<testsuites><testsuite file="{A}" tests="0"/></testsuites>'
        self.assertEqual(c.judge([A], empty)[A], (0, 0, 0, "ok"))
        empty["code"] = 1
        self.assertEqual(c.judge([A], empty)[A].kind, "red")
        host = Host(result([A], 1, "src/a.test.ts:\n(fail) test", A))
        self.assertEqual(self.drive(host), 1)
        self.assertEqual(len(host.jobs), 1)
        self.assertEqual(self.drive(Host(result(code=1)), [], True), 1)
        # The baseline has known type errors: the count is compared by eye, as in hermes-test.py.
        self.assertEqual(self.drive(Host(result(code=2, output="a.ts(1,2): error TS123: x")), [], True), 0)
        self.assertIn("typecheck errors: 1", self.log.getvalue())
        none = result([A])
        none["junit"] = "<testsuites/>"
        self.assertEqual(c.judge([A], none)[A], (0, 0, 0, "ok"))

    def test_peak_of_a_batch_does_not_make_its_files_heavy(self):
        r = result([B, C])
        r["peak_mb"] = 2600
        self.assertEqual(self.drive(Host(r), [B, C]), 0)
        self.assertEqual(self.history[B]["x"]["mb"], 1300)  # two workers shared the peak
        chunk = c.pick([B, C], "x", (10000, 4), self.history, set(), {})
        self.assertEqual((chunk.kind, len(chunk.files)), ("light", 2))
        self.assertEqual(self.drive(Host(r | dict(peak_mb=8, seconds=1)), [B, C]), 0)
        self.assertEqual(self.history[B]["x"]["mb"], 1300)
        r["peak_mb"] = 5000
        self.assertEqual(self.drive(Host(r), [B, C]), 0)
        self.assertEqual(self.history[B]["x"]["mb"], 1300)
        self.assertEqual(self.drive(Host(r | dict(junit=result([B])["junit"], timings=result([B])["timings"])), [B]), 0)
        self.assertEqual(c.pick([B, C], "x", (10000, 4), self.history, set(), {}).files, [B])

    def test_call_waits_for_the_far_side_to_end(self):
        host = c.Remote("laptop", "sha", "run")
        start = time.monotonic()
        code, lines = host.call([sys.executable, "-c",
                                 "import time;print('RESULT {}',flush=True);time.sleep(1);print('end')"], {})
        self.assertEqual((code, lines), (0, ["RESULT {}", "end"]))
        self.assertGreater(time.monotonic() - start, 1)
        self.assertEqual(host.call([sys.executable, "-c", "import time;time.sleep(9)"], silence=.5)[0], -1)


class Runner(unittest.TestCase):
    def test_huge_report_is_cut_and_the_verdicts_stay(self):
        spec = importlib.util.spec_from_file_location("runner", ROOT / "lib/chunk_runner.py")
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        dump = "  field: [Function: field],\n" * 100_000
        out = f"{A}:\n{dump}(fail) big [1ms]\n\n{B}:\n(pass) small\nRan 2 tests across 2 files.\n"
        failures = f'<failure message="{"x>" * 1_000_000}"/>', f"<failure>{'&lt;y ' * 1_000_000}<![CDATA[<b>]]></failure>"
        case = '<testsuite file="{}" tests="1" failures="{}"><testcase name="t">{}</testcase></testsuite>'
        with tempfile.TemporaryDirectory() as folder:
            log = Path(folder) / "1.log"
            log.write_text(out, encoding="utf8")
            lean = module.lean_output(log)
            self.assertLess(len(lean), 20_000)
            log.write_text("short", encoding="utf8")
            self.assertEqual(module.lean_output(log), b"short")
        for failure in failures:
            xml = "<testsuites>" + case.format(A, 1, failure) + case.format(B, 0, "") + "</testsuites>"
            small = module.lean_junit(xml)
            self.assertLess(len(small), 1000)
            result = dict(code=1, junit=small, timings={}, output=base64.b64encode(zlib.compress(lean)).decode())
            verdicts = c.judge([A, B], result)
            self.assertEqual((verdicts[A].fail, verdicts[A].kind, verdicts[B].kind), (1, "red", "ok"))
            self.assertEqual(module.lean_junit(small), small)
        self.assertIn("(fail) big", c.sections(c.output(result))[A])

    def test_protocol(self):
        root = Path(self.enterContext(workspace()))
        (root / "redalert2").mkdir()
        code = (ROOT / "lib/chunk_runner.py").read_text(encoding="utf8")
        if subprocess.run(["git", "init", "-q"], cwd=root).returncode == 3221225794:
            # The sandbox cannot load Git. Keep child processes and locks real.
            (root / ".git").mkdir()
            code = """import subprocess, sys
spawn = subprocess.Popen
def local(args, **kw):
    return spawn([sys.executable, '-c', 'pass'] if args[0]=='git' else args, **kw)
subprocess.Popen = local
""" + code
        else:
            (root / "redalert2/keep").touch()
            subprocess.run(["git", "add", "redalert2/keep"], cwd=root, check=True)
            subprocess.run(["git", "-c", "user.name=test", "-c", "user.email=test@example.org",
                            "commit", "-qm", "test"], cwd=root, check=True)
        fake = root / ".git/bun.py"
        fake.write_text("import sys,time,os\nif 'slow' in sys.argv:\n"
                        "    print(os.getpid(), flush=True)\n    time.sleep(20)\nprint('ok')")

        def call(attempt, mode="run", slow=False, **options):
            packet = dict(code=code, run="test", checkout=str(root), lock=".git/test.lock",
                          bun=[sys.executable, str(fake)], sha="HEAD", workers=1,
                          command=["slow" if slow else "run"], timeout=2, interval=.1,
                          attempt=attempt, mode=mode, **options)
            if attempt == 5:
                packet["bun"] = [str(root / "absent-bun")]
            with subprocess.Popen([sys.executable, "-c", c.BOOT], stdin=subprocess.PIPE,
                                  stdout=subprocess.PIPE) as proc:
                proc.stdin.write(json.dumps(packet).encode() + b"\n")
                proc.stdin.flush()
                try:
                    proc.wait(timeout=8)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    raise
                lines = proc.stdout.read().decode().splitlines()
                if "limit" in options:
                    self.assertEqual(proc.returncode, 1)
                if lines and lines[-1].startswith("RESULT "):
                    return json.loads(lines[-1][7:])
                return lines

        done = call(1)
        self.assertEqual(done["state"], "done")
        self.assertEqual(done["code"], 0)
        self.assertIn("ok", c.output(done))
        self.assertEqual(done, call(1, "query"))
        self.assertIn("STARTED", call(2, slow=True))
        self.assertEqual(call(2, "query")["state"], "lost")
        hung = call(8, slow=True, limit=.5)
        self.assertEqual(hung, call(8, "query"))
        self.assertEqual(hung["state"], "hung")
        self.assertGreaterEqual(hung["seconds"], .5)
        runner = importlib.util.spec_from_file_location("runner", ROOT / "lib/chunk_runner.py")
        module = importlib.util.module_from_spec(runner)
        runner.loader.exec_module(module)
        self.assertFalse(module.alive(int(c.output(hung))))
        self.assertEqual(call(3, "query")["state"], "cancelled")
        self.assertIn("REFUSED", call(3))
        self.assertEqual(call(5)["state"], "setup-failed")
        lock = root / ".git/test.lock"
        if os.name == "nt":
            lock.mkdir()
        else:
            import fcntl
            fcntl.flock(self.enterContext(lock.open("w")), fcntl.LOCK_EX)
        call(4)
        self.assertEqual(call(4, "query")["state"], "deferred")
        base = root / ".git/test-chunks"
        with subprocess.Popen([sys.executable, "-c", "pass"]) as gone:
            gone.wait()
        if os.name == "nt":
            (base / "lock-owner").write_text(str(gone.pid))  # its runner was killed with the job object
            self.assertEqual(call(6)["state"], "done")
            self.assertFalse(lock.exists())
        else:
            # The runner died alone: its test must be gone before the attempt counts as lost.
            with subprocess.Popen(["sleep", "30"], start_new_session=True) as orphan:
                (base / "test/7.json").write_text(json.dumps(dict(state="started", pid=gone.pid, group=orphan.pid)))
                self.assertEqual(call(7, "query")["state"], "lost")
                self.assertEqual(orphan.wait(timeout=3), -9)
