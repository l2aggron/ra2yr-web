"""Snapshot dependency graph and per-repository test results."""
from collections import Counter, namedtuple
import hashlib
import json
import os
from pathlib import Path
import posixpath
import re
import subprocess
import time

Print = namedtuple("Print", "hash blob broad closure")
AGE = 7 * 86400
TEST = re.compile(r"[._](?:test|spec)\.[cm]?[jt]sx?$")
TYPEIMP = re.compile(r"""\b(?:import|export)\s+type\s+(?:[\w$]+|\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*(['"])[^'"]+\1""")
IMP = re.compile(r"""(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s*|\brequire\s*\(\s*|\bmock\.module\s*\(\s*|\bnew URL\s*\(\s*)(['"\x60])([^'"\x60\n]+)\1""")
OPAQUE = re.compile(
    r"""\b(?:import|require|mock\.module)\s*\((?!\s*(?:'[^'\\\n]*'|"[^"\\\n]*"|\x60(?:(?!\$\{)[^\x60\\\n])*\x60)\s*[,)])"""
    r"|\b(?:import\.meta\.(?:glob|dir|dirname|path|env)|__dirname|__filename|process\.cwd|createRequire"
    r"|new\s+Worker|toMatchSnapshot|toMatchFileSnapshot)\b"
    r"|\bBun\.(?!(?:deepEquals|nanoseconds|sleep|inspect|gc|hash)\b)")
BUILTIN = re.compile(
    r"node:(?!(?:path|url|util|assert|events|crypto|os|buffer|timers(?:/promises)?|perf_hooks|"
    r"async_hooks|string_decoder|querystring)$).+|bun|(?:fs(?:/promises)?|child_process|worker_threads|vm|module)")
SHARED = {".gitattributes", "scripts/lib/chunk_runner.py"} | {
    "redalert2/" + name for name in ("package.json", "bun.lock", "package-lock.json", "tsconfig.json",
                                     "bunfig.toml", ".gitignore")}


def tree(sha):
    data = subprocess.check_output(["git", "ls-tree", "-rz", sha])
    return {path: header.split()[-1] for row in data.decode().split("\0") if row
            for header, path in [row.split("\t", 1)]}


def digest(files, paths):
    h = hashlib.sha256()
    for path in sorted(paths):
        h.update((path + "\0" + files.get(path, "absent") + "\0").encode())
    return h.hexdigest()


def suite_key(files):
    excluded = ("kflow/", ".claude/", ".codex/", ".agents/", ".archon/", "ios/", "docs/")
    return digest(files, (p for p in files if p.startswith("kflow/sources/") or
                          not (p.startswith(excluded) or "/" not in p and p.endswith(".md"))))


def read(proc, blob):
    proc.stdin.write(blob.encode() + b"\n")
    proc.stdin.flush()
    oid, kind, size = proc.stdout.readline().split()
    data = proc.stdout.read(int(size))
    if kind != b"blob" or len(data) != int(size) or proc.stdout.read(1) != b"\n":
        raise ValueError(f"invalid git blob {oid}")
    return data.decode(errors="replace")


def resolve(files, path, name):
    if name.startswith("@/"):
        base = "redalert2/src/" + name[2:]
    else:
        base = posixpath.join(posixpath.dirname(path), name)
    base = posixpath.normpath(base)
    endings = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs", ".mts", ".cts", ".json")
    candidates = {base} | {prefix + ext for prefix in (base, base + "/index") for ext in endings}
    if base.endswith((".js", ".jsx", ".mjs")):
        candidates.update(posixpath.splitext(base)[0] + ext for ext in (".ts", ".tsx", ".mts"))
    return (candidates & files.keys()) or candidates


def graph(files, proc):
    config = files.get("scripts/test-inputs.json")
    pins = json.loads(read(proc, config)) if config else {}
    for path in list(pins):
        if files.get(path) != pins[path]["blob"]:
            print("STALE PIN", path)
            del pins[path]
    edges, opaque = {}, {}
    for path, blob in files.items():
        if not re.search(r"\.[cm]?[jt]sx?$", path):
            continue
        text = TYPEIMP.sub("", read(proc, blob))
        deps = edges[path] = set()
        match = OPAQUE.search(text)
        for _, name in IMP.findall(text):
            name = name.partition("?")[0]
            if name.startswith((".", "@/")):
                deps.update(resolve(files, path, name))
            else:
                match = match or BUILTIN.fullmatch(name)
        if path in pins:
            deps.update(pins[path]["reads"])
        elif match:
            opaque[path] = match.group()
    return edges, opaque


