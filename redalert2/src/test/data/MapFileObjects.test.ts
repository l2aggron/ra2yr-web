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

/** The four object readers over one map text, run by the real MapFile methods. */
function readObjects(sections: string) {
    const ini = new IniFile(sections);
    const reader: any = Object.create(MapFile.prototype);
    reader.getSection = (name: string) => ini.getSection(name);
    MapFile.prototype.readStructures.call(reader, ini.getSection('Structures') ?? new IniFile('[Structures]\n').getSection('Structures'));
    MapFile.prototype.readVehicles.call(reader);
    MapFile.prototype.readInfantries.call(reader);
    MapFile.prototype.readAircrafts.call(reader);
    return reader;
}

describe('object readers take their numbers with atoi (SPEC-HSCN-60)', () => {
    // Retail reads every numeric field with CRT atoi: structures c:67745-67785, units c:686284-686337,
    // infantry c:241523-241576, aircraft c:24182-24222. Garbage gives 0, leading digits are kept.
    const sections = [
        '[Structures]', '0=Neutral,GAPOWR,abc,10x,20,64y,None,1,0,q1,0,0,None,None,None,1,0',
        '1=Neutral,GAPOWR,128x,10,20,0,None,1,0,0,0,0,None,None,None,1,0',
        '[Units]', '0=Neutral,HTNK,abc,1e1,0x14,9z,Guard,None,1e2,-1,0,-1,0,1,1',
        '[Infantry]', '0=Neutral,E1,128x, 7,8,2q,Guard,32.5,None,veteran,-1,0,0,1,1',
        '[Aircraft]', '0=Neutral,ORCA,,5,6,,Guard,None,200x,-1,0,1',
        '',
    ].join('\n');

    test('1.3b AC-12 a non-numeric field reads as 0, never NaN', () => {
        const r = readObjects(sections);
        expect([r.structures[0].health, r.vehicles[0].health, r.aircrafts[0].health]).toEqual([0, 0, 0]);
        expect([r.structures[0].poweredOn, r.infantries[0].veterancy, r.aircrafts[0].direction]).toEqual([false, 0, 0]);
    });

    test('1.3b AC-13 leading digits are kept: HEALTH 128x reads as 128, and every numeric field the same way', () => {
        const r = readObjects(sections);
        expect(r.structures[1].health).toBe(128);
        expect(r.infantries[0].health).toBe(128);
        expect({ rx: r.structures[0].rx, dir: r.vehicles[0].direction, x: r.vehicles[0].rx, y: r.vehicles[0].ry, vet: r.vehicles[0].veterancy })
            .toEqual({ rx: 10, dir: 9, x: 1, y: 0, vet: 1 });
        expect({ rx: r.infantries[0].rx, sub: r.infantries[0].subCell, dir: r.infantries[0].direction }).toEqual({ rx: 7, sub: 2, dir: 32 });
        expect(r.aircrafts[0].veterancy).toBe(200);
    });
});

describe('1.6b team fields of the object lines (SPEC-TEAM-47)', () => {
    // Retail reads Group with atoi into +0x214 and the two Recruitable marks as atoi != 0 into
    // +0x421 (A) and +0x422 (B): units c:686323-686352, infantry c:241574-241593, aircraft
    // c:24220-24228. A missing field leaves the constructor value: Group -1, A and B on.
    const sections = [
        '[Units]', '0=Neutral,HTNK,256,10,10,64,Guard,None,0,3,0,-1,0,1', '1=Neutral,HTNK,256,10,11,64,Guard,None,0,-1,0,-1',
        '[Infantry]', '0=Neutral,E1,256,7,8,2,Guard,32,None,0,3,0,0,1', '1=Neutral,E1,256,7,9,2,Guard,32,None',
        '[Aircraft]', '0=Neutral,ORCA,256,5,6,0,Guard,None,0,3,0,1', '1=Neutral,ORCA,256,5,7,0,Guard,None,0',
        '',
    ].join('\n');
    const fields = (o: any) => ({ group: o.group, a: o.recruitableA, b: o.recruitableB });

    test('1.6b AC-46 a [Units] line with fields 9/12/13 = 3,0,1', () => {
        const r = readObjects(sections);
        expect(fields(r.vehicles[0])).toEqual({ group: 3, a: false, b: true });
        expect(fields(r.vehicles[1])).toEqual({ group: -1, a: true, b: true });
    });

    test('1.6b AC-47 an [Infantry] line with fields 10/12/13 = 3,0,1', () => {
        const r = readObjects(sections);
        expect(fields(r.infantries[0])).toEqual({ group: 3, a: false, b: true });
        expect(fields(r.infantries[1])).toEqual({ group: -1, a: true, b: true });
    });

    test('1.6b AC-48 an [Aircraft] line with fields 9/10/11 = 3,0,1', () => {
        const r = readObjects(sections);
        expect(fields(r.aircrafts[0])).toEqual({ group: 3, a: false, b: true });
        expect(fields(r.aircrafts[1])).toEqual({ group: -1, a: true, b: true });
    });
});
