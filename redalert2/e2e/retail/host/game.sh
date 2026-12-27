mkdir -p /opt/oracle/game && cd "/mnt/c/Program Files (x86)/R.G. Mechanics/Red Alert 2" || exit 1
for f in *; do case "$f" in movies0*|*.txt|*.pdf|ddraw.*) ;; *) cp -r "$f" /opt/oracle/game/;; esac; done
du -sh /opt/oracle/game; ls /opt/oracle/game | tr "\n" " "; free -m | head -3; nproc
