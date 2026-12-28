"""Run one snapshot on whichever guarded hosts have room for the next chunk.

no flag     every file, the landing verdict; exact inputs that are already green answer at once
--quick     while you edit: the affected files of at most SECONDS, edited tests, the typecheck
--affected  every affected file, slow ones included
--train     one full run for HEAD plus the named branches
--release   every file, always run, on a tree without edits
--report    what the selector chose in past full runs, and every red it missed

Exit 0 green, 1 red, 2 refused, 3 incomplete, 75 the same inputs run elsewhere now.
Rules: kflow/specs/test-selection.md.
"""
import argparse
import base64
from collections import Counter, namedtuple
import importlib.util
import json
import os
from pathlib import Path
import queue
import re
import subprocess
import sys
import tempfile
import threading
import time
import uuid
import xml.etree.ElementTree as ET
import zlib

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from lib import test_select as select

spec = importlib.util.spec_from_file_location("hermes", HERE / "hermes-test.py")
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)
git = helper.git
BOOT = "import sys,json;p=json.loads(sys.stdin.buffer.readline());exec(p['code'])"
GUARD = "python ~/.local/bin/fleet-resource-guard.py"
TYPE = "typecheck:entry"
TEST = select.TEST
HEAVY = r"createHeadlessGame|gameres|readRetail|retailMap|umd|smd|\.mix\b"
Verdict = namedtuple("Verdict", "passed skip fail kind")
Chunk = namedtuple("Chunk", "kind files workers seconds mb limit", defaults=[600])


def norm(path):
    return path.replace("\\", "/").removeprefix("./")


def output(result):
    return zlib.decompress(base64.b64decode(result["output"])).decode(errors="replace")


def sections(text):
    parts = re.split(r"(?m)^([^\r\n]+?[._](?:test|spec)\.[cm]?[jt]sx?):\r?$", text)
    return {norm(k): v for k, v in zip(parts[1::2], parts[2::2])}


def judge(files, result):
    text, xml = output(result), result["junit"]
    parts = sections(text)
    suites = {}
    for suite in ET.fromstring(xml).findall("testsuite") if xml else ():
        name = norm(suite.attrib["file"])
        if name in suites:
            raise ValueError(f"duplicate suite {name}")
        suites[name] = suite
    seen = set(suites) | set(map(norm, result["timings"].get("files", {})))
    crashed = {norm(f) for f in re.findall(r"(?m)^✗ (.+?) \(worker crashed:", text)}
    killed = not xml and ("out of memory" in text.lower() or not re.search(r"(?m)^Ran \d+ tests? across ", text))
    if (seen | crashed) - set(files) or (not killed and set(files) - seen):
        raise ValueError(f"report mismatch: {(seen | crashed) ^ set(files)}")
    verdicts = {}
    for f in files:
        suite = suites.get(f)
        tests, skip, fail = (int(suite.get(k, 0)) if suite is not None else 0
                             for k in ("tests", "skipped", "failures"))
        memory = killed or f in crashed or (suite is not None and
                                            suite.find(".//testcase[@name='(worker crashed)']") is not None)
        if memory or (suite is None and result["code"]):
            fail = max(1, fail)
        # Such an error has no testcase, and a crash beside it would explain the exit code.
        if "# Unhandled error" in parts.get(f, ""):
            fail = max(1, fail)
        if fail and "out of memory" in parts.get(f, "").lower():
            memory = True
        verdicts[f] = Verdict(max(0, tests - skip - fail), skip, fail, "memory" if memory else "red" if fail else "ok")
    if result["code"] and not any(v.fail for v in verdicts.values()):
        for f, v in verdicts.items():
            verdicts[f] = v._replace(fail=1, kind="red")
    return verdicts


def estimate(f, host, history, heavy):
    records = history.get(f, {})
    local = records.get(host, {})
    seconds = local.get("s", next((r["s"] for r in records.values() if "s" in r), None))
    mb = local.get("mb") or max((r.get("mb") or 0 for r in records.values()), default=0)
    # Only a peak measured alone says that the file itself is heavy.
    own = mb if any(r.get("single") for r in records.values()) else 0
    if seconds is None or seconds >= 30 or own >= 2000:
        kind = "single"
    else:
        kind = "medium" if own >= 1000 or f in heavy else "light"
    return kind, seconds if seconds is not None else 30, mb or (3500 if f in heavy else 1500)  # four light files took 1785 MB with one worker


