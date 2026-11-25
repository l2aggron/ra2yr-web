// Settles the import order (MoveTask <-> harvester tasks form a cycle).
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { ParasiteableTrait } from '@/game/gameobject/trait/ParasiteableTrait';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { SellTrait } from '@/game/trait/SellTrait';
import { EnterRecyclerTask } from '@/game/gameobject/task/EnterRecyclerTask';
import { Projectile } from '@/game/gameobject/Projectile';
import { CollisionType } from '@/game/gameobject/unit/CollisionType';
import { Coords } from '@/game/Coords';
import { Traits } from '@/game/Traits';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';
import { Weapon } from '@/game/Weapon';
import { WeaponType } from '@/game/WeaponType';

// Task yr-parasite-orphaned-on-sell (5.5bk). Retail paths, gamemd.exe:
// - Grinder UnitClass 0x739EC0: the parasite's GetRefund goes to the grinder's
//   owner, then the SuppressionTimer is armed (50) and ParasiteClass::ExitUnit
//   0x62A4A0 runs, which kills a non-Naval parasite by UnInit and places a Naval one.
// - Unit sell 0x4D9F70: host refund only, then Limbo/UnInit; the host's UnInit
//   reaches the parasite's PointerExpired 0x62A260 (ParasiteClass vtable 0x7EF890
//   slot +0x28): window open -> silent UnInit, else placement with no stun.
// - Second landing: ParasiteClass::CanInfect 0x62A8E0 refuses a victim that
//   already has ParasiteEatingMe; TryInfect 0x62A980 puts the incoming drone back.

const REFUND_PERCENT = 0.5;
const VEHICLE_COST = 1200;
const DRONE_SOYLENT = 500;
const SUPPRESSION_THRESHOLD = 50;

function makeParasite(rules: { naval?: boolean } = {}) {
    const tasks: any[] = [];
    return {
        rules: {
            organic: false,
            naval: !!rules.naval,
            speedType: 'Track',
            soylent: DRONE_SOYLENT,
            cost: 500,
            suppressionThreshold: SUPPRESSION_THRESHOLD,
        },
        owner: { name: 'drone-owner', isAi: false, credits: 0 },
        purchaseValue: 500,
        isDestroyed: false,
        deathType: undefined,
        limboData: {} as any,
        tasks,
        isInfantry: () => false,
        isVehicle: () => true,
        position: { subCell: 0, tileElevation: 0 },
        onBridge: false,
        zone: undefined,
        resetGuardModeToIdle: () => undefined,
        invulnerableTrait: { isActive: () => false },
        unitOrderTrait: { addTaskToFront: (task: any) => tasks.push(task) },
        armedTrait: undefined,
    } as any;
}

function makeWeapon() {
    return {
        rules: { rof: 60 },
        warhead: { rules: { paralyzes: false } },
        expireCooldown: () => undefined,
        getCooldownTicks: () => 60,
    } as any;
}

function setup(parasiteRules: { naval?: boolean } = {}) {
    const log: any[] = [];
    const destroyed: any[] = [];
    const placed: any[] = [];
    const owner: any = { name: 'host-owner', isAi: false, credits: 0 };
    const traits = new Traits();
    const host: any = {
        rules: { cost: VEHICLE_COST, soylent: 0 },
        purchaseValue: VEHICLE_COST,
        owner,
        traits,
        tile: { rx: 5, ry: 5 },
        onBridge: false,
        isDestroyed: false,
        position: { subCell: 0 },
        isBuilding: () => false,
        isAircraft: () => false,
        isInfantry: () => false,
        dispose: () => log.push(['dispose', host]),
    };
    const gameState: any = {
        currentTick: 0,
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        map: {
            terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
            tiles: { getByMapCoords: (x: number, y: number) => ({ rx: x, ry: y }) },
            mapBounds: { isWithinBounds: () => true },
            getObjectsOnTile: () => [],
            getTileZone: () => 0,
            tileOccupation: { getBridgeOnTile: () => ({ tileElevation: 0 }) },
        },
        unspawnObject: (obj: any) => log.push(['unspawn', obj]),
        unlimboObject: (obj: any, tile: any) => {
            obj.limboData = undefined;
            placed.push({ obj, tile });
            log.push(['unlimbo', obj]);
        },
        destroyObject: (...args: any[]) => {
            args[0].isDestroyed = true;
            destroyed.push(args);
            log.push(['destroy', args[0]]);
        },
    };
    gameState.sellTrait = new SellTrait(gameState, { refundPercent: REFUND_PERCENT });
    const trait = new ParasiteableTrait(host);
    traits.add(trait);
    host.parasiteableTrait = trait;
    const parasite = makeParasite(parasiteRules);
    trait.infest(parasite, makeWeapon());
    const grind = () => {
        const grinder: any = { owner, rules: { grinding: true }, grinderTrait: undefined };
        const task: any = Object.create(EnterRecyclerTask.prototype);
        task.game = gameState;
        task.target = grinder;
        task.onEnter(host);
    };
    const sell = () => gameState.sellTrait.sell(host);
    // Damage from someone other than the parasite, as NotifyDamage reports it.
    const hitByOther = (damage: number, tick: number) => {
        gameState.currentTick = tick;
        trait[NotifyDamage.onDamage](host, gameState, damage, { obj: { name: 'other' } });
    };
    return { trait, host, owner, parasite, log, destroyed, placed, gameState, grind, sell, hitByOther };
}

