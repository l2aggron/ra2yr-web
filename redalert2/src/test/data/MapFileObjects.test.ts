// preplaced-objects 1.3: the [Aircraft] reader takes its fields from retail's
// order (SPEC-HSCN-19). The line has no OnBridge field; the old reader took one
// from the fourth field from the end, which is Veterancy on a 12-field line.
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { MapFile } from '@/data/MapFile';

/** A MapFile whose [Aircraft] section is read by the real reader, with no other section needed. */
function readAircrafts(lines: string[]) {
    const ini = new IniFile(`[Aircraft]\n${lines.map((l, i) => `${i}=${l}`).join('\n')}\n`);
    const reader: any = Object.create(MapFile.prototype);
    reader.getSection = (name: string) => ini.getSection(name);
    MapFile.prototype.readAircrafts.call(reader);
    return reader.aircrafts as any[];
}

describe('[Aircraft] reader (SPEC-HSCN-19)', () => {
    test('AC-11 aircraft Veterancy=1 is not on a bridge', () => {
        // 12 fields: owner,type,health,x,y,facing,mission,tag,veterancy,group,autocreateNo,autocreateYes
        const [aircraft] = readAircrafts(['Americans,ORCA,256,82,84,192,Guard,None,1,-1,0,1']);
        expect(aircraft.veterancy).toBe(1);
        expect(aircraft.onBridge).toBe(false);
    });

    test('AC-11 no line is on a bridge, whatever its fourth field from the end holds', () => {
        const rows = readAircrafts([
            'Americans,ORCA,256,82,84,192,Guard,None,0,-1,1,1',
            'Americans,ORCA,256,82,84,192,Guard,None,0,-1,0,1,1,1',
        ]);
        expect(rows.map((a) => a.onBridge)).toEqual([false, false]);
    });

    test('AC-12 aircraft field positions: Veterancy is field 8 of a 12-field line', () => {
        const [aircraft] = readAircrafts(['Russians,HORNET,200,10,20,64,Guard,TAG1,2,3,0,1']);
        expect({
            owner: aircraft.owner, name: aircraft.name, health: aircraft.health, rx: aircraft.rx, ry: aircraft.ry,
            direction: aircraft.direction, tag: aircraft.tag, veterancy: aircraft.veterancy,
        }).toEqual({ owner: 'Russians', name: 'HORNET', health: 200, rx: 10, ry: 20, direction: 64, tag: 'TAG1', veterancy: 2 });
    });
});
