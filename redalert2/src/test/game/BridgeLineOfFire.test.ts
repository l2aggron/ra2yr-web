import { LosHelper } from '@/game/gameobject/unit/LosHelper';
import { describe, expect, test } from 'bun:test';
// AttackTrait / AttackTask sit in the task-module import cycle; HarvesterTrait first
// gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { AttackTrait, AttackState } from '@/game/gameobject/trait/AttackTrait';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { RangeHelper } from '@/game/gameobject/unit/RangeHelper';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { WeaponType } from '@/game/WeaponType';
import { Coords } from '@/game/Coords';
import { Vector3 } from '@/game/math/Vector3';
import { VhpScan } from '@/game/type/VhpScan';
import { MoveInWeaponRangeTask } from '@/game/gameobject/task/move/MoveInWeaponRangeTask';
import { deckElevationOnTile } from '@/game/map/bridgeLevel';

// Task yr-bridge-line-of-fire. Retail TechnoClass::CheckTargetLOS @0x6F7220 and
// TechnoClass::GetFireError @0x6FC0B0. BridgeHeight is 416 leptons =
// BridgeLevels(4) * LevelHeight(104); our engine carries the same quantity as the
// bridge overlay's tileElevation of 4 (Game.ts:252).
const DECK = 4;

class BridgeMap {
    private bridged = new Set<string>();
    private low = new Set<string>();
    bridge(rx: number, ry: number): this {
        this.bridged.add(`${rx},${ry}`);
        return this;
    }
    /** A low bridge: an overlay with no raised deck at all (tileElevation 0). */
    lowBridge(rx: number, ry: number): this {
        this.low.add(`${rx},${ry}`);
        return this;
    }
    readonly tileOccupation: any = {
        calculateTilesForGameObject: (tile: any) => [tile],
        getObjectsOnTile: () => [],
        getBridgeOnTile: (tile: any) => {
            const key = `${tile.rx},${tile.ry}`;
            if (this.bridged.has(key)) {
                return { tileElevation: DECK, isHighBridge: () => true, isLowBridge: () => false };
            }
            return this.low.has(key)
                ? { tileElevation: 0, isHighBridge: () => false, isLowBridge: () => true }
                : undefined;
        },
    };
    tile(rx: number, ry: number, z = 0): any {
        const key = `${rx},${ry}`;
        return {
            rx, ry, z,
            landType: 0,
            onBridgeLandType: this.bridged.has(key) || this.low.has(key) ? 1 : undefined,
        };
    }
}

const unit = (map: BridgeMap, rx: number, ry: number, z: number, tileElevation: number, extra: any = {}): any => ({
    name: 'MTNK',
    tile: map.tile(rx, ry, z),
    position: {
        tileElevation,
        worldPosition: Coords.tile3dToWorld(rx + 0.5, ry + 0.5, z + tileElevation),
    },
    zone: ZoneType.Ground,
    onBridge: tileElevation >= DECK,
    direction: 0,
    art: {},
    healthTrait: { health: 100, maxHitPoints: 100, getHitPoints: () => 100 },
    moveTrait: { lastTeleportTick: 0, isMoving: () => false, isIdle: () => true, isDisabled: () => false, baseSpeed: 10, lastMoveResult: undefined },
    warpedOutTrait: { isInvulnerable: () => false },
    invulnerableTrait: { isActive: () => false },
    owner: { isNeutral: false, isAi: false, isCombatant: () => true, hasThreatNode: true },
    rules: {
        // Retail ThreatCoefficients @0x70CD10 reads the five weights from the
        // shooter's own type (TechnoTypeClass+0x2C8..+0x2E8) while its house
        // carries the threat-node flag (HouseClass+0x1FB). Only the
        // special-threat term is live here.
        threatCoefficients: {
            targetEffectiveness: 0, targetSpecialThreat: 1, myEffectiveness: 0,
            targetStrength: 0, targetDistance: 0,
        },
        movementZone: undefined, airRangeBonus: 0, deployFire: false, distributedFire: false,
        civilian: false, insignificant: false, threatPosed: 10, specialThreatValue: 0,
        harvester: false, armor: undefined, vhpScan: VhpScan.None, guardRange: 0,
        canPassiveAquire: true, detectDisguise: false,
    },
    getFoundation: () => ({ width: 1, height: 1 }),
    isUnit: () => true, isBuilding: () => false, isTechno: () => true,
    isVehicle: () => true, isAircraft: () => false, isInfantry: () => false,
    isOverlay: () => false,
    ...extra,
});

