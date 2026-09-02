import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { MagnetizedTrait } from '@/game/gameobject/trait/MagnetizedTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { Coords } from '@/game/Coords';
import { IniFile } from '@/data/IniFile';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { AudioVisualRules } from '@/game/rules/AudioVisualRules';
import { LandType } from '@/game/type/LandType';
import { Projectile } from '@/game/gameobject/Projectile';
import { WeaponType } from '@/game/WeaponType';

// Task yr-magnetron-lift. Retail [MagneticBeam]/[LocomotorBeam] piggyback the
// jumpjet locomotor onto the victim, so the lift height, climb rate and pull
// speed come from the victim's own Jumpjet* rules ([JumpjetControls] defaults).

const ROF = 20;

function fakeTile(rx: number, ry: number) {
    return { rx, ry, z: 0, rampType: 0, landType: LandType.Clear, onBridgeLandType: undefined };
}

function fakeMap() {
    const occupied = new Set<any>();
    const updated: any[] = [];
    return {
        occupied,
        updated,
        isWithinHardBounds: () => true,
        tileOccupation: {
            occupyTileRange: (_tile: any, obj: any) => occupied.add(obj),
            unoccupyTileRange: (_tile: any, obj: any) => occupied.delete(obj),
            isTileOccupiedBy: (_tile: any, obj: any) => occupied.has(obj),
        },
        technosByTile: { updateObject: (obj: any) => updated.push(obj) },
    };
}

function fakeGame(overrides: { fallingDamageMultiplier?: number; currentStrengthDamage?: boolean } = {}) {
    const map = fakeMap();
    return {
        map,
        rules: {
            general: {
                fallingDamageMultiplier: overrides.fallingDamageMultiplier ?? 1,
                currentStrengthDamage: overrides.currentStrengthDamage ?? true,
            },
        },
    };
}

/** A minimal ObjectPosition stand-in: leptons in, world/tile out. */
function fakePosition(rx: number, ry: number) {
    let x = rx * Coords.LEPTONS_PER_TILE + Coords.LEPTONS_PER_TILE / 2;
    let y = ry * Coords.LEPTONS_PER_TILE + Coords.LEPTONS_PER_TILE / 2;
    let tile = fakeTile(rx, ry);
    return {
        tileElevation: 0,
        get tile() { return tile; },
        getMapPosition: () => ({ x, y }),
        moveToLeptons: (leptons: { x: number; y: number }) => {
            x = leptons.x;
            y = leptons.y;
            const nrx = Math.floor(x / Coords.LEPTONS_PER_TILE);
            const nry = Math.floor(y / Coords.LEPTONS_PER_TILE);
            if (nrx !== tile.rx || nry !== tile.ry) {
                tile = fakeTile(nrx, nry);
            }
        },
    };
}

function fakeVictim(opts: { strength?: number; hitPoints?: number; rx?: number; ry?: number } = {}) {
    const damage: { amount: number; source: any }[] = [];
    let moveDisabled = false;
    let attackDisabled = false;
    const victim: any = {
        id: 7,
        name: 'HTNK',
        isSpawned: true,
        isDestroyed: false,
        zone: ZoneType.Ground,
        onBridge: false,
        rules: {
            strength: opts.strength ?? 400,
            jumpjetHeight: 500,
            jumpjetClimb: 5,
            jumpjetCrash: 5,
            jumpjetSpeed: 14,
        },
        position: fakePosition(opts.rx ?? 0, opts.ry ?? 0),
        get tile() { return victim.position.tile; },
        moveTrait: {
            isDisabled: () => moveDisabled,
            setDisabled: (value: boolean) => { moveDisabled = value; },
        },
        attackTrait: {
            isDisabled: () => attackDisabled,
            setDisabled: (value: boolean) => { attackDisabled = value; },
        },
        healthTrait: {
            getHitPoints: () => opts.hitPoints ?? 300,
            inflictDamage: (amount: number, source: any) => damage.push({ amount, source }),
        },
        damage,
    };
    return victim;
}

function fakeLifter(rx = 6, ry = 0) {
    const owner = { name: 'yuri' };
    const weapon = { rules: { rof: ROF, name: 'MagneticBeam', isMagBeam: true } };
    return {
        id: 3,
        name: 'TELE',
        owner,
        isSpawned: true,
        isDestroyed: false,
        primaryWeapon: weapon,
        position: fakePosition(rx, ry),
        weapon,
    };
}

function tick(trait: MagnetizedTrait, victim: any, count: number) {
    for (let i = 0; i < count; i++) {
        (trait as any)[NotifyTick.onTick](victim);
    }
}

