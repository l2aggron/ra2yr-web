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
import { WeaponTargeting } from '@/game/WeaponTargeting';
import { ProjectileRules } from '@/game/rules/ProjectileRules';
import { ObjectType } from '@/engine/type/ObjectType';
import { LandTargeting } from '@/game/type/LandTargeting';
import { NavalTargeting } from '@/game/type/NavalTargeting';
import { Warhead } from '@/game/Warhead';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { ArmorType } from '@/game/type/ArmorType';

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
    const onTheGround: any[] = [];
    return {
        occupied,
        updated,
        onTheGround,
        getGroundObjectsOnTile: () => onTheGround,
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

/** Anything sitting on the landing cell: it is what the drop damages. */
function fakeBystander(hitPoints = 1000) {
    const damage: { amount: number; source: any }[] = [];
    return {
        name: 'GI',
        isDestroyed: false,
        healthTrait: {
            getHitPoints: () => hitPoints,
            inflictDamage: (amount: number, source: any) => damage.push({ amount, source }),
        },
        damage,
    };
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
        moveTrait: { moving: false, isMoving() { return this.moving; } },
        attackTrait: { currentTarget: undefined as any },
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

        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 400);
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
        // Bounded: against a build that drops the victim early this would
        // otherwise spin forever instead of failing.
        while (victim.position.tileElevation < half && i < 1000) {
            i++;
            tick(trait, victim, 1);
        }
        expect(i).toBeLessThan(1000);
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
        tick(trait, victim, 19);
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
        // ONE hit: the link holds by itself until the victim arrives.
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 600);
        // Dropped on arrival, not still hanging there.
        expect(trait.isActive()).toBe(false);
        expect(victim.position.tileElevation).toBe(0);
        const gap = lifter.position.getMapPosition().x - victim.position.getMapPosition().x;
        expect(Math.abs(gap)).toBeLessThanOrEqual(20);
    });
});

describe('the drop (AC-3)', () => {
    test('a dead lifter drops the victim at once', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = fakeLifter(60);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 5);
        expect(trait.getLifter()).toBe(lifter);
        lifter.isDestroyed = true;
        tick(trait, victim, 1);
        expect(trait.getLifter()).toBeUndefined();
    });

    test('landing frees the victim and costs the victim itself nothing', () => {
        const game = fakeGame({ fallingDamageMultiplier: 1, currentStrengthDamage: true });
        const victim = fakeVictim({ strength: 400, hitPoints: 300 });
        const lifter = fakeLifter(60);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 5);
        lifter.isDestroyed = true;
        tick(trait, victim, 400);

        expect(trait.isActive()).toBe(false);
        expect(victim.position.tileElevation).toBe(0);
        expect(victim.zone).toBe(ZoneType.Ground);
        expect(game.map.occupied.has(victim)).toBe(true);
        expect(victim.moveTrait.isDisabled()).toBe(false);
        expect(victim.attackTrait.isDisabled()).toBe(false);
        // The Magnetron lifts and drags; it does not grind the tank down.
        expect(victim.damage).toHaveLength(0);
        // And it does not kill it, which is what put the Kirov bomb sound on
        // the drop: the lift sets zone Air, and Warhead.inflictDamage routes a
        // kill on an airborne crashable vehicle into CrashableTrait.crash(),
        // whose isCrashing fires ArmedTrait's death weapon - BlimpBombEffect
        // for a Floating Disc, BlimpBomb for a Kirov, Report=KirovAttack for
        // both. A drop that is not lethal never reaches it.
        expect(victim.isDestroyed).toBe(false);
    });

    test('what it lands on takes FallingDamageMultiplier x the faller current strength', () => {
        const game = fakeGame({ fallingDamageMultiplier: 1, currentStrengthDamage: true });
        const victim = fakeVictim({ strength: 400, hitPoints: 300 });
        const bystander = fakeBystander();
        game.map.onTheGround.push(victim, bystander);
        const lifter = fakeLifter(60);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 5);
        lifter.isDestroyed = true;
        tick(trait, victim, 400);

        expect(victim.damage).toHaveLength(0);
        expect(bystander.damage).toHaveLength(1);
        expect(bystander.damage[0].amount).toBe(300);
    });

    test('without CurrentStrengthDamage the basis is the faller type strength', () => {
        const game = fakeGame({ fallingDamageMultiplier: 0.5, currentStrengthDamage: false });
        const victim = fakeVictim({ strength: 400, hitPoints: 300 });
        const bystander = fakeBystander();
        game.map.onTheGround.push(victim, bystander);
        const trait = new MagnetizedTrait();
        const lifter = fakeLifter(60);
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 5);
        lifter.isDestroyed = true;
        tick(trait, victim, 400);
        expect(bystander.damage[0].amount).toBe(200);
    });

    test('the crushing is attributed to the lifter, its owner and its weapon', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const bystander = fakeBystander();
        game.map.onTheGround.push(victim, bystander);
        const lifter = fakeLifter(60);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 5);
        // Released by a move order, so the Magnetron is still alive to blame.
        lifter.moveTrait.moving = true;
        tick(trait, victim, 400);
        const source = bystander.damage[0].source;
        expect(source.obj).toBe(lifter);
        expect(source.player).toBe(lifter.owner);
        expect(source.weapon).toBe(lifter.primaryWeapon);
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

