import { describe, expect, test } from 'bun:test';
// MoveTask <-> harvester tasks form an import cycle; load HarvesterTrait first.
import '@/game/gameobject/trait/HarvesterTrait';
import * as THREE from 'three';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { DeathType } from '@/game/gameobject/common/DeathType';

(globalThis as any).window ??= globalThis;
(globalThis as any).THREE ??= THREE;
const { Vehicle } = await import('@/engine/renderable/entity/Vehicle');

// Task yr-crush-retail-gaps (5.3g), AC-7, AC-8.
//
// Retail 0x746D60 -> 0x738680 (gamemd.exe.c:679162-679223): a crushed vehicle
// plays one random entry of its type's Explosion= list at its position; with
// Explodes=yes, or the EXPLODES ability (10) of an elite unit, it plays the
// last entry instead. The crush fires no death
// weapon, so a type with a Warhead-carrying DeathWeapon still gets the anim.
// Ini excerpt: rulesmd.ini [DTRUCK] Explosion=, Explodes=yes, DeathWeapon=.

const DTRUCK = `[DTRUCK]
Explosion=TWLT070,S_BANG48,S_BRNL58,S_CLSN58,S_TUMU60
Explodes=yes
DeathWeapon=DemoTruckSpecial
`;
const GRIZZLY = `[MTNK]
Explosion=TWLT070,S_BANG48,S_BRNL58
`;

const rules = (ini: string, name: string): any =>
    new TechnoRules(ObjectType.Vehicle, new IniFile(ini).getSection(name) as any, 0, {} as any);

function crush(objectRules: any, explodes: boolean = objectRules.explodes) {
    const position = new THREE.Vector3(120, 4, 360);
    const anims: { name: string; at: THREE.Vector3 }[] = [];
    const renderable: any = Object.assign(Object.create(Vehicle.prototype), {
        objectRules,
        plugins: [],
        ambientSound: undefined,
        withPosition: { getPosition: () => position },
        get3DObject: () => ({}),
        gameObject: {
            isDestroyed: true,
            isVehicle: () => true,
            deathType: DeathType.Crush,
            explodes,
        },
    });
    const manager = {
        createTransientAnim: (name: string, cb?: (a: any) => void) => {
            const at = new THREE.Vector3();
            cb?.({ setPosition: (p: THREE.Vector3) => at.copy(p) });
            anims.push({ name, at });
            return {};
        },
    };
    renderable.onRemove(manager);
    return { anims, position };
}

describe('crushed vehicle Explosion= anim (0x738680)', () => {
    test('AC-7: a crushed vehicle creates one transient anim from its Explosion= list at its position', () => {
        const mtnk = rules(GRIZZLY, 'MTNK');
        expect(mtnk.explodes).toBe(false);
        const { anims, position } = crush(mtnk);
        expect(anims.length).toBe(1);
        expect(mtnk.explosion).toContain(anims[0].name);
        expect(anims[0].at.equals(position)).toBe(true);
    });

    test('AC-8: a crushed vehicle that explodes uses the last Explosion= entry', () => {
        const dtruck = rules(DTRUCK, 'DTRUCK');
        expect(dtruck.explodes).toBe(true);
        for (let i = 0; i < 20; i++) {
            const { anims } = crush(dtruck);
            expect(anims.map((a) => a.name)).toEqual(['S_TUMU60']);
        }
    });

    test('AC-8: an elite vehicle with the EXPLODES ability uses the last entry though its type has no Explodes=', () => {
        const mtnk = rules(GRIZZLY, 'MTNK');
        expect(mtnk.explodes).toBe(false);
        for (let i = 0; i < 20; i++) {
            const { anims } = crush(mtnk, true);
            expect(anims.map((a) => a.name)).toEqual(['S_BRNL58']);
        }
    });
});

test('built walls: a crushed wall goes without an Explosion= anim, a shot wall keeps it', async () => {
    const { Building } = await import('@/engine/renderable/entity/Building');
    const shown = (wall: boolean, deathType: DeathType) => {
        let anims = 0;
        const renderable: any = Object.assign(Object.create(Building.prototype), {
            objectRules: { wall, explosion: ['TWLT070'] }, plugins: [], animSounds: new Map(),
            gameObject: { isDestroyed: true, deathType }, createExplosionAnims: () => anims++,
        });
        renderable.onRemove({});
        return anims;
    };
    expect([shown(true, DeathType.Crush), shown(true, DeathType.Demolish), shown(false, DeathType.Crush)]).toEqual([0, 1, 1]);
});