describe('magnetron rules (AC-5)', () => {
    test('IsMagBeam, MagnaBeamColor and the two [General] Magnetron keys parse', () => {
        // The [General] keys GeneralRules refuses to default.
        const required = '[General]\nParadropPlane=PDPLANE\nPrerequisitePower=GAPOWR\nPrerequisiteFactory=GAWEAP\nPrerequisiteBarracks=GAPILE\nPrerequisiteRadar=GAAIRC\nPrerequisiteTech=GATECH\nPrerequisiteProc=GAREFN\n';
        const ini = new IniFile(required +
            'FallingDamageMultiplier=1.0\nCurrentStrengthDamage=yes\n' +
            '[MagneticBeam]\nDamage=5000\nROF=20\nWarhead=LocomotorBeam\nIsMagBeam=yes\n' +
            '[AudioVisual]\nMagnaBeamColor=255,200,255\n');
        const general = new GeneralRules();
        general.readIni(ini.getSection('General') as any);
        expect(general.fallingDamageMultiplier).toBe(1);
        expect(general.currentStrengthDamage).toBe(true);

        const plain = new GeneralRules();
        plain.readIni(new IniFile(required).getSection('General') as any);
        expect(plain.fallingDamageMultiplier).toBe(1);
        expect(plain.currentStrengthDamage).toBe(false);

        const weapon = new WeaponRules(ini.getSection('MagneticBeam') as any);
        expect(weapon.isMagBeam).toBe(true);
        expect(new WeaponRules(new IniFile('[Vulcan]\nDamage=20\n').getSection('Vulcan') as any).isMagBeam).toBe(false);

        const audioVisual = new AudioVisualRules().readIni(ini.getSection('AudioVisual') as any);
        expect(audioVisual.magnaBeamColor).toEqual([255, 200, 255]);
    });
});

describe('the lift (AC-1)', () => {
    test('the victim leaves its cell for the air and climbs', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = fakeLifter();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        const trait = new MagnetizedTrait();

        trait.refresh(victim, game, lifter, lifter.weapon);
        expect(trait.isActive()).toBe(true);
        expect(victim.zone).toBe(ZoneType.Air);
        expect(game.map.occupied.has(victim)).toBe(false);

        tick(trait, victim, 1);
        expect(victim.position.tileElevation).toBeGreaterThan(0);
    });

    test('it climbs to the jumpjet cruise height and no further', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        // Far enough that the drag cannot reach it and end the hold first.
        const lifter = fakeLifter(60);
        const trait = new MagnetizedTrait();
        const cruise = Coords.worldToTileHeight(victim.rules.jumpjetHeight);

        // Refresh on every ROF boundary, the way the beam does.
        for (let i = 0; i < 400; i++) {
            if (i % ROF === 0) {
                trait.refresh(victim, game, lifter, lifter.weapon);
            }
            tick(trait, victim, 1);
        }
        expect(victim.position.tileElevation).toBeCloseTo(cruise, 6);
    });

    test('a held victim can neither move nor fire', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, fakeLifter(), undefined);
        expect(victim.moveTrait.isDisabled()).toBe(true);
        expect(victim.attackTrait.isDisabled()).toBe(true);
    });
});

describe('the pull (AC-2)', () => {
    /** Ticks the hold until the victim is past half height, where the drag starts. */
    function liftToCruisingHeight(trait: MagnetizedTrait, victim: any, game: any, lifter: any) {
        const half = Coords.worldToTileHeight(victim.rules.jumpjetHeight) / 2;
        let i = 0;
        while (victim.position.tileElevation < half) {
            if (i++ % ROF === 0) {
                trait.refresh(victim, game, lifter, lifter.weapon);
            }
            tick(trait, victim, 1);
        }
        return i;
    }

    test('the victim holds still until it is halfway up, then comes in a jumpjet step a tick', () => {
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0 });
        const lifter = fakeLifter(60);
        const trait = new MagnetizedTrait();
        const distance = () => lifter.position.getMapPosition().x - victim.position.getMapPosition().x;

        trait.refresh(victim, game, lifter, lifter.weapon);
        const start = distance();
        tick(trait, victim, 1);
        expect(distance()).toBe(start);

        liftToCruisingHeight(trait, victim, game, lifter);
        const before = distance();
        tick(trait, victim, 1);
        expect(before - distance()).toBeCloseTo(victim.rules.jumpjetSpeed, 6);
    });

    test('the drag re-indexes the victim when it crosses a tile', () => {
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0 });
        const lifter = fakeLifter(60);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        liftToCruisingHeight(trait, victim, game, lifter);
        const startTile = victim.tile;
        // 256 leptons of tile at 14 leptons a tick, from half a tile in.
        for (let i = 0; i < 19; i++) {
            trait.refresh(victim, game, lifter, lifter.weapon);
            tick(trait, victim, 1);
        }
        expect(victim.tile).not.toBe(startTile);
        expect(game.map.updated).toContain(victim);
        // Still out of every cell while airborne.
        expect(game.map.occupied.has(victim)).toBe(false);
    });

    test('a move step that re-claims the cell mid-hold is undone on the next tick', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = fakeLifter();
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        // What MoveTrait.handleTileChange does when a MoveTask finishes the
        // waypoint it was already on.
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        tick(trait, victim, 1);
        expect(game.map.occupied.has(victim)).toBe(false);
    });

    test('arriving over the lifter ends the hold and drops the victim', () => {
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0 });
        const lifter = fakeLifter(2);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        for (let i = 1; i < 600; i++) {
            // The beam keeps firing; only arrival should end the hold.
            if (i % ROF === 0 && trait.getLifter()) {
                trait.refresh(victim, game, lifter, lifter.weapon);
            }
            tick(trait, victim, 1);
        }
        // Dropped, not still hanging there being refreshed.
        expect(trait.isActive()).toBe(false);
        const gap = lifter.position.getMapPosition().x - victim.position.getMapPosition().x;
        expect(Math.abs(gap)).toBeLessThanOrEqual(20);
        expect(victim.damage).toHaveLength(1);
    });
});

