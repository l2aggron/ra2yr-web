import { describe, expect, test } from 'bun:test';
// AttackTrait / AttackTask sit in the task-module import cycle; HarvesterTrait first
// gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackState } from '@/game/gameobject/trait/AttackTrait';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
import { TaskRunner } from '@/game/gameobject/task/system/TaskRunner';
import { OverpoweredTrait } from '@/game/gameobject/trait/OverpoweredTrait';
import { PrismStage, PrismTrait } from '@/game/gameobject/trait/PrismTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { Building } from '@/game/gameobject/Building';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { ObjectType } from '@/engine/type/ObjectType';
import { IniFile } from '@/data/IniFile';
import { WeaponType } from '@/game/WeaponType';
import { Coords } from '@/game/Coords';
import { Vector3 } from '@/game/math/Vector3';

// Task yr-tesla-coil-charge-countdown (yr-port 5.4zd). Retail references:
//   BuildingClass::Mission_Attack 0x44ACF0 (gamemd.exe.c:64369-64414): a
//     building that is not of PrismType and whose type has IsAnimDelayedFire
//     sets +0x714 = DelayedFireDelay, +0x708 = the weapon index, +0x704 = 1
//     (PrismStage Master) and recruits nobody;
//   BuildingClass::UpdatePrism 0x4503F0 (gamemd.exe.c:68248-68293): counts
//     +0x714 down every frame and, at zero, fires weapon +0x708 at the held
//     target once GetFireError answers OK; SupportingPrisms is 0, so the shot
//     carries no multiplier.
// [TESLA] Primary=CoilBolt Secondary=OPCoilBolt; art [NATSLA]
// IsAnimDelayedFire=yes DelayedFireDelay=28.

const PRISM_TYPE = 'ATESLA';
const DELAYED_FIRE = 28;

const RULES = new IniFile([
    '[TESLA]', 'Primary=CoilBolt', 'Secondary=OPCoilBolt', 'Overpowerable=true', 'Powered=yes', 'Power=-75',
    '[ATESLA]', 'Primary=PrismShot', 'Secondary=PrismSupport', 'Powered=yes', 'Power=-75',
    '[GAPILL]', 'Primary=Vulcan3',
].join('\n'));

let nextRulesIndex = 0;
function rulesFor(section: string): TechnoRules {
    return new TechnoRules(ObjectType.Building, RULES.getSection(section), nextRulesIndex++, {});
}

const gameRules = {
    general: { prism: { type: PRISM_TYPE, supportMax: 8, supportModifier: 1.5, supportDelay: 45, supportDuration: 15 } },
    audioVisual: { conditionRed: 0.25 },
    combatDamage: {},
};

/** The trait the real Building factory gives a building of this type and art. */
function factoryBuilding(section: string, art: any): any {
    return Building.factory(undefined, rulesFor(section), gameRules, art, undefined, undefined);
}

const NATSLA_ART = { fireUp: DELAYED_FIRE, isAnimDelayedFire: true };

function fakeGame(): any {
    return {
        currentTick: 0,
        rules: gameRules,
        createTarget: (obj: any, tile: any) => ({
            obj, tile, getBridge: () => undefined, isBridge: () => false,
            getWorldCoords: () => obj?.position.worldPosition ?? new Vector3(),
            equals: (other: any) => other?.obj === obj,
        }),
        createProjectile: () => ({ isAircraft: () => false }),
        map: { isWithinHardBounds: () => false, tileOccupation: { getObjectsOnTile: () => [] } },
        events: { dispatch: () => {} },
        isValidTarget: (obj: any) => !!obj,
    };
}

interface Shot { tick: number; weapon: string; multiplier: number; target: any }

function fakeWeapon(game: any, shots: Shot[], name: string, type: WeaponType): any {
    const weapon: any = {
        name,
        type,
        range: 8,
        minRange: 0,
        rules: { name, limboLaunch: false, omniFire: true, suicide: false, spawner: false, fireOnce: false },
        warhead: { rules: { temporal: false } },
        projectileRules: { rot: 0 },
        targeting: { canTarget: () => true },
        getCooldownTicks: () => 0,
        hasBurstsLeft: () => false,
        tick: () => {},
        fire: (t: any, _g: any, multiplier = 1) => shots.push({ tick: game.currentTick, weapon: name, multiplier, target: t }),
    };
    return weapon;
}

