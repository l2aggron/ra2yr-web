import * as THREE from 'three';
import { LaserFx } from '@/engine/renderable/fx/LaserFx';
import { describe, expect, test } from 'bun:test';
// Game/TechnoRules sit in an import cycle; loading HarvesterTrait first gives
// the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { TurretTrait } from '@/game/gameobject/trait/TurretTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifySpawn } from '@/game/gameobject/trait/interface/NotifySpawn';
import * as laser from '@/engine/renderable/fx/laserBeamColor';
const { laserBeamColor } = laser;

// Task yr-disk-spin-and-laser. Two symptoms on the Yuri Floating Disc, one
// cause each, neither of them the HVA animation path:
//   - disk.hva and disktur.hva are single-frame (88 bytes, one DUMMY01
//     section), so the disc never enters the HVA animation at all. Its spin is
//     [DISK] TurretSpins=yes, which nothing parsed.
//   - retail [DiskLaser] carries DiskLaser=yes with IsLaser commented out, and
//     the renderer only watched IsLaser.

// Verbatim from retail rulesmd.ini, trimmed to the keys under test.
const DISK_INI = `[DISK]
Turret=yes
TurretSpins=yes
ROT=100
Primary=DiskLaser
`;
const HTNK_INI = `[HTNK]
Turret=yes
ROT=5
`;
const DISK_LASER_INI = `[DiskLaser]
Damage=90
ROF=80
Range=7
Projectile=InvisibleAll
Speed=40
Warhead=DiskWH
Bright=yes
LaserInnerColor=216,0,184
LaserOuterColor=80,0,88
LaserOuterSpread=0,0,0
LaserDuration=15
DiskLaser=yes
OmniFire=yes
`;
const PRISM_SHOT_INI = `[PrismShot]
LaserOuterSpread=0,0,0
LaserDuration=15
IsLaser=true
IsHouseColor=true
`;
const LASER_FIRE2_INI = `[LaserFire2]
LaserInnerColor=255,0,0
LaserOuterColor=0,0,0
LaserDuration=15
IsLaser=true
`;
const VULCAN_INI = `[Vulcan]
Damage=15
ROF=20
`;

function technoRules(ini: string, name: string) {
    return new TechnoRules(ObjectType.Vehicle, new IniFile(ini).getSection(name), 0, {});
}
function weaponRules(ini: string, name: string) {
    return new WeaponRules(new IniFile(ini).getSection(name));
}

// A full turn is 256 retail facing steps; TurretSpins asks for 8 more each frame.
const SPIN_STEP_DEG = (8 * 360) / 256;

function spinningTurret(rules: any) {
    const trait = new TurretTrait();
    // Not a vehicle: these cases pin the spin and the plain turn, so the
    // idle return to the hull (task yr-turret-idle-return) stays out of them.
    const gameObject = { rules, direction: 0, isUnit: () => true, isVehicle: () => false };
    const game = { currentTick: 0, rules: { general: { guardAreaTargetingDelay: 36 } } };
    (trait as any)[NotifySpawn.onSpawn](gameObject);
    return {
        trait,
        tick: () => (trait as any)[NotifyTick.onTick](gameObject, game),
        facing: () => (trait as any).facing as number,
    };
}