describe('the beam takes any vehicle (AC-4, rework round 1)', () => {
    test('an enemy vehicle is lifted', () => {
        expect(detonateBeamOn(fakeVictim(), { friendly: false })).toHaveLength(1);
    });

    test('a force-fired beam lifts your own and your ally vehicles too', () => {
        // Retail: the capture branch of BulletClass::Detonate 0x4690B0 carries
        // no owner or alliance test. The user asked for retail here after
        // seeing round 1's gate, so the gate is withdrawn.
        expect(detonateBeamOn(fakeVictim(), { friendly: true })).toHaveLength(1);
    });
});

// ---------------------------------------------------------------------------
// Rework round 1 (user live check, 2026-09-02): the victim rose a little and
// came straight back down - the lift was barely visible.
// ---------------------------------------------------------------------------

describe('why the hold died on its own (rework round 1 root cause)', () => {
    test('the beam cannot re-acquire its own airborne victim, so nothing can refresh a timer', () => {
        // [InvisibleHigh] declares no AA=, and MagneticBeam fires it.
        const ini = new IniFile('[InvisibleHigh]\nInviso=yes\nImage=none\nSubjectToElevation=yes\n');
        const projectileRules = new ProjectileRules(ObjectType.Projectile, ini.getSection('InvisibleHigh'), 0, {});
        expect(projectileRules.isAntiAir).toBe(false);
        expect(projectileRules.isAntiGround).toBe(true);

        const magnetron: any = {
            name: 'TELE',
            owner: { name: 'yuri' },
            rules: {
                navalTargeting: NavalTargeting.UnderwaterNever,
                landTargeting: LandTargeting.LandOk,
            },
            isAircraft: () => false,
            isBuilding: () => false,
            isUnit: () => true,
            isInfantry: () => false,
            isVehicle: () => true,
            isTechno: () => true,
        };
        const targeting = new WeaponTargeting(
            WeaponType.Primary,
            projectileRules as any,
            { damage: 5000 } as any,
            {} as any,
            magnetron,
            { prism: { type: 'GAPRIS' } } as any,
        );
        const victim: any = {
            name: 'HTNK',
            owner: { name: 'allies' },
            rules: {},
            zone: ZoneType.Ground,
            isUnit: () => true,
            isInfantry: () => false,
            isVehicle: () => true,
            isAircraft: () => false,
            isBuilding: () => false,
            isTechno: () => true,
        };
        const alliances: any = { areFriendly: () => false, alliances: { haveSharedIntel: () => true } };
        const context: any = { landType: LandType.Clear };

        // On the ground it is a legal target - that is how the beam lands at all.
        expect(targeting.canTarget(victim, context, alliances, false, false)).toBe(true);
        // The instant the lift puts it in the Air zone, the Magnetron's own
        // weapon can no longer target it: AttackTask drops the target and stops
        // firing. Any hold that has to be re-fed by a beam hit therefore starves.
        victim.zone = ZoneType.Air;
        expect(targeting.canTarget(victim, context, alliances, false, false)).toBe(false);
    });

    test('one beam hit holds the victim for the whole climb and the whole pull', () => {
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0 });
        const lifter = fakeLifter(6);
        const trait = new MagnetizedTrait();
        const cruise = Coords.worldToTileHeight(victim.rules.jumpjetHeight);
        const distance = () => lifter.position.getMapPosition().x - victim.position.getMapPosition().x;

        // Exactly ONE hit - the Magnetron cannot hit an airborne victim again.
        trait.refresh(victim, game, lifter, lifter.weapon);
        const trace: { tick: number; height: number; distance: number }[] = [];
        for (let i = 1; i <= 300; i++) {
            tick(trait, victim, 1);
            trace.push({ tick: i, height: victim.position.tileElevation, distance: distance() });
        }

        // Retail shape: climb to the cruise height, hold there while the pull
        // brings it in, and only then come down.
        const peak = Math.max(...trace.map((t) => t.height));
        expect(peak).toBeCloseTo(cruise, 6);
        // It must not have been dropped before it even finished climbing.
        const firstDescent = trace.find((t, i) => i > 0 && t.height < trace[i - 1].height);
        expect(firstDescent!.height).toBeGreaterThan(cruise / 2);
        // And it must have been pulled essentially all the way in.
        expect(Math.abs(trace[trace.length - 1].distance)).toBeLessThanOrEqual(20);
    });

    test('the hold ends when the lifter is ordered to move', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = fakeLifter(60);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 40);
        expect(trait.getLifter()).toBe(lifter);
        lifter.moveTrait.moving = true;
        tick(trait, victim, 1);
        expect(trait.getLifter()).toBeUndefined();
    });

    test('the hold ends when the lifter takes another target', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = fakeLifter(60);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 40);
        expect(trait.getLifter()).toBe(lifter);
        lifter.attackTrait.currentTarget = { obj: { name: 'someone else' } };
        tick(trait, victim, 1);
        expect(trait.getLifter()).toBeUndefined();
    });

    test('a second lift by the same Magnetron lets the first victim go', () => {
        const game = fakeGame();
        const first = fakeVictim({ rx: 0 });
        const second = fakeVictim({ rx: 1 });
        const lifter = fakeLifter(60);
        first.magnetizedTrait = new MagnetizedTrait();
        second.magnetizedTrait = new MagnetizedTrait();
        first.magnetizedTrait.refresh(first, game, lifter, lifter.weapon);
        tick(first.magnetizedTrait, first, 40);
        expect(first.magnetizedTrait.getLifter()).toBe(lifter);

        second.magnetizedTrait.refresh(second, game, lifter, lifter.weapon);
        expect(first.magnetizedTrait.getLifter()).toBeUndefined();
        expect(second.magnetizedTrait.getLifter()).toBe(lifter);
    });
});

