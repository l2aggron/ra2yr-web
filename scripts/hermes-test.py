#!/usr/bin/env python3
"""Run this worktree's unit suite (or one command) on the Linux helper `hermes-dev`.

Usage, from any worktree of this repo:
    python scripts/hermes-test.py                      # bun test
    python scripts/hermes-test.py -- bun run typecheck:entry   # one command, cwd redalert2/

The Windows helper has its own launcher (~/.claude/hooks/remote-test.py); its host side needs
Git Bash and taskkill, so it cannot drive a Linux host. What this one does:
1. Snapshots the working tree as it is on disk (untracked files included, ignored ones not)
   through a throwaway index. The local index, stash and branches are untouched.
2. Pushes the snapshot to one checkout on the host. A flock lets one run in at a time.
3. Installs dependencies when bun.lock changed, then runs at nice 19 on all cores but one,
   which stays free for the services of that machine (owner, 2026-12-25).
4. Runs a file again alone when the host killed its worker, then the typecheck.
5. Prints the failures, the counts and the number of typecheck errors (compare it with the baseline
   by eye). Exit 0 only when bun exits 0 AND it ran every test file.

The host holds these git-ignored files in the checkout, copied once by hand; a test that misses
one is SKIPPED, so read the skip count: `gameres-export/` and the ini files and gamemd.exe of
`kflow/sources/gamemd-decompile/cache/`. bun is under ~/.local/npm/bin.
The host reserves CPU and 20% of its RAM (owner, 2026-12-26). Exit 75 means that its guard is busy:
the run is postponed and says nothing about the code. This script does not retry.
The run dies with this launcher: its ssh stdin closes, or its heartbeat stops for 45 s, and the
host kills the process group.
"""
import os
import re
import shlex
import subprocess
import sys
import tempfile
import threading

HOST = "hermes-dev"
CHECKOUT = "workspaces/ra2yr-web-test"
GUARD = "hermes-worker-guard"
BUSY = 75
SSH = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=10", "-o", "ServerAliveInterval=15", HOST]


def git(*args, env=None):
    return subprocess.run(["git", *args], check=True, capture_output=True, encoding="utf-8", env=env).stdout.strip()


def postponed(why):
    print(f"[hermes-test] POSTPONED, no verdict on the code; start it again later: {why}", file=sys.stderr)
    return BUSY


