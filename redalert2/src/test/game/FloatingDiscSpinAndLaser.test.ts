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
import { laserBeamColor } from '@/engine/renderable/fx/laserBeamColor';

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

    test('the stock IsLaser weapons keep the colours they had', () => {
        // Prism is IsHouseColor; LaserFire2 declares the same red the renderer
        // used to hardcode. Neither changes with the colour lookup.
        expect(laserBeamColor(weaponRules(PRISM_SHOT_INI, 'PrismShot'), houseColor)).toBe(houseColor);
        expect(laserBeamColor(weaponRules(LASER_FIRE2_INI, 'LaserFire2'), houseColor)).toBe(0xff0000);
    });
});
