import { describe, expect, test } from 'bun:test';
import * as THREE from 'three';
import { IniSection } from '@/data/IniSection';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { Vehicle } from '@/engine/renderable/entity/Vehicle';

// Task yr-simple-deployer-retail: YR's [SCHP] carries `IsSimpleDeployer=yes`
// with no `Deployer=` key at all (rulesmd.ini), and TechnoTypeClass keeps the
// two as separate bytes (+0x8FA IsSimpleDeployer, +0x8F9 Deployer) - only
// TechnoClass::Mission_Guard @0x6F4A30 ORs them together to decide whether a
// unit CAN deploy at all.

function rules(entries: Record<string, string>, type: ObjectType = ObjectType.Vehicle): TechnoRules {
    const section = new IniSection('SCHP');
    for (const [key, value] of Object.entries(entries)) {
        section.set(key, value);
    }
    return new TechnoRules(type, section, 0, {});
}

describe('TechnoRules IsSimpleDeployer / Deployer (AC-1)', () => {
    test('IsSimpleDeployer=yes alone sets isSimpleDeployer without setting deployer', () => {
        const parsed = rules({ IsSimpleDeployer: 'yes' });
        expect((parsed as any).isSimpleDeployer).toBe(true);
        expect(parsed.deployer).toBe(false);
    });

    test('Deployer=yes alone sets deployer without setting isSimpleDeployer', () => {
        const parsed = rules({ Deployer: 'yes' });
        expect(parsed.deployer).toBe(true);
        expect((parsed as any).isSimpleDeployer).toBe(false);
    });

    test('neither key present leaves both flags false', () => {
        const parsed = rules({});
        expect(parsed.deployer).toBe(false);
        expect((parsed as any).isSimpleDeployer).toBe(false);
    });
});

describe('TechnoRules DeployToLand (AC-2)', () => {
    test('DeployToLand=yes is exposed as deployToLand', () => {
        expect((rules({ DeployToLand: 'yes' }) as any).deployToLand).toBe(true);
    });

    test('an absent DeployToLand key defaults to false', () => {
        expect((rules({}) as any).deployToLand).toBe(false);
    });
});

describe('TechnoRules DeployingAnim (AC-3)', () => {
    test('DeployingAnim=SCHPDEPL is exposed verbatim', () => {
        expect((rules({ DeployingAnim: 'SCHPDEPL' }) as any).deployingAnim).toBe('SCHPDEPL');
    });

    test('an absent DeployingAnim key leaves the field empty', () => {
        expect((rules({}) as any).deployingAnim).toBeFalsy();
    });
});

// AC-16/AC-17: while deployed, Vehicle.createMainObject must pull the body
// and turret voxels from the vehicle's own UnloadingClass entry (the Siege
// Chopper's [SCHD]) instead of its own image ([SCHP]).
describe('Vehicle body/turret voxel selection while deployed', () => {
    function tagged(tag: string) {
        return { tag };
    }

    function makeStub(deployed: boolean) {
        const voxelFiles = new Map<string, { tag: string }>([
            ['schp.vxl', tagged('schp-body')],
            ['schptur.vxl', tagged('schp-turret')],
            ['schd.vxl', tagged('schd-body')],
            ['schdtur.vxl', tagged('schd-turret')],
        ]);
        const vxlBuilderFactory = {
            create: (vxl: { tag: string }) => ({
                build: () => {
                    const obj = new THREE.Object3D();
                    obj.userData.tag = vxl.tag;
                    return obj;
                },
                getSection: () => undefined,
            }),
        };
        return {
            objectArt: {
                isVoxel: true,
                noHva: true,
                imageName: 'SCHP',
                turretOffset: undefined,
                rotors: undefined,
            },
            objectRules: {
                unloadingClass: 'SCHD',
                turretCount: 1,
                spawns: undefined,
                noSpawnAlt: undefined,
            },
            rules: {
                hasObject: (name: string) => name === 'SCHD',
                getObject: (name: string) => ({ imageName: 'SCHD' }),
            },
            gameObject: {
                name: 'SCHP',
                harvesterTrait: undefined,
                deployerTrait: { isDeployed: () => deployed },
                turretTrait: {},
                turretNo: 0,
            },
            voxels: { get: (file: string) => voxelFiles.get(file) },
            voxelAnims: { get: () => undefined },
            paletteRemaps: [],
            palette: {},
            vxlBuilderFactory,
            vxlBuilders: [] as any[],
        } as any;
    }

    test('AC-16: a deployed unit takes its body voxel from UnloadingClass', () => {
        const stub = makeStub(true);
        Vehicle.prototype.createMainObject.call(stub);
        expect(stub.mainVxl.userData.tag).toBe('schd-body');
    });

    test('AC-17: a deployed unit takes its turret voxel from UnloadingClass', () => {
        const stub = makeStub(true);
        Vehicle.prototype.createMainObject.call(stub);
        expect(stub.turret.userData.tag).toBe('schd-turret');
    });

    test('an undeployed unit still renders its own body and turret voxels', () => {
        const stub = makeStub(false);
        Vehicle.prototype.createMainObject.call(stub);
        expect(stub.mainVxl.userData.tag).toBe('schp-body');
        expect(stub.turret.userData.tag).toBe('schp-turret');
    });
});