def pick(pending, host, budget, history, heavy, raised):
    limit, cores = budget
    groups = {}
    for f in pending:
        kind, seconds, mb = estimate(f, host, history, heavy)
        if f == TYPE:
            kind, seconds, mb = "typecheck", 60, 3500
        elif f in raised:
            kind, mb = "single", raised[f]
        if 1.15 * mb <= limit:
            groups.setdefault(kind, []).append((seconds, f, mb))
    choices = []
    for kind, items in groups.items():
        count, cap = {"medium": (6, 60), "light": (40, 90)}.get(kind, (1, float("inf")))
        files, sizes, total = [], [], 0
        for seconds, f, mb in sorted(items, reverse=True):
            if total + seconds <= cap:
                files.append(f)
                sizes.append(mb)
                total += seconds
                if len(files) == count:
                    break
        sizes.sort(reverse=True)
        workers = min(cores, len(files)) if kind == "light" else 1
        while workers > 1 and 1.15 * sum(sizes[:workers]) > limit:
            workers -= 1
        unknown = any(f != TYPE and not any(r.get("s") is not None for r in history.get(f, {}).values())
                      for f in files)
        seconds_limit = max(1800 if unknown else 600, 4 * total)
        choices.append(Chunk(kind, files, workers, total, sum(sizes[:workers]), seconds_limit))
    return max(choices, key=lambda chunk: chunk.seconds, default=None)


def kill(proc):
    """End the whole tree: `git push` has an ssh child that keeps the pipe open and the reader blocked."""
    if os.name == "nt":
        subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"], stdin=subprocess.DEVNULL, capture_output=True)
    proc.kill()


def save(path, history):
    tmp = path.with_suffix("." + uuid.uuid4().hex)
    tmp.write_text(json.dumps(history, indent=2))
    os.replace(tmp, path)