const vehicleRefund = Math.floor(VEHICLE_COST * REFUND_PERCENT);

describe('the Grinder consumes an infested vehicle (0x739EC0)', () => {
    test('AC-1: the non-naval parasite is destroyed before the vehicle is unspawned', () => {
        const { parasite, host, log, grind } = setup();
        grind();
        const destroyAt = log.findIndex(([kind, obj]) => kind === 'destroy' && obj === parasite);
        const unspawnAt = log.findIndex(([kind, obj]) => kind === 'unspawn' && obj === host);
        expect(destroyAt).toBeGreaterThanOrEqual(0);
        expect(unspawnAt).toBeGreaterThan(destroyAt);
    });

    test('AC-2: the destroy carries no killer', () => {
        const { parasite, destroyed, grind } = setup();
        grind();
        const entry = destroyed.find((args) => args[0] === parasite);
        expect(entry).toBeDefined();
        expect(entry[1]).toBeUndefined();
    });

    test('AC-3: the parasite carries limboData.destroyedByUnInit', () => {
        const { parasite, grind } = setup();
        const limboData = parasite.limboData;
        grind();
        expect(parasite.isDestroyed).toBe(true);
        expect(limboData.destroyedByUnInit).toBe(true);
    });

    test("AC-4: the Grinder owner's credits rise by the vehicle refund plus the parasite refund", () => {
        const { owner, parasite, gameState, grind } = setup();
        const parasiteRefund = gameState.sellTrait.computeRefundValue(parasite);
        expect(parasiteRefund).toBe(DRONE_SOYLENT);
        grind();
        expect(owner.credits).toBe(vehicleRefund + parasiteRefund);
        expect(parasite.owner.credits).toBe(0);
    });

    test('AC-5: a Naval parasite is placed on the map', () => {
        const { parasite, placed, destroyed, grind } = setup({ naval: true });
        grind();
        expect(destroyed.some((args) => args[0] === parasite)).toBe(false);
        expect(placed.map((p) => p.obj)).toContain(parasite);
    });
});

