#!/bin/bash
# [INST=name] in.sh CMD...: run a command in the oracle root on hermes-dev (no install on the host). One core stays free.
# INST gives the run its own work/tests and /tmp, so that scenes can run side by side.
R=~/oracle/root; mkdir -p $R/{proc,dev,tmp,run,sys,mnt}; x=()
if [ -n "$INST" ]; then I=~/oracle/inst/$INST; mkdir -p $I/{tests,tmp}
  x=(--bind $I/tests /opt/oracle/redalert2-recomp/work/tests --bind $I/tmp /tmp); fi
exec taskset -c 0-2 nice -n 15 bwrap --die-with-parent --unshare-user --uid 0 --gid 0 --unshare-pid \
 --bind $R / --proc /proc --dev /dev --tmpfs /run --bind ~/oracle/share /mnt/d/my/retail-oracle "${x[@]}" \
 --setenv HOME /root --setenv PATH /usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin --chdir /opt/oracle "$@"