class Remote:
    def __init__(self, name, sha, run):
        self.windows = name == "laptop"
        self.target = "laptop" if self.windows else helper.HOST
        self.ssh = [*helper.SSH[:-1], self.target]
        self.sent = False
        self.proc = None
        self.stop = threading.Event()
        self.packet = dict(code=(HERE / "lib/chunk_runner.py").read_text(encoding="utf8"), sha=sha, run=run,
                           checkout="C:/remote-test/ra2yr-web" if self.windows else "~/" + helper.CHECKOUT,
                           lock=".git/remote-test.lock" if self.windows else ".git/hermes-test.lock",
                           bun="%APPDATA%/npm/node_modules/bun/bin/bun.exe" if self.windows else "~/.local/npm/bin/bun")

    def close(self):
        self.stop.set()
        if self.proc and self.proc.poll() is None:
            kill(self.proc)

    def call(self, args, packet=None, silence=60):
        # Read in another thread: a half-open SSH connection can block even readline forever.
        lines = queue.Queue()
        with subprocess.Popen(args, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                              env={**os.environ, "GIT_LFS_SKIP_PUSH": "1",
                                   "GIT_SSH_COMMAND": " ".join(self.ssh[:-1])}) as proc:
            self.proc = proc

            def read():
                for raw in proc.stdout:
                    lines.put(raw.decode(errors="replace").strip())
                lines.put(None)

            def send():
                try:
                    proc.stdin.write(json.dumps(packet).encode() + b"\n")
                    proc.stdin.flush()
                    while not finished.wait(10):
                        proc.stdin.write(b"\n")
                        proc.stdin.flush()
                except (OSError, ValueError):
                    return  # The reader resolves disconnects by attempt id.

            finished = threading.Event()
            threading.Thread(target=read, daemon=True).start()
            if packet:
                threading.Thread(target=send, daemon=True).start()
            else:
                proc.stdin.close()
            log = []
            final = False
            try:
                while not self.stop.is_set():
                    line = lines.get(timeout=5 if final else silence)
                    if line is None:
                        code = proc.wait(timeout=2)
                        return 0 if final else code, log
                    log.append(line)
                    # Then wait for the end: the guard of the host is free only after its job has left.
                    final = final or line.startswith(("RESULT ", "DEFERRED ", "REFUSED"))
            except (queue.Empty, subprocess.TimeoutExpired):
                if final:
                    return 0, log
                # No verdict. The caller must query before rescheduling.
            finally:
                finished.set()
                if proc.poll() is None:
                    kill(proc)
            return -1, log

    def budget(self):
        cmd = GUARD + " --status" if self.windows else (
            "hermes-worker-guard --check && python3 -c 'import os;print(len(os.sched_getaffinity(0)))'")
        code, lines = self.call([*self.ssh, cmd])
        if code:
            return None
        try:
            if self.windows:
                data = json.loads(lines[-1])
                if data["admit"]:
                    return data["job_commit_budget_bytes"] / 2**20, max(1, min(4, int(data["pool_cpu"])))
            elif match := re.search(r"READY MemAvailable=(\d+) MiB / (\d+) MiB", "\n".join(lines)):
                return min(10240, int(match[1]) - .2 * int(match[2])), max(1, int(lines[-1]) - 1)
        except (ValueError, KeyError, IndexError) as exc:
            print(self.target, "guard answer not understood:", repr(exc), lines[-1:], flush=True)
        return None

    def request(self, mode, attempt, **job):
        python = "python" if self.windows else "python3"
        if self.windows and mode == "run":
            python = GUARD + " -- python"
        code, lines = self.call([*self.ssh, f'{python} -c "{BOOT}"'],
                                dict(self.packet, mode=mode, attempt=attempt, **job))
        for line in lines:
            if line.startswith("RESULT "):
                try:
                    return json.loads(line[7:])
                except json.JSONDecodeError:
                    return None  # EOF can arrive halfway through RESULT.
            if line == "REFUSED":
                raise RuntimeError(f"REFUSED attempt {attempt}")
            if line.startswith("DEFERRED "):
                return dict(state="deferred")
        blocked = re.search(r'BLOCKED|"admit"\s*:\s*false', "\n".join(lines))
        if mode == "run" and "STARTED" not in lines and (code == 75 or blocked):
            return dict(state="deferred")
        return None

    def run(self, chunk, attempt):
        if not self.sent:
            checkout = self.packet["checkout"]
            code, lines = self.call(["git", "push", "-q", "--force", f"{self.target}:{checkout}",
                                     self.packet["sha"] + ":refs/test-chunks/snap"], silence=600)
            if code:
                return dict(state="setup-failed", reason=" ".join(lines))
            self.sent = True
        job = dict(command=["run", TYPE]) if chunk.kind == "typecheck" else dict(files=chunk.files)
        return self.request("run", attempt, workers=chunk.workers, limit=chunk.limit, **job)

    def query(self, attempt):
        return self.request("query", attempt)

    def env(self):
        return (self.request("env", 0) or {}).get("env")


def simulate(hosts, pending, history, heavy):
    budgets = {name: host.budget() for name, host in hosts.items()}
    for name, budget in budgets.items():
        print(name, f"budget {budget[0]:.0f} MB, {budget[1]} workers" if budget else "BUSY, it gets nothing now")
    busy = Counter()
    while pending:
        for name in sorted(hosts, key=lambda h: busy[h]):
            chunk = budgets[name] and pick(pending, name, budgets[name], history, heavy, {})
            if chunk:
                more = f"+{len(chunk.files) - 2} files" if len(chunk.files) > 2 else ""
                print(f"{busy[name]:.1f}s {name} {chunk.kind} x{chunk.workers} {chunk.seconds:.1f}s "
                      f"{chunk.mb:.0f} MB", *chunk.files[:2], more)
                busy[name] += chunk.seconds
                pending.difference_update(chunk.files)
                break
        else:
            print("INCOMPLETE", *sorted(pending))
            return 3
    return 0


