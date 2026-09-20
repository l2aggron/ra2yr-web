import { describe, expect, test } from 'bun:test';
// AttackTrait / Weapon sit in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { Projectile } from '@/game/gameobject/Projectile';
import { WeaponType } from '@/game/WeaponType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { MagnetizedTrait } from '@/game/gameobject/trait/MagnetizedTrait';

// Task yr-magnetron-drop-on-lifter-cell (relift-refusal). Retail's capture
// branch in BulletClass::Detonate 0x4690B0 requires target->+0x6AD == 0
// before it will run ImbueLocomotor 0x710000 at all - and that flag stays
// set for the WHOLE piggyback, including the fall: ReleaseLocomotor 0x70FEE0
// never clears it, only End_Piggyback 0x54DA50 does, on landing.
// MagnetizedTrait.isActive() mirrors the flag: refresh()/letGo() leave it
// true, and only land() (via reset()) turns it off.

const ROF = 20;

/** A minimal ObjectPosition stand-in, just enough for Projectile.detonate. */
function fakePosition(rx: number, ry: number) {
    const tile = { rx, ry, z: 0, rampType: 0, landType: 0, onBridgeLandType: undefined };
    return {
        tileElevation: 0,
        get tile() { return tile; },
        getMapPosition: () => ({ x: 0, y: 0 }),
    };
}

/**
 * The IsLocomotor branch of Projectile.detonate, driven directly - everything
 * it touches before and after the branch is stubbed to a no-op, mirroring
 * Magnetron.test.ts's detonateBeamOn.
 */
function detonateLocomotorBeamOn(target: any, shooter: any) {
    const projectile: any = Object.create(Projectile.prototype);
    projectile.rules = { shrapnelCount: 0, shrapnelWeapon: undefined };
    projectile.fromObject = shooter;
    projectile.fromPlayer = shooter.owner;
    projectile.fromWeapon = {
        type: WeaponType.Primary,
        rules: { rof: ROF, damage: 5000, limboLaunch: false },
        warhead: {
            rules: { isLocomotor: true },
            canDamage: () => true,
        },
    };
    projectile.baseDamageMultiplier = 1;
    projectile.veteranDamageMult = 1;
    projectile.position = fakePosition(0, 0);
    Object.defineProperty(projectile, 'tile', { get: () => projectile.position.tile });
    Object.defineProperty(projectile, 'tileElevation', { get: () => 0 });
    projectile.collisionHelper = { computeDetonationZone: () => ZoneType.Ground };
    projectile.target = { obj: target, tile: projectile.position.tile };
    const game: any = {
        destroyObject: () => undefined,
        // isPrismSupportBeam reads this even though the weapon here is
        // Primary, not Secondary, and so never actually reaches it.
        rules: { general: { prism: { type: 'GAPRIS' } } },
    };
    projectile.detonate(game);
}

function fakeShooter(id: number) {
    return { id, name: 'TELE', owner: { name: 'yuri' }, isDestroyed: false };
}

describe('AC-7: the capture branch does not resume the hold on an already-falling victim', () => {
    test('a second beam hit while the victim is falling after release never calls refresh', () => {
        const refreshCalls: any[] = [];
        // isActive() true is exactly the "already falling after release" state:
        // MagnetizedTrait keeps `active` true from refresh() all the way through
        // the fall, clearing it only in land()'s reset().
        const target: any = {
            id: 9,
            isDestroyed: false,
            isVehicle: () => true,
            isAircraft: () => false,
            invulnerableTrait: { isActive: () => false },
            magnetizedTrait: {
                isActive: () => true,
                refresh: (...args: any[]) => refreshCalls.push(args),
            },
        };
        detonateLocomotorBeamOn(target, fakeShooter(3));
        expect(refreshCalls).toHaveLength(0);
    });
});

describe('a beam that lands on an ineligible target still frees the firer\'s own previous victim', () => {
    test('the previous victim is released even though the new target is refused by the AC-7 gate', () => {
        // Retail releases the firer's CURRENT victim before it even tests the
        // new target for capture (BulletClass::Detonate 0x4690B0:227-229), so
        // this must not wait for shouldLetGo() to catch up a tick later.
        const previousTrait = new MagnetizedTrait();
        const previous: any = {
            id: 5,
            isDestroyed: false,
            isVehicle: () => true,
            isAircraft: () => false,
            magnetizedTrait: previousTrait,
        };
        const lifter = fakeShooter(1);
        previousTrait.refresh(previous, {}, lifter, { rules: { isMagBeam: true } });
        expect(previousTrait.isActive()).toBe(true);
        expect(previousTrait.getLifter()).toBe(lifter);
        expect((lifter as any).magnetronVictim).toBe(previous);

        // The same Magnetron's beam now lands on a DIFFERENT target that the
        // AC-7 gate refuses (already falling), so refresh() never runs for it.
        const fallingTarget: any = {
            id: 9,
            isDestroyed: false,
            isVehicle: () => true,
            isAircraft: () => false,
            invulnerableTrait: { isActive: () => false },
            magnetizedTrait: { isActive: () => true, refresh: () => undefined },
        };
        detonateLocomotorBeamOn(fallingTarget, lifter);

        // The old victim must be let go on this same hit, not left held.
        expect(previousTrait.getLifter()).toBeUndefined();
        expect((lifter as any).magnetronVictim).toBeUndefined();
    });
});

describe("AC-8: a falling victim never becomes the new shooter's magnetronVictim", () => {
    test('the real MagnetizedTrait link is not re-formed on the branch that must not run', () => {
        const trait = new MagnetizedTrait();
        const target: any = {
            id: 9,
            isDestroyed: false,
            isVehicle: () => true,
            isAircraft: () => false,
            invulnerableTrait: { isActive: () => false },
            magnetizedTrait: trait,
        };
        const firstLifter: any = { id: 1, owner: { name: 'yuri' }, isDestroyed: false };
        // Lift, then release: retail's ReleaseLocomotor starts the fall but
        // does not end the piggyback, so isActive() stays true.
        trait.refresh(target, {}, firstLifter, { rules: { isMagBeam: true } });
        expect(trait.isActive()).toBe(true);
        trait.letGo();
        expect(trait.isActive()).toBe(true);

        // A second, different Magnetron's beam lands on the still-falling victim.
        const secondLifter = fakeShooter(2);
        detonateLocomotorBeamOn(target, secondLifter);

        // TechnoClass::ImbueLocomotor 0x710000 is the only place that links a
        // lifter's +0x2AC to a victim; on this branch it must never run, so the
        // second shooter must never pick up the victim as its magnetronVictim.
        expect((secondLifter as any).magnetronVictim).toBeUndefined();
    });
});
