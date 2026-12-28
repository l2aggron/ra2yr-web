# scene.sh SCENE RUN: one headless skirmish with the scene; the result is out/SCENE.RUN.jsonl
set -eo pipefail
S=/mnt/d/my/retail-oracle; cd /opt/oracle/redalert2-recomp
cp "$S/redalert2-recomp/work/dialogs.json" work/
export ORACLE_SCENE=/tmp/$1.txt ORACLE_OUT=/tmp/$1.$2.jsonl
tr -d '\r' < $S/scenes/$1.txt > $ORACLE_SCENE; rm -f "$ORACLE_OUT" "$ORACLE_OUT.rgb"
log=work/tests/skirmish-start/run.log
rm -f "$log"
status=0
# `ini` and `limit` lines of the scene change the lobby and the time limit of the playtest case
nice -n 15 python3 - "$ORACLE_SCENE" 2>&1 <<'PY' | tail -15 || status=$?
import sys
sys.path.insert(0, 'tools')
import playtest
script, seconds, expect = playtest.CASES['skirmish-start']
expect, ini = dict(expect), {}
for line in open(sys.argv[1]):
    word = line.split('#')[0].split()
    if word[:1] == ['ini']:
        ini.setdefault(word[1], {})[word[2]] = word[3]
    elif word[:1] == ['limit']:
        seconds = int(word[1])
playtest.CASES['skirmish-start'] = (script, seconds, dict(expect, ini=ini))
sys.argv = ['playtest.py', 'skirmish-start', '--jobs', '1']
sys.exit(playtest.main())
PY
cp "$log" "$S/out/$1.$2.log"
grep -aF '[oracle]' "$log" || { echo "Missing oracle log entries" >&2; exit 1; }
if ((status)); then exit "$status"; fi
grep -aFq '[oracle] done' "$log" || { echo "Missing [oracle] done" >&2; exit 1; }
cp "$ORACLE_OUT" "$S/out/$1.$2.jsonl"
if [ -f "$ORACLE_OUT.rgb" ]; then cp "$ORACLE_OUT.rgb" "$S/out/$1.$2.rgb"; fi
wc "$ORACLE_OUT"
sheet=work/tests/skirmish-start/sheet.png
if [ -f "$sheet" ]; then cp "$sheet" "$S/out/$1.$2.png"; fi
