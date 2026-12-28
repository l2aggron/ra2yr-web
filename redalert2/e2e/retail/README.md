# The retail oracle

Runs retail's own code from a script and writes the fields of the objects to JSON, frame by frame. It answers a
question that the decompile leaves open, with a number. No window opens.

The host is `redalert2-recomp`: `gamemd.exe` translated to C and built as a Linux program. `probe.c` is our part. The
page [retail-oracle-routes](../../../kflow/explorations/retail-oracle-routes.md) says why this host was taken.

**What a value from here is.** Retail code, translated. A fault of the translation is possible, above all in x87
arithmetic. For a number that decides something, compare the function with `tools/emu.py`, which runs the original bytes.

## Run a scene

    bash redalert2/e2e/retail/host/run.sh virus-cloud

It plays the scene twice (about 35 s each), says `IDENTICAL` when both results are equal byte for byte, and prints each
change of health, mission and limbo. Other fields: `python changes.py <result>.jsonl x y z`. The results, a contact
sheet of screenshots and the log are in `D:/my/retail-oracle/out/`.

A scene is a text file in `scenes/`. The verbs are listed at the top of `probe.c`. The map and the houses come from the
playtest `skirmish-start` of the recomp: map XMP29U2, house 0 is the player, house 1 the computer, house 2 is neutral.
`create` forces placement so three units can share a cell. Use both offsets together or omit both.
Use a nonzero decimal seed. Every scene needs an `end` at or after its last order and dump.
Orders fall on exact frames. `only` writes the objects of the scene and leaves the rest of the map out. Keep bystanders unarmed: an
armed one shoots at house 0 and spoils the numbers.

Add one `picture FROM TO X Y W H` line to save a W x H rectangle starting at (X, Y) in `out/SCENE.RUN.rgb`.
It contains one raw rgb24 picture per frame from FROM through TO inclusive, regardless of the dump step.
Read it with `ffmpeg -f rawvideo -pix_fmt rgb24 -s WxH -i out/SCENE.RUN.rgb`, substituting the dimensions and filename.

## Build it again

Everything lives in `D:/my/retail-oracle` and in the WSL distribution `ra2oracle` (Ubuntu 24.04). Nothing of it is in git,
because it is made from the game's files. We created the distribution with
`wsl --import ra2oracle <dir> <Ubuntu 24.04 rootfs tar.gz>`.

`host/run.sh` copies `host/*.sh` to `D:/my/retail-oracle/wsl/`. For a first build, copy them there
before running the WSL steps. For example, run the build from Git Bash with

    MSYS_NO_PATHCONV=1 wsl -d ra2oracle -u root -- bash /mnt/d/my/retail-oracle/wsl/build.sh

1. Clone `sp00nznet/redalert2-recomp` at `c973ad7f` and `sp00nznet/pcrecomp` at `a21419f6` side by side. Put our
   `gamemd.exe` 1.001 into `redalert2-recomp/game/`.
2. `host/lift.sh`: finds the functions and translates them. It runs on Windows and needs `pefile` and `capstone`.
3. `python -I tools/dialogs.py` in the recomp, also on Windows. `host/scene.sh` copies `work/dialogs.json`
   from Windows into the distribution on each run.
4. In the distribution as root: `host/setup-packages.sh`, then `host/game.sh`, which copies the game folder.
   `game.sh` names this machine's game folder. Adjust the path on other machines.
   `movmd03.mix` has to be there: without it the game says "cannot initialise, reinstall".
5. `python inject.py D:/my/retail-oracle/redalert2-recomp` puts the probe in. Repeat it after each lift and after each
   change of `probe.c`.
6. `host/build.sh`: Release with `-O1`. With the 2 GB memory cap of WSL the largest file, `recomp_0052.c`, does not
   survive three parallel jobs. Run the script again with `JOBS=1` (`WSLENV=JOBS`). After a change of `probe.c` alone
   it takes about a minute.
