#!/bin/bash
# go.sh SCENE.RUN...: run the scenes, two at a time, each in its own work folder
cd ~/oracle
one() { s=${1%.*}; n=${1##*.}; t=$(date +%s); rm -f share/out/$s.$n.jsonl
 INST=$1 bash in.sh bash /mnt/d/my/retail-oracle/wsl/scene.sh $s $n > share/out/$s.$n.console 2>&1; echo "$1 exit $? $(( $(date +%s)-t ))s $(md5sum < share/out/$s.$n.jsonl 2>/dev/null) $(wc -l < share/out/$s.$n.jsonl 2>/dev/null)"; }
export -f one; printf '%s\n' "$@" | xargs -P 2 -I{} bash -c 'one {}'
