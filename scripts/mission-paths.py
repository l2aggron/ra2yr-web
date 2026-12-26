"""Run one Bun process per mission. Each map can use several GB."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1] / "redalert2"
BUN = [sys.executable, str(Path.home() / ".claude/hooks/lowprio.py"), "--", "bun"]


def run(name):
    result = subprocess.run(
        [*BUN, "test", "src/test/game/MissionPaths.test.ts", "--parallel=1"],
        cwd=ROOT, env={**os.environ, "MISSION_MAP": name},
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf8", errors="replace",
    )
    summary = []
    unreachable = set()
    for line in result.stdout.splitlines():
        parts = line.split(" ", 2)
        if len(parts) == 3 and parts[0] == name:
            if parts[1] in ("win", "lose", "pathB"):
                report = json.loads(parts[2])
                unreachable.update(report['unreachable'])
                summary.append(f"{parts[1]}={report['tick']}")
            elif parts[1] == "control":
                summary.append('control ' + parts[2])
        if line.startswith("mutation Error: Missing "):
            summary.append("mutation=" + line.split()[3])
    complete = all(any(item.startswith(prefix) for item in summary)
                   for prefix in ('win=', 'lose=', 'control ', 'mutation='))
    failed = result.returncode or not complete
    if failed:
        print(result.stdout, file=sys.stderr, flush=True)
    print(name, *summary, f"unreachable={len(unreachable)}", "FAIL" if failed else "PASS", flush=True)
    return failed


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--jobs", type=int, default=1)
    args = parser.parse_args()
    if args.jobs < 1:
        parser.error("--jobs must be positive")
    source = 'import { missionMaps, pending } from "./src/test/support/missionSteps"; console.log(JSON.stringify([missionMaps, pending]))'
    maps, pending = json.loads(subprocess.check_output([*BUN, "-e", source], cwd=ROOT))
    for name, reason in pending.items():
        print(name, 'PENDING', reason, flush=True)
    with ThreadPoolExecutor(args.jobs) as pool:
        results = list(pool.map(run, maps))
    return int(not maps or any(results))


if __name__ == "__main__":
    sys.exit(main())