const weaponOf = (range: number, arcing = false): any => ({
    minRange: 0,
    range,
    rules: { limboLaunch: false, cellRangefinding: false, neverUse: false, spawner: false, drainWeapon: false, range },
    projectileRules: { arcing, vertical: false, subjectToElevation: false, isAntiAir: false, subjectToWalls: false, subjectToCliffs: false },
    warhead: { rules: { ivanBomb: false, wall: false, verses: new Map() } },
    targeting: { canTarget: () => true },
});

test('AC-15 a spawner fires past a nearby high bridge', () => {
    const map = new BridgeMap().bridge(1, 0);
    const weapon = weaponOf(5);
    weapon.rules.spawner = true;
    const los = new LosHelper({ getByMapCoords: map.tile.bind(map) }, map.tileOccupation);
    expect(los.hasLineOfSight(unit(map, 0, 0, 0, 0), unit(map, 3, 0, 0, 0), weapon)).toBe(true);
});

const gameRules: any = { elevationModel: { getBonus: () => 0, bonusCap: 0 } };

// ---------------------------------------------------------------- the range gate

describe('SPEC bridge line of fire: TechnoClass::CheckTargetLOS @0x6F7220', () => {
    test('a floor target in a bridge cell is measured at deck height', () => {
        const map = new BridgeMap().bridge(5, 0);
        const helper = new RangeHelper(map.tileOccupation);
        const shooter = unit(map, 0, 0, 0, 0);
        // Under the bridge, on the floor: retail discards its own Z and measures
        // it at ground + BridgeHeight, which pushes it out of a 5-tile weapon.
        const target = unit(map, 5, 0, 0, 0);
        expect(helper.isInWeaponRange(shooter, target, weaponOf(5), gameRules)).toBe(false);
        expect(helper.isInWeaponRange(shooter, target, weaponOf(6), gameRules)).toBe(true);
    });

    test('a shooter under the deck cannot reach anything at deck height', () => {
        const map = new BridgeMap().bridge(0, 0).bridge(2, 0);
        const helper = new RangeHelper(map.tileOccupation);
        const shooter = unit(map, 0, 0, 0, 0);
        const onDeck = unit(map, 2, 0, 0, DECK);
        expect(helper.isInWeaponRange(shooter, onDeck, weaponOf(6), gameRules)).toBe(false);
    });

    test('a shooter on the deck is not gated', () => {
        const map = new BridgeMap().bridge(0, 0).bridge(2, 0);
        const helper = new RangeHelper(map.tileOccupation);
        const shooter = unit(map, 0, 0, 0, DECK);
        const onDeck = unit(map, 2, 0, 0, DECK);
        expect(helper.isInWeaponRange(shooter, onDeck, weaponOf(6), gameRules)).toBe(true);
    });

    test('a shooter beside the bridge keeps its shot onto the deck', () => {
        const map = new BridgeMap().bridge(2, 0);
        const helper = new RangeHelper(map.tileOccupation);
        const shooter = unit(map, 0, 0, 0, 0);
        const onDeck = unit(map, 2, 0, 0, DECK);
        expect(helper.isInWeaponRange(shooter, onDeck, weaponOf(6), gameRules)).toBe(true);
    });

    test('an arcing shell may not be lobbed more than three levels onto a bridge', () => {
        const map = new BridgeMap().bridge(2, 0);
        const helper = new RangeHelper(map.tileOccupation);
        const onDeck = unit(map, 2, 0, 0, DECK);
        // From the riverbed the deck is 4 levels up: refused.
        expect(helper.isInWeaponRange(unit(map, 0, 0, 0, 0), onDeck, weaponOf(6, true), gameRules)).toBe(false);
        // From a 2-level rise the deck is 2 levels up: allowed.
        expect(helper.isInWeaponRange(unit(map, 0, 0, 2, 0), onDeck, weaponOf(6, true), gameRules)).toBe(true);
    });

    test("retail's own quirk: two floor units under the same bridge cannot shoot each other", () => {
        // The deck rewrite is guarded by IsOnFloor() and a bridge cell, with no
        // OnBridge term, so an UNDER-bridge target is measured at deck height as
        // well - and the shooter beneath the same deck is then refused by the
        // non-arcing gate. Decision D-blof2.
        const map = new BridgeMap().bridge(0, 0).bridge(2, 0);
        const helper = new RangeHelper(map.tileOccupation);
        expect(helper.isInWeaponRange(unit(map, 0, 0, 0, 0), unit(map, 2, 0, 0, 0), weaponOf(6), gameRules)).toBe(false);
    });
});