function fakeOwner(): any {
    const owner: any = { buildings: [] as any[] };
    owner.getOwnedObjectsByType = () => owner.buildings;
    return owner;
}

/**
 * A building in the shape AttackTask and PrismTrait read, carrying the
 * PrismTrait (or none) that the real factory attaches for `section` and `art`.
 */
function building(game: any, owner: any, section: string, art: any, rx: number, ry: number, shots: Shot[]): any {
    const b: any = {
        name: section,
        owner,
        isSpawned: true,
        isDestroyed: false,
        rules: { distributedFire: false, radialFireSegments: 0, movementZone: 0 },
        art: { ...art },
        tile: { rx, ry, z: 0 },
        centerTile: { rx, ry, z: 0 },
        position: {
            worldPosition: Coords.tile3dToWorld(rx + 0.5, ry + 0.5, 0),
            getMapPosition: () => ({ x: rx * 256, y: ry * 256 }),
        },
        tasks: 0,
        attackDisabled: false,
        isBuilding: () => true,
        isAircraft: () => false,
        isUnit: () => false,
        isInfantry: () => false,
        isVehicle: () => false,
        direction: 0,
        prismTrait: factoryBuilding(section, art).prismTrait,
    };
    b.unitOrderTrait = { hasTasks: () => b.tasks > 0, getCurrentTask: () => undefined };
    b.attackTrait = {
        attackState: AttackState.PrepareToFire,
        setCurrentTarget: () => {},
        isDisabled: () => b.attackDisabled,
        isOnCooldown: (o: any) => [o.primaryWeapon, o.secondaryWeapon].some((w: any) => (w?.getCooldownTicks() ?? 0) > 0),
    };
    b.primaryWeapon = fakeWeapon(game, shots, RULES.getSection(section)!.getString('Primary'), WeaponType.Primary);
    b.secondaryWeapon = RULES.getSection(section)!.getString('Secondary')
        ? fakeWeapon(game, shots, RULES.getSection(section)!.getString('Secondary'), WeaponType.Secondary)
        : undefined;
    owner.buildings.push(b);
    return b;
}

function enemy(rx = 5, ry = 10): any {
    return {
        owner: { name: 'enemy' },
        tile: { rx, ry, z: 0 },
        position: { worldPosition: Coords.tile3dToWorld(rx + 0.5, ry + 0.5, 0) },
        isTechno: () => true, isUnit: () => false, isBuilding: () => false,
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false },
    };
}

/** An AttackTask of `shooter` with `weapon` against `target`, with range and sight open. */
function attack(game: any, shooter: any, target: any, weapon: any = shooter.primaryWeapon): AttackTask {
    const handle = game.createTarget(target, target.tile);
    const task = new AttackTask(game, handle, weapon);
    const t: any = task;
    t.rangeHelper = { isInWeaponRange: () => true, isInRange2: () => true };
    t.losHelper = { hasLineOfSight: () => true };
    t.isBridgeCrossFireIllegal = () => false;
    t.lastInRangeTargetPosition.copy(handle.getWorldCoords());
    t.lastInRangeSelfPosition.copy(shooter.position.worldPosition);
    // AttackTask asks the chooser on every pass; for a coil it answers
    // OverpoweredTrait.getWeapon, which these scenes stand in for by swapping
    // the task's weapon by hand.
    shooter.attackTrait.selectWeaponVersus = () => task.getWeapon();
    task.onTargetChange(shooter);
    return task;
}

const runner = new TaskRunner();

function tickTraits(game: any, buildings: any[]): void {
    for (const b of buildings) {
        b.prismTrait?.[NotifyTick.onTick](b, game);
    }
}

/** The ordered frame: UnitOrderTrait runs the task, then the trait ticks. */
function frame(game: any, shooter: any, tasks: any[], buildings: any[]): void {
    game.currentTick++;
    runner.tick(tasks, shooter);
    tickTraits(game, buildings);
}