describe('the drop (AC-3)', () => {
    test('the hold lapses one tick after the beam ROF and the victim falls', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = fakeLifter(60);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);

        tick(trait, victim, ROF);
        expect(trait.getLifter()).toBe(lifter);
        tick(trait, victim, 1);
        expect(trait.getLifter()).toBeUndefined();
        expect(trait.isActive()).toBe(true);
    });

    test('a weapon without IsMagBeam lifts without drawing a beam', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = fakeLifter(60);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, { rules: { rof: ROF, isMagBeam: false } });
        expect(trait.isActive()).toBe(true);
        expect(trait.getLifter()).toBeUndefined();
    });

    test('landing costs FallingDamageMultiplier x current strength and frees the victim', () => {
        const game = fakeGame({ fallingDamageMultiplier: 1, currentStrengthDamage: true });
        const victim = fakeVictim({ strength: 400, hitPoints: 300 });
        const lifter = fakeLifter(60);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        // Up for a while, then let go and wait out the fall.
        tick(trait, victim, 400);

        expect(trait.isActive()).toBe(false);
        expect(victim.position.tileElevation).toBe(0);
        expect(victim.zone).toBe(ZoneType.Ground);
        expect(game.map.occupied.has(victim)).toBe(true);
        expect(victim.moveTrait.isDisabled()).toBe(false);
        expect(victim.attackTrait.isDisabled()).toBe(false);
        expect(victim.damage).toHaveLength(1);
        expect(victim.damage[0].amount).toBe(300);
    });

    test('without CurrentStrengthDamage the basis is the type strength', () => {
        const game = fakeGame({ fallingDamageMultiplier: 0.5, currentStrengthDamage: false });
        const victim = fakeVictim({ strength: 400, hitPoints: 300 });
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, fakeLifter(), undefined);
        tick(trait, victim, 400);
        expect(victim.damage[0].amount).toBe(200);
    });

    test('the drop is attributed to the lifter, its owner and its weapon', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = fakeLifter();
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 400);
        const source = victim.damage[0].source;
        expect(source.obj).toBe(lifter);
        expect(source.player).toBe(lifter.owner);
        expect(source.weapon).toBe(lifter.primaryWeapon);
    });

    test('a dead lifter drops the victim at once', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = fakeLifter();
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 5);
        lifter.isDestroyed = true;
        tick(trait, victim, 1);
        expect(trait.getLifter()).toBeUndefined();
    });
});

describe('release does not clobber another suppressor', () => {
    test('a victim already unable to move stays that way', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        victim.moveTrait.setDisabled(true);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, fakeLifter(), undefined);
        tick(trait, victim, 400);
        expect(trait.isActive()).toBe(false);
        expect(victim.moveTrait.isDisabled()).toBe(true);
        expect(victim.attackTrait.isDisabled()).toBe(false);
    });
});

/**
 * The IsLocomotor branch of Projectile.detonate, driven directly: everything it
 * touches before and after the branch is stubbed to a no-op.
 */
function detonateBeamOn(target: any, opts: { friendly: boolean }) {
    const projectile: any = Object.create(Projectile.prototype);
    const shooter = fakeLifter();
    const lifted: any[] = [];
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
    target.magnetizedTrait = {
        refresh: (...args: any[]) => lifted.push(args),
        isActive: () => false,
    };
    target.invulnerableTrait = { isActive: () => false };
    target.isVehicle = () => true;
    target.isTechno = () => true;
    target.isUnit = () => true;
    const game = {
        ...fakeGame(),
        destroyObject: () => undefined,
        areFriendly: () => opts.friendly,
        rules: { ...fakeGame().rules, general: { prism: { type: 'GAPRIS' } } },
    };
    projectile.detonate(game);
    return lifted;
}

describe('the beam only takes enemies (AC-4)', () => {
    test('an enemy vehicle is lifted', () => {
        expect(detonateBeamOn(fakeVictim(), { friendly: false })).toHaveLength(1);
    });

    test('an own or allied vehicle is not', () => {
        expect(detonateBeamOn(fakeVictim(), { friendly: true })).toHaveLength(0);
    });
});