// ---------------------------------------------------------------- the fire gate

const gameOf = (map: BridgeMap): any => ({
    map: {
        tileOccupation: map.tileOccupation,
        tiles: { getByMapCoords: (x: number, y: number) => map.tile(x, y) },
        isWithinBounds: () => true,
    },
    rules: { ...gameRules, general: { prism: { type: 'TESLA' } } },
    isValidTarget: () => true,
    createTarget: (obj: any, tile: any) => ({ obj, tile }),
    currentTick: 1,
});

const targetOf = (obj: any, tile: any): any => ({
    obj,
    tile,
    isBridge: () => false,
    getBridge: () => undefined,
    getWorldCoords: () => new Vector3().copy(obj.position.worldPosition),
    equals: () => false,
});

const crossFireTask = (map: BridgeMap, target: any) =>
    new AttackTask(gameOf(map), targetOf(target, target.tile), weaponOf(6));

describe('SPEC bridge line of fire: TechnoClass::GetFireError @0x6FC0B0', () => {
    test('opposite sides of the deck is an illegal shot', () => {
        const map = new BridgeMap().bridge(0, 0).bridge(2, 0);
        const shooter = unit(map, 0, 0, 0, DECK);
        const under = unit(map, 2, 0, 0, 0);
        expect((crossFireTask(map, under) as any).isBridgeCrossFireIllegal(shooter)).toBe(true);
    });

    test('an aircraft shoots across the deck freely', () => {
        const map = new BridgeMap().bridge(0, 0).bridge(2, 0);
        const flyer = unit(map, 0, 0, 0, 6, { zone: ZoneType.Air, onBridge: false });
        const onDeck = unit(map, 2, 0, 0, DECK);
        expect((crossFireTask(map, onDeck) as any).isBridgeCrossFireIllegal(flyer)).toBe(false);
    });

    test('the opposite-sides rule needs a bridge cell at both ends', () => {
        const map = new BridgeMap().bridge(0, 0);
        const shooter = unit(map, 0, 0, 0, DECK);
        const beside = unit(map, 2, 0, 0, 0);
        expect((crossFireTask(map, beside) as any).isBridgeCrossFireIllegal(shooter)).toBe(false);
    });

    test('the opposite-sides rule needs a bridge cell at both ends, reversed: unbridged shooter, bridged target', () => {
        const map = new BridgeMap().bridge(2, 0);
        const shooter = unit(map, 0, 0, 0, 0);
        const onDeck = unit(map, 2, 0, 0, DECK);
        expect((crossFireTask(map, onDeck) as any).isBridgeCrossFireIllegal(shooter)).toBe(false);
    });
});