def schedule(hosts, files, heavy, history, folder, path, full, wait, clock=time.monotonic, sleep=None, details=None):
    pending = set(files)
    if full:
        pending.add(TYPE)
    start = last = clock()
    lock = threading.Condition()
    stopped = threading.Event()
    pause = sleep or stopped.wait
    ledger, flight, raised, errors, retries = {}, {}, {}, [], []
    lost, busy = Counter(), Counter()
    attempt = 0
    types = None
    used, passed = {}, {}
    failed = False

    def finalize(f, verdict):
        if f in ledger:
            raise ValueError(f"duplicate verdict {f}")
        ledger[f] = verdict

    def progress(number, name, chunk, *details):
        more = f"+{len(chunk.files) - 2} files" if len(chunk.files) > 2 else ""
        print(time.strftime("%H:%M:%S"), f"#{number}", name, chunk.kind, *chunk.files[:2], more,
              *details, flush=True)

    def finish(name, chunk, result, budget, number):
        nonlocal types, failed
        env = result.get("env")
        used[name] = env if used.get(name, env) == env else None
        text = output(result)
        (folder / f"{number}-{name}.log").write_text(text, encoding="utf8")
        # The peak is sampled once a second: a shorter run gave 8 MB (2026-12-26). No number is better.
        peak = result.get("peak_mb") if result["seconds"] >= 3 else None
        busy[name] += result["seconds"]
        if result["state"] == "hung":
            failed = True
            for f in chunk.files:
                if f != TYPE:
                    finalize(f, Verdict(0, 0, 1, "red"))
            counts = f"hung after {result['seconds']:.0f} s on {name}"
            errors.append(" ".join(chunk.files) + " " + counts + "\n" + "\n".join(text.splitlines()[-25:]))
        elif chunk.kind == "typecheck":
            types = sum("error TS" in line for line in text.splitlines())
            failed |= bool(result["code"] and not types)  # tsc did not run; known errors are the baseline
            counts = f"{types} errors, exit {result['code']}"
        else:
            verdicts = judge(chunk.files, result)
            parts = sections(text)
            timings = {norm(f): ms for f, ms in result["timings"].get("files", {}).items()}
            alone = len(chunk.files) == 1
            for f, v in verdicts.items():
                old = estimate(f, name, history, heavy)[2]
                record = history.setdefault(f, {}).setdefault(name, {})
                if f in timings:
                    record["s"] = timings[f] / 1000
                elif alone and v.kind != "memory":
                    record["s"] = result["seconds"]
                if peak and alone:
                    record.update(mb=peak, single=True)
                elif peak and not record.get("single"):
                    # ceiling: a share, not a bound. Two unequal files get the same number; the guard's limit
                    # catches a batch that is too big, and its files run again alone.
                    record["mb"] = min(record.get("mb") or peak, peak / chunk.workers)
                if v.kind == "memory" and f not in raised:
                    raised[f] = min(8000, max(3500, old * 1.5, budget * 1.2 if alone else 0))
                    retries.append((f, name, "memory"))
                    pending.add(f)
                    continue
                finalize(f, v)
                if v.kind == "ok" and env:
                    passed[f] = time.time(), name, env
                if v.fail:
                    lines = parts.get(f, text).splitlines()
                    marks = [i for i, line in enumerate(lines) if "(fail)" in line]
                    for i in marks or [len(lines) - 1]:
                        errors.append(f + "\n" + "\n".join(lines[max(0, i-25):i+1]))
            counts = totals(verdicts)
        with (folder / "chunks.txt").open("a", encoding="utf8") as stream:
            print(number, name, chunk.kind, *chunk.files, file=stream)
        progress(number, name, chunk, f"x{chunk.workers}",
                 f"{result['seconds']:.1f}s est {chunk.seconds:.1f}s, peak {f'{peak:.0f}' if peak else '?'} MB est {chunk.mb:.0f},",
                 counts)
        if result["state"] == "done":
            save(path, history)

    def worker(name, host):
        nonlocal attempt, last
        setups = 0
        while not stopped.is_set():
            with lock:
                lock.wait_for(lambda: stopped.is_set() or pending or not flight)
                if not pending or stopped.is_set():
                    return
            budget = host.budget()
            with lock:
                if stopped.is_set():
                    return
                chunk = budget and pick(pending, name, budget, history, heavy, raised)
                if chunk:
                    attempt += 1
                    number = attempt
                    pending.difference_update(chunk.files)
                    flight[name] = chunk.files
                    progress(number, name, chunk)
            if not chunk:
                if pending:
                    pause(20)
                continue
            result = host.run(chunk, number)
            while not result or result["state"] == "running":
                pause(10)
                if stopped.is_set():
                    return
                result = host.query(number)
            status = result["state"]
            with lock:
                if stopped.is_set():
                    return
                if status in ("done", "hung"):
                    finish(name, chunk, result, budget[0], number)
                    last = clock()
                elif status == "lost":
                    for f in chunk.files:
                        lost[f] += 1
                        if lost[f] <= 2:
                            pending.add(f)
                            retries.append((f, name, "lost"))
                        else:
                            errors.append(f"{f} lost three attempts")
                            if f != TYPE:
                                finalize(f, Verdict(0, 0, 1, "red"))
                    print(time.strftime("%H:%M:%S"), name, "lost", *chunk.files, flush=True)
                elif status in ("setup-failed", "deferred", "cancelled", "never-started"):
                    pending.update(chunk.files)
                else:
                    raise ValueError(status)
                del flight[name]
                lock.notify_all()
                setups = setups + 1 if status in ("setup-failed", "cancelled", "never-started") else 0
                if setups:
                    print(name, status, result.get("reason", ""), flush=True)
                    if setups == (2 if status == "setup-failed" else 5):
                        print("RETIRED", name, flush=True)
                        return
            if setups or status == "deferred":
                pause(20)

    def guarded(name, host):
        try:
            worker(name, host)
        except Exception as exc:
            with lock:
                errors.append(f"{name}: {exc!r}")
                stopped.set()
                lock.notify_all()

    threads = [threading.Thread(target=guarded, args=item, daemon=True) for item in hosts.items()]
    try:
        for thread in threads:
            thread.start()
        with lock:
            while (pending or flight) and not stopped.is_set():
                if clock() - last >= wait or not any(t.is_alive() for t in threads):
                    break
                lock.wait(.1)
    except KeyboardInterrupt:
        print("Interrupted")
    finally:
        with lock:
            stopped.set()
            lock.notify_all()
        for host in hosts.values():
            if hasattr(host, "close"):
                host.close()
        for thread in threads:
            thread.join(1)
        save(path, history)
    for error in errors:
        print(error)
    print("RETRIES")
    for retry in retries:
        print(*retry)
    for f, v in ledger.items():
        if v.skip:
            print(f, v.skip, "skip")
    print(totals(ledger), f"| {len(ledger)} of {len(files)} files, each once")
    print("typecheck errors:", types if types is not None else "not run")
    print(f"wall {clock()-start:.1f}s", *(f"{h} busy {busy[h]:.1f}s" for h in hosts), "logs", folder)
    if details is not None:
        details.update(ledger=ledger, types=types, hosts=used, passed=passed)
    if pending or flight or set(ledger) != set(files):
        print("INCOMPLETE pending", sorted(pending), "unknown", flight)
        return 3
    return int((full and types is None) or failed or bool(errors) or any(v.fail for v in ledger.values()))


