# run.sh SCENE: two runs of a scene and the comparison. Results: $ORACLE/out/SCENE.{1,2}.{jsonl,rgb,png,log}
set -eo pipefail
export MSYS_NO_PATHCONV=1 PYTHONIOENCODING=utf-8
O=/d/my/retail-oracle; here=$(cd "$(dirname "$0")/.." && pwd); mkdir -p $O/out $O/scenes $O/wsl
rm -f "$O/out/${1:?scene required}".{1,2}.*
cp "$here/scenes/$1.txt" $O/scenes/; cp "$here"/host/*.sh $O/wsl/
for n in 1 2; do
    result="$O/out/$1.$n"
    if ! wsl -d ra2oracle -u root -- bash /mnt/d/my/retail-oracle/wsl/scene.sh "$1" "$n" 2>&1 | tr -d '\0'; then
        echo "FAILED: $1 run $n" >&2
        exit 1
    fi
    if ! grep -aFq '[oracle] done' "$result.log" || [ ! -f "$result.jsonl" ]; then
        echo "FAILED: $1 run $n missing [oracle] done or JSONL" >&2
        exit 1
    fi
done
if ! cmp "$O/out/$1.1.jsonl" "$O/out/$1.2.jsonl"; then echo DIFFERENT; exit 1; fi
if [ -f "$O/out/$1.1.rgb" ] || [ -f "$O/out/$1.2.rgb" ]; then
    if ! cmp "$O/out/$1.1.rgb" "$O/out/$1.2.rgb"; then echo DIFFERENT; exit 1; fi
fi
echo IDENTICAL
python "$(cygpath -m "$here/changes.py")" "$(cygpath -m "$O/out/$1.1.jsonl")"
