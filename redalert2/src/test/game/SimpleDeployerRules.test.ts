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
            ['schpbarl.vxl', tagged('schp-barrel')],
            ['schd.vxl', tagged('schd-body')],
            ['schdtur.vxl', tagged('schd-turret')],
            ['schdbarl.vxl', tagged('schd-barrel')],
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
                turretTrait: { facing: 0 },
                turretNo: 0,
            },
            voxels: { get: (file: string) => voxelFiles.get(file) },
            voxelAnims: { get: () => undefined },
            paletteRemaps: [],
            palette: {},
            vxlBuilderFactory,
            vxlBuilders: [] as any[],
            tiltObj: new THREE.Object3D(),
            dirWrapObj: new THREE.Object3D(),
        } as any;
    }

    test('AC-16: a deployed unit takes its body voxel from UnloadingClass', () => {
        const stub = makeStub(true);
        Vehicle.prototype.createMainObject.call(stub);
        Vehicle.prototype.updateBodyVxl.call(stub);
        expect(stub.harvesterAltVxl.userData.tag).toBe('schd-body');
        expect(stub.harvesterAltVxl.visible).toBe(true);
        expect(stub.mainVxl.visible).toBe(false);
    });

    test('AC-17: a deployed unit takes its turret voxel from UnloadingClass', () => {
        const stub = makeStub(true);
        Vehicle.prototype.createMainObject.call(stub);
        Vehicle.prototype.updateBodyVxl.call(stub);
        expect(stub.deployedTurret.userData.tag).toBe('schd-turret');
        expect(stub.deployedTurret.visible).toBe(true);
        expect(stub.turret.visible).toBe(false);
    });

    test('an undeployed unit still renders its own body and turret voxels', () => {
        const stub = makeStub(false);
        Vehicle.prototype.createMainObject.call(stub);
        Vehicle.prototype.updateBodyVxl.call(stub);
        expect(stub.mainVxl.userData.tag).toBe('schp-body');
        expect(stub.mainVxl.visible).toBe(true);
        expect(stub.turret.userData.tag).toBe('schp-turret');
        expect(stub.turret.visible).toBe(true);
    });

    // Blocker (previous review round): the swap must happen live, from a
    // running game's deploy transition - not only for a unit spawned already
    // deployed. createMainObject builds both sets once; updateBodyVxl (which
    // Vehicle.update() calls every tick) is what actually swaps them.
    test('a live deploy swaps both body and turret to UnloadingClass without rebuilding the object', () => {
        const stub = makeStub(false);
        Vehicle.prototype.createMainObject.call(stub);
        Vehicle.prototype.updateBodyVxl.call(stub);
        expect(stub.mainVxl.visible).toBe(true);
        expect(stub.turret.visible).toBe(true);

        stub.gameObject.deployerTrait.isDeployed = () => true;
        Vehicle.prototype.updateBodyVxl.call(stub);

        expect(stub.mainVxl.visible).toBe(false);
        expect(stub.harvesterAltVxl.userData.tag).toBe('schd-body');
        expect(stub.harvesterAltVxl.visible).toBe(true);
        expect(stub.turret.visible).toBe(false);
        expect(stub.deployedTurret.userData.tag).toBe('schd-turret');
        expect(stub.deployedTurret.visible).toBe(true);
    });

    test('a live undeploy swaps back to the vehicle\'s own body and turret', () => {
        const stub = makeStub(true);
        Vehicle.prototype.createMainObject.call(stub);
        Vehicle.prototype.updateBodyVxl.call(stub);

        stub.gameObject.deployerTrait.isDeployed = () => false;
        Vehicle.prototype.updateBodyVxl.call(stub);

        expect(stub.mainVxl.visible).toBe(true);
        expect(stub.harvesterAltVxl.visible).toBe(false);
        expect(stub.turret.visible).toBe(true);
        expect(stub.deployedTurret.visible).toBe(false);
    });

    // Previous review round: the deployed turret/barrel were added as siblings
    // but never rotated/pitched, so a deployed unit's SCHD turret stayed frozen
    // at rotation 0 while it tracked and fired at targets off to the side.
    test('AC-17 follow-up: the deployed turret and barrel track the same facing as the live one', () => {
        const stub = makeStub(true);
        Vehicle.prototype.createMainObject.call(stub);
        Vehicle.prototype.updateBodyVxl.call(stub);

        stub.gameObject.turretTrait.facing = 90;
        Vehicle.prototype.updateVxlRotation.call(stub, 0, true);

        expect(stub.deployedTurret.rotation.y).toBe(stub.turret.rotation.y);
        expect(stub.deployedTurret.rotation.y).not.toBe(0);
        expect(stub.deployedBarrel.rotation.y).toBe(stub.barrel.rotation.y);
        expect(stub.deployedBarrel.rotation.x).toBe(stub.barrel.rotation.x);
    });
});
