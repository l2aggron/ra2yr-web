"""Run: python -m unittest scripts.tests.test_play_launch_guard (starts no game)."""
import json
import os
import subprocess
import sys
import unittest

GUARD = os.path.join(os.path.dirname(__file__), "..", "hooks", "play-launch-guard.py")
DENIED = [
    # The launch of 2026-12-27, as it was typed.
    r"""ls; powershell -NoProfile -Command 'Start-Process -FilePath "D:\my\repos\ra2yr-web\scripts\play.cmd" -WindowStyle Minimized'; echo ok""",
    r"scripts\play.cmd", r"& 'D:\my\repos\ra2yr-web\scripts\play.cmd' shell", "cd /d/x && ./scripts/play.sh",
    "bash scripts/play.sh", "cmd //c scripts/play.cmd", "Start-Process http://localhost:4000/",
    'start "" "http://127.0.0.1:4000/"', "bun --bun vite --port 4137 --open",
    'Start-Process cmd.exe -ArgumentList "/c","bun --bun vite --port 4137"',
    'Start-Process cmd.exe -ArgumentList "/c","bun run dev" -WindowStyle Minimized',
]
ALLOWED = [
    "cat scripts/play.cmd", 'grep -rnE "vite|play.cmd" kflow', "git log -- scripts/play.cmd",
    "git commit -F - <<'E'\nplay.cmd is for the player\nE", "curl -s http://localhost:4000/",
    "RA2_OWNER_PLAY=1 cmd //c scripts/play.cmd", r"$env:RA2_OWNER_PLAY='1'; Start-Process scripts\play.cmd",
    "bun --bun vite --port 4137 --strictPort", "cd redalert2 && bun run dev", "RA2_HTTP=1 bun --bun vite",
    "python ~/.claude/hooks/lowprio.py -- bun --bun vite",
    'Start-Process cmd.exe -ArgumentList "/c","bun --bun vite" -PassThru -WindowStyle Hidden',
    "bun --bun vite build", "bun test",
    "python scripts/e2e/e2e-run.py s -- bun run e2e mind-control-ring",
    "python scripts/e2e/e2e-laptop.py s -- bun run e2e mind-control-ring",
]


def answer(command):
    event = json.dumps({"tool_name": "Bash", "tool_input": {"command": command}})
    run = subprocess.run([sys.executable, GUARD], input=event, capture_output=True, text=True, timeout=20)
    assert run.returncode == 0, run.stderr
    return json.loads(run.stdout)["hookSpecificOutput"]["permissionDecision"] if run.stdout else "allow"


class PlayLaunchGuard(unittest.TestCase):
    def test_launches_are_denied(self):
        for command in DENIED:
            with self.subTest(command):
                self.assertEqual(answer(command), "deny")

    def test_reads_checks_and_the_owners_play_pass(self):
        for command in ALLOWED:
            with self.subTest(command):
                self.assertEqual(answer(command), "allow")


if __name__ == "__main__":
    unittest.main()
