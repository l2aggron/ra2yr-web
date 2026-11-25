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

// Task yr-deacceleration-factor (5.3v), AC-2 and AC-3.
//
// Retail reads DeaccelerationFactor, but both consumers (Drive 0x4B0F20, Ship
// 0x6A05F0) sit behind Accelerates. [DRON], [CAOS] and [SMIN] set
// Accelerates=false and use the Drive locomotor, so the key does nothing for
// them (5.3zb reads it for Accelerates=yes types). This test pins the two facts that
// make it inert: Accelerates parses false, and the type runs on DriveLocomotor.
//
// The fixture lines are verbatim from the retail rulesmd.ini (comment tails
// included); the leading comment gives the source line. Source:
// kflow/sources/gamemd-decompile/cache/rulesmd.ini.
const INERT_TYPES = `[DRON]
; rulesmd.ini:7603
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1};<-drive   mech->{55D141B8-DB94-11d1-AC98-006008055BB5}
; rulesmd.ini:7614
AccelerationFactor=5 ; really fast
; rulesmd.ini:7615
DeaccelerationFactor=5 ; This is TS's mizspelingg knot min
; rulesmd.ini:7620
Accelerates=false
[CAOS]
; rulesmd.ini:8795
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1};<-drive   mech->{55D141B8-DB94-11d1-AC98-006008055BB5}
; rulesmd.ini:8806
AccelerationFactor=5 ; really fast
; rulesmd.ini:8807
DeaccelerationFactor=5 ; This is TS's mizspelingg knot min
; rulesmd.ini:8812
Accelerates=false
[SMIN]
; rulesmd.ini:9078
Locomotor={4A582741-9839-11d1-B709-00A024DDAFD1} ;drive locomotor
; rulesmd.ini:9103
DeaccelerationFactor=.2 ; This is TS's mizspelingg knot min
; rulesmd.ini:9104
Accelerates=false
`;

describe('DeaccelerationFactor is inert for DRON, CAOS, SMIN (Accelerates=false on Drive)', () => {
    const ini = new IniFile(INERT_TYPES);
    const factory = new LocomotorFactory({ rules: { general: {} } } as any);

    for (const name of ['DRON', 'CAOS', 'SMIN']) {
        const make = () => new TechnoRules(ObjectType.Vehicle, ini.getSection(name) as any, 0, {} as any);

        test(`AC-2: ${name} parses Accelerates=false`, () => {
            expect(make().accelerates).toBe(false);
        });

        test(`AC-3: ${name} is a Drive-CLSID type and gets a DriveLocomotor`, () => {
            const rules = make();
            expect(rules.locomotor).toBe(LocomotorType.Vehicle);
            const locomotor = factory.create({ rules, isVehicle: () => true } as any);
            expect(locomotor).toBeInstanceOf(DriveLocomotor);
        });
    }
});
