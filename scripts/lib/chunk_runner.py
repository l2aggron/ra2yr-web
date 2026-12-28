"""Sent over stdin so the checkout can still be on the previous snapshot."""
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import signal
import subprocess
import sys
import threading
import time
import zlib
from contextlib import contextmanager

WIN = os.name == "nt"
if WIN:
    import _winapi
    try:
        import ctypes as ct
    except ImportError as exc:
        print(f"Job memory unavailable: {exc}", file=sys.stderr)
        ct = None
else:
    import fcntl


# The wrapper of bun on hermes writes these before bun starts.
REFUSAL = re.compile("hermes guard: (BLOCKED|.*refusing new work)")
LIMIT = 2_000_000
# What `judge` and `sections` of the launcher read from the output.
MARK = re.compile(rb"[^\r\n]+[._](?:test|spec)\.[cm]?[jt]sx?:\r?\n|\((?:fail|pass|skip)\)|\xe2\x9c\x97 |Ran \d+ tests? |"
                  rb".{0,200}(?:# Unhandled error|out of memory|error TS)", re.I)


def lean_output(path, limit=LIMIT):
    """One failed match of two houses printed 600 MB, and the launcher never got its RESULT line."""
    if path.stat().st_size <= limit:
        return path.read_bytes()
    kept, plain = [], 0
    with path.open("rb") as stream:
        for line in stream:
            if MARK.match(line):
                plain = 0
            elif (plain := plain + 1) > 200:
                if plain == 201:
                    kept.append(b"... cut by chunk_runner: the report is too large\n")
                continue
            kept.append(line if len(line) <= 2000 else line[:2000] + b" ... cut\n")
    return b"".join(kept)


def lean_junit(xml, limit=LIMIT):
    """The launcher reads the counts and the test names, not the messages."""
    if len(xml) <= limit:
        return xml
    return re.sub(r'<(failure|error)\b(?:"[^"]*"|[^">])*+>(?:(?<=/>)|[^<]*+(?:<(?!/\1>)[^<]*+)*+</\1>)', r"<\1/>", xml)


def alive(pid):
    if WIN:
        try:
            handle = _winapi.OpenProcess(0x100000, False, pid)
        except OSError as exc:
            return exc.winerror == 5
        try:
            return _winapi.WaitForSingleObject(handle, 0) == 258
        finally:
            _winapi.CloseHandle(handle)
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


@contextmanager
def checkout_lock(path, owner):
    if not WIN:
        with path.open("a") as stream:
            try:
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                yield False
                return
            yield True
        return
    if path.exists():
        pid = owner.read_text().strip() if owner.exists() else ""
        if time.time() - path.stat().st_mtime > 7200 or (pid.isdecimal() and not alive(int(pid))):
            path.rmdir()
            owner.unlink(missing_ok=True)
    try:
        path.mkdir()
    except FileExistsError:
        yield False
        return
    try:
        owner.write_text(str(os.getpid()))
        yield True
    finally:
        owner.unlink(missing_ok=True)
        path.rmdir()


if WIN and ct:
    kernel = ct.WinDLL("kernel32", use_last_error=True)
    kernel.CreateJobObjectW.restype = ct.c_void_p


class Job:
    def __init__(self):
        # JOBOBJECT_EXTENDED_LIMIT_INFORMATION on Win64. LimitFlags is at byte 16.
        self.info = (ct.c_ulonglong * 18)()
        self.info[2] = 0x2000
        self.handle = ct.c_void_p(kernel.CreateJobObjectW(None, None))
        if not self.handle or not kernel.SetInformationJobObject(self.handle, 9, self.info, ct.sizeof(self.info)):
            raise ct.WinError(ct.get_last_error())

    def peak(self):
        if kernel.QueryInformationJobObject(self.handle, 9, self.info, ct.sizeof(self.info), None):
            return self.info[-1] / 2**20


def rss(group):
    total = 0
    for stat in Path("/proc").glob("[0-9]*/stat"):
        try:
            fields = stat.read_text(errors="replace").rsplit(")", 1)[1].split()
            if int(fields[2]) == group:
                total += int(fields[21])
        except OSError:
            continue  # A process can exit during enumeration.
    return total * os.sysconf("SC_PAGE_SIZE") / 2**20


def environment(root, bun):
    try:
        version = subprocess.check_output(bun + ["--version"], stdin=subprocess.DEVNULL,
                                          stderr=subprocess.PIPE, timeout=10).strip()
        if not version:
            return None
        digest = hashlib.sha256(sys.platform.encode() + b"\0" + version)
        for name in ("gameres-export", "kflow/sources/gamemd-decompile/cache"):
            for path in sorted((root / name).rglob("*")):
                if path.is_file():
                    digest.update(f"\0{path.relative_to(root).as_posix()}\0{path.stat().st_size}".encode())
        return digest.hexdigest()
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        print("Environment unavailable:", repr(exc), file=sys.stderr)
        return None


