"""Usage: python scripts/e2e/e2e-laptop.py <slug> [--wait-min 60] [--out DIR] -- bun run e2e <scenario>

The laptop needs Playwright Chromium at the repo's revision, ffmpeg from winget,
gameres-export, general.csf and generalmd.csf in redalert2/public, and
~/.claude/hooks/lowprio.py. The laptop's own guard queues runs, not .e2e.lock.
"""
import argparse
import hashlib
import os
from pathlib import Path
import re
import shlex
import subprocess
import sys
import time
import uuid

from e2e_state import wt_root

TREE = "C:/remote-test/ra2yr-web"
ROOT = TREE + "-e2e"
LOCAL = {"E2E_" + key for key in (
    "MAIN_TREE WT_ROOT OUT_DIR PROFILES_DIR BLOBS_DIR GAMERES_DIR FFMPEG "
    "PORT HOST RUN_SLUG RUN_TREE").split()}


def remote_script(slug, command, stamp):
    # A window opened over ssh is cut to 1044 px wide; without a window the page gets its full size.
    env = {"E2E_DSF": "1", "E2E_HEADLESS": "1"}
    env.update((k, v) for k, v in os.environ.items()
               if re.fullmatch(r"E2E_\w+", k, re.ASCII) and k not in LOCAL)
    exports = " ".join(f"{k}={shlex.quote(v)}" for k, v in env.items())
    return f"""set -e
(cd redalert2 && bun install --frozen-lockfile)
export KF_LOWPRIO_RESERVED=2 KF_LOWPRIO_SHARE=6 E2E_MAIN_TREE={TREE} E2E_WT_ROOT={ROOT}
export {exports}
export E2E_FFMPEG="$(cygpath -m "$LOCALAPPDATA/Microsoft/WinGet/Links/ffmpeg.exe")"
mkdir -p {ROOT}/tmp/{slug}
touch {stamp}
python scripts/e2e/e2e-run.py {slug} --tree {TREE} -- {shlex.join(command)}
"""


def copy_file(remote, dest, digest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    part = dest.with_name(dest.name + ".part")
    try:
        for _ in range(2):
            # scp can truncate at 204800 bytes and still report success.
            with part.open("wb") as stream:
                result = subprocess.run(["ssh", "laptop", "cat " + shlex.quote(remote)], stdout=stream)
            with part.open("rb") as stream:
                if result.returncode == 0 and hashlib.file_digest(stream, "sha1").hexdigest() == digest:
                    break
        else:
            print(f"Could not verify {remote} after two attempts", file=sys.stderr)
            return False
        os.replace(part, dest)
        print(dest)
        return True
    finally:
        part.unlink(missing_ok=True)


def fetch(folder, stamp, out):
    script = f"""test -f {stamp} || exit 0
trap 'rm -f {stamp}' EXIT
test -d {folder} || exit 0
cd {folder} && find . -type f -newer {stamp} -exec sha1sum {{}} +"""
    listing = subprocess.run(["ssh", "laptop", script], stdout=subprocess.PIPE, text=True, encoding="utf-8")
    ok = listing.returncode == 0
    for line in listing.stdout.splitlines():
        digest, name = line[:40], line[42:].removeprefix("./")
        dest = out / name
        if not name or not dest.resolve().is_relative_to(out.resolve()):
            raise ValueError(f"Invalid output path: {name}")
        if not copy_file(f"{folder}/{name}", dest, digest):
            ok = False
    return ok


def main(argv):
    parser = argparse.ArgumentParser(usage=__doc__.splitlines()[0])
    parser.add_argument("slug")
    parser.add_argument("--wait-min", type=int, default=60)
    parser.add_argument("--out", type=Path)
    cut = argv.index("--") if "--" in argv else len(argv)
    args = parser.parse_args(argv[:cut])
    command = argv[cut + 1:]
    if not command or not re.fullmatch(r"[A-Za-z0-9._-]+", args.slug):
        parser.error("expected slug [A-Za-z0-9._-]+ and -- command")
    tree = subprocess.run(["git", "rev-parse", "--show-toplevel"], check=True,
                          stdout=subprocess.PIPE, text=True).stdout.strip()
    folder = f"{ROOT}/tmp/{args.slug}"
    stamp = f"{folder}/.start-{uuid.uuid4().hex}"
    launch = [sys.executable, os.path.expanduser("~/.claude/hooks/remote-test.py"),
              "--no-install", "--", "bash", "-c", remote_script(args.slug, command, stamp)]
    deadline = time.monotonic() + args.wait_min * 60
    waiting = False
    while True:
        code = subprocess.run(launch, cwd=tree, env=dict(os.environ, GIT_LFS_SKIP_PUSH="1")).returncode
        if code != 75:
            break
        if not waiting:
            print("Laptop busy, waiting for its guard.", file=sys.stderr)
            waiting = True
        if time.monotonic() + 10 > deadline:
            return 75
        time.sleep(10)
    out = args.out or Path(wt_root(), "tmp", args.slug, "out-laptop")
    try:
        return code if fetch(folder + "/out", stamp, out) else 4
    except (OSError, ValueError) as error:
        print(f"Cannot copy laptop output: {error}", file=sys.stderr)
        return 4


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