def fingerprints(sha, files=None):
    files = tree(sha) if files is None else files
    key = suite_key(files)
    shared = SHARED | {p for p in files if re.fullmatch(r"redalert2/tsconfig[^/]*\.json", p)}
    with subprocess.Popen(["git", "cat-file", "--batch"], stdin=-1, stdout=-1) as proc:
        edges, opaque = graph(files, proc)
    prints, counts = {}, Counter()
    for path in files:
        if not path.startswith("redalert2/") or not TEST.search(path):
            continue
        seen, todo = set(shared), [path]
        while todo:
            dep = todo.pop()
            if dep not in seen:
                seen.add(dep)
                todo.extend(edges.get(dep, ()))
        causes = seen.intersection(opaque)
        counts.update(causes)
        prints[path.removeprefix("redalert2/")] = Print(
            key if causes else digest(files, seen), files[path], bool(causes), seen)
    for path, count in counts.items():
        if count > 20 and path.startswith("redalert2/src/") and not path.startswith("redalert2/src/test/") and not TEST.search(path):
            print("BROAD", count, path, repr(opaque[path]))
    return prints


def load(root, readonly=False):
    path = root / "state.json"
    try:
        state = json.loads(path.read_bytes())
        if not isinstance(state["files"], dict) or not isinstance(state["runs"], list):
            raise ValueError("invalid registry")
        return state
    except FileNotFoundError:
        pass  # First run.
    except (ValueError, TypeError, KeyError, OSError) as exc:
        print("Unreadable registry", path, repr(exc))
        if not readonly:
            path.rename(root / f"state.json.bad-{time.time_ns()}")
    return {"files": {}, "runs": []}


