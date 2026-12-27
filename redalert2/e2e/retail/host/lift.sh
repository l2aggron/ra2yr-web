set -e
cd /d/my/retail-oracle/redalert2-recomp; T=../pcrecomp/tools; export PCRECOMP=../pcrecomp PYTHONIOENCODING=utf-8
mkdir -p work
python $T/pe/pe_analyze.py game/gamemd.exe --json work/pe_analysis.json
python $T/cpp/rtti.py game/gamemd.exe -o work/rtti.json --seeds work/rtti_seeds.json
[ -f work/functions.json ] || python $T/disasm/disasm32.py game/gamemd.exe -o work/functions.json --seed-functions work/rtti_seeds.json
python run_lift.py --all --target gamemd
echo LIFT-DONE