def totals(ledger):
    return " ".join(f"{sum(v[i] for v in ledger.values())} {key}" for i, key in enumerate(("pass", "skip", "fail")))


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--dry-run", action="store_true")
    parser.add_argument("--host", action="extend", nargs="+", choices=["laptop", "hermes"])
    parser.add_argument("--wait", type=float, default=60)
    parser.add_argument("--seed-timings", nargs=2, metavar=("FILE", "HOST"))
    modes = parser.add_mutually_exclusive_group()
    modes.add_argument("--quick", nargs="?", const=2, type=float, metavar="SECONDS")
    modes.add_argument("--affected", action="store_true")
    modes.add_argument("--train", nargs="+", metavar="BRANCH")
    modes.add_argument("--release", action="store_true")
    modes.add_argument("--report", action="store_true")
    parser.add_argument("files", nargs="*")
    args = parser.parse_args()
    signal = args.quick is not None or args.affected
    if (signal or args.train or args.release or args.report) and (args.files or args.seed_timings):
        parser.error("mode excludes FILES and --seed-timings")
    path = Path(git("rev-parse", "--git-common-dir")).resolve() / "test-chunks-history.json"
    root = path.parent / "test-registry"
    if args.report:
        if args.dry_run:
            select.report(select.load(root, readonly=True)["runs"])
        else:
            with select.locked(root):
                select.report(select.load(root)["runs"])
        return 0
    history = json.loads(path.read_bytes()) if path.exists() else {}
    if args.seed_timings:
        seed, host = args.seed_timings
        for f, ms in json.loads(Path(seed).read_bytes())["files"].items():
            history.setdefault(norm(f), {}).setdefault(host, {})["s"] = ms / 1000
        save(path, history)
        return 0
    if args.wait <= 0:
        parser.error("--wait must be positive")
    sys.stdout.reconfigure(encoding="utf-8")  # an excerpt of a failure holds characters that cp1252 lacks
    os.chdir(git("rev-parse", "--show-toplevel"))
    changes = {}
    sha = helper.snapshot()
    if (args.train or args.release) and select.suite_key(select.tree(sha)) != select.suite_key(select.tree("HEAD")):
        print("Train refused: dirty tree" if args.train else "Release refused: dirty tree")
        return 2
    if args.train:
        try:
            sha, changes = select.train(git, args.train)
        except (ValueError, subprocess.CalledProcessError) as exc:
            print("Train refused:", exc)
            return 2
    files = {f.removeprefix("redalert2/") for f in git("ls-tree", "-rz", "--name-only", sha, "--",
                                                       "redalert2").split("\0") if TEST.search(f)}
    if args.files:
        print("PARTIAL - no landing verdict")
        wanted = {norm(f).removeprefix("redalert2/") for f in args.files}
        if wanted - files:
            parser.error(f"unknown files {wanted - files}")
        files = wanted
    if not files:
        parser.error("no tests in snapshot")
    grep = subprocess.run(["git", "grep", "-lzE", HEAVY, sha, "--", "redalert2"], capture_output=True)
    if grep.returncode > 1:
        grep.check_returncode()
    heavy = {f.removeprefix(sha + ":redalert2/") for f in grep.stdout.decode().split("\0")}
    run = uuid.uuid4().hex
    hosts = {name: Remote(name, sha, run) for name in args.host or ["laptop", "hermes"]}
    prepared = select.prepare(root, sha, files, hosts, args)
    if isinstance(prepared, int):
        return prepared
    key, prints, selected, new, claim = prepared
    try:
        seconds = {f: max(estimate(f, h, history, heavy)[1] for h in hosts) for f in files}  # a record of one host can be old
        if signal:
            files = select.signal(files, selected, new, prints, seconds, args.quick)
        if args.dry_run:
            return simulate(hosts, files if args.files else files | {TYPE}, history, heavy)
        folder = Path(tempfile.gettempdir()) / ("test-chunks-" + Path.cwd().name) / run
        folder.mkdir(parents=True)
        mode = next((m for m in ("train", "release", "affected", "files") if getattr(args, m)),
                    "quick" if signal else "full")
        (folder / "snapshot.txt").write_text(
            f"sha {sha}\nkey {key}\nmode {mode}\nbranches {' '.join(changes)}\n", encoding="utf8")
        details = {}
        start = time.monotonic()
        code = schedule(hosts, files, heavy, history, folder, path, not args.files, args.wait * 60, details=details)
        record = None
        if not (signal or args.files):
            record = dict(at=time.time(), sha=sha, key=key, code=code, totals=totals(details["ledger"]),
                          release=args.release, folder=str(folder), wall=time.monotonic()-start)
        try:
            select.record(root, key, prints, selected, seconds, changes, details, record)
        except Exception as exc:
            print("Registry update failed:", repr(exc))
        return code
    finally:
        if claim:
            try:
                claim.close()
            except OSError as exc:
                print("Registry release failed:", repr(exc))
        if signal:
            print("SIGNAL ONLY - no landing verdict")


if __name__ == "__main__":
    sys.exit(main())
