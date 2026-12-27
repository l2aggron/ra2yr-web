#!/usr/bin/env python3
"""Put the oracle probe into a lifted tree of redalert2-recomp. Run it again after each lift; it changes nothing twice.

Usage: python inject.py <redalert2-recomp>
"""
import pathlib
import re
import shutil
import sys

CALLS = {  # the call goes before the C of this instruction
    '0x0052FDD4': 'oracle_seed',
    '0x0055DEA9': 'oracle_frame',
}


def inject(text):
    """Return the text with the probe calls, and how many there are of each."""
    count = dict.fromkeys(CALLS.values(), 0)
    out = []
    for line in text.splitlines(keepends=True):
        found = re.search(r'/\* (0x[0-9A-F]{8}):', line)
        name = found and CALLS.get(found[1])
        if name:
            count[name] += 1
            call = '    { extern void %s(void); RECOMP_REGS_OUT(); %s(); RECOMP_REGS_IN(); }\n' % (name, name)
            if not out or out[-1] != call:
                out.append(call)
        out.append(line)
    return ''.join(out), count


def main():
    root = pathlib.Path(sys.argv[1])
    total = dict.fromkeys(CALLS.values(), 0)
    for path in sorted((root / 'src/recomp/gen').glob('recomp_*.c')):
        old = path.read_text(encoding='latin-1')
        new, count = inject(old)
        for name, n in count.items():
            total[name] += n
        if new != old:
            path.write_text(new, encoding='latin-1', newline='\n')
    if not all(total.values()):
        sys.exit('no call site found: %s' % total)
    shutil.copy(pathlib.Path(__file__).with_name('probe.c'), root / 'src/linux/oracle_probe.c')
    cmake = root / 'CMakeLists.txt'
    text = cmake.read_text(encoding='utf-8')
    if 'oracle_probe.c' not in text:
        cmake.write_text(text.replace('src/linux/main.c ', 'src/linux/main.c src/linux/oracle_probe.c ', 1), encoding='utf-8', newline='\n')
    print(total)


if __name__ == '__main__':
    main()
