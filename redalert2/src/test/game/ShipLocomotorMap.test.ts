import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { LocomotorType } from '@/game/type/LocomotorType';
import { LocomotorFactory } from '@/game/gameobject/locomotor/LocomotorFactory';
import { DriveLocomotor } from '@/game/gameobject/locomotor/DriveLocomotor';

// Task yr-naval-ship-locomotor (5.3c), AC-2; spec locomotors SPEC-LOCO-5.
//
// Retail ShipLocomotionClass (CLSID {2BEA74E1-7CCA-11d3-BE14-00104B62A16C},
// ILocomotion vtable 0x7F2D8C) is a copy of DriveLocomotionClass (vtable
// 0x7E7EB0): same-size copies of Process / While_Moving / Start_Of_Move and
// byte-identical track tables (point arrays 0x7E6258 vs 0x7F1320, raw tables
// 0x7E7B28 vs 0x7F2A40). The port therefore runs Ship on DriveLocomotor; the
// one Ship-only behaviour it models is the wake (ShipWakeTrailPlugin,
// SPEC-LOCO-27).
//
// The fixture is every section of the retail rulesmd.ini whose Locomotor= is
// the Ship CLSID -- 13 of them, no others -- with the line verbatim, so the
// `;` comment tails (`;{4A582741...}` = the Drive CLSID, `;<-Ship`) are read
// the way the game reads them. Source:
// kflow/sources/gamemd-decompile/cache/rulesmd.ini.
const SHIP_TYPES = `; rulesmd.ini:7073 [DEST], line 7112
[DEST]
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C}
; rulesmd.ini:7128 [DLPH], line 7164
[DLPH]
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C};{4A582741-9839-11d1-B709-00A024DDAFD1}
; rulesmd.ini:7184 [AEGIS], line 7234
[AEGIS]
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C};{4A582741-9839-11d1-B709-00A024DDAFD1}
; rulesmd.ini:7247 [CARRIER], line 7288
[CARRIER]
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C};{4A582741-9839-11d1-B709-00A024DDAFD1}
; rulesmd.ini:7950 [HYD], line 7984
[HYD]
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C};{4A582741-9839-11d1-B709-00A024DDAFD1}
; rulesmd.ini:7998 [SUB], line 8034
[SUB]
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C};{4A582741-9839-11d1-B709-00A024DDAFD1}
; rulesmd.ini:8048 [SQD], line 8092
[SQD]
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C};<-Ship
; rulesmd.ini:8116 [DRED], line 8158
[DRED]
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C};{4A582741-9839-11d1-B709-00A024DDAFD1}
; rulesmd.ini:8932 [BSUB], line 8971
[BSUB]
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C};{4A582741-9839-11d1-B709-00A024DDAFD1}
; rulesmd.ini:9115 [VLAD], line 9156
[VLAD]
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C};{4A582741-9839-11d1-B709-00A024DDAFD1}
; rulesmd.ini:10336 [CRUISE], line 10370
[CRUISE]
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C};{4A582741-9839-11d1-B709-00A024DDAFD1}
; rulesmd.ini:10390 [TUG], line 10424
[TUG]
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C};{4A582741-9839-11d1-B709-00A024DDAFD1}
; rulesmd.ini:10443 [CDEST], line 10478
[CDEST]
Locomotor={2BEA74E1-7CCA-11d3-BE14-00104B62A16C}
`;

const NAMES = ['DEST', 'DLPH', 'AEGIS', 'CARRIER', 'HYD', 'SUB', 'SQD', 'DRED', 'BSUB', 'VLAD', 'CRUISE', 'TUG', 'CDEST'];

describe('Ship-CLSID types run on DriveLocomotor (SPEC-LOCO-5)', () => {
    const ini = new IniFile(SHIP_TYPES);
    const factory = new LocomotorFactory({ rules: { general: {} } } as any);

    test('the fixture holds exactly the 13 stock Ship-CLSID sections', () => {
        expect(NAMES.length).toBe(13);
        for (const name of NAMES) {
            expect(ini.getSection(name)).toBeDefined();
        }
    });

    for (const name of NAMES) {
        test(`AC-2: ${name} parses as LocomotorType.Ship and gets a DriveLocomotor`, () => {
            const rules = new TechnoRules(ObjectType.Vehicle, ini.getSection(name) as any, 0, {} as any);
            expect(rules.locomotor).toBe(LocomotorType.Ship);
            const locomotor = factory.create({ rules, isVehicle: () => true } as any);
            expect(locomotor).toBeInstanceOf(DriveLocomotor);
        });
    }
});