// ---------------------------------------------------------------------------
// Rework round 3 (user live check, 2026-09-03): the Magnetron pulls its targets
// in but never lets them go. Both defects below were measured in a skirmish and
// neither was modelled here: every pull the suite drove ran along one axis,
// and every lifter it built was standing still when the beam landed.
// ---------------------------------------------------------------------------

describe('the arrival that never arrived (rework round 3)', () => {
    test('a diagonal pull that stalls a fraction of a lepton outside the ring still drops', () => {
        // The live numbers, verbatim: the victim settled at 20.00000000000017
        // leptons from its Magnetron, the drag step came out as 1.7e-13, and
        // adding it to a coordinate of ~1.6e4 (ulp ~4e-12) left the position
        // bit-identical - an attracting fixed point just outside the arrival
        // ring, which nothing else could ever break (SPEC-MAG-20). Two of eight
        // lifts ended there; the six that dropped were the ones whose approach
        // happened to land on or inside the ring exactly.
        const game = fakeGame();
        const victim = fakeVictim({ rx: 61, ry: 16 });
        const lifter = fakeLifter(61, 16);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        victim.position.moveToLeptons({ x: 15762.72658355138, y: 4231.0224688317685 });
        victim.position.tileElevation = Coords.worldToTileHeight(victim.rules.jumpjetHeight);

        const from = victim.position.getMapPosition();
        const to = lifter.position.getMapPosition();
        const gap = Math.hypot(to.x - from.x, to.y - from.y);
        // Outside the ring, but by less than a millionth of a lepton.
        expect(gap).toBeGreaterThan(20);
        expect(gap).toBeLessThan(20.000001);

        tick(trait, victim, 400);
        expect(trait.isActive()).toBe(false);
        expect(victim.position.tileElevation).toBe(0);
        expect(victim.zone).toBe(ZoneType.Ground);
        expect(game.map.occupied.has(victim)).toBe(true);
    });
});