/** The passive-acquisition frame: the trait ticks, then AttackTrait runs the task. */
function lateFrame(game: any, shooter: any, tasks: any[], buildings: any[]): void {
    game.currentTick++;
    tickTraits(game, buildings);
    runner.tick(tasks, shooter);
}

type Step = typeof frame;

/** Runs frames until the shooter enters FireUp; returns the arming tick. */
function runToArm(step: Step, game: any, shooter: any, tasks: any[], buildings: any[]): number {
    for (let i = 0; i < 20; i++) {
        step(game, shooter, tasks, buildings);
        if (shooter.attackTrait.attackState === AttackState.FireUp) {
            return game.currentTick;
        }
    }
    throw new Error('the coil never armed');
}

function coilScene(): any {
    const game = fakeGame();
    const owner = fakeOwner();
    const shots: Shot[] = [];
    const coil = building(game, owner, 'TESLA', NATSLA_ART, 10, 10, shots);
    const target = enemy();
    const task = attack(game, coil, target);
    const tasks: any[] = [task];
    const buildings = [coil];
    return { game, owner, shots, coil, target, task, tasks, buildings };
}

describe('the Tesla Coil fires from the stage-1 countdown (5.4zd)', () => {
    test('AC-1 shot at arm+27', () => {
        const s = coilScene();
        const armTick = runToArm(frame, s.game, s.coil, s.tasks, s.buildings);
        for (let i = 0; i < DELAYED_FIRE + 5; i++) {
            frame(s.game, s.coil, s.tasks, s.buildings);
        }
        expect(s.shots).toHaveLength(1);
        expect(s.shots[0].tick - armTick).toBe(DELAYED_FIRE - 1);
        expect(s.shots[0].weapon).toBe('CoilBolt');
    });

    test('AC-2 passive order', () => {
        const s = coilScene();
        const armTick = runToArm(lateFrame, s.game, s.coil, s.tasks, s.buildings);
        for (let i = 0; i < DELAYED_FIRE + 5; i++) {
            lateFrame(s.game, s.coil, s.tasks, s.buildings);
        }
        expect(s.shots).toHaveLength(1);
        expect(s.shots[0].tick - armTick).toBe(DELAYED_FIRE - 1);
    });

    test('AC-3 arming pushes no WaitTicksTask', () => {
        const s = coilScene();
        runToArm(frame, s.game, s.coil, s.tasks, s.buildings);
        expect(s.task.children.some((child: any) => child instanceof WaitTicksTask)).toBe(false);
        expect(s.task.children).toHaveLength(0);
        expect(s.coil.prismTrait?.stage).toBe(PrismStage.Master);
    });

    test('AC-4 / AC-5 FireUp holds and no shot leaves while the countdown runs', () => {
        const s = coilScene();
        const armTick = runToArm(frame, s.game, s.coil, s.tasks, s.buildings);
        while (s.game.currentTick < armTick + DELAYED_FIRE - 1) {
            expect(s.coil.attackTrait.attackState).toBe(AttackState.FireUp);
            expect(s.coil.prismTrait?.isCharging()).toBe(true);
            expect(s.shots).toHaveLength(0);
            frame(s.game, s.coil, s.tasks, s.buildings);
        }
        expect(s.shots).toHaveLength(1);
    });

    test('AC-6 the coil recruits no supporter, not even a Prism Tower in reach', () => {
        const s = coilScene();
        const prism = building(s.game, s.owner, PRISM_TYPE, NATSLA_ART, 11, 10, []);
        s.buildings.push(prism);
        expect(prism.prismTrait?.recruitsSupport).toBe(true);
        const armTick = runToArm(frame, s.game, s.coil, s.tasks, s.buildings);
        // Arming is the first pass of the fire gate: no tick spent on a recruit.
        expect(armTick).toBe(1);
        expect(prism.prismTrait.stage).toBe(PrismStage.Idle);
        expect(s.coil.prismTrait.supportingCount).toBe(0);
        while (s.game.currentTick < armTick + DELAYED_FIRE + 5) {
            frame(s.game, s.coil, s.tasks, s.buildings);
        }
        expect(prism.prismTrait.stage).toBe(PrismStage.Idle);
        expect(s.shots.map((shot) => shot.weapon)).toEqual(['CoilBolt']);
    });

    test('AC-7 the shot carries damage multiplier 1', () => {
        const s = coilScene();
        runToArm(frame, s.game, s.coil, s.tasks, s.buildings);
        for (let i = 0; i < DELAYED_FIRE + 5; i++) {
            frame(s.game, s.coil, s.tasks, s.buildings);
        }
        expect(s.shots.map((shot) => shot.multiplier)).toEqual([1]);
    });

    test('AC-8 a weapon swap during the charge does not change the shot', () => {
        const s = coilScene();
        const armTick = runToArm(frame, s.game, s.coil, s.tasks, s.buildings);
        frame(s.game, s.coil, s.tasks, s.buildings);
        // A Tesla Trooper starts charging: OverpoweredTrait swaps the weapon.
        s.task.setWeapon(s.coil.secondaryWeapon);
        while (s.game.currentTick < armTick + DELAYED_FIRE + 5 && !s.shots.length) {
            frame(s.game, s.coil, s.tasks, s.buildings);
        }
        expect(s.shots).toHaveLength(1);
        expect(s.shots[0].tick - armTick).toBe(DELAYED_FIRE - 1);
        expect(s.shots[0].weapon).toBe('CoilBolt');
        expect(s.coil.attackTrait.lastFiredWeapon).toBe(s.coil.primaryWeapon);
    });

    test('AC-8 a charge armed with the overcharged weapon fires it', () => {
        const s = coilScene();
        s.task.setWeapon(s.coil.secondaryWeapon);
        // The target stands where only the overcharged weapon reaches: the
        // zero-tick range gate must check the armed weapon (+0x708), not the
        // task's weapon after the swap back (SPEC-PRISM-19).
        (s.task as any).rangeHelper.isInWeaponRange =
            (_o: any, _t: any, weapon: any) => weapon === s.coil.secondaryWeapon;
        const armTick = runToArm(frame, s.game, s.coil, s.tasks, s.buildings);
        frame(s.game, s.coil, s.tasks, s.buildings);
        // The trooper walks off: the weapon swaps back mid-charge.
        s.task.setWeapon(s.coil.primaryWeapon);
        while (s.game.currentTick < armTick + DELAYED_FIRE + 5 && !s.shots.length) {
            frame(s.game, s.coil, s.tasks, s.buildings);
        }
        expect(s.shots).toHaveLength(1);
        expect(s.shots[0].tick - armTick).toBe(DELAYED_FIRE - 1);
        expect(s.shots[0].weapon).toBe('OPCoilBolt');
        expect(s.coil.attackTrait.lastFiredWeapon).toBe(s.coil.secondaryWeapon);
    });

    test('AC-9 a target out of range at countdown zero gets no shot', () => {
        const s = coilScene();
        const armTick = runToArm(frame, s.game, s.coil, s.tasks, s.buildings);
        while (s.game.currentTick < armTick + DELAYED_FIRE - 2) {
            frame(s.game, s.coil, s.tasks, s.buildings);
        }
        (s.task as any).rangeHelper.isInWeaponRange = () => false;
        frame(s.game, s.coil, s.tasks, s.buildings);
        expect(s.game.currentTick - armTick).toBe(DELAYED_FIRE - 1);
        expect(s.coil.prismTrait?.stage).toBe(PrismStage.Idle);
        expect(s.shots).toHaveLength(0);
        expect(s.coil.attackTrait.attackState).toBe(AttackState.CheckRange);
    });

    test('AC-10 a coil disabled at countdown zero fires no shot', () => {
        const s = coilScene();
        const armTick = runToArm(frame, s.game, s.coil, s.tasks, s.buildings);
        while (s.game.currentTick < armTick + DELAYED_FIRE - 2) {
            frame(s.game, s.coil, s.tasks, s.buildings);
        }
        // Power goes out (or the coil is being sold) before the last frame.
        s.coil.attackDisabled = true;
        frame(s.game, s.coil, s.tasks, s.buildings);
        expect(s.game.currentTick - armTick).toBe(DELAYED_FIRE - 1);
        expect(s.coil.prismTrait?.stage).toBe(PrismStage.Idle);
        for (let i = 0; i < 5; i++) {
            frame(s.game, s.coil, s.tasks, s.buildings);
        }
        expect(s.shots).toHaveLength(0);
    });

    test('AC-11 a cancel before zero fires no shot at zero', () => {
        const s = coilScene();
        const armTick = runToArm(frame, s.game, s.coil, s.tasks, s.buildings);
        frame(s.game, s.coil, s.tasks, s.buildings);
        s.task.cancel();
        while (s.game.currentTick < armTick + DELAYED_FIRE + 5) {
            frame(s.game, s.coil, s.tasks, s.buildings);
        }
        expect(s.tasks).toHaveLength(0);
        expect(s.shots).toHaveLength(0);
        expect(s.coil.prismTrait?.stage).toBe(PrismStage.Idle);
        expect(s.coil.prismTrait?.countdown).toBe(0);
    });

    test('AC-12 a new attack during an unbound charge fires at the original zero tick at the new target', () => {
        const s = coilScene();
        const armTick = runToArm(frame, s.game, s.coil, s.tasks, s.buildings);
        frame(s.game, s.coil, s.tasks, s.buildings);
        frame(s.game, s.coil, s.tasks, s.buildings);
        s.task.cancel();
        frame(s.game, s.coil, s.tasks, s.buildings);
        expect(s.tasks).toHaveLength(0);
        const other = enemy(6, 12);
        // The new order's task even carries the other weapon: the shot keeps
        // the one fixed at arming (retail +0x708).
        s.tasks.push(attack(s.game, s.coil, other, s.coil.secondaryWeapon));
        while (s.game.currentTick < armTick + DELAYED_FIRE + 5) {
            frame(s.game, s.coil, s.tasks, s.buildings);
        }
        expect(s.shots).toHaveLength(1);
        expect(s.shots[0].tick - armTick).toBe(DELAYED_FIRE - 1);
        expect(s.shots[0].target.obj).toBe(other);
        expect(s.shots[0].weapon).toBe('CoilBolt');
    });
});

