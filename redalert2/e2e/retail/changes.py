#!/usr/bin/env python3
"""Print the frames of an oracle result where a field changes.

Usage: python changes.py RESULT.jsonl [FIELD ...]        default: health mission limbo
"""
import json
import sys


def main():
    fields = sys.argv[2:] or ['health', 'mission', 'limbo']
    last = {}
    with open(sys.argv[1], encoding='utf-8') as lines:
        for line in lines:
            row = json.loads(line)
            now = {o['name'] or '%s#%d' % (o['type'], o['id']): o for o in row['objects']}
            for name in sorted(last.keys() - now.keys()):
                print(row['frame'], name, 'gone')
                del last[name]
            for name, o in now.items():
                new = {f: o[f] for f in fields if f in o}
                old = last.get(name, {})
                diff = ['%s %s -> %s' % (f, old.get(f, ''), v) for f, v in new.items() if old.get(f) != v]
                if diff:
                    print(row['frame'], name, 'cell %d,%d z %d' % (o['x'] // 256, o['y'] // 256, o['z']), '; '.join(diff))
                last[name] = new


if __name__ == '__main__':
    main()
