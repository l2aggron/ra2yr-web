set -e
export DEBIAN_FRONTEND=noninteractive
dpkg --add-architecture i386; apt-get update -q
apt-get install -y -q --no-install-recommends gcc g++ gcc-multilib g++-multilib cmake ninja-build pkg-config python3 git ca-certificates fonts-liberation ffmpeg \
 libsdl2-dev:i386 libsdl2-ttf-dev:i386 libavformat-dev:i386 libavcodec-dev:i386 libswresample-dev:i386 libavutil-dev:i386
echo PACKAGES-DONE
