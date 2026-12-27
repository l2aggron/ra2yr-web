set -e
mkdir -p /opt/oracle; cd /opt/oracle
S=/mnt/d/my/retail-oracle
mkdir -p pcrecomp redalert2-recomp
tar -C $S/pcrecomp --exclude=.git -cf - . | tar -C pcrecomp -xf -
tar -C $S/redalert2-recomp --exclude=.git --exclude=./game --exclude=functions.json -cf - . | tar -C redalert2-recomp -xf -
cd redalert2-recomp; ln -sfn /opt/oracle/game game
sed -i 's/\r$//' build-linux.sh
[ -d build-o1 ] || rm -rf build-linux
export BUILD_DIR=build-o1 CMAKE_ARGS="-DCMAKE_BUILD_TYPE=Release -DGEN_OPT=-O1"
nice -n 15 bash ./build-linux.sh -j ${JOBS:-3}
ln -sfn build-o1 build-linux
echo BUILD-DONE; ls -la build-o1/ra2