// ---------------------------------------------------------------- the passive scan

// The passive scan's harness: a world holding exactly one candidate. The
// threat weights AttackTrait.computeThreat reads sit on the scanner's rules.
const scanRules: any = {
    elevationModel: { getBonus: () => 0, bonusCap: 0 },
    general: {
        threatPerOccupant: 10,
        paradrop: { paradropPlane: 'PDPLANE' },
    },
};

const worldWith = (candidate: any): any => ({
    areFriendly: () => false,
    isValidTarget: () => true,
    map: { technosByTile: { queryRange: () => [candidate] } },
    rules: scanRules,
});

describe('SPEC bridge line of fire: passive acquisition', () => {
    test('the passive scan skips a candidate across the deck', () => {
        const weapon = weaponOf(6);
        // The same candidate on open ground is acquired, so the miss below is the
        // bridge gate and not a broken fake.
        const openMap = new BridgeMap();
        const openScanner = unit(openMap, 0, 0, 0, 0, { primaryWeapon: weapon, secondaryWeapon: undefined });
        const openCandidate = unit(openMap, 2, 0, 0, 0, { primaryWeapon: weapon, secondaryWeapon: undefined });
        const openTrait = new AttackTrait({} as any, openMap.tileOccupation);
        expect(openTrait.scanForTarget(openScanner, weapon, worldWith(openCandidate)).target).toBe(openCandidate);

        const map = new BridgeMap().bridge(0, 0).bridge(2, 0);
        const scanner = unit(map, 0, 0, 0, 0, { primaryWeapon: weapon, secondaryWeapon: undefined });
        const candidate = unit(map, 2, 0, 0, DECK, { primaryWeapon: weapon, secondaryWeapon: undefined });
        const trait = new AttackTrait({} as any, map.tileOccupation);
        expect(trait.scanForTarget(scanner, weapon, worldWith(candidate)).target).toBeUndefined();
    });

    // The range gate lets a shooter standing ON the deck shoot at anything, so
    // here only the isCrossDeckShot clause of scanForTarget can refuse.
    test('the passive scan refuses a cross-deck candidate by the fire gate alone', () => {
        const weapon = weaponOf(6);
        const map = new BridgeMap().bridge(0, 0).bridge(2, 0);
        const onDeckScanner = unit(map, 0, 0, 0, DECK, { primaryWeapon: weapon, secondaryWeapon: undefined });
        const sameDeck = unit(map, 2, 0, 0, DECK, { primaryWeapon: weapon, secondaryWeapon: undefined });
        const below = unit(map, 2, 0, 0, 0, { primaryWeapon: weapon, secondaryWeapon: undefined });
        const trait = new AttackTrait({} as any, map.tileOccupation);
        // Control: a candidate on the same side of the deck is acquired, so the
        // range gate and the fake are not what refuses the other one.
        expect(trait.scanForTarget(onDeckScanner, weapon, worldWith(sameDeck)).target).toBe(sameDeck);
        expect(trait.scanForTarget(onDeckScanner, weapon, worldWith(below)).target).toBeUndefined();
    });
});

// ---------------------------------------------------------------- the task shape

describe('SPEC bridge line of fire: the refusal must not end the attack task', () => {
    test('a bridge refusal routes the attack task back to CheckRange', () => {
        const map = new BridgeMap().bridge(0, 0).bridge(2, 0);
        const shooter = unit(map, 0, 0, 0, DECK);
        const under = unit(map, 2, 0, 0, 0);
        let fired = false;
        const weapon: any = weaponOf(6);
        weapon.rules.omniFire = true;
        weapon.rules.fireOnce = false;
        weapon.type = WeaponType.Primary;
        weapon.fire = () => { fired = true; };
        weapon.hasBurstsLeft = () => false;
        const task = new AttackTask(gameOf(map), targetOf(under, under.tile), weapon);
        shooter.ammo = 5;
        shooter.magnetronVictim = undefined;
        shooter.attackTrait = {
            attackState: AttackState.FireUp,
            isDisabled: () => false,
            isOnCooldown: () => true,
            setCurrentTarget: () => undefined,
            selectWeaponVersus: () => weapon,
        };
        task.onStart(shooter);
        shooter.attackTrait.attackState = AttackState.FireUp;
        const finished = task.onTick(shooter);
        expect(fired).toBe(false);
        expect(finished).toBe(false);
        expect(shooter.attackTrait.attackState).not.toBe(AttackState.Firing);
    });
});

