"""Run one e2e command against a private dev server, sharing no port and no state
with any other run.

usage: python e2e-run.py <slug> [--tree <worktree>] [--port <n>] -- <command> <args...>

  <slug>     isolation unit: everything private lives in <state root>/tmp/<slug>/ (state root: env E2E_WT_ROOT, else ra2yr-web-wt/)
  --tree     the worktree whose redalert2/ is served (default: git toplevel of the cwd)
  --port     force a port (default: the slug's remembered port, else a free one from a
             slug-hashed base, scanning upward)

What it does:
  1. picks a free port and remembers it in tmp/<slug>/port. A stable port matters: the
     OPFS seed of gameres-export (721 MB, ~1 min) is bound to the ORIGIN, so a new port
     every run would pay the seed every run (see redalert2/e2e/lib/config.mjs, `profile`).
  2. starts `bun --bun vite --port P --strictPort` in <tree>/redalert2 through lowprio.py,
     with RA2_HTTP=1 and RA2_GAMERES_DIR=<main tree>/gameres-export.
  3. waits until the server is provably this run's: the listening PID belongs to this
     run's job, /gameres/manifest.json is application/json (a missing mount falls through
     to index.html as 200 text/html), and /@fs/<tree>/redalert2/index.html answers 200
     (vite's fs.allow is the served root's parent, so another worktree's server says 403).
  4. runs <command> through lowprio.py in <tree>/redalert2 (E2E_VIDEO=1 unless the
     environment sets it) with E2E_PORT, E2E_HOST,
     E2E_OUT_DIR, E2E_PROFILES_DIR, E2E_GAMERES_DIR set to the private values, and
     E2E_BLOBS_DIR (unless set) to the main tree's shared OPFS blob store.
  4a. before 2., copies the gitignored CSF string tables (general.csf, generalmd.csf)
     from the main tree into <tree>/redalert2/public when they are missing; exits 1 when
     the main tree has none either (run scripts/prepare-gameres.ts there).
  5. kills its own process tree and nothing else: every child is created suspended,
     put into a job object owned by this script, then resumed, so vite, the command,
     Chromium and every grandchild are in the job. TerminateJobObject ends exactly those;
     KILL_ON_JOB_CLOSE ends them too if this script itself is killed.
Exits with the command's exit code (3 when the server never came up).
"""
import argparse
import ctypes
import ctypes.wintypes as wt
import os
import re
import socket
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e_state import wt_root  # noqa: E402

WT_ROOT = wt_root()
MAIN_TREE = os.environ.get("E2E_MAIN_TREE", "D:/my/repos/ra2yr-web")  # another host keeps it elsewhere
GAMERES = MAIN_TREE + "/gameres-export"
# The OPFS blob store every lane's profiles hard-link to (redalert2/e2e/lib/profileStore.mjs):
# one per volume, so every lane shares the main tree's.
BLOBS = MAIN_TREE + "/redalert2/e2e/.opfs-blobs"
LOWPRIO = os.path.expanduser("~/.claude/hooks/lowprio.py")
PORT_BASE, PORT_SPAN = 4200, 600  # clear of the operator's 4000 and the workers' 40xx-41xx
SERVE_TIMEOUT_S = 180

CREATE_SUSPENDED = 0x4
k32 = ctypes.WinDLL("kernel32", use_last_error=True)
ntdll = ctypes.WinDLL("ntdll")
k32.CreateJobObjectW.restype = wt.HANDLE
k32.CreateJobObjectW.argtypes = [ctypes.c_void_p, wt.LPCWSTR]
k32.SetInformationJobObject.argtypes = [wt.HANDLE, ctypes.c_int, ctypes.c_void_p, wt.DWORD]
k32.QueryInformationJobObject.argtypes = [wt.HANDLE, ctypes.c_int, ctypes.c_void_p, wt.DWORD, ctypes.c_void_p]
k32.AssignProcessToJobObject.argtypes = [wt.HANDLE, wt.HANDLE]
k32.TerminateJobObject.argtypes = [wt.HANDLE, wt.UINT]
ntdll.NtResumeProcess.argtypes = [wt.HANDLE]