describe('[DISK] TurretSpins (AC-1)', () => {
    test('the rules parser exposes TurretSpins, default false', () => {
        expect(technoRules(DISK_INI, 'DISK').turretSpins).toBe(true);
        expect(technoRules(HTNK_INI, 'HTNK').turretSpins).toBe(false);
    });

    test('a spinning turret advances 11.25 degrees every tick and wraps after 32', () => {
        const disc = spinningTurret(technoRules(DISK_INI, 'DISK'));
        const seen: number[] = [];
        for (let i = 0; i < 4; i++) {
            disc.tick();
            seen.push(disc.facing());
        }
        expect(seen).toEqual([SPIN_STEP_DEG, 2 * SPIN_STEP_DEG, 3 * SPIN_STEP_DEG, 4 * SPIN_STEP_DEG]);
        for (let i = 4; i < 32; i++) {
            disc.tick();
        }
        expect(disc.facing()).toBe(0);
    });

    test('the spin overrides an aim — a TurretSpins turret never points at anything', () => {
        const disc = spinningTurret(technoRules(DISK_INI, 'DISK'));
        (disc.trait as any).desiredFacing = 90;
        disc.tick();
        expect(disc.facing()).toBe(SPIN_STEP_DEG);
    });

    test('an ordinary turret still only turns toward its desired facing', () => {
        const rhino = spinningTurret(technoRules(HTNK_INI, 'HTNK'));
        rhino.tick();
        expect(rhino.facing()).toBe(0);
        (rhino.trait as any).desiredFacing = 90;
        rhino.tick();
        // ROT=5 -> 5/256 of a turn per tick.
        expect(rhino.facing()).toBeCloseTo((5 * 360) / 256, 10);
    });
});

describe('[DiskLaser] beam (AC-2)', () => {
    const houseColor = 0x00ff00;

    test('the rules parser exposes DiskLaser and the laser colours', () => {
        const disk = weaponRules(DISK_LASER_INI, 'DiskLaser');
        expect(disk.diskLaser).toBe(true);
        expect(disk.isLaser).toBe(false);
        expect(disk.laserInnerColor).toEqual([216, 0, 184]);
        expect(disk.laserOuterColor).toEqual([80, 0, 88]);
        const vulcan = weaponRules(VULCAN_INI, 'Vulcan');
        expect(vulcan.diskLaser).toBe(false);
        expect(vulcan.laserInnerColor).toEqual([]);
    });

    test('a DiskLaser weapon draws a beam in its own LaserInnerColor', () => {
        expect(laserBeamColor(weaponRules(DISK_LASER_INI, 'DiskLaser'), houseColor)).toBe(0xd800b8);
    });

    test('a weapon that is neither IsLaser nor DiskLaser draws no beam', () => {
        expect(laserBeamColor(weaponRules(VULCAN_INI, 'Vulcan'), houseColor)).toBeUndefined();
    });

    const prism = weaponRules(PRISM_SHOT_INI, 'PrismShot');
    test('AC-1 normalize twice and remove faint channels', () => {
        expect(laser.houseLaserColor(0x000500)).toBe(0x00f000);
        expect(laser.houseLaserColor(0x030401)).toBe(0x90c000);
        expect(laser.houseLaserColor(0x9428bd)).toBe(0x9300bc); // Purple
        expect(laser.houseLaserColor(0)).toBe(0xffffff);
    });
    test('AC-2 PrismShot halves normalized channels', () => {
        expect(laserBeamColor(prism, houseColor)).toBe(0x007800);
    });
    test('AC-3 support keeps full intensity', () => {
        expect(laserBeamColor(prism, houseColor, true)).toBe(0x00f000);
    });
    const tower = { firer: 'prism' as const, supportBeam: false, damage: 1.2, firepower: 1.2 };
    test('AC-4 widths depend on support above house firepower and firer type', () => {
        expect(laser.laserBeamRows(true, 0x780000, tower)?.length).toBe(7);
        expect(laser.laserBeamRows(true, 0x780000, { ...tower, damage: 3 })?.length).toBe(11);
        expect(laser.laserBeamRows(true, 0x780000, { ...tower, firer: 'unit', damage: 3 })?.length).toBe(5);
        expect(laser.laserBeamRows(true, 0xf00000, { ...tower, supportBeam: true, damage: 3 })?.length).toBe(7);
    });
    test('AC-4 other buildings and CometFragment keep the default thickness', () => {
        const widths = (['building', undefined] as const).map(firer =>
            laser.laserBeamRows(true, 0x780000, { ...tower, firer, damage: 3 })?.length);
        expect(widths).toEqual([3, 3]);
    });
    test('AC-5 symmetric pairs, saturation and cutoff', () => {
        expect(laser.laserCrossSection(0x402010, 3, false)).toEqual([
            0x080402, 0x100804, 0x201008, 0x402010, 0x201008, 0x100804, 0x080402,
        ]);
        expect(laser.laserCrossSection(0x801f00, 5, true)).toEqual([
            0x100300, 0x200700, 0x400f00, 0x801f00, 0xff3e00, 0x801f00,
            0xff3e00, 0x801f00, 0x400f00, 0x200700, 0x100300,
        ]);
        expect(laser.laserCrossSection(0x1f0000, 2, false)).toEqual([0, 0x0f0000, 0x1f0000, 0x0f0000, 0]);
    });
    test('AC-6 LaserFire2 and DiskLaser retain solid colours', () => {
        expect(laserBeamColor(weaponRules(LASER_FIRE2_INI, 'LaserFire2'), houseColor)).toBe(0xff0000);
        expect(laser.laserBeamRows(false, 0xff0000, tower)).toBeUndefined();
        expect(laser.laserBeamRows(false, 0xd800b8, tower)).toBeUndefined();
    });
});