describe('SPEC bridge line of fire: the refusal runs on every path into Firing', () => {
    // Only 101 of artmd.ini's 1582 sections declare FireUp; [HTNK], [GTNK],
    // [AMCV], [E1], [E2], [GGI] and [SREF] declare none. Those units reach
    // AttackState.Firing straight out of PrepareToFire, in a re-entrant onTick
    // where `justFiredUp` is false, so a gate sitting inside that branch never
    // sees them.
    const crossFireShot = (attackState: AttackState) => {
        const map = new BridgeMap().bridge(0, 0).bridge(2, 0);
        const shooter = unit(map, 0, 0, 0, DECK);
        const under = unit(map, 2, 0, 0, 0);
        let fired = false;
        const weapon: any = weaponOf(6);
        weapon.rules.omniFire = true;
        weapon.rules.fireOnce = false;
        weapon.type = WeaponType.Primary;
        weapon.fire = () => { fired = true; };
        weapon.hasBurstsLeft = () => false;
        const task = new AttackTask(gameOf(map), targetOf(under, under.tile), weapon);
        shooter.ammo = 5;
        shooter.magnetronVictim = undefined;
        shooter.attackTrait = {
            attackState,
            isDisabled: () => false,
            isOnCooldown: () => false,
            setCurrentTarget: () => undefined,
            selectWeaponVersus: () => weapon,
        };
        task.onStart(shooter);
        shooter.attackTrait.attackState = attackState;
        const finished = task.onTick(shooter);
        return { task, shooter, fired, finished };
    };

    test('a shooter whose art has no FireUp is still refused', () => {
        const shot = crossFireShot(AttackState.CheckRange);
        expect(shot.fired).toBe(false);
        expect(shot.shooter.attackTrait.attackState).not.toBe(AttackState.Firing);
    });

    test('the refusal re-approaches instead of ending the attack', () => {
        const shot = crossFireShot(AttackState.CheckRange);
        expect(shot.finished).toBe(false);
        expect(shot.task.children.some((task: any) => task instanceof MoveInWeaponRangeTask)).toBe(true);
    });
});

describe('SPEC bridge line of fire: a cell as a range source carries its layer', () => {
    // MoveInWeaponRangeTask hands RangeHelper a bare cell as the range source
    // (the firing-position search and the approach's stop test). A cell has one
    // ground height and two layers where a deck stands over it, so the layer
    // travels with it - otherwise a unit already on the deck is measured under
    // it and the shooter gate refuses its own position.
    const deckMap = () => new BridgeMap().bridge(0, 0).bridge(1, 0).bridge(2, 0);

    test('a bare cell names the deck it stands on', () => {
        const map = deckMap();
        const helper = new RangeHelper(map.tileOccupation);
        const shooter = unit(map, 0, 0, 0, DECK);
        const onDeck = unit(map, 2, 0, 0, DECK);
        const cell = map.tile(1, 0);
        expect(helper.isInWeaponRange(shooter, onDeck, weaponOf(6), gameRules, cell)).toBe(false);
        expect(helper.isInWeaponRange(shooter, onDeck, weaponOf(6), gameRules, { ...cell, onBridge: true })).toBe(true);
    });

    test('an approach along the deck ends at weapon range instead of driving on', () => {
        const map = deckMap();
        const shooter = unit(map, 0, 0, 0, DECK);
        const onDeck = unit(map, 2, 0, 0, DECK);
        const approach: any = new MoveInWeaponRangeTask(gameOf(map), onDeck, true, weaponOf(6));
        expect(approach.isCloseEnoughToDest(shooter, shooter.tile)).toBe(true);
        expect(approach.isCloseEnoughToDest(shooter, map.tile(1, 0))).toBe(true);
    });
});