class _Basic(ctypes.Structure):
    _fields_ = [("PerProcessUserTimeLimit", ctypes.c_int64), ("PerJobUserTimeLimit", ctypes.c_int64),
                ("LimitFlags", wt.DWORD), ("MinimumWorkingSetSize", ctypes.c_size_t),
                ("MaximumWorkingSetSize", ctypes.c_size_t), ("ActiveProcessLimit", wt.DWORD),
                ("Affinity", ctypes.c_size_t), ("PriorityClass", wt.DWORD), ("SchedulingClass", wt.DWORD)]


class _Extended(ctypes.Structure):
    _fields_ = [("Basic", _Basic), ("IoInfo", ctypes.c_uint64 * 6),
                ("ProcessMemoryLimit", ctypes.c_size_t), ("JobMemoryLimit", ctypes.c_size_t),
                ("PeakProcessMemoryUsed", ctypes.c_size_t), ("PeakJobMemoryUsed", ctypes.c_size_t)]


class Job:
    """A job object holding every process this run starts."""

    def __init__(self):
        self.handle = k32.CreateJobObjectW(None, None)
        if not self.handle:
            raise OSError(ctypes.get_last_error(), "CreateJobObject failed")
        info = _Extended()
        info.Basic.LimitFlags = 0x2000  # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
        if not k32.SetInformationJobObject(self.handle, 9, ctypes.byref(info), ctypes.sizeof(info)):
            raise OSError(ctypes.get_last_error(), "SetInformationJobObject failed")

    def spawn(self, argv, **kw):
        """Start argv suspended, put it into the job, resume it: no child can escape
        in the moment between creation and assignment."""
        proc = subprocess.Popen(argv, creationflags=CREATE_SUSPENDED, **kw)
        if not k32.AssignProcessToJobObject(self.handle, int(proc._handle)):
            err = ctypes.get_last_error()
            proc.kill()
            raise OSError(err, "AssignProcessToJobObject failed")
        status = ntdll.NtResumeProcess(int(proc._handle))
        if status != 0:
            proc.kill()
            raise OSError(status, "NtResumeProcess failed")
        return proc

    def pids(self):
        n = 4096
        buf = (ctypes.c_size_t * (n + 1))()  # two DWORD counters fill the first slot
        if not k32.QueryInformationJobObject(self.handle, 3, buf, ctypes.sizeof(buf), None):
            raise OSError(ctypes.get_last_error(), "QueryInformationJobObject(pid list) failed")
        listed = ctypes.cast(buf, ctypes.POINTER(wt.DWORD))[1]
        return {buf[1 + i] for i in range(listed)}

    def terminate(self, wait_s=30):
        k32.TerminateJobObject(self.handle, 1)
        deadline = time.time() + wait_s
        while time.time() < deadline:
            if not self.pids():
                return True
            time.sleep(0.25)
        return False


def log(msg):
    print(f"[e2e-run] {msg}", flush=True)


def port_free(port):
    """Free = nobody answers on 127.0.0.1 and an exclusive bind on 0.0.0.0 works."""
    with socket.socket() as probe:
        probe.settimeout(0.3)
        if probe.connect_ex(("127.0.0.1", port)) == 0:
            return False
    with socket.socket() as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        try:
            s.bind(("0.0.0.0", port))
        except OSError:
            return False
    return True


def candidate_ports(slug, run_dir, forced):
    if forced:
        yield forced
        return
    remembered = os.path.join(run_dir, "port")
    if os.path.exists(remembered):
        yield int(open(remembered).read().strip())
    start = zlib.crc32(slug.encode()) % PORT_SPAN
    for i in range(PORT_SPAN):
        yield PORT_BASE + (start + i) % PORT_SPAN


def listening_pid(port):
    out = subprocess.run(["netstat", "-ano", "-p", "TCP"], capture_output=True, text=True).stdout
    for line in out.splitlines():
        parts = line.split()
        if len(parts) == 5 and parts[3] == "LISTENING" and parts[1].endswith(f":{port}"):
            return int(parts[4])
    return None