describe('the lifter that was still rolling (rework round 3)', () => {
    test('a Magnetron that fires while closing keeps its victim, and a later move order drops it', () => {
        // The AttackTask fires as soon as the target is in range, so a Magnetron
        // that had to drive up is still in motion on the tick the beam lands.
        // Reading moveTrait.isMoving() as the release trigger dropped the victim
        // one tick later at elevation 0 - measured live at ticks 4453/4454.
        // Retail releases from FootClass::AssignDestination 0x4D94B0, an order.
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = fakeLifter(60);
        lifter.moveTrait.moving = true;
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);

        tick(trait, victim, 40);
        expect(trait.getLifter()).toBe(lifter);
        expect(victim.position.tileElevation).toBeGreaterThan(0);

        // The approach ends; the hold is unaffected either way.
        lifter.moveTrait.moving = false;
        tick(trait, victim, 1);
        expect(trait.getLifter()).toBe(lifter);

        // A move ordered after the capture still releases.
        lifter.moveTrait.moving = true;
        tick(trait, victim, 1);
        expect(trait.getLifter()).toBeUndefined();
    });
});

describe('the drop lands on the Magnetron (rework round 1)', () => {
    test('the pull ends on the lifter cell and the lifter is not crushed by its own catch', () => {
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0, strength: 400, hitPoints: 300 });
        const lifter: any = fakeLifter(2);
        const bystander = fakeBystander();
        lifter.healthTrait = {
            getHitPoints: () => 150,
            inflictDamage: (amount: number) => lifterDamage.push(amount),
        };
        const lifterDamage: number[] = [];
        game.map.onTheGround.push(victim, lifter, bystander);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 600);

        expect(trait.isActive()).toBe(false);
        expect(lifterDamage).toHaveLength(0);
        expect(victim.damage).toHaveLength(0);
        expect(bystander.damage[0].amount).toBe(300);
    });
});

describe('an explicit Verses=0% really is zero (rework round 1)', () => {
    test('a LocomotorBeam detonated on a building deals nothing', () => {
        // [LocomotorBeam] Verses is 0% against every building armour. Warhead
        // read that map with `|| 1`, so the explicit zero fell through to the
        // "armour not listed" default and a force-fired beam hit a power plant
        // for its full 5000.
        const ini = new IniFile('[LocomotorBeam]\nVerses=0%,0%,0%,100%,100%,100%,0%,0%,0%,100%,0%\nIsLocomotor=yes\n');
        const warhead = new Warhead(new WarheadRules(ini.getSection('LocomotorBeam') as any));
        const building: any = {
            rules: { armor: ArmorType.Wood },
            isTechno: () => true,
            isOverlay: () => false,
            isBuilding: () => true,
            isUnit: () => false,
            isInfantry: () => false,
            isVehicle: () => false,
            isAircraft: () => false,
            isTerrain: () => false,
            isSmudge: () => false,
            onBridge: false,
            tile: fakeTile(0, 0),
            invulnerableTrait: { isActive: () => false },
            crateBonuses: { armor: 1 },
        };
        const world: any = { rules: {}, gameOpts: { destroyableBridges: true } };
        expect(warhead.computeDamage(5000, building, world)).toBe(0);

        const tank: any = { ...building, rules: { armor: ArmorType.Heavy }, isBuilding: () => false, isVehicle: () => true, isUnit: () => true };
        expect(warhead.computeDamage(5000, tank, world)).toBe(5000);
    });
});