describe('SPEC bridge line of fire: a low bridge has no deck', () => {
    // A low bridge overlay carries tileElevation 0 - it lies on the ground and
    // has no second layer. Every deck rule (the range rewrite, the shooter gate,
    // the blast split, the projectile crossing, the cross-fire refusal) applies
    // to a raised deck only, so the deck lookup itself is what excludes it.
    test('the deck lookup answers only for a raised deck', () => {
        const map = new BridgeMap().bridge(0, 0).lowBridge(1, 0);
        expect(deckElevationOnTile(map.tileOccupation, map.tile(0, 0))).toBe(DECK);
        expect(deckElevationOnTile(map.tileOccupation, map.tile(1, 0))).toBeUndefined();
    });

    test('a shot along a low bridge is not a cross-deck shot', () => {
        const map = new BridgeMap().lowBridge(0, 0).lowBridge(2, 0);
        // A unit walking the low bridge, and a ship in the next low-bridge cell:
        // they disagree about onBridge and both cells carry an overlay, but
        // there is no deck between them.
        const walker = unit(map, 0, 0, 0, 0, { onBridge: true });
        const ship = unit(map, 2, 0, 0, 0, { onBridge: false });
        expect((crossFireTask(map, ship) as any).isBridgeCrossFireIllegal(walker)).toBe(false);
    });
});

// ------------------------------------------------- the stand-off must not survive

describe('SPEC bridge line of fire: a shooter that may not move is not left aiming for ever', () => {
    // AttackTrait builds every passive-acquire task with `holdGround: h ||
    // !a.guardMode`, and guardMode is DefaultToGuardArea, which only 11
    // rulesmd.ini sections set. So the overwhelming majority of acquisitions
    // may not move, and for them the refusal has to be settled where the target
    // is CHOSEN - otherwise the attack ends on the refused tick and the same
    // pair is re-acquired normalTargetingDelay later, for ever.
    const standOff = () => {
        const map = new BridgeMap().bridge(0, 0).bridge(2, 0);
        const weapon: any = weaponOf(6);
        weapon.rules.omniFire = true;
        weapon.rules.fireOnce = false;
        weapon.type = WeaponType.Primary;
        weapon.hasBurstsLeft = () => false;
        const shooter = unit(map, 0, 0, 0, DECK, { primaryWeapon: weapon, secondaryWeapon: undefined });
        const under = unit(map, 2, 0, 0, 0, { primaryWeapon: weapon, secondaryWeapon: undefined });
        return { map, weapon, shooter, under };
    };

    test('a hold-ground shooter refused across the deck does not fire and ends its attack', () => {
        const { map, weapon, shooter, under } = standOff();
        let fired = false;
        weapon.fire = () => { fired = true; };
        const task = new AttackTask(gameOf(map), targetOf(under, under.tile), weapon, {
            holdGround: true,
            passive: true,
        });
        shooter.ammo = 5;
        shooter.magnetronVictim = undefined;
        shooter.attackTrait = {
            attackState: AttackState.CheckRange,
            isDisabled: () => false,
            isOnCooldown: () => false,
            setCurrentTarget: () => undefined,
            selectWeaponVersus: () => weapon,
        };
        task.onStart(shooter);
        shooter.attackTrait.attackState = AttackState.CheckRange;
        expect(task.onTick(shooter)).toBe(true);
        expect(fired).toBe(false);
    });

    test('the passive scan does not hand the same cross-deck target back', () => {
        const { map, weapon, shooter, under } = standOff();
        const trait = new AttackTrait({} as any, map.tileOccupation);
        expect(trait.scanForTarget(shooter, weapon, worldWith(under)).target).toBeUndefined();
    });
});