def fetch(url):
    """(status, content type); a refused connection is (None, None)."""
    try:
        with urllib.request.urlopen(url, timeout=5) as r:
            return r.status, r.headers.get("Content-Type", "")
    except urllib.error.HTTPError as e:
        return e.code, e.headers.get("Content-Type", "")
    except (urllib.error.URLError, ConnectionError, socket.timeout):
        return None, None  # not listening yet; the caller polls until its deadline


def wait_served(job, vite, port, tree, err_path):
    """True once the server on `port` is provably this run's; False if vite died."""
    base = f"http://127.0.0.1:{port}"
    tree_fs = tree.replace("\\", "/") + "/redalert2/index.html"
    url = base + "/"
    deadline = time.time() + SERVE_TIMEOUT_S
    while time.time() < deadline:
        if vite.poll() is not None:
            log(f"vite exited with {vite.returncode}: {open(err_path, errors='replace').read()[-400:].strip()}")
            return False
        url = base + "/"
        status, _ = fetch(url)
        if status == 200:
            owner = listening_pid(port)
            if owner not in job.pids():
                raise RuntimeError(f"port {port} answers but its listener (pid {owner}) is not this run's")
            url = base + "/gameres/manifest.json"
            m_status, m_type = fetch(url)
            if m_status is None:
                time.sleep(0.5)
                continue  # a slow first answer on a paging machine is no verdict; the deadline decides
            if not (m_status == 200 and m_type.startswith("application/json")):
                raise RuntimeError(f"/gameres/ mount is not live ({m_status} {m_type}); check {GAMERES}")
            url = f"{base}/@fs/{tree_fs}"
            fs_status, _ = fetch(url)
            if fs_status is None:
                time.sleep(0.5)
                continue
            if fs_status != 200:
                raise RuntimeError(f"server on {port} does not serve {tree} (/@fs/ answered {fs_status})")
            log(f"served: pid {owner} in this run's job, gameres {m_type}, /@fs/<tree> 200")
            return True
        time.sleep(0.5)
    raise RuntimeError(f"vite at {url} did not answer within {SERVE_TIMEOUT_S} s")


def leftovers(run_dir):
    """Processes whose command line still names this run's directory."""
    needle = os.path.normpath(run_dir).lower()
    # Force UTF-8 out of PowerShell: other processes' command lines carry any byte, and
    # the console code page default turned one of them into a UnicodeDecodeError.
    ps = ("[Console]::OutputEncoding=[Text.Encoding]::UTF8;"
          "Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId)`t$($_.CommandLine)\" }")
    out = subprocess.run(["powershell", "-NoProfile", "-Command", ps], capture_output=True,
                         encoding="utf-8", errors="replace", timeout=60).stdout
    hits = []
    for line in out.splitlines():
        pid, _, cmd = line.partition("\t")
        if pid.strip() != str(os.getpid()) and needle in os.path.normpath(cmd.replace("/", "\\")).lower():
            hits.append(line.strip())
    return hits


def child_env(base, port, out_dir, profiles_dir, slug, tree):
    """The environment the command runs in. E2E_VIDEO defaults to 1 (every agent run
    records, so the last green run is the recording); a value already set, `0` included,
    passes unchanged. E2E_BLOBS_DIR defaults to the main tree's blob store the same way."""
    env = dict(base, E2E_PORT=str(port), E2E_HOST="127.0.0.1", E2E_OUT_DIR=out_dir,
               E2E_PROFILES_DIR=profiles_dir, E2E_GAMERES_DIR=GAMERES, RA2_GAMERES_DIR=GAMERES,
               E2E_RUN_SLUG=slug, E2E_RUN_TREE=tree)
    env.setdefault("E2E_VIDEO", "1")
    env.setdefault("E2E_BLOBS_DIR", BLOBS)
    return env


# The string tables are gitignored outputs of scripts/prepare-gameres.ts and exist only
# in the main tree. A worktree served without them loads an empty CSF, and every
# CSF-keyed label (GUI:*, TXT_*) renders as its bare key (found 2026-12-14, 5.5cw).
CSF_FILES = ("general.csf", "generalmd.csf")


