"""Serialise browser runs across parallel play-blockers workers.
usage: python e2e-lock.py acquire <owner>   (waits until free, CPU < 50%)
       python e2e-lock.py release <owner>
A lock older than 40 minutes is treated as stale and taken over.

State lives in the e2e state root (`e2e_state.wt_root()`, env `E2E_WT_ROOT`). A successful
`release` appends `<ISO local time>\t<owner>\t<held seconds>` to `.e2e-lock.log` there.
Test-only: env `E2E_LOCK_SKIP_CPU=1` skips the CPU probe on acquire."""
import os
import subprocess
import sys
import time
from datetime import datetime

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e_state import wt_root  # noqa: E402


def cpu():
    if os.environ.get("E2E_LOCK_SKIP_CPU") == "1":
        return 0.0
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-Command",
            "(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average"],
            capture_output=True, text=True, timeout=60).stdout.strip()
        return float(out)
    except Exception as e:  # unreadable CPU counts as busy
        print("[e2e-lock] cpu read failed:", e)
        return 100.0


def release(lock, log_path, owner):
    owner_file = os.path.join(lock, "owner")
    try:
        if open(owner_file).read().strip() == owner:
            held = int(time.time() - os.path.getmtime(owner_file))
            os.remove(owner_file)
            os.rmdir(lock)
            with open(log_path, "a", encoding="utf-8") as f:
                f.write(f"{datetime.now().isoformat(timespec='seconds')}\t{owner}\t{held}\n")
            print("released")
        else:
            print("not the owner; left in place")
    except FileNotFoundError:
        print("no lock")


def acquire(lock, owner):
    start = time.time()
    while True:
        try:
            os.mkdir(lock)
            c = cpu()
            if c >= 50:
                os.rmdir(lock)
                print(f"[e2e-lock] cpu {c}% >= 50, waiting")
                time.sleep(60)
                continue
            open(os.path.join(lock, "owner"), "w").write(owner)
            print(f"acquired by {owner} (cpu {c}%)")
            return
        except FileExistsError:
            try:
                age = time.time() - os.path.getmtime(lock)
                if age > 2400:
                    print("[e2e-lock] stale lock taken over")
                    try:
                        os.remove(os.path.join(lock, "owner"))
                    except FileNotFoundError:
                        pass  # owner file not yet written
                    os.rmdir(lock)
                    continue
                who = open(os.path.join(lock, "owner")).read().strip()
            except Exception:
                who = "?"
            print(f"[e2e-lock] held by {who}, waited {int(time.time()-start)} s")
            time.sleep(60)


def main(argv):
    if len(argv) < 2 or argv[0] not in ("acquire", "release"):
        print(__doc__)
        return 2
    root = wt_root()
    lock = os.path.join(root, ".e2e.lock")
    if argv[0] == "release":
        release(lock, os.path.join(root, ".e2e-lock.log"), argv[1])
    else:
        os.makedirs(root, exist_ok=True)
        acquire(lock, argv[1])
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