describe('SPEC bridge line of fire: the shot is measured against the target where it is now', () => {
    test('a target that has driven off the bridge is no longer across the deck', () => {
        // Target.tile is captured when the target is created and never moves,
        // so a refusal keyed on it outlives the target's stay on the bridge.
        const map = new BridgeMap().bridge(0, 0).bridge(2, 0);
        const shooter = unit(map, 0, 0, 0, DECK);
        const drivenOff = unit(map, 3, 0, 0, 0);
        const staleTarget = targetOf(drivenOff, map.tile(2, 0));
        const task: any = new AttackTask(gameOf(map), staleTarget, weaponOf(6));
        expect(task.isBridgeCrossFireIllegal(shooter)).toBe(false);
    });
});

describe('SPEC bridge line of fire: a flyer is measured at its own altitude', () => {
    // Retail's range gate reads the shooter's real Z (a2[2] in CheckTargetLOS
    // 0x6F7220), which is why an aircraft over a bridge is not gated by the deck
    // beneath it. An Aircraft's onBridge is pinned false for life
    // (Aircraft.ts:74), so nothing but its altitude can say it clears the deck.
    const deckMap = () => new BridgeMap().bridge(0, 0).bridge(1, 0).bridge(2, 0);
    const flyerAt = (map: BridgeMap, rx: number) =>
        unit(map, rx, 0, 0, 6, { zone: ZoneType.Air, onBridge: false });

    test('an approach over a deck ends instead of flying on for ever', () => {
        const map = deckMap();
        const flyer = flyerAt(map, 1);
        const onDeck = unit(map, 2, 0, 0, DECK);
        const approach: any = new MoveInWeaponRangeTask(gameOf(map), onDeck, flyer, weaponOf(6));
        expect(approach.isCloseEnoughToDest(flyer, flyer.tile)).toBe(true);
    });

    test('a relocation candidate over a deck is offered to a flyer', () => {
        const map = deckMap();
        const flyer = flyerAt(map, 0);
        const onDeck = unit(map, 2, 0, 0, DECK);
        const approach: any = new MoveInWeaponRangeTask(gameOf(map), onDeck, flyer, weaponOf(6));
        // findRelocationTile's own predicate, which names no layer at all.
        expect(approach.isCloseEnoughToDest(flyer, map.tile(1, 0))).toBe(true);
    });
});

describe('SPEC bridge line of fire: a melee attacker is offered a cell on the deck', () => {
    test('the melee search reaches a deck cell beside an on-deck target', () => {
        // A dog or a terror drone (DefaultToGuardArea, so it takes the move
        // path) closing on something standing on a bridge: the only cell that
        // reaches it is the deck cell beside it, and a candidate measured at
        // ground level is refused by the shooter gate.
        const map = new BridgeMap().bridge(1, 0).bridge(2, 0);
        const game = gameOf(map);
        game.map.mapBounds = { isWithinBounds: () => true };
        game.map.terrain = { getPassableSpeed: () => 1, findObstacles: () => [] };
        const weapon: any = weaponOf(1.5);
        weapon.rules.range = 1.5;
        const dog = unit(map, 0, 0, 0, 0, { isInfantry: () => true, isVehicle: () => false });
        const targetTile = map.tile(2, 0);
        const task: any = new AttackTask(game, {
            obj: undefined,
            tile: targetTile,
            isBridge: () => true,
            getBridge: () => map.tileOccupation.getBridgeOnTile(targetTile),
            getWorldCoords: () => new Vector3(),
            equals: () => false,
        }, weapon);
        const { reachable } = task.findReachableMeleePosition(targetTile, true, { width: 1, height: 1 }, dog);
        expect(reachable).toBeDefined();
        expect([reachable.rx, reachable.ry]).toEqual([1, 0]);
    });
});