def provide_csf(app):
    for name in CSF_FILES:
        dst = os.path.join(app, "public", name)
        src = os.path.join(MAIN_TREE, "redalert2", "public", name)
        if os.path.isfile(dst):
            continue
        if not os.path.isfile(src):
            sys.exit(f"e2e-run: {src} is missing; run scripts/prepare-gameres.ts in the main tree")
        # Copy then rename: an interrupted copy must not leave a partial file that the
        # exists-check above would keep skipping.
        shutil.copyfile(src, dst + ".tmp")
        os.replace(dst + ".tmp", dst)
        log(f"copied {name} from the main tree into {app}/public")


def main():
    ap = argparse.ArgumentParser(usage=__doc__.split("\n\n")[1])
    ap.add_argument("slug")
    ap.add_argument("--tree")
    ap.add_argument("--port", type=int)
    # Split at `--` by hand: argparse.REMAINDER after a positional swallows --tree/--port.
    argv = sys.argv[1:]
    cut = argv.index("--") if "--" in argv else len(argv)
    a = ap.parse_args(argv[:cut])
    command = argv[cut + 1:]
    if not command:
        ap.error("no command after --")
    if not re.fullmatch(r"[A-Za-z0-9._-]+", a.slug):
        ap.error("slug must be [A-Za-z0-9._-]+")
    tree = os.path.abspath(a.tree or subprocess.run(
        ["git", "rev-parse", "--show-toplevel"], capture_output=True, text=True, check=True).stdout.strip())
    app = os.path.join(tree, "redalert2")
    if not os.path.isfile(os.path.join(app, "vite.config.ts")):
        ap.error(f"{app} has no vite.config.ts")
    if not os.path.isfile(os.path.join(GAMERES, "manifest.json")):
        ap.error(f"{GAMERES}/manifest.json is missing")
    provide_csf(app)

    run_dir = os.path.join(WT_ROOT, "tmp", a.slug)
    out_dir, profiles_dir = os.path.join(run_dir, "out"), os.path.join(run_dir, "profiles")
    for d in (out_dir, profiles_dir):
        os.makedirs(d, exist_ok=True)
    vite_out, vite_err = os.path.join(run_dir, "vite.out"), os.path.join(run_dir, "vite.err")

    job = Job()
    code = 3
    try:
        port = None
        tried = 0
        for candidate in candidate_ports(a.slug, run_dir, a.port):
            if not port_free(candidate):
                continue
            tried += 1
            env = dict(os.environ, RA2_HTTP="1", RA2_GAMERES_DIR=GAMERES)
            with open(vite_out, "w") as so, open(vite_err, "w") as se:
                vite = job.spawn([sys.executable, LOWPRIO, "--", "bun", "--bun", "vite",
                                  "--port", str(candidate), "--strictPort"],
                                 cwd=app, env=env, stdout=so, stderr=se, stdin=subprocess.DEVNULL)
            log(f"vite pid {vite.pid} on {candidate} for {app}")
            if wait_served(job, vite, candidate, tree, vite_err):
                port = candidate
                break
            if tried >= 5:  # lost the race for a port five times: something else is wrong
                break
        if port is None:
            log("no dev server came up")
            return 3
        with open(os.path.join(run_dir, "port"), "w") as f:
            f.write(str(port))

        env = child_env(os.environ, port, out_dir, profiles_dir, a.slug, tree)
        log(f"E2E_VIDEO={env['E2E_VIDEO']}" + (" (default)" if "E2E_VIDEO" not in os.environ else " (from the environment)"))
        log(f"slug={a.slug} port={port} out={out_dir} profiles={profiles_dir}")
        log("run: " + " ".join(command))
        cmd = job.spawn([sys.executable, LOWPRIO, "--"] + command, cwd=app, env=env)
        while True:
            try:
                code = cmd.wait()
                break
            except KeyboardInterrupt:
                log("interrupted; cleaning up")
                code = 130
                break
        log(f"command exited {code}")
        return code
    finally:
        clean = job.terminate()
        left = leftovers(run_dir)
        log("cleanup: job empty" if clean else "cleanup: job still has processes after 30 s")
        log("leftovers naming the run dir: " + ("none" if not left else "; ".join(left)))


if __name__ == "__main__":
    sys.exit(main())
