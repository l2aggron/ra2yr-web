import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { WeaponRules } from '@/game/rules/WeaponRules';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { DrainTrait } from '@/game/gameobject/trait/DrainTrait';
import { DrainableTrait } from '@/game/gameobject/trait/DrainableTrait';
import { PowerTrait } from '@/game/player/trait/PowerTrait';
import { PowerChangeEvent } from '@/game/event/PowerChangeEvent';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { Weapon } from '@/game/Weapon';
import { AttackState, AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { MoveInWeaponRangeTask } from '@/game/gameobject/task/move/MoveInWeaponRangeTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { MoveState } from '@/game/gameobject/trait/MoveTrait';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { Target } from '@/game/Target';
import { GameObject } from '@/game/gameobject/GameObject';
import { Building } from '@/game/gameobject/Building';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { MovementZone } from '@/game/type/MovementZone';
import { LocomotorType } from '@/game/type/LocomotorType';
import { WeaponType } from '@/game/WeaponType';
import { LandType } from '@/game/type/LandType';
import { TerrainType } from '@/engine/type/TerrainType';
import { Terrain } from '@/game/map/Terrain';
import { TileOccupation } from '@/game/map/TileOccupation';
import { TileCollection } from '@/game/map/TileCollection';
import { ObjectPosition } from '@/game/gameobject/ObjectPosition';
import { MoveTrait as RealMoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';

// Task yr-floating-disc-drain: retail [DiskDrain] DrainWeapon=yes versus Drainable=yes buildings.
// Task yr-disk-drain-cell-break: the link ends by the cell under the drainer,
// not by weapon range, and the money runs on the global frame counter against
// ResourceDestination victims.

const noTraits = { filter: () => [] };

/** DrainTrait with the map-based cell test replaced by a switch. */
class TestDrainTrait extends DrainTrait {
    public overTarget = true;
    protected isOverTarget(): boolean {
        return this.overTarget;
    }
}

function fakeAttackTrait() {
    return { disabled: false, isDisabled() { return this.disabled; }, setDisabled(v: boolean) { this.disabled = v; } };
}

function scenario(buildingRules: any, withAttack = false) {
    const game: any = {
        rules: { combatDamage: { drainMoneyAmount: 30, drainMoneyFrameDelay: 30 } },
        areFriendly: () => false,
        traits: noTraits,
        events: { dispatch: () => undefined },
        map: { tileOccupation: {} },
        currentTick: 0,
    };
    const victim: any = { name: 'victim', credits: 100 };
    victim.powerTrait = new PowerTrait(victim);
    // 200 power against 100 drain: comfortably in surplus.
    victim.powerTrait.updateFrom({ rules: { power: 200 }, healthTrait: { getHitPoints: () => 100, getMaxHitPoints: () => 100 } }, 'add', game);
    victim.powerTrait.updateFrom({ rules: { power: -100 } }, 'add', game);
    const owner: any = { name: 'yuri', credits: 0 };
    const disc: any = { id: 1, name: 'DISK', owner, isDestroyed: false, isSpawned: true, traits: noTraits };
    disc.drainTrait = new TestDrainTrait(disc);
    const building: any = {
        id: 2, name: 'B', rules: buildingRules, owner: victim,
        isDestroyed: false, isDisposed: false, isSpawned: true, traits: noTraits,
        attackTrait: withAttack ? fakeAttackTrait() : undefined,
        healthTrait: { getHitPoints: () => 100, getMaxHitPoints: () => 100 },
    };
    // A real producer is in its owner's tally, which retail's drain flag needs
    // (HouseClass::UpdatePower @0x508C30 reads the building's output > 0).
    if (buildingRules.power > 0) {
        victim.powerTrait.updateFrom(building, 'add', game);
    }
    building.drainableTrait = new DrainableTrait(building);
    const weapon: any = { rules: { drainWeapon: true, range: 1.5 } };
    const tick = (n: number) => {
        for (let i = 0; i < n; i++) {
            game.currentTick++;
            disc.drainTrait[NotifyTick.onTick](disc, game);
        }
    };
    return { game, victim, owner, disc, building, weapon, tick, trait: disc.drainTrait as TestDrainTrait };
}

describe('drain rules (AC-1)', () => {
    test('DrainWeapon, Drainable and the [CombatDamage] keys parse', () => {
        const ini = new IniFile('[DiskDrain]\nDamage=1\nRange=1.5\nDrainWeapon=yes\nWarhead=AntiB\nProjectile=InvisibleVertical\n[GAPOWR]\nCost=800\nPower=200\nDrainable=yes\n[CombatDamage]\nDrainMoneyFrameDelay=30\nDrainMoneyAmount=30\nDrainAnimationType=DISKRAY\n');
        const weapon = new WeaponRules(ini.getSection('DiskDrain') as any);
        expect(weapon.drainWeapon).toBe(true);
        const building = new TechnoRules(ObjectType.Building, ini.getSection('GAPOWR'), 0, {});
        expect(building.drainable).toBe(true);
        const plain = new TechnoRules(ObjectType.Building, new IniFile('[GACNST]\nCost=3000\n').getSection('GACNST'), 1, {});
        expect(plain.drainable).toBe(false);
        const combat = new CombatDamageRules().readIni(ini.getSection('CombatDamage'));
        expect(combat.drainMoneyFrameDelay).toBe(30);
        expect(combat.drainMoneyAmount).toBe(30);
        expect(combat.drainAnimationType).toBe('DISKRAY');
    });
});

describe('Weapon.fire with a drain weapon (AC-2)', () => {
    test('links instead of spawning a projectile', () => {
        const s = scenario({ refinery: true, resourceDestination: true, power: 0 });
        const weapon: any = Object.create(Weapon.prototype);
        weapon.rules = { drainWeapon: true };
        weapon.gameObject = s.disc;
        let projectiles = 0;
        const engine: any = { ...s.game, createProjectile: () => { projectiles++; return {}; } };
        weapon.fire({ obj: s.building }, engine);
        expect(projectiles).toBe(0);
        expect(s.trait.getTarget()).toBe(s.building);
        expect(s.building.drainableTrait.getDrainer()).toBe(s.disc);
    });
});

describe('DrainTrait effects', () => {
    test('AC-3: a drained refinery streams credits to the drainer, never below zero', () => {
        const s = scenario({ refinery: true, resourceDestination: true, power: 0 });
        s.trait.startDrain(s.building, s.weapon, s.game);
        s.tick(29);
        expect(s.victim.credits).toBe(100);
        s.tick(1);
        expect(s.victim.credits).toBe(70);
        expect(s.owner.credits).toBe(30);
        s.tick(60);
        expect(s.victim.credits).toBe(10);
        expect(s.owner.credits).toBe(90);
        s.tick(30);
        expect(s.victim.credits).toBe(0);
        expect(s.owner.credits).toBe(100);
        s.tick(300);
        expect(s.victim.credits).toBe(0);
        expect(s.owner.credits).toBe(100);
    });
    test('AC-4: a drained power building forces the victim Low despite surplus', () => {
        const s = scenario({ refinery: false, power: 200 });
        expect(s.victim.powerTrait.isLowPower()).toBe(false);
        s.trait.startDrain(s.building, s.weapon, s.game);
        expect(s.victim.powerTrait.isLowPower()).toBe(true);
        expect(s.victim.powerTrait.isDrained()).toBe(true);
        s.trait.release(s.game);
        expect(s.victim.powerTrait.isLowPower()).toBe(false);
        expect(s.building.drainableTrait.isDrained()).toBe(false);
    });
    test('AC-5: a drained defense cannot fire until released', () => {
        const s = scenario({ refinery: false, power: 0, isBaseDefense: true }, true);
        s.trait.startDrain(s.building, s.weapon, s.game);
        expect(s.building.attackTrait.isDisabled()).toBe(true);
        s.trait.release(s.game);
        expect(s.building.attackTrait.isDisabled()).toBe(false);
    });
    test('AC-6: leaving the cell, a destroyed target or a friendly target releases the link', () => {
        const off = scenario({ refinery: true, resourceDestination: true, power: 0 });
        off.trait.startDrain(off.building, off.weapon, off.game);
        off.trait.overTarget = false;
        // the cell is only tested on CurrentFrame % 16 == 2, so the link
        // survives the ticks in between and dies at the next test
        off.tick(1);
        expect(off.trait.getTarget()).toBe(off.building);
        off.tick(1);
        expect(off.trait.getTarget()).toBeUndefined();
        expect(off.building.drainableTrait.isDrained()).toBe(false);

        const dead = scenario({ refinery: false, power: 200 });
        dead.trait.startDrain(dead.building, dead.weapon, dead.game);
        dead.building.isDestroyed = true;
        dead.tick(1);
        expect(dead.trait.getTarget()).toBeUndefined();
        expect(dead.victim.powerTrait.isLowPower()).toBe(false);

        const ally = scenario({ refinery: false, power: 0, isBaseDefense: true }, true);
        ally.trait.startDrain(ally.building, ally.weapon, ally.game);
        ally.game.areFriendly = () => true;
        ally.tick(1);
        expect(ally.trait.getTarget()).toBeUndefined();
        expect(ally.building.attackTrait.isDisabled()).toBe(false);
    });
    test('AC-7: the drainer dying undoes the victim effects', () => {
        const s = scenario({ refinery: false, power: 200, isBaseDefense: true }, true);
        s.trait.startDrain(s.building, s.weapon, s.game);
        expect(s.victim.powerTrait.isLowPower()).toBe(true);
        s.trait[NotifyDestroy.onDestroy](s.disc, s.game);
        expect(s.trait.getTarget()).toBeUndefined();
        expect(s.victim.powerTrait.isLowPower()).toBe(false);
        expect(s.building.attackTrait.isDisabled()).toBe(false);
        expect(s.building.drainableTrait.isDrained()).toBe(false);
    });
    test('one drainer per building; the building dying releases its drainer', () => {
        const s = scenario({ refinery: true, resourceDestination: true, power: 0 });
        s.trait.startDrain(s.building, s.weapon, s.game);
        const second: any = { id: 3, owner: s.owner, isDestroyed: false, isSpawned: true };
        second.drainTrait = new TestDrainTrait(second);
        second.drainTrait.startDrain(s.building, s.weapon, s.game);
        expect(second.drainTrait.getTarget()).toBeUndefined();
        s.building.drainableTrait[NotifyDestroy.onDestroy](s.building, s.game);
        expect(s.trait.getTarget()).toBeUndefined();
        expect(s.trait.getHash()).toBe(0);
    });
});

describe('AttackTrait weapon choice (AC-8)', () => {
    const attackTrait = new AttackTrait({} as any, {} as any);
    const game: any = { areFriendly: () => false };
    const weapon = (name: string, drainWeapon: boolean) => ({
        rules: { name, drainWeapon },
        warhead: { rules: { verses: new Map() } },
        projectileRules: { isAntiAir: false },
        targeting: { canTarget: () => true },
    });
    const laser = weapon('DiskLaser', false);
    const drain = weapon('DiskDrain', true);
    // Stock [DISK]: Primary=DiskLaser, Secondary=DiskDrain. The chooser picks a
    // slot of this pair (retail SelectWeapon 0x6F3330, branch H).
    const disc: any = { rules: {}, owner: {}, primaryWeapon: laser, secondaryWeapon: drain };
    const building = (drainable: boolean) => ({
        isBuilding: () => true, isInfantry: () => false, isVehicle: () => false, isAircraft: () => false, isTechno: () => true,
        isUnit: () => false, isOverlay: () => false,
        rules: { drainable, armor: undefined }, owner: {},
    });
    test('prefers the drain weapon versus a hostile drainable building', () => {
        expect(attackTrait.selectWeaponFromList(disc, building(true), {}, [laser, drain], game, false, false, false)).toBe(drain);
    });
    test('never picks the drain weapon versus a non-drainable target', () => {
        expect(attackTrait.selectWeaponFromList(disc, building(false), {}, [laser, drain], game, false, false, false)).toBe(laser);
    });
    test('never picks the drain weapon versus a friendly drainable building', () => {
        const friendly: any = { areFriendly: () => true };
        expect(attackTrait.selectWeaponFromList(disc, building(true), {}, [laser, drain], friendly, false, false, false)).toBe(laser);
    });
});

describe('round4: the link is held by the cell, not by range (AC-1, AC-2)', () => {
    test('AC-1: the cell under the drainer is tested every 16 ticks', () => {
        const s = scenario({ refinery: false, resourceDestination: false, power: 200 });
        s.trait.startDrain(s.building, s.weapon, s.game);
        // over another tile of the same foundation: the link holds forever
        s.tick(64);
        expect(s.trait.getTarget()).toBe(s.building);
        s.trait.overTarget = false;
        // the next test lands within 16 ticks
        s.tick(16);
        expect(s.trait.getTarget()).toBeUndefined();
        expect(s.victim.powerTrait.isLowPower()).toBe(false);
    });
    test('AC-1: the period is exactly 16 ticks, not merely "at most 16"', () => {
        // The live scenario can only bound the grace (`grace <= 16`), which a
        // period of 8 or 4 satisfies just as well. Here `currentTick` is driven
        // by hand, so the release tick is a literal: the link starts at tick 0,
        // the disc goes off-cell at tick 3, and the next `% 16 == 2` is tick 18.
        // A period of 8 would test at tick 10 and kill the link seven ticks
        // early, reddening the "still linked at 17" leg; a period of 32 would
        // not test until tick 34, reddening the "gone at 18" leg.
        const s = scenario({ refinery: false, resourceDestination: false, power: 200 });
        expect(s.game.currentTick).toBe(0);
        s.trait.startDrain(s.building, s.weapon, s.game);
        // tick 2 is a cell test and the disc is still over the building
        s.tick(3);
        expect(s.game.currentTick).toBe(3);
        expect(s.trait.getTarget()).toBe(s.building);
        s.trait.overTarget = false;
        // 14 ticks of grace: 4 through 17 carry no cell test at all
        s.tick(14);
        expect(s.game.currentTick).toBe(17);
        expect(s.trait.getTarget()).toBe(s.building);
        expect(s.victim.powerTrait.isLowPower()).toBe(true);
        // and tick 18 is the next one
        s.tick(1);
        expect(s.game.currentTick).toBe(18);
        expect(s.trait.getTarget()).toBeUndefined();
        expect(s.victim.powerTrait.isLowPower()).toBe(false);
    });
    test('AC-2: no weapon-range test remains', () => {
        // A real DrainTrait (no isOverTarget override) with a tileOccupation
        // that answers "yes, that building is on this tile" keeps the link no
        // matter how far the weapon would reach - the weapon is not consulted.
        // `range` is a counting accessor rather than a number, so `rangeReads`
        // says exactly one thing: whether the link path read
        // `weapon.rules.range`. It does NOT catch a release that measured a
        // distance without consulting the weapon - that implementation reads
        // nothing and leaves the counter at 0. What catches that one is the
        // pair of cell-test legs below (the link survives 64 ticks while the
        // cell answers "yes" and dies within 16 of it answering "no", both
        // decided by the tileOccupation stub alone) plus the fixture itself:
        // neither the disc nor the building carries a `tile` or a `position`,
        // so any geometry would throw rather than pass.
        const s = scenario({ refinery: false, resourceDestination: false, power: 200 });
        const real = new DrainTrait(s.disc);
        s.disc.drainTrait = real;
        s.game.map.tileOccupation.isTileOccupiedBy = (tile: any, obj: any) => obj === s.building;
        let rangeReads = 0;
        const weaponRules: any = { drainWeapon: true, get range() { rangeReads++; return 0; } };
        real.startDrain(s.building, { rules: weaponRules }, s.game);
        s.tick(64);
        expect(real.getTarget()).toBe(s.building);
        // the link path must not consult the weapon range
        expect(rangeReads).toBe(0);
        s.game.map.tileOccupation.isTileOccupiedBy = () => false;
        s.tick(16);
        expect(real.getTarget()).toBeUndefined();
        // nor may the release path
        expect(rangeReads).toBe(0);
    });
    test('the money follows the global frame and ResourceDestination, not the refinery role', () => {
        // [YAREFN] carries Drainable and ResourceDestination but not Refinery.
        const yuri = scenario({ refinery: false, resourceDestination: true, power: 0 });
        yuri.trait.startDrain(yuri.building, yuri.weapon, yuri.game);
        yuri.tick(29);
        expect(yuri.victim.credits).toBe(100);
        yuri.tick(1);
        expect(yuri.victim.credits).toBe(70);
        // a Refinery=yes building without ResourceDestination pays nothing
        const plain = scenario({ refinery: true, resourceDestination: false, power: 0 });
        plain.trait.startDrain(plain.building, plain.weapon, plain.game);
        plain.tick(120);
        expect(plain.victim.credits).toBe(100);
        expect(plain.owner.credits).toBe(0);
        // the phase is the global frame, not the age of the link
        const late = scenario({ refinery: true, resourceDestination: true, power: 0 });
        late.game.currentTick = 25;
        late.trait.startDrain(late.building, late.weapon, late.game);
        late.tick(5);
        expect(late.victim.credits).toBe(70);
    });
    test('ResourceDestination parses, and the slave miner derives it', () => {
        const ini = new IniFile('[YAREFN]\nCost=2000\nDrainable=yes\nResourceDestination=yes\n[GAPOWR]\nCost=800\nDrainable=yes\n[SMIN]\nCost=1750\nEnslaves=SLAV\n');
        expect(new TechnoRules(ObjectType.Building, ini.getSection('YAREFN'), 0, {}).resourceDestination).toBe(true);
        expect(new TechnoRules(ObjectType.Building, ini.getSection('GAPOWR'), 1, {}).resourceDestination).toBe(false);
        expect(new TechnoRules(ObjectType.Building, ini.getSection('SMIN'), 2, {}).resourceDestination).toBe(true);
    });
});

// Task yr-disk-drain-hover: the disc has to be parked ON the building before
// the link can start. Retail's link start (TechnoClass::Fire @0x6FDD50 ->
// 0x70FD70) opens with `GetCell()->GetBuilding() == target` and drops the shot
// otherwise, and [DiskDrain] carries OmniFire only "since if I am directly over
// my target it will baffle the CloseEnough test for the facing".

/** A patch of tiles with stable identity, indexed by map coords. */
function fakeMap() {
    const tiles = new Map<string, any>();
    const at = (rx: number, ry: number) => {
        const key = `${rx},${ry}`;
        let tile = tiles.get(key);
        if (!tile) {
            tile = { rx, ry, z: 0, landType: 0, rampType: 0 };
            tiles.set(key, tile);
        }
        return tile;
    };
    const tileOccupation: any = {
        calculateTilesForGameObject(tile: any, obj: any) {
            const foundation = obj.getFoundation ? obj.getFoundation() : { width: 1, height: 1 };
            const out: any[] = [];
            for (let x = 0; x < foundation.width; x++) {
                for (let y = 0; y < foundation.height; y++) {
                    out.push(at(tile.rx + x, tile.ry + y));
                }
            }
            return out;
        },
        isTileOccupiedBy(tile: any, obj: any) {
            return this.calculateTilesForGameObject(obj.tile, obj).includes(tile);
        },
        getBridgeOnTile: () => undefined,
        getObjectsOnTile: () => [],
        getAirObjectsOnTile: () => [],
    };
    return { at, tileOccupation };
}

function hoverScenario({ discAt, drainWeapon = true, withApproach = true, foundation = { width: 2, height: 2 } }: { discAt: [number, number]; drainWeapon?: boolean; withApproach?: boolean; foundation?: { width: number; height: number }; }) {
    const { at, tileOccupation } = fakeMap();
    const game: any = {
        currentTick: 0,
        rules: {
            elevationModel: { getBonus: () => 0 },
            general: { prism: { type: 'GAPRIS', supportMax: 0, supportModifier: 0 } },
            combatDamage: { drainMoneyAmount: 30, drainMoneyFrameDelay: 30 },
        },
        map: {
            tiles: { getByMapCoords: (x: number, y: number) => at(x, y) },
            tileOccupation,
            isWithinBounds: () => true,
            mapBounds: { isWithinBounds: () => true },
            getObjectsOnTile: () => [],
            getGroundObjectsOnTile: () => [],
        },
        isValidTarget: () => true,
        areFriendly: () => false,
        createTarget: (obj: any, tile: any) => new Target(obj, tile, tileOccupation),
        traits: noTraits,
        events: { dispatch: () => undefined },
    };
    const victim: any = { name: 'victim', credits: 1000 };
    victim.powerTrait = new PowerTrait(victim);
    // A consumer alongside the drained plant, so the house's total drain is
    // positive (AC-4) rather than 0 (AC-5), and isLowPower() below is
    // exercising the drain-forces-Low path, not the drain-with-no-load one.
    victim.powerTrait.updateFrom({ rules: { power: -100 }, healthTrait: { getHitPoints: () => 100, getMaxHitPoints: () => 100 } }, 'add', game);
    const owner: any = { name: 'yuri', credits: 0 };
    // The building sits with its top-left tile on (10,10). `centerTile` is
    // derived the way Game.doSpawnObject does it from ObjectArt.foundationCenter:
    // a 2x2 centres on its top-left tile, a 3x3 on the middle one. Either way
    // "over the foundation" and "on the centre tile" are different questions.
    const foundationCenter = {
        x: Math.floor(foundation.width / 2 - 0.5),
        y: Math.floor(foundation.height / 2 - 0.5),
    };
    const plant: any = {
        id: 2, name: 'GAPOWR', owner: victim, tile: at(10, 10),
        centerTile: at(10 + foundationCenter.x, 10 + foundationCenter.y),
        position: { worldPosition: new Vector3(1000, 0, 1000), tileElevation: 0 },
        zone: ZoneType.Ground, isDestroyed: false, isDisposed: false, isSpawned: true,
        rules: { drainable: true, resourceDestination: false, power: 200, isBaseDefense: false },
        healthTrait: { getHitPoints: () => 100, getMaxHitPoints: () => 100 },
        traits: noTraits,
        isUnit: () => false, isBuilding: () => true, isTechno: () => true, isOverlay: () => false,
        isAircraft: () => false, isVehicle: () => false, isInfantry: () => false,
        getFoundation: () => foundation,
        // The real building's own coordinate maths, so the fake cannot drift
        // from BuildingClass::GetCoords @0x447AC0.
        getFoundationCenterOffset: Building.prototype.getFoundationCenterOffset,
        getFoundationCenterSpot: Building.prototype.getFoundationCenterSpot,
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false },
        getBridge: () => undefined,
    };
    // MoveInWeaponRangeTask and AttackTask branch on `instanceof GameObject`
    // to decide whether a target has a foundation, so the fake has to be one.
    // The prototype goes on last: the own `tile`/`isBuilding` properties above
    // then shadow GameObject's getters instead of being rejected by them.
    Object.setPrototypeOf(plant, GameObject.prototype);
    plant.drainableTrait = new DrainableTrait(plant);
    // In the owner's tally, as every real plant is (retail's drain flag reads its output).
    victim.powerTrait.updateFrom(plant, 'add', game);
    const disc: any = {
        id: 1, name: 'DISK', owner, ammo: -1, isFiring: false, direction: 0,
        isDestroyed: false, isSpawned: true, zone: ZoneType.Air, onBridge: false,
        tile: at(discAt[0], discAt[1]),
        // A non-zero world position: AttackTask treats a zero-length vector as
        // "not sampled yet" and would re-enter CheckRange forever.
        position: {
            worldPosition: new Vector3(900, 0, 1000), tileElevation: 0,
            // What MoveTask.computeTargetOffset reads when no parking offset
            // is in play: a vehicle's sub-cell centre.
            computeSubCellOffset: () => new Vector2(128, 128),
            getTileOffset: () => new Vector2(128, 128),
        },
        rules: {
            balloonHover: true, hoverAttack: false, movementZone: MovementZone.Fly,
            locomotor: LocomotorType.Jumpjet, airRangeBonus: 0, fighter: false,
            spawned: false, rot: 100, distributedFire: false, omniFire: false,
        },
        art: { fireUp: 0 },
        traits: noTraits,
        isUnit: () => true, isVehicle: () => true, isInfantry: () => false,
        isBuilding: () => false, isAircraft: () => false, isTechno: () => true,
        getFoundation: () => ({ width: 1, height: 1 }),
        attackTrait: {
            attackState: AttackState.Idle, currentTarget: undefined as any,
            // AttackTask writes its target through the trait's own setter.
            setCurrentTarget(_obj: any, target: any) { this.currentTarget = target; },
            isDisabled: () => false, isOnCooldown: () => false,
            expirePassiveScanCooldown: () => undefined,
        },
        moveTrait: {
            baseSpeed: 15, isDisabled: () => false, lastMoveResult: 0, lastTeleportTick: -1,
            moveState: 0, lastTargetOffset: undefined, lastVelocity: undefined,
            velocity: new Vector3(0, 0, 0), collisionState: 0, currentWaypoint: undefined,
            locomotor: undefined, unreservePathNodes: () => undefined,
        },
        unitOrderTrait: { hasTasks: () => false, waypointPath: undefined },
    };
    disc.drainTrait = new DrainTrait(disc);
    const fired: any[] = [];
    const weapon: any = {
        rules: {
            drainWeapon, fireOnce: true, omniFire: true, limboLaunch: false,
            spawner: false, cellRangefinding: true, suicide: false,
        },
        projectileRules: {
            arcing: false, vertical: true, subjectToElevation: false, isAntiAir: false,
            subjectToWalls: false, subjectToCliffs: false, iniRot: 0, rot: 0,
        },
        warhead: { rules: { wall: false, ivanBomb: false, temporal: false } },
        range: 1.5, minRange: 0, type: WeaponType.Secondary,
        targeting: { canTarget: () => true },
        hasBurstsLeft: () => false,
        fire(target: any) { fired.push(target); disc.drainTrait.startDrain(target.obj, this, game); },
    };
    // AttackTask asks the chooser on every pass (retail Mission_Attack ->
    // SelectWeapon 0x6F3330); here it answers the weapon the scenario is about.
    disc.attackTrait.selectWeaponVersus = () => weapon;
    const target = new Target(plant, plant.centerTile, tileOccupation);
    const task = new AttackTask(game, target, weapon, {});
    task.onStart(disc);
    let approach: any;
    if (withApproach) {
        // The approach the AttackTask itself would have created; a bare prototype
        // instance is enough for the `instanceof` lookup and the fields read here.
        approach = Object.create(MoveInWeaponRangeTask.prototype);
        Object.assign(approach, {
            children: [], cancellable: true, status: TaskStatus.Running,
            target: plant, weapon, cancelled: false,
            cancel() { this.cancelled = true; },
            isCancelling: () => false,
        });
        task.children.push(approach);
        // What AttackTask records when it launches the approach itself.
        (task as any).lastSelfTileBeforeMove = disc.tile;
        (task as any).lastSelfMoveTargetTile = plant.tile;
        (task as any).moveExecuted = true;
    }
    return { game, task, disc, plant, weapon, fired, approach, at, victim, owner, tileOccupation, foundation };
}

describe('yr-disk-drain-hover: the drain link needs the disc over the building', () => {
    test('the approach is not cut short at the drain weapon range', () => {
        // One tile west of the foundation: inside DiskDrain's 1.5-cell range,
        // but not over the building.
        const s = hoverScenario({ discAt: [9, 10] });
        expect(s.task.onTick(s.disc)).toBe(false);
        expect(s.fired.length).toBe(0);
        expect(s.approach.cancelled).toBe(false);
        expect(s.disc.drainTrait.getTarget()).toBeUndefined();
    });
    test("on the building's own coordinate the approach ends and the link starts", () => {
        // A 2x2's coordinate falls on the boundary of its four cells and floors
        // into the down-right one, not into `centerTile`.
        const s = hoverScenario({ discAt: [11, 11] });
        expect(s.disc.tile).toBe(s.plant.getFoundationCenterSpot(s.game.map.tiles).tile);
        expect(s.disc.tile).not.toBe(s.plant.centerTile);
        expect(s.task.onTick(s.disc)).toBe(true);
        expect(s.fired.length).toBe(1);
        expect(s.approach.cancelled).toBe(true);
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        expect(s.plant.drainableTrait.isDrained()).toBe(true);
    });
    test("a disc already on the building's coordinate orders no further move", () => {
        const s = hoverScenario({ discAt: [11, 11], withApproach: false });
        expect(s.task.children.filter((task: any) => task instanceof MoveInWeaponRangeTask).length).toBe(0);
        expect(s.task.onTick(s.disc)).toBe(true);
        expect(s.task.children.filter((task: any) => task instanceof MoveInWeaponRangeTask).length).toBe(0);
        expect(s.fired.length).toBe(1);
    });
    test('a non-drain weapon still fires from inside its range', () => {
        // The tightened rule is the drain weapon's alone: the disc laser keeps
        // firing the moment the approach has it in range.
        const s = hoverScenario({ discAt: [9, 10], drainWeapon: false });
        expect(s.task.onTick(s.disc)).toBe(true);
        expect(s.fired.length).toBe(1);
    });
    test('startDrain off the building creates no link at all', () => {
        const s = hoverScenario({ discAt: [9, 10], withApproach: false });
        s.disc.drainTrait.startDrain(s.plant, s.weapon, s.game);
        expect(s.disc.drainTrait.getTarget()).toBeUndefined();
        expect(s.plant.drainableTrait.isDrained()).toBe(false);
        expect(s.victim.powerTrait.isDrained()).toBe(false);
        // Move it over the far corner and the link takes.
        s.disc.tile = s.at(11, 11);
        s.disc.drainTrait.startDrain(s.plant, s.weapon, s.game);
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        expect(s.victim.powerTrait.isDrained()).toBe(true);
    });
    test('a link held over a non-centre foundation tile survives 64 ticks', () => {
        const s = hoverScenario({ discAt: [11, 11], withApproach: false });
        s.disc.drainTrait.startDrain(s.plant, s.weapon, s.game);
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        for (let i = 0; i < 64; i++) {
            s.game.currentTick++;
            s.disc.drainTrait[NotifyTick.onTick](s.disc, s.game);
        }
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        expect(s.victim.powerTrait.isLowPower()).toBe(true);
        // Off the foundation, the next cell test drops it.
        s.disc.tile = s.at(9, 10);
        for (let i = 0; i < 16; i++) {
            s.game.currentTick++;
            s.disc.drainTrait[NotifyTick.onTick](s.disc, s.game);
        }
        expect(s.disc.drainTrait.getTarget()).toBeUndefined();
        expect(s.victim.powerTrait.isLowPower()).toBe(false);
    });
    test('a 1x1 target holds the link only while the disc is on its single tile', () => {
        // SPEC-DRAIN-7, the sharpest reading of UnitClass::Update @0x7360C0:
        // with one foundation tile there is no slack at all - the cell test
        // that follows the disc off the building is the same one that would
        // have held it over any tile of a bigger plant.
        const s = hoverScenario({ discAt: [10, 10], withApproach: false, foundation: { width: 1, height: 1 } });
        expect(s.disc.tile).toBe(s.plant.tile);
        s.disc.drainTrait.startDrain(s.plant, s.weapon, s.game);
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        for (let i = 0; i < 64; i++) {
            s.game.currentTick++;
            s.disc.drainTrait[NotifyTick.onTick](s.disc, s.game);
        }
        // four cell tests passed on the one tile the building occupies
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        expect(s.victim.powerTrait.isLowPower()).toBe(true);
        // One tile east is already off the whole building.
        s.disc.tile = s.at(11, 10);
        for (let i = 0; i < 16; i++) {
            s.game.currentTick++;
            s.disc.drainTrait[NotifyTick.onTick](s.disc, s.game);
        }
        expect(s.disc.drainTrait.getTarget()).toBeUndefined();
        expect(s.victim.powerTrait.isLowPower()).toBe(false);
    });
    test('a 3x2 foundation holds the link from a tile that is neither its centre nor its coordinate', () => {
        // The mixed odd/even case: the coordinate spot floors into (11,11) and
        // `centerTile` is (11,10), so (12,11) is a plain foundation tile and
        // nothing else. The cell test asks only "is the drained building on
        // this cell", so the link is indifferent to which tile that is.
        const s = hoverScenario({ discAt: [10, 10], withApproach: false, foundation: { width: 3, height: 2 } });
        expect(s.plant.centerTile).toBe(s.at(11, 10));
        expect(s.plant.getFoundationCenterSpot(s.game.map.tiles).tile).toBe(s.at(11, 11));
        // the link starts on the top-left tile
        s.disc.drainTrait.startDrain(s.plant, s.weapon, s.game);
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        // and then the disc drifts to the far corner of the foundation
        s.disc.tile = s.at(12, 11);
        for (let i = 0; i < 64; i++) {
            s.game.currentTick++;
            s.disc.drainTrait[NotifyTick.onTick](s.disc, s.game);
        }
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        expect(s.victim.powerTrait.isLowPower()).toBe(true);
        // One tile further south is off the 3x2 entirely.
        s.disc.tile = s.at(12, 12);
        for (let i = 0; i < 16; i++) {
            s.game.currentTick++;
            s.disc.drainTrait[NotifyTick.onTick](s.disc, s.game);
        }
        expect(s.disc.drainTrait.getTarget()).toBeUndefined();
        expect(s.victim.powerTrait.isLowPower()).toBe(false);
    });
});

// Task yr-disc-frozen-while-draining: retail's TechnoClass::SelectWeapon
// 0x6F3330 picks the drain weapon only while DrainTarget (+0x1CC) is empty, and
// Mission_Attack asks it again every pass. So when the link is released while
// an explicit attack on a Drainable building is running, the next pass swaps the
// laser for the drain weapon and the disc flies onto the building; while the
// link holds, the disc keeps the laser and stays where it is.

function laserDrainScenario(discAt: [number, number], laserRange = 7) {
    const s = hoverScenario({ discAt, drainWeapon: false });
    const laser: any = s.weapon;
    laser.range = laserRange;
    laser.rules.fireOnce = false;
    laser.fire = function (target: any) { s.fired.push(target); };
    const drain: any = Object.create(laser);
    drain.rules = { ...laser.rules, drainWeapon: true, fireOnce: true };
    drain.range = 1.5;
    drain.fire = function (target: any) { s.fired.push(target); s.disc.drainTrait.startDrain(target.obj, this, s.game); };
    // Retail SelectWeapon: the drain weapon only while the drainer holds no link.
    s.disc.attackTrait.selectWeaponVersus = () => (s.disc.drainTrait.isActive() ? laser : drain);
    return { ...s, laser, drain };
}

describe('yr-disc-frozen-while-draining: the weapon is picked again once the link is gone', () => {
    test('AC-1: a released link swaps the laser for the drain weapon', () => {
        const s = laserDrainScenario([9, 10]);
        expect(s.task.getWeapon()).toBe(s.laser);
        s.task.onTick(s.disc);
        expect(s.task.getWeapon()).toBe(s.drain);
    });
    test('AC-2: the approach keeps running until the disc stands on the coordinate, then the link starts', () => {
        const s = laserDrainScenario([9, 10]);
        expect(s.task.onTick(s.disc)).toBe(false);
        expect(s.approach.cancelled).toBe(false);
        expect(s.fired.length).toBe(0);
        s.disc.tile = s.at(11, 11);
        expect(s.task.onTick(s.disc)).toBe(true);
        expect(s.fired.length).toBe(1);
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
    });
    test('AC-3: a disc holding the link keeps its tile, the link and the laser for 64 ticks', () => {
        const s = laserDrainScenario([11, 11]);
        s.disc.drainTrait.startDrain(s.plant, s.drain, s.game);
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        const tile = s.disc.tile;
        for (let i = 0; i < 64; i++) {
            s.game.currentTick++;
            s.task.onTick(s.disc);
            s.disc.drainTrait[NotifyTick.onTick](s.disc, s.game);
        }
        expect(s.disc.tile).toBe(tile);
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        expect(s.task.getWeapon()).toBe(s.laser);
        expect(s.approach.cancelled).toBe(true);
    });
    test('AC-3: a linked disc standing on a foundation tile other than the coordinate launches no approach for the laser', () => {
        const s = laserDrainScenario([10, 10]);
        s.task.children.length = 0;
        s.disc.drainTrait.startDrain(s.plant, s.drain, s.game);
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        s.task.onTick(s.disc);
        expect(s.task.children.some((task: any) => task instanceof MoveInWeaponRangeTask)).toBe(false);
        expect(s.disc.tile).toBe(s.at(10, 10));
    });
    test('AC-3: a disc linked on one building and ordered at another within laser range keeps its tile and its link for 64 ticks', () => {
        const s = laserDrainScenario([11, 11]);
        s.disc.drainTrait.startDrain(s.plant, s.drain, s.game);
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        // Building B: a second plant 3 tiles east, inside the laser's range of 7.
        const own = (value: any) => ({ value, writable: true, enumerable: true, configurable: true });
        const other: any = Object.create(Object.getPrototypeOf(s.plant), {
            ...Object.getOwnPropertyDescriptors(s.plant),
            id: own(3), tile: own(s.at(14, 10)), centerTile: own(s.at(14, 10)),
        });
        other.drainableTrait = new DrainableTrait(other);
        const order = new AttackTask(s.game, new Target(other, other.centerTile, s.tileOccupation), s.laser, {});
        order.onStart(s.disc);
        const tile = s.disc.tile;
        for (let i = 0; i < 64; i++) {
            s.game.currentTick++;
            order.onTick(s.disc);
            s.disc.drainTrait[NotifyTick.onTick](s.disc, s.game);
        }
        expect(order.children.some((task: any) => task instanceof MoveInWeaponRangeTask)).toBe(false);
        expect(s.disc.tile).toBe(tile);
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        expect(order.getWeapon()).toBe(s.laser);
        expect(s.fired.length).toBeGreaterThan(0);
        expect(s.fired.every((target: any) => target.obj === other)).toBe(true);
    });
});

// AC-5 of yr-disc-frozen-while-draining: a move order given to a draining disc
// moves it. Driven through the real UnitOrderTrait -> MoveTask -> MoveTrait over
// a real TileOccupation and Terrain (the CrushMotion.test.ts world, cut down to
// what a move needs), with a straight-line stand-in for the Jumpjet locomotor.
const DISK_INI = new IniFile(`
[DISK]
Name=Floating Disc
Strength=600
Armor=heavy
Speed=15
BalloonHover=yes
Locomotor={92612C46-F71F-11d1-AC9F-006008055BB5}
SpeedType=Hover
MovementZone=Fly
`);

function moveWorld(width: number, height: number) {
    const tiles: any[] = [];
    const tilesByRxy: any[] = new Array(width * height);
    for (let ry = 0; ry < height; ry++) {
        for (let rx = 0; rx < width; rx++) {
            const tile = {
                rx, ry, dx: rx - ry + height, dy: rx + ry, z: 0, rampType: 0, id: rx + '_' + ry,
                landType: LandType.Clear, onBridgeLandType: undefined, terrainType: TerrainType.Clear,
            };
            tiles.push(tile);
            tilesByRxy[rx + ry * width] = tile;
        }
    }
    const collection: any = Object.create(TileCollection.prototype);
    collection.tiles = tiles;
    collection.tilesByRxy = tilesByRxy;
    collection.rSize = { width, height };
    collection.getByMapCoords = (x: number, y: number) =>
        x < 0 || y < 0 || x >= width || y >= height ? undefined : tilesByRxy[x + y * width];
    const occupation = new TileOccupation(collection);
    const noopEvent = { subscribe: () => {}, unsubscribe: () => {} };
    const mapBounds = {
        isWithinBounds: (t: any) => !!t && t.rx >= 0 && t.ry >= 0 && t.rx < width && t.ry < height,
        onLocalResize: noopEvent,
    };
    const landRules = { getLandRules: () => ({ getSpeedModifier: () => 1 }) };
    const terrain = new Terrain(collection, 'temperate' as any, mapBounds as any, occupation as any, landRules as any);
    const game: any = {
        currentTick: 0,
        generateRandomInt: (min: number) => min,
        map: {
            tiles: collection, mapBounds, tileOccupation: occupation, terrain,
            technosByTile: { updateObject: () => {} },
            getObjectsOnTile: (t: any) => occupation.getObjectsOnTile(t),
            getGroundObjectsOnTile: (t: any) => occupation.getGroundObjectsOnTile(t),
            isWithinBounds: (t: any) => mapBounds.isWithinBounds(t),
            getTheaterType: () => 'temperate',
        },
        rules: { ...landRules, combatDamage: { playerScatter: false }, iq: { maxIqLevels: 5, scatter: 2 } },
        alliances: { haveSharedIntel: (a: any, b: any) => a === b },
        areFriendly: (a: any, b: any) => a.owner === b.owner,
        events: { dispatch: () => {} },
        traits: noTraits,
        crateGeneratorTrait: { pickupCrate: () => {}, peekInsideCrate: () => undefined },
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
    };
    return { game, occupation, tileAt: (rx: number, ry: number) => tilesByRxy[rx + ry * width] };
}

describe('yr-disc-frozen-while-draining: a draining disc ordered onto empty ground moves (AC-5)', () => {
    test('AC-5: a disc holding a drain link leaves its tile on a move order', () => {
        const world = moveWorld(16, 4);
        const rules = new TechnoRules(ObjectType.Vehicle, DISK_INI.getSection('DISK') as any, 0, {} as any);
        const position = new ObjectPosition(world.game.map.tiles, world.occupation as any);
        const disc: any = {
            id: 1, name: 'DISK', rules, owner: 'yuri', isSpawned: true, isDestroyed: false,
            position, onBridge: false, zone: ZoneType.Ground, direction: 0, crusher: false,
            crateBonuses: { speed: 1 }, healthTrait: { health: 100 }, traits: noTraits,
            invulnerableTrait: { isActive: () => false },
            get tile() { return position.tile; },
            get tileElevation() { return position.tileElevation; },
            getFoundation: () => ({ width: 1, height: 1 }),
            isUnit: () => true, isVehicle: () => true, isInfantry: () => false, isAircraft: () => false,
            isBuilding: () => false, isOverlay: () => false, isTerrain: () => false, isTechno: () => true,
            isSmudge: () => false,
        };
        position.tile = world.tileAt(1, 1);
        position.subCell = 0;
        disc.moveTrait = new RealMoveTrait(disc, world.occupation as any);
        disc.unitOrderTrait = new UnitOrderTrait(disc);
        world.occupation.occupyTileRange(disc.tile, disc);
        // Straight-line stand-in for the Jumpjet locomotor: 32 leptons a tick.
        disc.moveTrait.locomotor = {
            ignoresTerrain: false, allowOutOfBounds: false, onNewWaypoint: () => undefined,
            tick(unit: any, waypoint: { x: number; y: number }) {
                const pos = unit.position.worldPosition;
                const dx = waypoint.x - pos.x;
                const dz = waypoint.y - pos.z;
                const dist = Math.hypot(dx, dz);
                const step = dist <= 32 ? 1 : 32 / dist;
                const distance = new Vector3(dx * step, 0, dz * step);
                unit.moveTrait.velocity.set(distance.x, 0, distance.z);
                return { distance, done: dist <= 32 };
            },
        };
        // The link: DrainTrait's own state, held on a building elsewhere.
        disc.drainTrait = new DrainTrait(disc);
        (disc.drainTrait as any).target = { id: 99 };
        expect(disc.drainTrait.isActive()).toBe(true);
        const start = disc.tile;
        disc.unitOrderTrait.addTask(new MoveTask(world.game, world.tileAt(9, 1), false));
        for (let tick = 1; tick <= 120 && disc.unitOrderTrait.hasTasks(); tick++) {
            world.game.currentTick = tick;
            disc.unitOrderTrait[NotifyTick.onTick](disc, 1);
        }
        expect(disc.tile).not.toBe(start);
        expect(disc.tile).toBe(world.tileAt(9, 1));
    });
});

// Task yr-disk-drain-park-center: the disc parks over the building's own
// coordinate, not on the first foundation tile it reaches. Retail's
// UnitClass::ApproachTarget @0x7414E0 hands SetDestination the target OBJECT
// for a BalloonHover unit whose selected weapon has a Vertical projectile
// ([DiskDrain] Projectile=InvisibleVertical), and BuildingClass::GetCoords
// @0x447AC0 turns that into Location + (Foundation - 1) / 2 cells - the middle
// of the foundation. The drain LINK is unchanged: any foundation tile holds it.

describe('yr-disk-drain-park-center: the approach aims at the foundation centre', () => {
    test('the approach destination of a 2x2 target is the cell holding its coordinate', () => {
        const s = hoverScenario({ discAt: [9, 10], withApproach: false });
        const approach = new MoveInWeaponRangeTask(s.game, s.plant, false, s.weapon);
        approach.onStart(s.disc);
        expect((approach as any).targetTile).toBe(s.at(11, 11));
        // `centerTile` is a foundation tile but half a cell up-left of the
        // coordinate, so it is not where the approach stops any more.
        expect(s.plant.centerTile).toBe(s.at(10, 10));
        expect(approach.isCloseEnoughToDest(s.disc, s.plant.centerTile)).toBe(false);
        expect(approach.isCloseEnoughToDest(s.disc, s.at(11, 11))).toBe(true);
    });
    test('the approach destination of a 3x3 target is its middle tile', () => {
        // An odd dimension puts the coordinate on the centre of the middle
        // cell, so the park tile and `centerTile` are the same one.
        const s = hoverScenario({ discAt: [9, 10], withApproach: false, foundation: { width: 3, height: 3 } });
        expect(s.plant.centerTile).toBe(s.at(11, 11));
        const approach = new MoveInWeaponRangeTask(s.game, s.plant, false, s.weapon);
        approach.onStart(s.disc);
        expect((approach as any).targetTile).toBe(s.plant.centerTile);
        expect(approach.isCloseEnoughToDest(s.disc, s.at(10, 10))).toBe(false);
        expect(approach.isCloseEnoughToDest(s.disc, s.at(12, 12))).toBe(false);
        expect(approach.isCloseEnoughToDest(s.disc, s.at(11, 11))).toBe(true);
    });
    test('a disc on a corner tile of a 3x3 keeps its approach running and does not fire', () => {
        const s = hoverScenario({ discAt: [10, 10], foundation: { width: 3, height: 3 } });
        expect(s.disc.tile).not.toBe(s.plant.centerTile);
        expect(s.task.onTick(s.disc)).toBe(false);
        expect(s.fired.length).toBe(0);
        expect(s.approach.cancelled).toBe(false);
        expect(s.disc.drainTrait.getTarget()).toBeUndefined();
    });
    test("a disc parked on a corner with no approach is sent on to the coordinate", () => {
        const s = hoverScenario({ discAt: [10, 10], withApproach: false });
        expect(s.task.onTick(s.disc)).toBe(false);
        const moves = s.task.children.filter((task: any) => task instanceof MoveInWeaponRangeTask);
        expect(moves.length).toBe(1);
        (moves[0] as any).onStart(s.disc);
        expect((moves[0] as any).targetTile).toBe(s.at(11, 11));
        expect(s.fired.length).toBe(0);
    });
    test('the disc fires once it reaches the centre of a 3x3', () => {
        const s = hoverScenario({ discAt: [11, 11], foundation: { width: 3, height: 3 } });
        expect(s.disc.tile).toBe(s.plant.centerTile);
        expect(s.task.onTick(s.disc)).toBe(true);
        expect(s.fired.length).toBe(1);
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
    });
    test('the link condition stays looser than the parking rule', () => {
        // SPEC-DRAIN-18: a disc nudged off the middle keeps draining, it just
        // may no longer start a link there... it can, from any foundation tile.
        const s = hoverScenario({ discAt: [12, 12], withApproach: false, foundation: { width: 3, height: 3 } });
        expect(s.disc.tile).not.toBe(s.plant.centerTile);
        s.disc.drainTrait.startDrain(s.plant, s.weapon, s.game);
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
        for (let i = 0; i < 64; i++) {
            s.game.currentTick++;
            s.disc.drainTrait[NotifyTick.onTick](s.disc, s.game);
        }
        expect(s.disc.drainTrait.getTarget()).toBe(s.plant);
    });
});


// Task yr-disk-drain-park-exact: the parking point is retail's building
// COORDINATE, not a cell. BuildingClass::GetCoords @0x447AC0 returns
// `Location + Foundation * 128 - 128` on each axis, and `Location` is the
// centre of the top-left foundation cell, so the point is `foundation * 128`
// leptons from that cell's origin. An odd dimension lands on the middle cell's
// centre (offset 128), an even one on a cell boundary (offset 0 of the cell
// down-right of `centerTile`).

describe('yr-disk-drain-park-exact: the disc parks on the building coordinate', () => {
    const leptons = (spot: any) => ({
        x: spot.tile.rx * 256 + spot.offset.x,
        y: spot.tile.ry * 256 + spot.offset.y,
    });
    test('a 2x2 resolves to the boundary of its four cells', () => {
        const s = hoverScenario({ discAt: [9, 10], withApproach: false });
        const spot = s.plant.getFoundationCenterSpot(s.game.map.tiles);
        // 10 * 256 + 2 * 128 on both axes.
        expect(leptons(spot)).toEqual({ x: 2816, y: 2816 });
        expect(spot.tile).toBe(s.at(11, 11));
        expect(spot.offset).toEqual(new Vector2(0, 0));
        // Half a cell down-right of the engine's centre tile.
        expect(s.plant.centerTile).toBe(s.at(10, 10));
    });
    test('a 3x3 resolves to the centre of its middle cell', () => {
        const s = hoverScenario({ discAt: [9, 10], withApproach: false, foundation: { width: 3, height: 3 } });
        const spot = s.plant.getFoundationCenterSpot(s.game.map.tiles);
        // 10 * 256 + 3 * 128 on both axes.
        expect(leptons(spot)).toEqual({ x: 2944, y: 2944 });
        expect(spot.tile).toBe(s.at(11, 11));
        expect(spot.offset).toEqual(new Vector2(128, 128));
        // An odd foundation was already exact: same cell as `centerTile`.
        expect(spot.tile).toBe(s.plant.centerTile);
    });
    test('a 4x3 mixes the two: a boundary across, a cell centre down', () => {
        const s = hoverScenario({ discAt: [9, 10], withApproach: false, foundation: { width: 4, height: 3 } });
        const spot = s.plant.getFoundationCenterSpot(s.game.map.tiles);
        // 10 * 256 + 4 * 128 across, 10 * 256 + 3 * 128 down.
        expect(leptons(spot)).toEqual({ x: 3072, y: 2944 });
        expect(spot.tile).toBe(s.at(12, 11));
        expect(spot.offset).toEqual(new Vector2(0, 128));
        expect(s.plant.centerTile).toBe(s.at(11, 11));
    });
    test('the approach carries the coordinate as tile plus sub-tile offset', () => {
        const s = hoverScenario({ discAt: [9, 10], withApproach: false, foundation: { width: 4, height: 3 } });
        const spot = s.plant.getFoundationCenterSpot(s.game.map.tiles);
        const approach = new MoveInWeaponRangeTask(s.game, s.plant, false, s.weapon);
        approach.onStart(s.disc);
        expect((approach as any).targetTile).toBe(spot.tile);
        expect((approach as any).targetOffset).toEqual(spot.offset);
        expect(approach.isCloseEnoughToDest(s.disc, s.plant.centerTile)).toBe(false);
        expect(approach.isCloseEnoughToDest(s.disc, spot.tile)).toBe(true);
    });
    test('a sub-cell offset carried over from the last move cannot win over it', () => {
        const s = hoverScenario({ discAt: [9, 10], withApproach: false });
        const spot = s.plant.getFoundationCenterSpot(s.game.map.tiles);
        s.disc.moveTrait.lastTargetOffset = new Vector2(42, 42);
        const approach = new MoveInWeaponRangeTask(s.game, s.plant, false, s.weapon);
        approach.onStart(s.disc);
        expect((approach as any).targetOffset).toEqual(spot.offset);
        expect(s.disc.moveTrait.lastTargetOffset).toBeUndefined();
        // A plain MoveTask is the control: it takes the carry over its options.
        s.disc.moveTrait.lastTargetOffset = new Vector2(42, 42);
        const plain = new MoveTask(s.game, spot.tile, false, { targetOffset: spot.offset });
        plain.onStart(s.disc);
        expect((plain as any).targetOffset).toEqual(new Vector2(42, 42));
    });
    test('the parking offset is not handed on to the disc next order', () => {
        const s = hoverScenario({ discAt: [9, 10], withApproach: false });
        const approach = new MoveInWeaponRangeTask(s.game, s.plant, false, s.weapon);
        approach.onStart(s.disc);
        approach.onEnd(s.disc);
        expect(s.disc.moveTrait.lastTargetOffset).toBeUndefined();
    });
    test('the disc fires on the coordinate cell of a 4x3, not on its centre tile', () => {
        const off = hoverScenario({ discAt: [11, 11], foundation: { width: 4, height: 3 } });
        expect(off.disc.tile).toBe(off.plant.centerTile);
        expect(off.task.onTick(off.disc)).toBe(false);
        expect(off.fired.length).toBe(0);
        expect(off.approach.cancelled).toBe(false);
        const on = hoverScenario({ discAt: [12, 11], foundation: { width: 4, height: 3 } });
        expect(on.task.onTick(on.disc)).toBe(true);
        expect(on.fired.length).toBe(1);
        expect(on.disc.drainTrait.getTarget()).toBe(on.plant);
        expect(on.plant.drainableTrait.isDrained()).toBe(true);
    });
    test('a second disc may settle on the same coordinate', () => {
        // Retail never turns a hovering unit away from a cell:
        // FlyLocomotionClass inherits LocomotionClass::Can_Enter_Cell @0x55ABF0,
        // which returns Move::OK unconditionally. Refusing here made the second
        // disc burn MAX_MOVE_ATTEMPTS and drop its attack.
        const s = hoverScenario({ discAt: [9, 10], withApproach: false });
        const spot = s.plant.getFoundationCenterSpot(s.game.map.tiles);
        const parked = {
            isUnit: () => true,
            moveTrait: { moveState: MoveState.ReachedNextWaypoint },
        };
        s.tileOccupation.getAirObjectsOnTile = (tile: any) => (tile === spot.tile ? [parked] : []);
        const approach = new MoveInWeaponRangeTask(s.game, s.plant, false, s.weapon);
        approach.onStart(s.disc);
        expect(approach.canStopAtTile(s.disc, spot.tile, false)).toBe(true);
        // The rule still holds for a hover move that is not a building approach.
        const plainMove = new MoveInWeaponRangeTask(s.game, spot.tile, false, s.weapon);
        plainMove.onStart(s.disc);
        expect(plainMove.canStopAtTile(s.disc, spot.tile, false)).toBe(false);
    });
});

describe('yr-disk-drain-cell-break: an idle disc does not acquire a power plant (AC-6)', () => {
    // The stock sections, verbatim from
    // kflow/sources/gamemd-decompile/cache/rulesmd.ini: [GAPOWR] (line 11649)
    // is Drainable=yes, Power=200, ThreatPosed=0 (line 11671); [GAPILL] (line
    // 12043) is the contrast, ThreatPosed=30 (line 12074). The rules go through
    // TechnoRules rather than being hand-rolled, so the fact under test - that
    // a stock power plant poses no threat - is READ from the ini instead of
    // being supplied by the test: a rules layer that stopped parsing
    // ThreatPosed, or defaulted it above the threshold, reddens this.
    const ini = new IniFile(
        '[GAPOWR]\nCost=800\nPower=200\nDrainable=yes\nThreatPosed=0\n'
        + '[GAPILL]\nCost=500\nPower=0\nIsBaseDefense=yes\nThreatPosed=30\n');
    const stock = (section: string, index: number): any => ({
        name: section,
        owner: { isNeutral: false },
        rules: new TechnoRules(ObjectType.Building, ini.getSection(section), index, {}),
        isBuilding: () => true,
    });
    test('a Drainable building with ThreatPosed=0 is not passively acquirable', () => {
        // The source-level leg of AC-6, "a disc left idle one tile off an enemy
        // power plant drains nothing on its own": the live scenario asserts the
        // behaviour, this pins the mechanism that produces it.
        // canPassiveAcquire's `threat > 1` clause is what keeps every passive
        // scan off the plant - no drain-specific special case exists in retail
        // TechnoClass::Greatest_Threat.
        const attackTrait = new AttackTrait({} as any, {} as any);
        const world: any = { rules: { general: { paradrop: { paradropPlane: 'PDPLANE' } } } };
        const plant = stock('GAPOWR', 0);
        // the fixture really is the drainable plant the scenario parks a disc next to
        expect(plant.rules.drainable).toBe(true);
        // ThreatPosed=0 - invisible to a passive scan even though it is drainable
        expect(attackTrait.canPassiveAcquire(plant, world)).toBe(false);
        // a defence above the threshold is acquired as usual
        const pillbox = stock('GAPILL', 1);
        expect(pillbox.rules.drainable).toBe(false);
        expect(attackTrait.canPassiveAcquire(pillbox, world)).toBe(true);
    });
});

// Task yr-drain-house-power-output: retail HouseClass::UpdatePower @0x508C30
// reads GetPowerOutput as 0 while `IsBeingDrained` and derives its Low/Normal
// verdict from that comparison, rather than testing "is being drained" on its
// own. PowerTrait.setDrained/updateFrom exercised directly, without a live
// DrainTrait, since these ACs are about PowerTrait's own bookkeeping.

describe('yr-drain-house-power-output: PowerTrait reports 0 while drained', () => {
    function drainScenario() {
        const events: any[] = [];
        const world: any = { traits: { filter: () => [] }, events: { dispatch: (e: any) => events.push(e) } };
        const owner: any = { name: 'victim' };
        const powerTrait = new PowerTrait(owner);
        return { world, events, powerTrait };
    }
    const producer = (power: number) => ({ rules: { power }, healthTrait: { getHitPoints: () => 100, getMaxHitPoints: () => 100 } });

    test('AC-1: a drained producer forces the house output to 0', () => {
        const s = drainScenario();
        const plant = producer(200);
        s.powerTrait.updateFrom(plant, 'add', s.world);
        expect(s.powerTrait.debugGetState().power).toBe(200);
        s.powerTrait.setDrained(plant, true, s.world);
        expect(s.powerTrait.debugGetState().power).toBe(0);
    });

    test('a drained building with no output (a consumer) leaves the flag down, and its entry goes on release', () => {
        const s = drainScenario();
        const hashBefore = s.powerTrait.getHash();
        const consumer = producer(-50);
        s.powerTrait.updateFrom(consumer, 'add', s.world);
        const hashWithConsumer = s.powerTrait.getHash();
        s.powerTrait.setDrained(consumer, true, s.world);
        expect(s.powerTrait.isDrained()).toBe(false);
        expect(s.powerTrait.getHash()).not.toBe(hashWithConsumer);
        s.powerTrait.setDrained(consumer, false, s.world);
        expect(s.powerTrait.getHash()).toBe(hashWithConsumer);
        s.powerTrait.updateFrom(consumer, 'remove', s.world);
        expect(s.powerTrait.getHash()).toBe(hashBefore);
    });

    test('AC-2: adding, updating and removing producers keeps the output at 0 while drained', () => {
        const s = drainScenario();
        const plant = producer(200);
        s.powerTrait.updateFrom(plant, 'add', s.world);
        s.powerTrait.setDrained(plant, true, s.world);
        expect(s.powerTrait.debugGetState().power).toBe(0);

        const second = producer(150);
        s.powerTrait.updateFrom(second, 'add', s.world);
        expect(s.powerTrait.debugGetState().power).toBe(0);

        second.rules.power = 300;
        s.powerTrait.updateFrom(second, 'update', s.world);
        expect(s.powerTrait.debugGetState().power).toBe(0);

        s.powerTrait.updateFrom(second, 'remove', s.world);
        expect(s.powerTrait.debugGetState().power).toBe(0);
    });

    test('AC-3: releasing the last drain restores the summed output', () => {
        const s = drainScenario();
        const plant = producer(200);
        const second = producer(150);
        s.powerTrait.updateFrom(plant, 'add', s.world);
        s.powerTrait.updateFrom(second, 'add', s.world);
        s.powerTrait.setDrained(plant, true, s.world);
        expect(s.powerTrait.debugGetState().power).toBe(0);
        s.powerTrait.setDrained(plant, false, s.world);
        expect(s.powerTrait.debugGetState().power).toBe(350);
    });

    test('AC-4: a drained producer with a positive total drain reads Low', () => {
        const s = drainScenario();
        const plant = producer(200);
        const consumer = producer(-100); // negative power counts as drain
        s.powerTrait.updateFrom(plant, 'add', s.world);
        s.powerTrait.updateFrom(consumer, 'add', s.world);
        expect(s.powerTrait.isLowPower()).toBe(false);
        s.powerTrait.setDrained(plant, true, s.world);
        expect(s.powerTrait.debugGetState().drain).toBe(100);
        expect(s.powerTrait.isLowPower()).toBe(true);
    });

    test('AC-5: a drained producer with no drain at all reads Normal', () => {
        const s = drainScenario();
        const plant = producer(200);
        s.powerTrait.updateFrom(plant, 'add', s.world);
        expect(s.powerTrait.isLowPower()).toBe(false);
        s.powerTrait.setDrained(plant, true, s.world);
        expect(s.powerTrait.debugGetState().drain).toBe(0);
        expect(s.powerTrait.isLowPower()).toBe(false);
    });

    test('AC-6: the PowerChangeEvent from setDrained carries a power of 0', () => {
        const s = drainScenario();
        const plant = producer(200);
        s.powerTrait.updateFrom(plant, 'add', s.world);
        s.events.length = 0;
        s.powerTrait.setDrained(plant, true, s.world);
        const change = s.events.find((e: any) => e instanceof PowerChangeEvent) as PowerChangeEvent | undefined;
        expect(change).toBeDefined();
        expect(change!.power).toBe(0);
    });

    test('debugGetState exposes the unmasked rawPower while drained, for desync dumps', () => {
        const s = drainScenario();
        const plant = producer(200);
        s.powerTrait.updateFrom(plant, 'add', s.world);
        s.powerTrait.setDrained(plant, true, s.world);
        expect(s.powerTrait.debugGetState().power).toBe(0);
        expect(s.powerTrait.debugGetState().rawPower).toBe(200);
    });

    test('getHash tracks the unmasked rawPower while drained, so a desync in the producers stays visible', () => {
        const low = drainScenario();
        const lowPlant = producer(200);
        low.powerTrait.updateFrom(lowPlant, 'add', low.world);
        low.powerTrait.setDrained(lowPlant, true, low.world);

        const high = drainScenario();
        const highPlant = producer(300);
        high.powerTrait.updateFrom(highPlant, 'add', high.world);
        high.powerTrait.setDrained(highPlant, true, high.world);

        expect(low.powerTrait.debugGetState().power).toBe(0);
        expect(high.powerTrait.debugGetState().power).toBe(0);
        expect(low.powerTrait.getHash()).not.toBe(high.powerTrait.getHash());
    });
});

import { DrainLinkPlugin } from '@/engine/renderable/entity/plugin/DrainLinkPlugin';

test('9.13 AC-9 the same drain animation follows the disc each frame', () => {
    const position = { worldPosition: new Vector3() };
    const target = {};
    const plugin = new DrainLinkPlugin({ position, drainTrait: { getTarget: () => target } }, 'DISKRAY');
    let placed: Vector3;
    const anim = { setPosition: (p: Vector3) => placed = p, create3DObject() {}, getAnimProps: () => ({}) };
    plugin.onCreate({ createTransientAnim(_: string, init: Function) { init(anim); return anim; } });
    for (const y of [1, 4, 2]) {
        position.worldPosition.y = y;
        plugin.update();
        expect(placed!.y).toBe(y);
    }
});