def preflight():
    """Ask the guard of the host before the snapshot and the push. Return 0 or BUSY."""
    asked = subprocess.run([*SSH, f"{GUARD} --check"], stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8")
    if asked.returncode == BUSY:
        return postponed((asked.stdout + asked.stderr).strip())
    if asked.returncode:
        sys.exit(f"[hermes-test] the host guard did not answer (exit {asked.returncode}): {asked.stderr.strip()}")
    return 0


def snapshot():
    """Commit the working tree through a temporary index and return the sha."""
    with tempfile.TemporaryDirectory(prefix="hermes-test-") as temp:
        env = {**os.environ, "GIT_INDEX_FILE": os.path.join(temp, "index")}
        git("read-tree", "HEAD", env=env)
        git("add", "-A", ":/", env=env)
        return git("commit-tree", git("write-tree", env=env), "-p", "HEAD", "-m", "hermes-test snapshot", env=env)


def host_script(sha, command):
    """The bash the host runs: lock, checkout, install, then the job in its own process group."""
    if command:
        job = f"exec {shlex.join(command)}"
    else:
        # One queue of files for $workers processes. --parallel isolates each file: without that, a
        # mock.module of one file leaks into the next one and the verdict depends on the file order.
        # The files whose worker the host killed run again alone, and the typecheck runs, under
        # the same lock: each of them alone would wait for every run queued behind this one.
        job = r"""out=$(mktemp); trap 'rm -f "$out"' EXIT
bun test --timeout 400000 --parallel=$workers 2>&1 | tee "$out"; rc=${PIPESTATUS[0]}
for f in $(sed -nE 's/^\S+ (\S+) \(worker crashed: SIGKILL\)\r?$/\1/p' "$out" | sort -u); do
  echo "[hermes-test] alone $f"; again=0; bun test --timeout 400000 "./$f" 2>&1 || again=$?
  echo "[hermes-test] alone exit $again"
done
echo "[hermes-test] typecheck"; bun run typecheck:entry 2>&1 | grep -E "error TS[0-9]+" || true
exit $rc"""
    return f"""set -e
export PATH="$HOME/.local/npm/bin:$PATH"
cd {CHECKOUT}
exec 9>.git/hermes-test.lock
flock -n 9 || {{ echo '[hermes-test] another run holds the checkout, waiting' >&2; flock 9; }}
git checkout -q -f --detach {sha}
git clean -fdq
cd redalert2
want=$(git hash-object bun.lock)
if [ "$want" != "$(cat ../.git/hermes-test.lockhash 2>/dev/null)" ]; then
  bun install --frozen-lockfile >&2; echo "$want" >../.git/hermes-test.lockhash
fi
echo "[hermes-test] files $(find src signalling e2e -regextype posix-extended -regex '.*[._](test|spec)\\.[cm]?[jt]sx?' -not -path '*/node_modules/*' | wc -l)"
export workers=$(($(nproc) - 1))
exec 3<&0 </dev/null
setsid nice -n 19 taskset -c 0-$((workers - 1)) bash -c {shlex.quote(job)} 3<&- 9>&- &
job=$!
( while read -r -t 45 _ <&3; do :; done; kill -KILL -- -$job ) >/dev/null 2>&1 9>&- &
watch=$!
rc=0; wait $job || rc=$?
kill $watch 2>/dev/null || true
exit $rc
"""


def run_host(script):
    """Run `script` on the host with a heartbeat on stdin. Return (exit code, output lines)."""
    proc = subprocess.Popen([*SSH, "bash -c " + shlex.quote(script)], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    done = threading.Event()

    def beat():
        while not done.wait(10):
            try:
                proc.stdin.write(b"\n")
                proc.stdin.flush()
            except OSError:
                return  # ssh is gone; wait() below reports its exit code

    threading.Thread(target=beat, daemon=True).start()
    lines = [raw.decode("utf-8", "replace").rstrip("\r\n") for raw in proc.stdout]
    done.set()
    return proc.wait(), lines


def summarize(lines):
    """Print the failures and the counts. Return True when every test file ran."""
    counts = {key: sum(int(m[1]) for line in lines if (m := re.fullmatch(rf"\s*(\d+) {key}s?", line)))
              for key in ("pass", "skip", "fail", "error")}
    ran = [m for line in lines if (m := re.match(r"Ran (\d+) tests? across (\d+) files?\. \[(.+)\]", line))]
    want = next((int(m[1]) for line in lines if (m := re.fullmatch(r"\[hermes-test\] files (\d+)", line))), None)
    files = sum(int(m[2]) for m in ran)
    print("  ".join(f"{value} {key}" for key, value in counts.items()),
          f"| {sum(int(m[1]) for m in ran)} tests, {files} of {want} files | {', '.join(m[3] for m in ran)}")
    return files == want


def judge(code, lines):
    """Split the output of a suite. Return (exit code, lines of the suite, typecheck errors).

    The mission tests take gigabytes, and three at once can exceed the memory of the host. A killed
    worker is no verdict on the code; only the run of the file alone is one. Real failures stay red.
    """
    marks = [i for i, line in enumerate(lines) if re.match(r"\[hermes-test\] (alone \S+$|typecheck$)", line)]
    suite = lines[:marks[0]] if marks else lines
    failed = sum(int(m[1]) for line in suite if (m := re.fullmatch(r"\s*(\d+) fail", line)))
    alone = 0
    types = None
    for start, end in zip(marks, marks[1:] + [len(lines)]):
        part = lines[start:end]
        if part[0].endswith("typecheck"):
            types = sum("error TS" in line for line in part)
            continue
        alone += 1
        ok = "[hermes-test] alone exit 0" in part
        failed -= ok
        print(f"[hermes-test] the host killed the worker of {part[0].split()[-1]}; alone it is",
              "  ".join(line.strip() for line in part if re.fullmatch(r"\s*\d+ (pass|fail)", line)), "" if ok else "RED")
    return (0 if alone and failed == 0 else code), suite, types


def main(argv):
    if argv and argv[0] != "--":
        sys.exit(__doc__)
    command = argv[1:]
    # git push runs from the root so that a relative cwd does not matter.
    os.chdir(git("rev-parse", "--show-toplevel"))
    if preflight():
        return BUSY
    sha = snapshot()
    subprocess.run([*SSH, f"[ -d {CHECKOUT}/.git ] || git init -q {CHECKOUT}"], check=True, stdin=subprocess.DEVNULL)
    subprocess.run(["git", "push", "-q", "--force", f"ssh://{HOST}/~/{CHECKOUT}", f"{sha}:refs/hermes-test/snap"],
                   check=True, env={**os.environ, "GIT_LFS_SKIP_PUSH": "1"})  # the host has no LFS; it gets pointers
    code, lines = run_host(host_script(sha, command))
    log = os.path.join(tempfile.gettempdir(), f"hermes-test-{os.path.basename(os.getcwd())}{'-cmd' if command else ''}.log")
    with open(log, "w", encoding="utf-8") as stream:
        stream.write("\n".join(lines) + "\n")
    if code == BUSY:  # the guard wraps the programs on the host and waited in vain
        return postponed(f"the host stopped the job, log {log}")
    if command:
        print("\n".join(lines))
        return code
    code, suite, types = judge(code, lines)
    complete = summarize(suite)
    print(f"typecheck errors: {types}")
    if code or not complete:
        start = 0  # the first line after the previous verdict: the output of the current test
        for i, line in enumerate(lines):
            if line.startswith("(fail)"):
                print("\n".join(lines[max(start, i - 25):i + 1]))
            elif line.startswith("# Unhandled error"):
                print("\n".join(lines[max(start, i - 2):i + 15]))
            if re.match(r"\((pass|fail|skip)\)", line):
                start = i + 1
        print(f"[hermes-test] RED (exit {code}, every file ran: {complete}), full log: {log}")
    return code or int(not complete)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