describe('the Building factory attaches the charge state (5.4zd AC-13, AC-14)', () => {
    test('AC-13 IsAnimDelayedFire=yes gives a non-recruiting PrismTrait', () => {
        const coil = factoryBuilding('TESLA', NATSLA_ART);
        expect(coil.prismTrait).toBeInstanceOf(PrismTrait);
        expect(coil.prismTrait!.recruitsSupport).toBe(false);
        expect(coil.traits.find(PrismTrait)).toBe(coil.prismTrait);
    });

    test('AC-13 the PrismType building keeps a recruiting PrismTrait', () => {
        const prism = factoryBuilding(PRISM_TYPE, NATSLA_ART);
        expect(prism.prismTrait).toBeInstanceOf(PrismTrait);
        expect(prism.prismTrait!.recruitsSupport).toBe(true);
    });

    test('AC-14 a non-PrismType building without IsAnimDelayedFire gets no PrismTrait', () => {
        const pillbox = factoryBuilding('GAPILL', { fireUp: 0, isAnimDelayedFire: false });
        expect(pillbox.prismTrait).toBeUndefined();
        expect(pillbox.traits.find(PrismTrait)).toBeUndefined();
    });
});

describe('OverpoweredTrait keeps a charger of another owner (yr-allied-overpower-charge AC-8)', () => {
    test('AC-8 an allied charger that targets the coil stays counted after a tick', () => {
        const coil: any = { poweredTrait: { isPoweredOn: () => true }, unitOrderTrait: { getCurrentTask: () => undefined }, owner: { name: 'red' } };
        const trait = new OverpoweredTrait(coil);
        const ally: any = { owner: { name: 'ally' }, isDestroyed: false, isCrashing: false, attackTrait: { currentTarget: { obj: coil } } };
        trait.chargeFrom(ally);
        expect(trait.isOverpowered()).toBe(true);
        trait[NotifyTick.onTick](coil);
        expect(trait.isOverpowered()).toBe(true);
        // The prune still works for the other reasons: the charger turns elsewhere.
        ally.attackTrait.currentTarget = { obj: {} };
        trait[NotifyTick.onTick](coil);
        expect(trait.isOverpowered()).toBe(false);
    });
});
