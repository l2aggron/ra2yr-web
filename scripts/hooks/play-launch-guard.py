#!/usr/bin/env python3
"""PreToolUse guard: an agent does not start the player's game launcher by itself.

`scripts/play.cmd` and `play.sh` start a server on port 4000 that nobody stops and open the
owner's own browser. On 2026-12-27 a session ran it after its work was done, and the owner had
to have it stopped. A check runs through scripts/e2e/e2e-run.py or e2e-laptop.py: they own their
server and browser and stop both.

Denied: a launch of play.cmd / play.sh, the default browser on a local URL, and a dev server in a
window of its own. A server without a window is allowed (owner, 2026-12-27: a needed server is fine,
with no visible window and no ordinary browser). When the owner asks to play, put RA2_OWNER_PLAY=1 in the command.
A command that only reads or names these files passes. A command this parser cannot read passes.
ceiling: a launch from inside a script file or an encoded command is not seen.
"""
import json
import re
import sys

TOKEN = re.compile(r'"[^"]*"|\'[^\']*\'|[;|&(){}\n]+|[^\s;|&(){}"\']+')
HEREDOC = re.compile(r"<<-?\s*(['\"]?)(\w+)\1[^\n]*\n.*?^\s*\2\s*$", re.S | re.M)
PLAY = re.compile(r"(?:^|[\\/])play\.(?:cmd|sh)$", re.I)
LOCAL_URL = re.compile(r"https?://(?:localhost|127\.0\.0\.1)\b", re.I)
SERVER = re.compile(r"\b(?:vite|(?:bun|npm|pnpm|yarn) (?:run )?dev(?::bun)?)\b", re.I)
HIDDEN = re.compile(r"-windowstyle hidden\b|-nonewwindow\b|(?:^| )//?b(?: |$)", re.I)
SHELLS = {"bash", "sh", "cmd", "powershell", "pwsh"}
OPENERS = {"start", "start-process", "saps", "invoke-item", "ii", "explorer", "msedge", "chrome", "xdg-open", "open"}
PREFIXES = {"call", "nohup", "time", "exec", "env", "timeout"}
DENY = ("This opens a visible window or the owner's own browser. A server you need runs hidden: from the tool "
        "itself, or Start-Process with -WindowStyle Hidden; stop it when you are done. "
        "For a check use scripts/e2e/e2e-run.py or scripts/e2e/e2e-laptop.py, which stop what they start. "
        "Only when the owner asked in this chat to play, put RA2_OWNER_PLAY=1 in the command.")


def name(token):
    return re.split(r"[\\/]", token)[-1].lower().removesuffix(".exe")


def launches(command):
    segment = []
    for raw in TOKEN.findall(HEREDOC.sub("\n", command)) + [";"]:
        if raw[0] not in ";|&(){}\n":
            segment.append(raw.strip("\"'"))
            continue
        if segment and starts_game(segment):
            return True
        segment = []
    return False


def starts_game(words):
    while words and (re.match(r"\w+=", words[0]) or name(words[0]) in PREFIXES or words[0].isdigit()):
        words = words[1:]
    if "--" in words and "lowprio.py" in " ".join(words[:words.index("--")]):
        words = words[words.index("--") + 1:]
    if not words:
        return False
    head, rest = name(words[0]), words[1:]
    if PLAY.search(words[0]):
        return True
    if head in OPENERS and any(PLAY.search(w) or LOCAL_URL.search(w) for w in rest):
        return True
    if head in SHELLS:
        return any(PLAY.search(w) for w in rest) or any(launches(w) for w in rest if " " in w)
    line = " ".join(rest)
    if head in OPENERS and SERVER.search(line):
        return not HIDDEN.search(line)
    return bool(SERVER.search(" ".join(words))) and "--open" in rest


def main():
    try:
        event = json.load(sys.stdin)
        command = event.get("tool_input", {}).get("command", "")
        denied = "RA2_OWNER_PLAY" not in command and launches(command)
    except (ValueError, AttributeError, TypeError) as error:
        print(f"play-launch-guard: unreadable event, allowed: {error}", file=sys.stderr)
        return
    if denied:
        print(json.dumps({"hookSpecificOutput": {
            "hookEventName": "PreToolUse", "permissionDecision": "deny", "permissionDecisionReason": DENY}}))


if __name__ == "__main__":
    main()