describe('a sold infested vehicle releases its parasite (0x4D9F70 -> 0x62A260)', () => {
    test('AC-6: with the suppression window closed the parasite is placed on the map', () => {
        const { parasite, placed, destroyed, host, log, sell } = setup();
        sell();
        expect(destroyed.some((args) => args[0] === parasite)).toBe(false);
        expect(placed.map((p) => p.obj)).toContain(parasite);
        // Placed while the host still stands, before it is unspawned.
        const placeAt = log.findIndex(([kind, obj]) => kind === 'unlimbo' && obj === parasite);
        const unspawnAt = log.findIndex(([kind, obj]) => kind === 'unspawn' && obj === host);
        expect(unspawnAt).toBeGreaterThan(placeAt);
    });

    test('AC-7: the placed parasite receives no stun task', () => {
        const { parasite, placed, sell } = setup();
        sell();
        expect(placed.map((p) => p.obj)).toContain(parasite);
        expect(parasite.tasks).toHaveLength(0);
    });

    test('AC-8: inside the window opened by another attacker the sale destroys the parasite with no killer', () => {
        const { parasite, destroyed, placed, hitByOther, gameState, sell } = setup();
        const damage = SUPPRESSION_THRESHOLD + 50;
        hitByOther(damage, 10);
        gameState.currentTick = 10 + 2 * damage - SUPPRESSION_THRESHOLD - 1;
        sell();
        const entry = destroyed.find((args) => args[0] === parasite);
        expect(entry).toBeDefined();
        expect(entry[1]).toBeUndefined();
        expect(placed.map((p) => p.obj)).not.toContain(parasite);
    });

    test('AC-8 (Iron Curtain): inside the window an Iron-Curtained parasite is placed, not destroyed', () => {
        // Retail 0x62A260 (gamemd.exe.c:459880) gates the silent UnInit on
        // !IsIronCurtained (vt+0x160); an Iron-Curtained drone takes the placement branch.
        const { parasite, destroyed, placed, hitByOther, gameState, sell } = setup();
        parasite.invulnerableTrait = { isActive: () => true };
        const damage = SUPPRESSION_THRESHOLD + 50;
        hitByOther(damage, 10);
        gameState.currentTick = 10 + 2 * damage - SUPPRESSION_THRESHOLD - 1;
        sell();
        expect(destroyed.some((args) => args[0] === parasite)).toBe(false);
        expect(placed.map((p) => p.obj)).toContain(parasite);
        expect(parasite.tasks).toHaveLength(0);
    });

    test("AC-9: the seller's credits rise by the vehicle refund alone", () => {
        const { owner, sell } = setup();
        sell();
        expect(owner.credits).toBe(vehicleRefund);
    });
});

describe('no parasite outlives its host in limbo', () => {
    const released = (parasite: any, placed: any[]) =>
        parasite.isDestroyed || placed.some((p) => p.obj === parasite);

    test('AC-10: after a sale (window closed), a sale (window open) or a grind the parasite is destroyed or out of limbo', () => {
        const closed = setup();
        closed.sell();
        expect(released(closed.parasite, closed.placed)).toBe(true);

        const open = setup();
        open.hitByOther(SUPPRESSION_THRESHOLD + 50, 10);
        open.gameState.currentTick = 20;
        open.sell();
        expect(released(open.parasite, open.placed)).toBe(true);

        const ground = setup();
        ground.grind();
        expect(released(ground.parasite, ground.placed)).toBe(true);

        const groundNaval = setup({ naval: true });
        groundNaval.grind();
        expect(released(groundNaval.parasite, groundNaval.placed)).toBe(true);
    });

    test('a second release after the grind is a no-op (the sale finds no parasite)', () => {
        const { parasite, destroyed, placed, grind } = setup({ naval: true });
        grind();
        expect(destroyed.filter((args) => args[0] === parasite)).toHaveLength(0);
        expect(placed.filter((p) => p.obj === parasite)).toHaveLength(1);
    });
});

describe('a second landing is refused (0x62A8E0, 0x62A980)', () => {
    test('AC-11: infest() returns false while a live parasite rides', () => {
        const { trait } = setup();
        expect(trait.infest(makeParasite(), makeWeapon())).toBe(false);
    });

    test('AC-12: a refused infest() leaves the incumbent in place', () => {
        const { trait, parasite } = setup();
        trait.infest(makeParasite(), makeWeapon());
        expect(trait.getParasite()).toBe(parasite);
    });

    test('AC-13: once the incumbent is destroyed infest() accepts the new parasite', () => {
        const { trait, parasite } = setup();
        parasite.isDestroyed = true;
        const newcomer = makeParasite();
        expect(trait.infest(newcomer, makeWeapon())).toBe(true);
        expect(trait.getParasite()).toBe(newcomer);
    });
});