def main(packet, stdin, stdout):
    root = Path(packet["checkout"]).expanduser().resolve()
    def command():
        bun = packet["bun"]
        return [os.path.expandvars(os.path.expanduser(bun))] if isinstance(bun, str) else bun

    if packet["mode"] == "env":
        print("RESULT", json.dumps(dict(state="done", env=environment(root, command()))), file=stdout, flush=True)
        return 0
    base = root / ".git/test-chunks"
    folder = base / packet["run"]
    folder.mkdir(parents=True, exist_ok=True)
    state = folder / f"{packet['attempt']}.json"
    query = packet["mode"] == "query"
    data = dict(state="cancelled" if query else "accepted", pid=os.getpid())

    speak = threading.Lock()  # a BEAT must not land inside another line

    def emit(line):
        try:
            with speak:
                print(line, file=stdout, flush=True)
        except OSError:
            return  # A disconnected client will query the durable result.

    try:
        with state.open("x") as stream:
            json.dump(data, stream)
    except FileExistsError:
        if not query:
            emit("REFUSED")
            return 1
        data = json.loads(state.read_text())
        if data["state"] in ("accepted", "started"):
            if alive(data["pid"]):
                data["state"] = "running"
            else:
                if data.get("group") and not WIN:
                    try:  # The kernel killed the runner alone; on Windows the job objects end the tree.
                        os.killpg(data["group"], signal.SIGKILL)
                    except ProcessLookupError:
                        pass  # The test ended with its runner.
                data["state"] = "lost" if data["state"] == "started" else "never-started"
    if query:
        emit("RESULT " + json.dumps(data))
        return 0

    def save(status, **values):
        text = json.dumps(dict(state=status, pid=os.getpid(), **values))
        tmp = state.with_suffix(".tmp")
        tmp.write_text(text)
        os.replace(tmp, state)
        return text

    last = time.monotonic()
    stopped = threading.Event()

    def listen():
        nonlocal last
        # Avoid leaving a daemon holding Python's buffered stdin lock on exit.
        while getattr(stdin, "raw", stdin).read(1):
            last = time.monotonic()
        last = 0

    def beats():
        while not stopped.wait(packet.get("interval", 10)):
            emit("BEAT")

    for target in (listen, beats):
        threading.Thread(target=target, daemon=True).start()
    bun = command()
    if not WIN and isinstance(packet["bun"], str):  # a test starts `bun` by name
        os.environ["PATH"] = os.path.dirname(bun[0]) + os.pathsep + os.environ["PATH"]
    log = state.with_suffix(".log")
    peak = 0

    def child(args, cwd, measure=False):
        nonlocal peak
        job = Job() if WIN and ct and measure else None
        with log.open("wb") as out, subprocess.Popen(
                args, cwd=cwd, stdin=subprocess.DEVNULL, stdout=out, stderr=subprocess.STDOUT,
                start_new_session=not WIN) as proc:
            try:
                if measure:
                    save("started", group=proc.pid)
                if job and not kernel.AssignProcessToJobObject(job.handle, ct.c_void_p(proc._handle)):
                    proc.kill()
                    raise ct.WinError(ct.get_last_error())
                sample = 0
                while proc.poll() is None:
                    now = time.monotonic()
                    lost = not last or now - last > packet.get("timeout", 45)
                    if lost or (measure and "limit" in packet and now - start > packet["limit"]):
                        if WIN:
                            subprocess.run(["taskkill", "/PID", str(proc.pid), "/T", "/F"],
                                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL)
                            proc.kill()
                        else:
                            os.killpg(proc.pid, signal.SIGKILL)
                        if lost:
                            raise TimeoutError
                        return None  # Leave the Popen and log contexts before reading the output.
                    if measure and not WIN and now >= sample:
                        peak = max(peak, rss(proc.pid))
                        sample = now + 1
                    time.sleep(.05)
                if job:
                    peak = job.peak()
                return proc.returncode
            finally:
                if job:
                    kernel.CloseHandle(job.handle)

    def defer(reason):
        save("deferred")
        emit("DEFERRED " + reason)
        return 75

    try:
        with checkout_lock(root / packet["lock"], base / "lock-owner") as held:
            if not held:
                return defer("checkout locked")
            for old in base.iterdir():
                if (old != folder and old.is_dir() and not old.is_symlink() and not old.is_junction()
                        and time.time() - old.stat().st_mtime > 259200):
                    shutil.rmtree(old)
            cwd = root / "redalert2"
            for args, where in [(["git", "checkout", "-q", "-f", "--detach", packet["sha"]], root),
                                (["git", "clean", "-fdq"], root), (bun + ["install", "--frozen-lockfile"], cwd)]:
                try:
                    if not child(args, where):
                        continue
                    reason = log.read_bytes()[-1000:].decode(errors="replace")
                except TimeoutError:
                    raise
                except OSError as exc:
                    reason = str(exc)
                if REFUSAL.search(reason):
                    return defer("hermes guard")
                emit("RESULT " + save("setup-failed", reason=reason))
                return 1
            xml, timings = state.with_suffix(".xml"), state.with_suffix(".timings.json")
            args = packet.get("command") or [
                "test", "--timeout", "400000", f"--parallel={packet['workers']}", f"--timings={timings}",
                "--update-timings", "--reporter=junit", f"--reporter-outfile={xml}",
                *("./" + f for f in packet["files"])]
            if not WIN:
                cores = sorted(os.sched_getaffinity(0))
                os.sched_setaffinity(0, cores[:-1] or cores)
                os.nice(19)
            save("started")
            emit("STARTED")
            start = time.monotonic()
            code = child(bun + args, cwd, True)
            seconds = time.monotonic() - start
            output = lean_output(log)
            if code is None:
                emit("RESULT " + save("hung", seconds=seconds,
                                      output=base64.b64encode(zlib.compress(output)).decode()))
                return 1
            if code == 75 and REFUSAL.search(output.decode(errors="replace")):
                return defer("hermes guard")
            result = save("done", code=code, seconds=seconds, peak_mb=peak or None, env=environment(root, bun),
                          junit=lean_junit(xml.read_text(encoding="utf8")) if xml.exists() else "",
                          timings=json.loads(timings.read_bytes()) if timings.exists() else {},
                          output=base64.b64encode(zlib.compress(output)).decode())
        emit("RESULT " + result)
        return 0
    except TimeoutError:
        save("lost")
        return 1
    finally:
        stopped.set()


if "p" in globals():
    sys.exit(main(p, sys.stdin.buffer, sys.stdout))