def lock(path, wait=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    deadline = time.monotonic() + 10
    stream = path.open("a+b")
    while True:
        try:
            if os.name == "nt":
                import msvcrt
                stream.seek(1 << 20)  # Keep the owner text readable.
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
            return stream
        except (BlockingIOError, PermissionError):
            if not wait:
                stream.close()
                return None
            if time.monotonic() >= deadline:
                stream.close()
                raise TimeoutError(f"{path} busy")
            time.sleep(.025)


def locked(root):
    return lock(root / "lock", wait=True)


def claim(path):
    # Serialize claims with cleanup so nobody takes a stale file between close and unlink.
    with locked(path.parent):
        stream = lock(path)
        if stream is None:
            return path.read_text(encoding="utf8").strip() or "unknown owner"
        stream.truncate(0)
        stream.write(f"{os.getpid()} {Path.cwd()}".encode())
        stream.flush()
        for old in path.parent.glob("inflight-*"):
            try:
                if old != path and old.stat().st_mtime < time.time() - AGE:
                    stale = lock(old)
                    if stale:
                        stale.close()
                        old.unlink()
            except OSError:
                pass  # Best-effort cleanup must not prevent a run.
        return stream


def update(root, greens, run=None, reds=(), key=None):
    with locked(root):
        state = load(root)
        for f, (fingerprint, record) in greens.items():
            records = state["files"].setdefault(f, {})
            records[fingerprint] = record
            if len(records) > 8:
                del records[min(records, key=lambda k: records[k]["at"])]
        for f, fingerprint in reds:
            state["files"].get(f, {}).pop(fingerprint, None)
        if reds:  # A red of a partial run also ends the reuse of a full green on the same inputs.
            for old in state["runs"]:
                if old["key"] == key:
                    old["revoked"] = True
        if run:
            state["runs"].append(run)
            state["runs"] = state["runs"][-200:]
        tmp = root / "state.tmp"
        tmp.write_text(json.dumps(state), encoding="utf8")
        os.replace(tmp, root / "state.json")


def valid(record, envs):
    return (record and 0 <= time.time() - record["at"] <= AGE and record["env"]
            and envs.get(record["host"]) == record["env"])


def green(runs, key, envs):
    for run in reversed(runs):
        if run["key"] != key:
            continue
        if run["code"] == 1 or run.get("revoked"):
            return None
        if (run["code"] == 0 and 0 <= time.time() - run["at"] <= AGE
                and run["hosts"] and all(v and envs.get(h) == v for h, v in run["hosts"].items())):
            return run


def choose(files, prints, records, envs):
    ref = subprocess.run(["git", "show-ref", "--verify", "--quiet", "refs/heads/master"])
    if ref.returncode != 1:
        ref.check_returncode()
    master = tree("refs/heads/master") if not ref.returncode else {}
    selected, new = set(), set()
    for f in files:
        fp, past = prints[f], records.get(f, {})
        if not valid(past.get(fp.hash), envs):
            selected.add(f)
            if master.get("redalert2/" + f) != fp.blob and not any(
                    record["blob"] == fp.blob for record in past.values()):
                new.add(f)
    return selected, new


def train(git, branches):
    base = cur = git("rev-parse", "HEAD")
    print("BASE", base)
    changes = {}
    for branch in branches:
        head = git("rev-parse", "--verify", "--end-of-options", branch + "^{commit}")
        print("HEAD", branch, head)
        merge = subprocess.run(["git", "merge-tree", "--write-tree", cur, head], capture_output=True, encoding="utf8")
        if merge.returncode:
            raise ValueError(f"{branch}: {merge.stdout}{merge.stderr}")
        cur = git("commit-tree", merge.stdout.strip(), "-p", cur, "-p", head, "-m", "test train")
        common = git("merge-base", base, head)
        changes[branch] = set(git("diff", "--no-renames", "--name-only", "-z", common, head).split("\0"))
    return cur, changes


def report(runs):
    missed = [(r, f) for r in runs for f in r["missed"]]
    print(len(runs), "full runs,", sum(r["code"] == 1 for r in runs), "reds")
    for r in runs:
        print(r["at"], r["sha"], r["folder"], "exit", r["code"], r["totals"], "red", *r["red"])
    for r, f in missed:
        print("MISSED", r["folder"], r["sha"], f)
    for part, total, unit in (("selected", "count", "files"), ("seconds", "all_seconds", "s")):
        a, b = (sum(r[k] for r in runs) for k in (part, total))
        print(f"selected {a:g} of {b:g} {unit} ({a/b if b else 0:.1%})")
    print("NOT TRUSTED" if missed else "TRUSTED" if runs else "NO DATA")


def prepare(root, sha, files, hosts, args):
    key, prints, owner = None, {}, None
    selected, new = set(files), set(files)
    try:
        snapshot = tree(sha)
        key = suite_key(snapshot)
        if args.train:
            print("SUITE", key)
        if args.dry_run:
            state = load(root, readonly=True)
        else:
            with locked(root):
                state = load(root)
        envs = {}
        for name, host in hosts.items():
            try:
                envs[name] = host.env()
            except Exception as exc:
                print(name, "environment:", repr(exc))
        if not (args.files or args.quick is not None or args.affected or args.release or args.dry_run):
            previous = green(state["runs"], key, envs)
            if previous:
                print("ALREADY GREEN", time.ctime(previous["at"]), previous["sha"], previous["totals"],
                      previous["folder"], "--release runs it again")
                print("typecheck errors:", previous["types"])
                return 0
        prints = fingerprints(sha, snapshot)
        selected, new = choose(files, prints, state["files"], envs)
    except Exception as exc:
        print("Selection failed, selecting all:", repr(exc))
    if not (args.dry_run or args.files or args.quick is not None or args.affected) and key:
        path = root / ("inflight-" + key)
        try:
            owner = claim(path)
            if isinstance(owner, str):
                print("INFLIGHT", owner)
                return 75
        except (OSError, ValueError) as exc:
            print("Registry claim failed:", repr(exc))
    return key, prints, selected, new, owner


def signal(files, selected, new, prints, seconds, quick):
    broad = sum(prints[f].broad for f in selected - new)
    print(f"SELECTED {len(selected)} of {len(files)} files: {len(new)} new or edited, "
          f"{broad} broad, {len(selected)-len(new)-broad} changed inputs")
    if quick is None:
        return selected
    deferred = {f for f in selected - new if seconds[f] > quick}
    print(f"DEFERRED {len(deferred)} files, about {sum(seconds[f] for f in deferred):.1f} s of work:")
    for f in sorted(deferred, key=lambda f: (-seconds[f], f)):
        print(f)
    return selected - deferred


def record(root, key, prints, selected, seconds, changes, details, run):
    ledger = details["ledger"]
    greens = {f: (prints[f].hash, dict(at=at, host=h, env=env, blob=prints[f].blob))
              for f, (at, h, env) in details["passed"].items() if f in prints}
    red = sorted(f for f, v in ledger.items() if v.fail)
    if run:
        missed = sorted(set(red) - selected)
        a, b = sum(seconds[f] for f in selected), sum(seconds.values())
        run.update(red=red, missed=missed, hosts=details["hosts"], types=details["types"],
                   selected=len(selected), count=len(seconds), seconds=a, all_seconds=b)
        print(f"SHADOW selected {len(selected)} of {len(seconds)} files, about {a:.1f} of {b:.1f} s; "
              f"red {len(red)}, missed {len(missed)}")
        if changes:
            for f in red:
                fp = prints.get(f)
                print(f"RED {f}:", *(name for name, paths in changes.items()
                                   if not fp or fp.broad or paths & fp.closure))
    update(root, greens, run, [(f, prints[f].hash) for f in red if f in prints], key)
