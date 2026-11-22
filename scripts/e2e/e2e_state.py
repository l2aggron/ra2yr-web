"""Where the e2e wrapper scripts keep their state (locks, gate file, per-slug run dirs).

The state lives outside every checkout, in `ra2yr-web-wt/`, because the live lanes share
it. `E2E_WT_ROOT` overrides it (tests point it at a temp dir). Otherwise: when this repo
copy is itself a worktree inside `ra2yr-web-wt/`, that directory; else `<repo root>/../ra2yr-web-wt`.
"""
import os

REPO_ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


def wt_root():
    forced = os.environ.get("E2E_WT_ROOT")
    if forced:
        return os.path.abspath(forced)
    parent = os.path.dirname(REPO_ROOT)
    if os.path.basename(parent) == "ra2yr-web-wt":
        return parent
    return os.path.join(parent, "ra2yr-web-wt")