test('AC-5 one textured line fades and releases its cross-section', () => {
    const camera = new THREE.OrthographicCamera();
    camera.userData.meshLineResolution = { width: 800, height: 600 };
    const fx = new LaserFx(camera, new THREE.Vector3(), new THREE.Vector3(1, 0, 0),
        new THREE.Color(0x402010), 1, 2, 0, [0x201008, 0x402010, 0x201008]);
    fx.create3DObject();
    const { uniforms } = fx.get3DObject()!.material as THREE.ShaderMaterial;
    expect(uniforms.lineWidth.value).toBe(6);
    // NDC spans two units per viewport.
    expect(uniforms.lineWidth.value * 600 / (2 * uniforms.resolution.value.y)).toBe(3);
    expect(uniforms.useMap.value).toBe(1);
    const map = uniforms.map.value;
    expect([...map.image.data]).toEqual([32, 16, 8, 255, 64, 32, 16, 255, 32, 16, 8, 255]);
    expect(map.magFilter).toBe(THREE.NearestFilter);
    let disposed = false;
    map.addEventListener('dispose', () => disposed = true);
    fx.update(1);
    fx.update(501);
    expect(uniforms.opacity.value).toBe(0.5);
    fx.dispose();
    expect(disposed).toBe(true);
});

test('AC-8 zoom scales retail rows and preserves solid beam width', () => {
    const camera = new THREE.OrthographicCamera();
    for (const rows of [undefined, [0, 0x780000, 0]]) {
        const fx = new LaserFx(camera, new THREE.Vector3(), new THREE.Vector3(1, 0, 0),
            new THREE.Color(), 1, 2, 0, rows);
        fx.create3DObject();
        const { uniforms } = fx.get3DObject()!.material as THREE.ShaderMaterial;
        const widths = [1, 1.27, 2].map((zoom, i) => {
            camera.zoom = zoom;
            fx.update(i + 1);
            return uniforms.lineWidth.value;
        });
        expect(widths).toEqual(rows ? [6, 6 * 1.27, 12] : [2, 2, 2]);
        fx.dispose();
    }
});

describe('the outer colour of a laser (retail 0x550260)', () => {
    test('the disc laser is one inner pixel between two outer ones', () => {
        expect(laser.laserSheathRows(weaponRules(DISK_LASER_INI, 'DiskLaser'))).toEqual([0x500058, 0xd800b8, 0x500058]);
    });
    test('a black outer colour and a house-coloured laser have no side lines', () => {
        expect(laser.laserSheathRows(weaponRules(LASER_FIRE2_INI, 'LaserFire2'))).toBeUndefined();
        expect(laser.laserSheathRows(weaponRules(PRISM_SHOT_INI, 'PrismShot'))).toBeUndefined();
    });
});
