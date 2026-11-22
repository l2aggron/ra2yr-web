"""Throttle browser runs on machine load only - no mutual exclusion.

usage: python e2e-cpu-gate.py acquire <slug>   (returns once CPU < 70% and free RAM >= 3 GB)
       python e2e-cpu-gate.py release <slug>
       python e2e-cpu-gate.py status

Any number of runs may hold the gate at once; it only waits while the machine is
busy. Two things keep that from being a stampede:
- a fresh run takes about a minute to load the CPU, so a reading taken right after
  another run passed says nothing about it: acquire also waits until the last pass
  is SPACING_S old (a rate limit, not a lock - nobody holds it);
- the holders file (`.e2e-gate.json`) is informational, for `status` only; acquire
  never waits on it.
Unreadable CPU or RAM counts as busy, as in the old e2e-lock.py.
"""
import json
import os
import subprocess
import sys
import time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from e2e_state import wt_root  # noqa: E402

STATE = os.path.join(wt_root(), ".e2e-gate.json")
CPU_MAX, RAM_MIN_GB, SPACING_S, POLL_S = 70.0, 3.0, 60, 60


def machine():
    """(cpu %, free RAM GB); (100, 0) when either cannot be read."""
    ps = ("$c=(Get-CimInstance Win32_Processor | Measure-Object -Property LoadPercentage -Average).Average;"
          "$m=(Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory;\"$c $m\"")
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-Command", ps],
                             capture_output=True, text=True, timeout=60).stdout.split()
        return float(out[0]), float(out[1]) / 1048576
    except Exception as e:  # unreadable load counts as busy
        print("[e2e-gate] load read failed:", e)
        return 100.0, 0.0


def load_state():
    try:
        with open(STATE, encoding="utf-8") as f:
            return json.load(f)
    except FileNotFoundError:
        return {"last_pass": 0, "holders": {}}
    except ValueError as e:  # a torn write by a concurrent run; the file is advisory
        print("[e2e-gate] state unreadable, starting fresh:", e)
        return {"last_pass": 0, "holders": {}}


def save_state(state):
    tmp = f"{STATE}.{os.getpid()}"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(state, f)
    os.replace(tmp, STATE)


def main(argv):
    if not argv or argv[0] not in ("acquire", "release", "status") or (argv[0] != "status" and len(argv) < 2):
        print(__doc__)
        return 2
    cmd = argv[0]
    if cmd == "status":
        state = load_state()
        cpu, ram = machine()
        print(f"cpu {cpu:.0f}%, free RAM {ram:.1f} GB, last pass {int(time.time() - state['last_pass'])} s ago")
        for slug, since in state["holders"].items():
            print(f"  {slug}: since {int(time.time() - since)} s")
        return 0
    slug = argv[1]
    if cmd == "release":
        state = load_state()
        state["holders"].pop(slug, None)
        save_state(state)
        print(f"released {slug}")
        return 0
    start = time.time()
    while True:
        since_pass = time.time() - load_state()["last_pass"]
        if since_pass < SPACING_S:
            wait = SPACING_S - since_pass
            print(f"[e2e-gate] another run passed {since_pass:.0f} s ago; waiting {wait:.0f} s for its load to show")
            time.sleep(wait)
            continue
        cpu, ram = machine()
        if cpu < CPU_MAX and ram >= RAM_MIN_GB:
            state = load_state()
            state["last_pass"] = time.time()
            state["holders"][slug] = time.time()
            save_state(state)
            print(f"passed {slug} (cpu {cpu:.0f}%, free RAM {ram:.1f} GB, waited {int(time.time() - start)} s)")
            return 0
        print(f"[e2e-gate] cpu {cpu:.0f}% (max {CPU_MAX:.0f}), free RAM {ram:.1f} GB (min {RAM_MIN_GB:.0f});"
              f" waited {int(time.time() - start)} s")
        time.sleep(POLL_S)


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