/** A projectile carrying a parasite warhead from a limbo-launched drone. */
function parasiteShot() {
    const detonationTile = { rx: 5, ry: 0, z: 0 };
    const world = new Vector3((5 + 0.5) * Coords.LEPTONS_PER_TILE, 0, 0.5 * Coords.LEPTONS_PER_TILE);
    const position: any = {
        tileElevation: 0,
        get worldPosition() { return world; },
        get tile() { return detonationTile; },
        getMapPosition: () => new Vector2(world.x, world.z),
    };
    const warheadHits: any[] = [];
    const warhead = {
        rules: { parasite: true },
        canDamage: () => true,
        computeDamage: (d: number) => d,
        inflictDamage: (...args: any[]) => warheadHits.push(['inflict', ...args]),
        detonate: (...args: any[]) => warheadHits.push(['detonate', ...args]),
    };
    const weapon: any = Object.create(Weapon.prototype);
    Object.assign(weapon, {
        type: WeaponType.Primary,
        rules: { damage: 50, limboLaunch: true, isSonic: false, rof: 60 },
        gameObject: { garrisonTrait: undefined },
        warhead,
        expireCooldown: () => undefined,
    });
    const unlimboed: any[] = [];
    const drone: any = {
        name: 'DRON',
        rules: { movementZone: 'Normal', speedType: 'Track' },
        owner: { removeOwnedObject: () => undefined },
        isUnit: () => true,
        isInfantry: () => false,
        isVehicle: () => true,
        isBuilding: () => false,
        isDestroyed: false,
        position: { subCell: 0, tileElevation: 0 },
        onBridge: false,
        direction: 0,
    };
    const targetTraits = new Traits();
    const target: any = {
        tile: detonationTile,
        onBridge: false,
        position: { subCell: 0 },
        isUnit: () => true,
        isInfantry: () => false,
        isVehicle: () => true,
        isAircraft: () => false,
        isBuilding: () => false,
        isTechno: () => true,
        isDestroyed: false,
        traits: targetTraits,
    };
    const trait = new ParasiteableTrait(target);
    target.parasiteableTrait = trait;
    targetTraits.add(trait);
    const game: any = {
        rules: { general: { prism: { type: undefined } }, combatDamage: {} },
        map: {
            tiles: { getByMapCoords: (rx: number, ry: number) => ({ rx, ry, z: 0 }) },
            mapBounds: { isWithinBounds: () => true, isWithinHardBounds: () => true },
            terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
            tileOccupation: { getBridgeOnTile: () => undefined },
            getGroundObjectsOnTile: () => [],
            getObjectsOnTile: () => [],
        },
        events: { dispatch: () => undefined },
        destroyObject: () => undefined,
        unlimboObject: (obj: any, tile: any) => unlimboed.push({ obj, tile }),
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
        generateRandom: () => 0,
        generateRandomInt: (min: number) => min,
    };
    const p: any = Object.create(Projectile.prototype);
    p.rules = { acceleration: 3, arcing: false, airburst: false, cluster: 1, shrapnelCount: 0 };
    p.traits = new Traits();
    p.cachedTraits = { tick: [] };
    p.state = 0;
    p.collisionType = CollisionType.None;
    p.direction = 0;
    p.isShrapnel = false;
    p.isNuke = false;
    p.baseDamageMultiplier = 1;
    p.veteranDamageMult = 1;
    p.sonicVisitedObjects = new Map();
    p.collisionHelper = { computeDetonationZone: () => 0 };
    p.position = position;
    p.fromPlayer = { name: 'soviet' };
    p.fromObject = drone;
    p.fromWeapon = weapon;
    p.target = { obj: target, tile: detonationTile, getWorldCoords: () => world.clone() };
    return { p, game, trait, target, drone, weapon, warheadHits, unlimboed };
}

describe('a parasite projectile refused by an occupied vehicle', () => {
    function shootOccupied() {
        const shot = parasiteShot();
        const incumbent = makeParasite();
        shot.trait.infest(incumbent, makeWeapon());
        shot.p.detonate(shot.game, CollisionType.None);
        return { ...shot, incumbent };
    }

    test('AC-14: the projectile inflicts no warhead damage', () => {
        const { warheadHits, trait, incumbent } = shootOccupied();
        expect(warheadHits).toHaveLength(0);
        expect(trait.getParasite()).toBe(incumbent);
    });

    test('AC-15: the firing drone is unlimboed', () => {
        const { unlimboed, drone } = shootOccupied();
        expect(unlimboed.map((u) => u.obj)).toContain(drone);
    });

    test('control: an empty vehicle takes the drone in and nothing is unlimboed', () => {
        const shot = parasiteShot();
        shot.p.detonate(shot.game, CollisionType.None);
        expect(shot.trait.getParasite()).toBe(shot.drone);
        expect(shot.unlimboed).toHaveLength(0);
        expect(shot.warheadHits).toHaveLength(0);
    });
});
