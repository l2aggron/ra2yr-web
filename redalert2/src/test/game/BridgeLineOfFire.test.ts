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

// Task yr-bridge-line-of-fire. Retail TechnoClass::CheckTargetLOS @0x6F7220 and
// TechnoClass::GetFireError @0x6FC0B0. BridgeHeight is 416 leptons =
// BridgeLevels(4) * LevelHeight(104); our engine carries the same quantity as the
// bridge overlay's tileElevation of 4 (Game.ts:252).
const DECK = 4;

class BridgeMap {
    private bridged = new Set<string>();
    bridge(rx: number, ry: number): this {
        this.bridged.add(`${rx},${ry}`);
        return this;
    }
    readonly tileOccupation: any = {
        calculateTilesForGameObject: (tile: any) => [tile],
        getObjectsOnTile: () => [],
        getBridgeOnTile: (tile: any) => this.bridged.has(`${tile.rx},${tile.ry}`)
            ? { tileElevation: DECK, isHighBridge: () => true }
            : undefined,
    };
    tile(rx: number, ry: number, z = 0): any {
        return {
            rx, ry, z,
            landType: 0,
            onBridgeLandType: this.bridged.has(`${rx},${ry}`) ? 1 : undefined,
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
    healthTrait: { health: 100 },
    moveTrait: { lastTeleportTick: 0, isMoving: () => false, isIdle: () => true, isDisabled: () => false, baseSpeed: 10, lastMoveResult: undefined },
    warpedOutTrait: { isInvulnerable: () => false },
    invulnerableTrait: { isActive: () => false },
    owner: { isNeutral: false, isAi: false, isCombatant: () => true },
    rules: {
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
    rules: { limboLaunch: false, cellRangefinding: false, neverUse: false, spawner: false, drainWeapon: false },
    projectileRules: { arcing, vertical: false, subjectToElevation: false, isAntiAir: false, subjectToWalls: false, subjectToCliffs: false },
    warhead: { rules: { ivanBomb: false, wall: false, verses: new Map() } },
    targeting: { canTarget: () => true },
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
});

// ---------------------------------------------------------------- the passive scan

describe('SPEC bridge line of fire: passive acquisition', () => {
    test('the passive scan skips a candidate across the deck', () => {
        const weapon = weaponOf(6);
        const threatRules = {
            elevationModel: { getBonus: () => 0, bonusCap: 0 },
            general: {
                threatPerOccupant: 10,
                paradrop: { paradropPlane: 'PDPLANE' },
                threat: {
                    targetEffectivenessCoefficientDefault: 0,
                    targetSpecialThreatCoefficientDefault: 1,
                    myEffectivenessCoefficientDefault: 0,
                    targetStrengthCoefficientDefault: 0,
                    targetDistanceCoefficientDefault: 0,
                },
            },
        };
        const worldWith = (candidate: any): any => ({
            areFriendly: () => false,
            isValidTarget: () => true,
            map: { technosByTile: { queryRange: () => [candidate] } },
            rules: threatRules,
        });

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
        shooter.armedTrait = { isEquippedWithWeapon: () => true };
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
