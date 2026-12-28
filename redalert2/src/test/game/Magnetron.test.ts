import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import { HarvesterTrait } from '@/game/gameobject/trait/HarvesterTrait';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { GameSpeed } from '@/game/GameSpeed';
import { MagnetizedTrait } from '@/game/gameobject/trait/MagnetizedTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { ZoneType, getZoneType } from '@/game/gameobject/unit/ZoneType';
import { Coords } from '@/game/Coords';
import { IniFile } from '@/data/IniFile';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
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
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { SpeedType } from '@/game/type/SpeedType';
import { Traits } from '@/game/Traits';
import { VeteranTrait } from '@/game/gameobject/trait/VeteranTrait';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';
import { registerKillCredit } from '@/game/gameobject/KillCredit';

// Task yr-magnetron-lift. Retail [MagneticBeam]/[LocomotorBeam] piggyback the
// jumpjet locomotor onto the victim, so the lift height, climb rate and pull
// speed come from the victim's own Jumpjet* rules (TechnoTypeClass ctor defaults, SPEC-RULES-19).

const ROF = 20;

// The Magnetron-relevant part of retail's [CombatDamage] (rulesmd.ini:862-864).
const RETAIL_COMBAT_DAMAGE =
    '[CombatDamage]\nC4Warhead=Super\nCrushWarhead=Crush\n' +
    'FallingDamageMultiplier=1.0\nCurrentStrengthDamage=yes\n';

function fakeTile(rx: number, ry: number) {
    return { rx, ry, z: 0, rampType: 0, landType: LandType.Clear, onBridgeLandType: undefined };
}

const tileKey = (tile: any) => `${tile.rx},${tile.ry}`;

function fakeMap() {
    const occupied = new Set<any>();
    const updated: any[] = [];
    // Ground occupants per cell. The real TileOccupation keeps ONE set per tile
    // and filters `zone === Air` out of getGroundObjectsOnTile; the fake does
    // the same, because the pull destination and the landing damage both read
    // it and both have to see the lifter standing on its own cell.
    const byTile = new Map<string, any[]>();
    const tiles = new Map<string, any>();
    const tileAt = (rx: number, ry: number) => {
        const key = `${rx},${ry}`;
        let tile = tiles.get(key);
        if (!tile) {
            tile = fakeTile(rx, ry);
            tiles.set(key, tile);
        }
        return tile;
    };
    const put = (tile: any, ...objects: any[]) => {
        const key = tileKey(tile);
        byTile.set(key, [...(byTile.get(key) ?? []), ...objects]);
    };
    return {
        occupied,
        updated,
        put,
        byTile,
        // What Warhead.detonate enumerates: the raw set, air and ground alike.
        getObjectsOnTile: (tile: any) => [...(byTile.get(tileKey(tile)) ?? [])],
        getTileZone: (tile: any, base: boolean) => getZoneType(base ? tile.landType : (tile.onBridgeLandType ?? tile.landType)),
        getGroundObjectsOnTile: (tile: any) => (byTile.get(tileKey(tile)) ?? []).filter((obj: any) => obj.zone !== ZoneType.Air),
        isWithinHardBounds: () => true,
        tiles: { getByMapCoords: (rx: number, ry: number) => tileAt(rx, ry) },
        mapBounds: { isWithinBounds: () => true },
        // Land-aware the way [Water]/[Clear] speed tables are: water carries
        // only Hover/Float/Amphibious, land carries everything but Float.
        terrain: {
            getPassableSpeed: (tile: any, speedType: SpeedType, _infantry: boolean, deck: boolean) => {
                if (deck && tile.onBridgeLandType !== undefined) return 1;
                // Winged flies over anything - which is exactly why retail
                // asks Wheel for a dropped aircraft, not Winged.
                if (speedType === SpeedType.Winged) {
                    return 1;
                }
                if (tile.landType === LandType.Water) {
                    return [SpeedType.Hover, SpeedType.Float, SpeedType.Amphibious].includes(speedType) ? 1 : 0;
                }
                return speedType === SpeedType.Float ? 0 : 1;
            },
        },
        tileOccupation: {
            getBridgeOnTile: () => undefined,
            occupyTileRange: (tile: any, obj: any) => {
                occupied.add(obj);
                put(tile, obj);
            },
            unoccupyTileRange: (tile: any, obj: any) => {
                occupied.delete(obj);
                const key = tileKey(tile);
                byTile.set(key, (byTile.get(key) ?? []).filter((o: any) => o !== obj));
            },
            isTileOccupiedBy: (tile: any, obj: any) => !!byTile.get(tileKey(tile))?.includes(obj),
        },
        technosByTile: { updateObject: (obj: any) => updated.push(obj) },
    };
}

// The crush warhead the landing spends its damage through. Absolute damage
// against every armour, and PenetratesBunker the way stock [Crush] has it.
const CRUSH_INI = new IniFile(`[Super]
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
[Crush]
InfDeath=4
PenetratesBunker=yes
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
`);

function fakeGame(overrides: {
    fallingDamageMultiplier?: number;
    currentStrengthDamage?: boolean;
    crushWarhead?: string;
} = {}) {
    const map = fakeMap();
    const crushWarhead = overrides.crushWarhead ?? 'Crush';
    // What the landing destroyed, in order - the raw HealthTrait never does
    // this, which is the whole point of routing the crush through a warhead.
    const destroyed: any[] = [];
    const game: any = {
        map,
        destroyed,
        traits: { filter: () => [] as any[] },
        events: { dispatch: () => { } },
        // Never friendly, so VeteranTrait scores every kill.
        areFriendly: () => false,
        isAlliedWithObject: () => false,
        addObjectTrait: (obj: any, trait: any) => obj.traits.add(trait),
        // Mirrors Game.destroyObject: the flag, the record, then the kill
        // credit to whoever the weaponInfo names.
        destroyObject: (obj: any, weaponInfo: any) => {
            obj.isDestroyed = true;
            obj.isSpawned = false;
            destroyed.push({ obj, weaponInfo });
            if (weaponInfo?.obj) {
                registerKillCredit(weaponInfo.obj, obj, weaponInfo.weapon, game);
            }
        },
        rules: {
            combatDamage: {
                crushWarhead,
                c4Warhead: 'Super',
                fallingDamageMultiplier: overrides.fallingDamageMultiplier ?? 1,
                currentStrengthDamage: overrides.currentStrengthDamage ?? true,
            },
            // Rules.getWarhead parses the section on demand and throws on an
            // unknown name; the fake does the same so a wrong name is loud.
            getWarhead: (name: string) => {
                const section = CRUSH_INI.getSection(name);
                if (!section) {
                    throw new Error('Unknown warhead ' + name);
                }
                return new WarheadRules(section as any);
            },
        },
    };
    return game;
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

function fakeVictim(opts: { strength?: number; hitPoints?: number; rx?: number; ry?: number; speedType?: SpeedType } = {}) {
    const damage: { amount: number; source: any }[] = [];
    let moveDisabled = false;
    let attackDisabled = false;
    const victim: any = {
        id: 7,
        name: 'HTNK',
        isSpawned: true,
        isDestroyed: false,
        isTechno: () => true,
        isVehicle: () => true,
        isInfantry: () => false,
        isBuilding: () => false,
        isAircraft: () => false,
        veteranLevel: VeteranLevel.None,
        zone: ZoneType.Ground,
        onBridge: false,
        rules: {
            strength: opts.strength ?? 400,
            speedType: opts.speedType ?? SpeedType.Track,
            cost: 900,
            dontScore: false,
            insignificant: false,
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

/**
 * Anything sitting on the landing cell: it is what the drop damages. The hit
 * points really move, because the crush now runs the real Warhead path and
 * that path only destroys a target whose health has actually reached zero.
 */
function fakeBystander(hitPoints = 1000, kind: { vehicle?: boolean; building?: boolean } = {}) {
    const damage: { amount: number; source: any }[] = [];
    let remaining = hitPoints;
    return {
        name: kind.vehicle ? 'MTNK' : kind.building ? 'GAPOWR' : 'GI',
        isSpawned: true,
        isDestroyed: false,
        isTechno: () => true,
        isUnit: () => !kind.building,
        isVehicle: () => !!kind.vehicle,
        isInfantry: () => false,
        isBuilding: () => !!kind.building,
        isAircraft: () => false,
        isOverlay: () => false,
        isTerrain: () => false,
        isBridge: () => false,
        rules: { armor: ArmorType.None, insignificant: false, fraidycat: false },
        owner: { name: 'allies', isCombatant: () => true },
        // Read by Warhead's ReceiveDamage scatter step for a survivor (SPEC-CRUSH-41).
        unitOrderTrait: { hasTasks: () => false },
        moveTrait: { isMoving: () => false },
        zone: ZoneType.Ground,
        healthTrait: {
            get health() { return (remaining / hitPoints) * 100; },
            getHitPoints: () => remaining,
            inflictDamage: (amount: number, source: any) => {
                damage.push({ amount, source });
                remaining = Math.max(0, remaining - amount);
            },
        },
        onAttack: () => { },
        damage,
    };
}

function fakeLifter(rx = 6, ry = 0) {
    const owner = { name: 'yuri' };
    // A real Weapon carries its warhead; VeteranTrait reads warhead.rules.parasite.
    const weapon = { rules: { rof: ROF, name: 'MagneticBeam', isMagBeam: true }, warhead: { rules: { parasite: false, isLocomotor: true } } };
    const lifter: any = {
        id: 3,
        name: 'TELE',
        owner,
        isSpawned: true,
        isDestroyed: false,
        isTechno: () => true,
        isUnit: () => true,
        isVehicle: () => true,
        isInfantry: () => false,
        // A vehicle, not a building - only needed when a test drives the
        // victim to rest on the lifter's own cell (the AC-1/AC-2/AC-4 bugs)
        // and canRestOn's bystander check reaches the lifter itself.
        isBuilding: () => false,
        // registerKillCredit walks the killer's traits; a real VeteranTrait
        // goes in here when a test wants the promotion (see trainLifter).
        traits: new Traits(),
        rules: { cost: 1000, veteranAbilities: new Set(), eliteAbilities: new Set() },
        unitOrderTrait: { getTasks: () => [] as any[], isIdle: () => false },
        resetGuardModeToIdle: () => undefined,
        get veteranLevel(): VeteranLevel {
            return this.veteranTrait ? this.veteranTrait.veteranLevel : VeteranLevel.None;
        },
        zone: ZoneType.Ground,
        primaryWeapon: weapon,
        position: fakePosition(rx, ry),
        weapon,
        moveTrait: { moving: false, isMoving() { return this.moving; } },
        attackTrait: {
            currentTarget: undefined as any,
            // Everything the release passed the SetTarget flag for.
            dropped: [] as any[],
            // Stands in for the real AttackTrait.dropTarget: retail's
            // TechnoClass::SetTarget(NULL) ends the attack, and AttackTask.onEnd
            // is what clears currentTarget. Only the two observable effects are
            // modelled here; the real method is exercised separately below.
            dropTarget(obj: any, target: any) {
                if (this.currentTarget?.obj !== target) {
                    return;
                }
                this.dropped.push(target);
                this.currentTarget = undefined;
            },
        },
    };
    // Every real Techno exposes its cell; the pull destination is searched from
    // the lifter's cell outward (JumpjetLocomotionClass::MoveTo 0x54B1C0).
    Object.defineProperty(lifter, 'tile', { get: () => lifter.position.tile });
    return lifter;
}

/**
 * The Magnetron is attacking this victim, and stays on it. The hold IS that
 * attack (retail keeps the target through GetFireError's FireError::REARM), so
 * every test that expects a hold to persist has to say so; clearing
 * currentTarget is what a Stop order looks like from here.
 */
function channelAt(lifter: any, victim: any): any {
    lifter.attackTrait.currentTarget = { obj: victim };
    return lifter;
}

/** The lifter stands on its own cell, so the pull destination is beside it. */
function placeLifter(game: any, lifter: any): any {
    game.map.tileOccupation.occupyTileRange(lifter.position.tile, lifter);
    return lifter;
}

function tick(trait: MagnetizedTrait, victim: any, count: number) {
    for (let i = 0; i < count; i++) {
        (trait as any)[NotifyTick.onTick](victim);
    }
}

describe('magnetron rules (AC-5)', () => {
    test('IsMagBeam, MagnaBeamColor and the three [CombatDamage] Magnetron keys parse', () => {
        // Retail rulesmd.ini keeps CrushWarhead, FallingDamageMultiplier and
        // CurrentStrengthDamage in [CombatDamage] (section header :800, the
        // keys :862-864) - NOT in [General].
        const ini = new IniFile(RETAIL_COMBAT_DAMAGE +
            '[MagneticBeam]\nDamage=5000\nROF=20\nWarhead=LocomotorBeam\nIsMagBeam=yes\n' +
            '[AudioVisual]\nMagnaBeamColor=255,200,255\n');
        const combatDamage = new CombatDamageRules().readIni(ini.getSection('CombatDamage') as any);
        expect(combatDamage.crushWarhead).toBe('Crush');
        expect(combatDamage.fallingDamageMultiplier).toBe(1);
        expect(combatDamage.currentStrengthDamage).toBe(true);

        // The same keys under [General] are a different section and are not
        // read: reading them from there is what left currentStrengthDamage
        // silently false in a real game.
        const generalOnly = new IniFile('[General]\nCrushWarhead=Crush\n' +
            'FallingDamageMultiplier=2.0\nCurrentStrengthDamage=yes\n');
        const ignored = new CombatDamageRules()
            .readIni(generalOnly.getOrCreateSection('CombatDamage') as any);
        expect(ignored.crushWarhead).toBe('');
        expect(ignored.fallingDamageMultiplier).toBe(1);
        expect(ignored.currentStrengthDamage).toBe(false);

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
        placeLifter(game, channelAt(lifter, victim));
        const trait = new MagnetizedTrait();

        trait.refresh(victim, game, lifter, lifter.weapon);
        expect(trait.isActive()).toBe(true);
        expect(victim.zone).toBe(ZoneType.Air);
        // Airborne but STILL in its cell - this engine's own convention for a
        // flying unit (JumpjetLocomotor never touches tileOccupation), and the
        // only thing that keeps Warhead.detonate able to see it at all.
        expect(game.map.occupied.has(victim)).toBe(true);
        expect(game.map.getGroundObjectsOnTile(victim.tile)).not.toContain(victim);

        tick(trait, victim, 1);
        expect(victim.position.tileElevation).toBeGreaterThan(0);
    });

    test('it climbs to the jumpjet cruise height and no further', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        // Far enough that the drag cannot reach it and end the hold first.
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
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
        trait.refresh(victim, game, placeLifter(game, channelAt(fakeLifter(), victim)), undefined);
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
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        const trait = new MagnetizedTrait();
        const distance = () => lifter.position.getMapPosition().x - victim.position.getMapPosition().x;

        trait.refresh(victim, game, lifter, lifter.weapon);
        const start = distance();
        tick(trait, victim, 1);
        expect(distance()).toBe(start);

        liftToCruisingHeight(trait, victim, game, lifter);
        // A full jumpjet step, measured on the ground plane: the pull runs to a
        // free cell BESIDE the Magnetron, so it is not exactly axis-aligned.
        const wasAt = victim.position.getMapPosition();
        const before = distance();
        tick(trait, victim, 1);
        const nowAt = victim.position.getMapPosition();
        expect(Math.hypot(nowAt.x - wasAt.x, nowAt.y - wasAt.y)).toBeCloseTo(victim.rules.jumpjetSpeed, 6);
        expect(before - distance()).toBeGreaterThan(0);
    });

    test('the drag re-indexes the victim when it crosses a tile', () => {
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0 });
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        liftToCruisingHeight(trait, victim, game, lifter);
        const startTile = victim.tile;
        // 256 leptons of tile at 14 leptons a tick, from half a tile in.
        tick(trait, victim, 19);
        expect(victim.tile).not.toBe(startTile);
        expect(game.map.updated).toContain(victim);
        // The occupation travels with it: out of the cell it left, into the one
        // it is over. Leaving it in the old cell blocks that cell for good;
        // leaving it in NO cell makes it undamageable (Warhead.detonate reads
        // the raw occupation set).
        expect(game.map.occupied.has(victim)).toBe(true);
        expect(game.map.tileOccupation.isTileOccupiedBy(startTile, victim)).toBe(false);
        expect(game.map.tileOccupation.isTileOccupiedBy(victim.tile, victim)).toBe(true);
    });

    test('a lifted victim is out of the GROUND layer but still in its cell', () => {
        // Round 5. The hold used to evict the victim from tileOccupation every
        // tick so that pathfinding and crushing would stop seeing it. They stop
        // seeing it anyway - every ground query goes through
        // getGroundObjectsOnTile, which filters `zone === Air` - and the
        // eviction also hid the victim from Warhead.detonate, which enumerates
        // the RAW set. That is why nothing could shoot a lifted tank.
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = placeLifter(game, channelAt(fakeLifter(), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 5);
        expect(game.map.tileOccupation.isTileOccupiedBy(victim.tile, victim)).toBe(true);
        expect(game.map.getGroundObjectsOnTile(victim.tile)).not.toContain(victim);
    });

    test('arriving at the drop cell ends the hold, and the drop cell is NOT the Magnetron', () => {
        // Round 5, the user's first item. Retail never parks the victim on the
        // Magnetron: JumpjetLocomotionClass::MoveTo 0x54B1C0 replaces the
        // destination with MapClass::NearByLocation 0x56DC20, whose per-cell
        // test CellClass::IsClearToMove 0x4834A0 runs with ignoreVehicles=false
        // and so refuses ring 0 - the Magnetron's own, occupied, cell.
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0 });
        const lifter = placeLifter(game, channelAt(fakeLifter(2), victim));
        const trait = new MagnetizedTrait();
        // ONE hit: the beam never lands twice - the hold is the attack.
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 600);
        // Dropped on arrival, not still hanging there.
        expect(trait.isActive()).toBe(false);
        expect(victim.position.tileElevation).toBe(0);
        expect(victim.tile.rx).not.toBe(lifter.position.tile.rx);
        const gap = lifter.position.getMapPosition().x - victim.position.getMapPosition().x;
        // One cell away plus the 20-lepton arrival ring, not on top of it.
        expect(Math.abs(gap)).toBeGreaterThan(20);
        expect(Math.abs(gap)).toBeLessThanOrEqual(Coords.LEPTONS_PER_TILE + 20);
    });
});

describe('the drop (AC-3)', () => {
    test('a dead lifter drops the victim at once', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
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
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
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
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        game.map.put(victim.tile, victim, bystander);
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
        const trait = new MagnetizedTrait();
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        game.map.put(victim.tile, victim, bystander);
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 5);
        lifter.isDestroyed = true;
        tick(trait, victim, 400);
        expect(bystander.damage[0].amount).toBe(200);
    });

    test('a crushed object driven to zero hit points is destroyed', () => {
        // The defect this test exists for. The landing used to spend its damage
        // through HealthTrait.inflictDamage, which only subtracts hit points and
        // dispatches events - nothing there destroys. Observed live at game
        // speed 6: the bystander tank went 400 -> 0 hit points with isDestroyed
        // false and stayed on the field. Destruction lives on
        // Warhead.inflictDamage (Warhead.ts, the `!healthTrait.health` arm), so
        // the crush has to be spent through the crush warhead.
        const game = fakeGame({ fallingDamageMultiplier: 1, currentStrengthDamage: true });
        const victim = fakeVictim({ strength: 400, hitPoints: 400 });
        const bystander = fakeBystander(400);
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        game.map.put(victim.tile, victim, bystander);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 5);
        // Released by ending the attack, so the Magnetron is alive to be blamed.
        lifter.attackTrait.currentTarget = undefined;
        tick(trait, victim, 400);

        expect(bystander.damage).toHaveLength(1);
        expect(bystander.damage[0].amount).toBe(400);
        expect(bystander.healthTrait.getHitPoints()).toBe(0);
        expect(bystander.isDestroyed).toBe(true);
        expect(game.destroyed.map((entry: any) => entry.obj)).toEqual([bystander]);
    });

    test('the crushing is attributed to the lifter, its owner and its weapon', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const bystander = fakeBystander();
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        game.map.put(victim.tile, victim, bystander);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 5);
        // Released by ending the attack, so the Magnetron is still alive to blame.
        lifter.attackTrait.currentTarget = undefined;
        tick(trait, victim, 400);
        const source = bystander.damage[0].source;
        expect(source.obj).toBe(lifter);
        expect(source.player).toBe(lifter.owner);
        expect(source.weapon).toBe(lifter.primaryWeapon);
    });

    test('a weapon without IsMagBeam lifts without drawing a beam', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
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
        trait.refresh(victim, game, placeLifter(game, fakeLifter()), undefined);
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
    target.isVehicle ??= () => true;
    target.isAircraft ??= () => false;
    target.isTechno = () => true;
    target.isUnit = () => true;
    const game = {
        ...fakeGame(),
        destroyObject: () => undefined,
        areFriendly: () => opts.friendly,
        isAlliedWithObject: () => opts.friendly,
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

describe('why the hold died on its own (rework round 1 root cause, revised round 5)', () => {
    test('an airborne victim needs AA - except from the Magnetron holding it', () => {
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
        const alliances: any = { areFriendly: () => false, isAlliedWithObject: () => false, alliances: { haveSharedIntel: () => true } };
        const context: any = { landType: LandType.Clear };

        // On the ground it is a legal target - that is how the beam lands at all.
        expect(targeting.canTarget(victim, context, alliances, false, false)).toBe(true);
        // In the air, a weapon whose projectile has no AA= cannot have it -
        // which is the rule that makes the Magnetron + Gattling combo work at
        // all, and the rule any OTHER shooter obeys.
        victim.zone = ZoneType.Air;
        let held = false;
        victim.magnetizedTrait = { isHeldBy: (obj: any) => held && obj === magnetron };
        expect(targeting.canTarget(victim, context, alliances, false, false)).toBe(false);
        // Retail's one exception: the firer that is holding this very victim.
        // TechnoClass::GetFireError 0x6FC0B0 answers
        // `(this->LocomotorTarget != target ? 2 : 0) + 3` - ILLEGAL(5) for
        // everybody else, REARM(3) for the holder - and ValidateAttackTarget
        // 0x7087C0 drops a target only on ILLEGAL or CANT. Without it the
        // Magnetron loses its own target the tick after the lift: the attack
        // ends, AttackTask.onEnd snaps the turret back to rest, and nothing is
        // left to release the hold on a Stop order.
        held = true;
        expect(targeting.canTarget(victim, context, alliances, false, false)).toBe(true);
        // Only for ITS victim, not for any other airborne unit - a separate
        // object gets its own (inactive) trait, the way every real victim does.
        const otherFlyer = { ...victim, zone: ZoneType.Air, magnetizedTrait: { isHeldBy: () => false } };
        expect(targeting.canTarget(otherFlyer as any, context, alliances, false, false)).toBe(false);
    });

    test('one beam hit holds the victim for the whole climb and the whole pull', () => {
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0 });
        const lifter = placeLifter(game, channelAt(fakeLifter(6), victim));
        const trait = new MagnetizedTrait();
        const cruise = Coords.worldToTileHeight(victim.rules.jumpjetHeight);
        const distance = () => lifter.position.getMapPosition().x - victim.position.getMapPosition().x;

        // Exactly ONE hit - retail refuses the re-fire (FireError::REARM).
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
        // And it must have been pulled all the way to the cell beside the
        // Magnetron - one cell short of the Magnetron itself, never onto it.
        const finalGap = Math.abs(trace[trace.length - 1].distance);
        expect(finalGap).toBeGreaterThan(20);
        expect(finalGap).toBeLessThanOrEqual(Coords.LEPTONS_PER_TILE + 20);
    });

    test('the hold ends the moment the attack does - the Stop order (round 5)', () => {
        // Round 5, the user's third item: the Stop key does not stop the
        // Magnetron - it reads as a one-shot attack whose beam then runs on by
        // itself instead of a channelled one. Retail agrees that it is
        // channelled: UnitClass::EnterIdleMode 0x738970
        // ends with `if (this->LocomotorTarget) ReleaseLocomotor(1)` at
        // 0x7389BF, and a Stop order is exactly what puts a unit into idle
        // mode. Here that shows up as AttackTask.onEnd clearing currentTarget.
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 40);
        expect(trait.getLifter()).toBe(lifter);
        const heightWhenStopped = victim.position.tileElevation;
        expect(heightWhenStopped).toBeGreaterThan(0);

        lifter.attackTrait.currentTarget = undefined;
        tick(trait, victim, 1);
        expect(trait.getLifter()).toBeUndefined();
        // And it falls from where it was, not from over the Magnetron.
        tick(trait, victim, 400);
        expect(trait.isActive()).toBe(false);
        expect(victim.tile.rx).toBe(0);
    });

    test('the hold ends when the lifter takes another target', () => {
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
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
        const lifter = placeLifter(game, channelAt(fakeLifter(60), first));
        first.magnetizedTrait = new MagnetizedTrait();
        second.magnetizedTrait = new MagnetizedTrait();
        first.magnetizedTrait.refresh(first, game, lifter, lifter.weapon);
        tick(first.magnetizedTrait, first, 40);
        expect(first.magnetizedTrait.getLifter()).toBe(lifter);

        channelAt(lifter, second);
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
        // The lifter is deliberately NOT placed on its cell here, so ring 0 of
        // the destination search succeeds and the drop point coincides with the
        // Magnetron's own coordinate - which is what reproduces the exact live
        // geometry that stalled.
        const lifter = channelAt(fakeLifter(61, 16), victim);
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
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

describe('the lifter that was still rolling (rework round 3, revised round 5)', () => {
    test('a Magnetron that fires while closing keeps its victim; motion alone never releases', () => {
        // The AttackTask fires as soon as the target is in range, so a Magnetron
        // that had to drive up is still in motion on the tick the beam lands.
        // Round 3 read moveTrait.isMoving() and dropped the victim one tick
        // later at elevation 0 (live ticks 4453/4454). Round 5 stops reading
        // motion at all: retail's move-order release is
        // FootClass::AssignDestination 0x4D9509, and a move order in this
        // engine ends the attack task, which is what the hold now watches.
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        lifter.moveTrait.moving = true;
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);

        tick(trait, victim, 40);
        expect(trait.getLifter()).toBe(lifter);
        expect(victim.position.tileElevation).toBeGreaterThan(0);

        // Rolling, stopping and rolling again: none of it touches the hold.
        lifter.moveTrait.moving = false;
        tick(trait, victim, 1);
        expect(trait.getLifter()).toBe(lifter);
        lifter.moveTrait.moving = true;
        tick(trait, victim, 1);
        expect(trait.getLifter()).toBe(lifter);

        // The order that cancels the attack is what releases.
        lifter.attackTrait.currentTarget = undefined;
        tick(trait, victim, 1);
        expect(trait.getLifter()).toBeUndefined();
    });
});

describe('the drop lands BESIDE the Magnetron (rework round 5)', () => {
    test('the pull ends on a free cell next to the lifter, and the lifter is untouched', () => {
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0, strength: 400, hitPoints: 300 });
        const lifterDamage: number[] = [];
        const lifter: any = fakeLifter(2);
        lifter.healthTrait = {
            getHitPoints: () => 150,
            inflictDamage: (amount: number) => lifterDamage.push(amount),
        };
        placeLifter(game, channelAt(lifter, victim));
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        // Whatever is standing on the cell the victim comes down on.
        const bystander = fakeBystander();
        tick(trait, victim, 600);
        expect(trait.isActive()).toBe(false);
        // It came down beside the Magnetron, never on it.
        expect(victim.tile.rx).not.toBe(lifter.position.tile.rx);
        expect(lifterDamage).toHaveLength(0);
        expect(victim.damage).toHaveLength(0);
        // Whatever it lands ON takes the weight (see the landing-damage tests);
        // the bystander here only proves the lifter is not that object.
        expect(bystander.damage).toHaveLength(0);
    });
});

describe('what the Magnetron does after the drop (round 6)', () => {
    test('arriving at the drop cell ends the attack, not just the hold', () => {
        // Retail's arrival is ReleaseLocomotor(TRUE): the Cruising handler
        // 0x54BFF0 does `mov ecx,[eax+2B0h]; push 1; call 0x70FEE0` at
        // 0x54C1CB, and the flag is exactly what makes 0x70FEE0 finish on
        // `this->SetTarget(NULL)` (vtable +0x3C8). With no Target the
        // Magnetron's next mission tick runs FootClass::Mission_Attack
        // 0x4D4DC0's `else` branch - EnterIdleMode(false, true) ->
        // UnitClass::EnterIdleMode 0x738970 -> QueueMission(Mission::Guard).
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0 });
        const lifter = placeLifter(game, channelAt(fakeLifter(2), victim));
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);

        // Mid-pull the attack is still standing: the hold IS the attack.
        tick(trait, victim, 20);
        expect(lifter.attackTrait.currentTarget?.obj).toBe(victim);
        expect(lifter.attackTrait.dropped).toHaveLength(0);

        tick(trait, victim, 600);
        expect(trait.isActive()).toBe(false);
        expect(victim.position.tileElevation).toBe(0);
        // The Magnetron let go of its target ON ARRIVAL, exactly once.
        expect(lifter.attackTrait.dropped).toEqual([victim]);
        expect(lifter.attackTrait.currentTarget).toBeUndefined();
    });

    test('taking a new victim releases the old one WITHOUT clearing the target', () => {
        // The other release with a flag of its own: BulletClass::Detonate calls
        // ReleaseLocomotor at 0x4695FD with `push 0`, because the Magnetron is
        // acquiring a NEW victim and must keep the target it just took.
        const game = fakeGame();
        const first = fakeVictim({ rx: 0 });
        const second = fakeVictim({ rx: 1 });
        second.id = 8;
        const lifter = placeLifter(game, channelAt(fakeLifter(6), first));
        first.magnetizedTrait = new MagnetizedTrait();
        second.magnetizedTrait = new MagnetizedTrait();
        first.magnetizedTrait.refresh(first, game, lifter, lifter.weapon);
        tick(first.magnetizedTrait, first, 10);

        channelAt(lifter, second);
        second.magnetizedTrait.refresh(second, game, lifter, lifter.weapon);
        // The first victim is dropped, but the Magnetron keeps its new target.
        expect(first.magnetizedTrait.getLifter()).toBeUndefined();
        expect(lifter.attackTrait.dropped).toHaveLength(0);
        expect(lifter.attackTrait.currentTarget?.obj).toBe(second);
    });

    test('AttackTrait.dropTarget cancels the attack on that target and nothing else', () => {
        const map = fakeMap();
        const attackTrait = new AttackTrait(map.tiles, map.tileOccupation);
        const victim = fakeVictim();
        const weapon = { rules: { rof: ROF, name: 'MagneticBeam', isMagBeam: true } };
        const game: any = {
            map,
            createTarget: (obj: any, tile: any) => ({ obj, tile, getBridge: () => undefined }),
        };
        const attackTask = attackTrait.createAttackTask(game, victim, victim.tile, weapon, {});
        attackTask.status = TaskStatus.Running;
        const otherTask: any = { children: [], cancelled: false, cancel() { this.cancelled = true; } };
        const magnetron: any = {
            attackTrait,
            unitOrderTrait: { getTasks: () => [otherTask, attackTask] },
        };
        (attackTrait as any).currentTarget = { obj: victim };

        // A different object: nothing moves.
        attackTrait.dropTarget(magnetron, fakeVictim());
        expect(attackTask.isCancelling()).toBe(false);

        attackTrait.dropTarget(magnetron, victim);
        expect(attackTask.isCancelling()).toBe(true);
        expect(otherTask.cancelled).toBe(false);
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

// ---------------------------------------------------------------------------
// Rework round 5 (user live check, 2026-09-03): the drop point is the Magnetron
// itself; a lifted vehicle takes no damage from anything, so magnetron+gattling
// does not work; the turret snaps back to rest the instant the beam fires; a
// dropped vehicle damages nothing; and the Stop key does not release the hold.
// ---------------------------------------------------------------------------

describe('a lifted vehicle can be shot (round 5, item 2)', () => {
    /** A WeaponTargeting over a real projectile section. */
    function targetingFor(projectileIni: string, section: string) {
        const rules = new ProjectileRules(ObjectType.Projectile, new IniFile(projectileIni).getSection(section), 0, {});
        const shooter: any = {
            name: 'GTGCAN',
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
        return {
            rules,
            shooter,
            targeting: new WeaponTargeting(WeaponType.Primary, rules as any, { damage: 40 } as any, {} as any, shooter, { prism: { type: 'GAPRIS' } } as any),
        };
    }

    test('an AA projectile reaches it and a ground-only one does not', () => {
        // Retail's rule for an object in the air is one rule for everyone:
        // TechnoClass::GetFireError 0x6FC0B0 tests `target->IsInAir()` (vtable
        // 0x54) against `weapon->Projectile->AA` (BulletTypeClass+0x2A4) and
        // returns FireError::ILLEGAL(5) when the projectile has no AA. That is
        // exactly why the Gattling Cannon can shoot a magnetised tank and a
        // Grizzly cannot - there is no Magnetron-specific exemption.
        const aa = targetingFor('[GattlingAA]\nAA=yes\nAG=yes\nImage=none\n', 'GattlingAA');
        expect(aa.rules.isAntiAir).toBe(true);
        const ground = targetingFor('[Cannon]\nImage=none\n', 'Cannon');
        expect(ground.rules.isAntiAir).toBe(false);

        const victim: any = {
            name: 'HTNK',
            owner: { name: 'allies' },
            rules: {},
            zone: ZoneType.Air,
            isUnit: () => true,
            isInfantry: () => false,
            isVehicle: () => true,
            isAircraft: () => false,
            isBuilding: () => false,
            isTechno: () => true,
        };
        const alliances: any = { areFriendly: () => false, isAlliedWithObject: () => false, alliances: { haveSharedIntel: () => true } };
        const context: any = { landType: LandType.Clear };

        expect(aa.targeting.canTarget(victim, context, alliances, false, false)).toBe(true);
        expect(ground.targeting.canTarget(victim, context, alliances, false, false)).toBe(false);
    });

    test('the victim stays in the set Warhead.detonate enumerates, all the way through the pull', () => {
        // The defect: the hold used to evict the victim from tileOccupation, and
        // Warhead.detonate collects its victims with map.getObjectsOnTile - the
        // RAW per-cell set. A unit in no cell is unreachable by every warhead in
        // the game - the round-5 report that a vehicle in flight takes no damage.
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0 });
        const lifter = placeLifter(game, channelAt(fakeLifter(20), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        for (let i = 0; i < 200; i++) {
            tick(trait, victim, 1);
            expect(game.map.getObjectsOnTile(victim.tile)).toContain(victim);
        }
    });
});

describe('the drop point is a free cell beside the lifter (round 5, item 1)', () => {
    test('a fully boxed-in Magnetron sends its catch to the next ring out', () => {
        // MapClass::NearByLocation 0x56DC20 keeps spiralling until a ring
        // yields a cell that MapClass::CanPlaceAt 0x56E7C0 accepts; the ring is
        // rejected cell by cell through CellClass::IsClearToMove 0x4834A0,
        // whose OccupationFlags test blocks any cell holding a unit.
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0 });
        const lifter = placeLifter(game, channelAt(fakeLifter(10), victim));
        // Wall the Magnetron in: every one of its eight neighbours taken.
        for (let dx = -1; dx <= 1; dx++) {
            for (let dy = -1; dy <= 1; dy++) {
                if (dx || dy) {
                    game.map.put(game.map.tiles.getByMapCoords(10 + dx, dy), { name: 'blocker', isTechno: () => true, zone: ZoneType.Ground });
                }
            }
        }
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 600);
        expect(trait.isActive()).toBe(false);
        const gap = Math.abs(lifter.position.tile.rx - victim.tile.rx) + Math.abs(lifter.position.tile.ry - victim.tile.ry);
        expect(gap).toBeGreaterThanOrEqual(2);
    });
});

describe('a dropped vehicle crushes what is under it (round 5, item 4)', () => {
    test('a Stop order mid-pull drops the tank on the squad it happens to be over', () => {
        // Why nothing was ever crushed before: the only drop point was the
        // Magnetron's own cell (SPEC-MAG-18) and the Magnetron was excluded
        // from the damage, so the landing-cell loop always ran over an empty
        // list. With the hold ending when the attack ends, a player can drop a
        // tank wherever it happens to be.
        const game = fakeGame({ fallingDamageMultiplier: 1, currentStrengthDamage: true });
        const victim = fakeVictim({ rx: 0, strength: 400, hitPoints: 300 });
        const lifter = placeLifter(game, channelAt(fakeLifter(20), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        // Far enough along the pull to be over another cell than it started on.
        tick(trait, victim, 60);
        const overTile = victim.tile;
        expect(overTile.rx).toBeGreaterThan(0);
        const squad = fakeBystander();
        game.map.put(overTile, squad);

        lifter.attackTrait.currentTarget = undefined;
        tick(trait, victim, 400);
        expect(trait.isActive()).toBe(false);
        expect(victim.tile.rx).toBe(overTile.rx);
        expect(squad.damage).toHaveLength(1);
        expect(squad.damage[0].amount).toBe(300);
        expect(squad.damage[0].source.obj).toBe(lifter);
        expect(victim.damage).toHaveLength(0);
    });
});

function fakeAircraft(opts: {
    airportBound?: boolean;
    strength?: number;
    hitPoints?: number;
    rx?: number;
    ry?: number;
} = {}) {
    const victim = fakeVictim(opts);
    const crashed: any[] = [];
    victim.name = opts.airportBound ? 'ORCA' : 'SHAD';
    victim.isAircraft = () => true;
    victim.isVehicle = () => false;
    victim.rules.speedType = SpeedType.Winged;
    victim.rules.airportBound = !!opts.airportBound;
    victim.crashableTrait = {
        crash: (source: any) => {
            crashed.push(source);
            victim.isCrashing = true;
        },
    };
    victim.crashed = crashed;
    return victim;
}

describe('aircraft lift (SPEC-MAG-54..56)', () => {
    test('an aircraft is lifted (AC-1)', () => {
        const jet = fakeAircraft({ airportBound: true });
        expect(detonateBeamOn(jet, { friendly: false })).toHaveLength(1);
    });

    test('infantry is still not a capture candidate (AC-5)', () => {
        const infantry = fakeVictim();
        infantry.isVehicle = () => false;
        infantry.isAircraft = () => false;
        expect(detonateBeamOn(infantry, { friendly: false })).toHaveLength(0);
    });

    test('cancelling a Harrier mid-pull crashes it (AC-2)', () => {
        const game = fakeGame();
        const victim = fakeAircraft({ airportBound: true });
        const lifter = placeLifter(game, channelAt(fakeLifter(), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 20);
        expect(victim.position.tileElevation).toBeGreaterThan(0);

        lifter.attackTrait.currentTarget = undefined;
        tick(trait, victim, 1);
        expect(victim.crashed).toHaveLength(1);
        expect(victim.crashed[0].obj).toBe(lifter);
        expect(trait.isActive()).toBe(false);
        expect(victim.isCrashing).toBe(true);
    });

    test('cancelling a NightHawk mid-pull does not crash it (AC-3)', () => {
        const game = fakeGame();
        const victim = fakeAircraft({ airportBound: false });
        const lifter = placeLifter(game, channelAt(fakeLifter(), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 20);
        lifter.attackTrait.currentTarget = undefined;
        tick(trait, victim, 400);
        expect(victim.crashed).toHaveLength(0);
        expect(trait.isActive()).toBe(false);
        expect(victim.isDestroyed).toBe(false);
        expect(victim.zone).toBe(ZoneType.Ground);
    });

    test('a Harrier that arrives is not crashed (AC-4)', () => {
        const game = fakeGame();
        const victim = fakeAircraft({ airportBound: true });
        const lifter = placeLifter(game, channelAt(fakeLifter(), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 400);
        expect(victim.crashed).toHaveLength(0);
        expect(trait.isActive()).toBe(false);
        expect(victim.isDestroyed).toBe(false);
        expect(victim.zone).toBe(ZoneType.Ground);
    });

    test('retargeting a held Harrier crashes it', () => {
        const game = fakeGame();
        const first = fakeAircraft({ airportBound: true, rx: 0 });
        const second = fakeAircraft({ airportBound: false, rx: 2 });
        const lifter = placeLifter(game, channelAt(fakeLifter(), first));
        first.magnetizedTrait = new MagnetizedTrait();
        second.magnetizedTrait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(first.tile, first);
        first.magnetizedTrait.refresh(first, game, lifter, lifter.weapon);
        tick(first.magnetizedTrait, first, 20);
        channelAt(lifter, second);
        second.magnetizedTrait.refresh(second, game, lifter, lifter.weapon);
        expect(first.crashed).toHaveLength(1);
        expect(second.crashed).toHaveLength(0);
        expect(first.magnetizedTrait.isActive()).toBe(false);
        expect(second.magnetizedTrait.isActive()).toBe(true);
    });
});

// ---------------------------------------------------------------------------
// Task yr-magnetron-faller-fate: what the FALLER suffers is decided by the cell
// it comes down on (JumpjetLocomotionClass Crashing handler 0x54CA90).
// ---------------------------------------------------------------------------

/** A Magnetron with a live VeteranTrait whose one kill is enough to promote. */
function trainLifter(lifter: any): any {
    const veteranRules: any = {
        veteranRatio: 0.5,
        veteranCap: VeteranLevel.Elite,
        veteranSpeed: 1,
        veteranArmor: 1,
        veteranCombat: 1,
        veteranROF: 1,
        veteranSight: 1,
    };
    lifter.veteranTrait = new VeteranTrait(lifter, veteranRules);
    lifter.traits.add(lifter.veteranTrait);
    return lifter;
}

/**
 * Stop-drop the victim where it hangs, then set the landing cell's land type
 * once horizontal motion has ended (fakePosition mints a fresh tile on every
 * tile change, so the land type has to go on the FINAL tile).
 */
function stopAndDropOn(trait: MagnetizedTrait, victim: any, lifter: any, landType: LandType) {
    tick(trait, victim, 5);
    lifter.attackTrait.currentTarget = undefined;
    tick(trait, victim, 1);
    victim.tile.landType = landType;
    tick(trait, victim, 400);
}

describe('the faller fate follows the cell (SPEC-MAG-48..50, 52)', () => {
    test('a non-amphibious vehicle dropped on water is destroyed', () => {
        // AC-1. IsCellOccupied 0x73F0A0 asks GroundType[Water].Cost[Track],
        // which is 0, and the blocked-over-water branch sinks the faller,
        // crediting the manipulating Magnetron.
        const game = fakeGame();
        const victim = fakeVictim({ speedType: SpeedType.Track });
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        stopAndDropOn(trait, victim, lifter, LandType.Water);

        expect(trait.isActive()).toBe(false);
        expect(victim.isDestroyed).toBe(true);
        expect(game.destroyed).toHaveLength(1);
        expect(game.destroyed[0].obj).toBe(victim);
        expect(game.destroyed[0].weaponInfo.obj).toBe(lifter);
        // No warhead on the way down: retail sinks it, it does not shoot it.
        expect(victim.damage).toHaveLength(0);
    });

    test('a hover vehicle dropped on water survives', () => {
        // AC-1 control: water is passable for Hover, so the cell is clear.
        const game = fakeGame();
        const victim = fakeVictim({ speedType: SpeedType.Hover });
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        stopAndDropOn(trait, victim, lifter, LandType.Water);

        expect(victim.isDestroyed).toBe(false);
        expect(game.destroyed).toHaveLength(0);
        expect(victim.zone).toBe(ZoneType.Water);
    });

    test('a ship set down on land is destroyed', () => {
        // AC-2. Cost[Float] on [Clear] is 0: blocked over land is the Crush +
        // C4 bullet pair followed by UnInit.
        const game = fakeGame();
        const victim = fakeVictim({ speedType: SpeedType.Float });
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        stopAndDropOn(trait, victim, lifter, LandType.Clear);

        expect(victim.isDestroyed).toBe(true);
        expect(game.destroyed.map((entry: any) => entry.obj)).toEqual([victim]);
        expect(game.destroyed[0].weaponInfo.obj).toBe(lifter);
    });

    test('a drop onto another vehicle destroys the faller and still crushes the vehicle', () => {
        // AC-3 + AC-8. A Unit in the landing cell kills the faller outright
        // (0x54CA90, before any passability question), and the crush bullet
        // at the ground point still lands on what is underneath.
        const game = fakeGame({ fallingDamageMultiplier: 1, currentStrengthDamage: true });
        const victim = fakeVictim({ strength: 400, hitPoints: 300 });
        const under = fakeBystander(200, { vehicle: true });
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        game.map.put(victim.tile, victim, under);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        stopAndDropOn(trait, victim, lifter, LandType.Clear);

        expect(under.damage).toHaveLength(1);
        expect(under.damage[0].amount).toBe(300);
        expect(under.isDestroyed).toBe(true);
        expect(victim.isDestroyed).toBe(true);
        expect(game.destroyed.map((entry: any) => entry.obj)).toEqual([under, victim]);
    });

    test('a drop onto a building destroys the faller', () => {
        // AC-3, the Building arm of the same test at 0x54CA90.
        const game = fakeGame();
        const victim = fakeVictim({ strength: 400, hitPoints: 300 });
        const building = fakeBystander(1000, { building: true });
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        game.map.put(victim.tile, victim, building);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        stopAndDropOn(trait, victim, lifter, LandType.Clear);

        expect(building.damage.map(hit => hit.amount)).toEqual([300, 300]);
        expect(building.damage[0].amount).toBe(300);
        expect(building.isDestroyed).toBe(false);
        expect(victim.isDestroyed).toBe(true);
        expect(game.destroyed.map((entry: any) => entry.obj)).toEqual([victim]);
    });

    test('a drop that destroys the building still destroys the faller', () => {
        // AC-3 of yr-magnetron-drop-on-building. The verdict is taken BEFORE
        // the crush: a building weaker than the blow is gone from the cell by
        // the time the faller would be asked again, and retail never asks again.
        const game = fakeGame({ fallingDamageMultiplier: 1, currentStrengthDamage: true });
        const victim = fakeVictim({ strength: 400, hitPoints: 300 });
        const building = fakeBystander(200, { building: true });
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        game.map.put(victim.tile, victim, building);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        stopAndDropOn(trait, victim, lifter, LandType.Clear);

        expect(building.damage).toHaveLength(1);
        expect(building.damage[0].amount).toBe(300);
        expect(building.isDestroyed).toBe(true);
        expect(victim.isDestroyed).toBe(true);
        expect(game.destroyed.map((entry: any) => entry.obj)).toEqual([building, victim]);
    });

    test('the lethal drop credits the Magnetron veterancy', () => {
        // AC-5. Game.destroyObject runs registerKillCredit for killer.obj, and
        // the Magnetron is that object (BeingManipulatedBy owns the bullets).
        // The fake destroyObject mirrors that registerKillCredit call, so the
        // production contribution pinned here is `source.obj === lifter`; the
        // promotion itself exercises the real VeteranTrait as an integration check.
        const game = fakeGame();
        const victim = fakeVictim({ speedType: SpeedType.Track });
        const lifter = placeLifter(game, channelAt(trainLifter(fakeLifter(60)), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        expect(lifter.veteranLevel).toBe(VeteranLevel.None);
        stopAndDropOn(trait, victim, lifter, LandType.Water);

        expect(victim.isDestroyed).toBe(true);
        expect(lifter.veteranLevel).toBe(VeteranLevel.Veteran);
    });

    test('an aircraft dropped on water is destroyed (judged as Wheel)', () => {
        // AC-1, the aircraft arm of 0x54CA90: the cell is asked with
        // SpeedType 2 = Wheel, not the aircraft's own Winged. Winged is
        // passable everywhere in the fake table, so with `rules.speedType`
        // in place of the Wheel substitution this aircraft would survive.
        const game = fakeGame();
        const victim = fakeAircraft({ airportBound: false });
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        stopAndDropOn(trait, victim, lifter, LandType.Water);

        expect(victim.crashed).toHaveLength(0);
        expect(victim.isDestroyed).toBe(true);
        expect(game.destroyed.map((entry: any) => entry.obj)).toEqual([victim]);
    });

    test('a dead lifter still drowns its catch, uncredited', () => {
        // AC-6. The cell decides the fate whether or not the Magnetron is
        // alive to be credited; with no lifter there is no killer to name.
        const game = fakeGame();
        const victim = fakeVictim({ speedType: SpeedType.Track });
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        const trait = new MagnetizedTrait();
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 5);
        lifter.isDestroyed = true;
        tick(trait, victim, 1);
        victim.tile.landType = LandType.Water;
        tick(trait, victim, 400);

        expect(victim.isDestroyed).toBe(true);
        expect(game.destroyed).toHaveLength(1);
        expect(game.destroyed[0].obj).toBe(victim);
        expect(game.destroyed[0].weaponInfo).toBeUndefined();
    });
});

// AC-6: a harvester that was lifted has to go back to work on its own. The
// release path is the real one - MagnetizedTrait.reset undoes the move disable
// it applied, and HarvesterTrait's Idle re-arm (which skips a unit that cannot
// move) then picks the harvester up on its next 20 s scan.
const REARM_TICKS = 20 * GameSpeed.BASE_TICKS_PER_SECOND;

/** fakeGame plus the [General] rules GatherOreTask reads on construction. */
function harvesterGame() {
    const game = fakeGame();
    game.rules.general = { harvesterLoadRate: 2, harvesterDumpRate: 0.016, closeEnough: 2, tiberiumShortScan: 6, tiberiumLongScan: 21 };
    return game;
}

/**
 * The ordinary victim, plus what a harvester needs: a combatant owner with a
 * refinery to unload into, a real UnitOrderTrait and a real HarvesterTrait.
 */
function fakeHarvesterVictim() {
    const victim = fakeVictim();
    victim.name = 'HARV';
    victim.owner = {
        name: 'allies',
        isCombatant: () => true,
        buildings: new Set<any>([{ rules: { refinery: true } }]),
    };
    victim.traits = { filter: () => [] as any[] };
    victim.resetGuardModeToIdle = () => undefined;
    victim.unitOrderTrait = new UnitOrderTrait(victim);
    victim.harvesterTrait = new HarvesterTrait(10);
    return victim;
}

/** One game tick for both traits, in the order the game ticks them. */
function tickHarvester(trait: MagnetizedTrait, victim: any, game: any, count: number) {
    for (let i = 0; i < count; i++) {
        (trait as any)[NotifyTick.onTick](victim);
        victim.harvesterTrait[NotifyTick.onTick](victim, game);
    }
}

describe('a released harvester gathers again (AC-6)', () => {
    test('a held harvester never re-arms, however long the hold lasts', () => {
        const game = harvesterGame();
        const victim = fakeHarvesterVictim();
        // Far enough that the pull cannot arrive and end the hold on its own.
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        const trait = new MagnetizedTrait();

        trait.refresh(victim, game, lifter, lifter.weapon);
        expect(victim.moveTrait.isDisabled()).toBe(true);

        tickHarvester(trait, victim, game, 2 * REARM_TICKS);
        expect(trait.isActive()).toBe(true);
        expect(victim.unitOrderTrait.getTasks()).toHaveLength(0);
    });

    test('once the lifter dies the harvester lands and gathers again', () => {
        const game = harvesterGame();
        const victim = fakeHarvesterVictim();
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        game.map.tileOccupation.occupyTileRange(victim.tile, victim);
        const trait = new MagnetizedTrait();

        trait.refresh(victim, game, lifter, lifter.weapon);
        tickHarvester(trait, victim, game, 2 * REARM_TICKS);
        expect(victim.unitOrderTrait.getTasks()).toHaveLength(0);

        // TechnoClass::PointerExpired 0x7077C0: the lifter leaves the field.
        lifter.isDestroyed = true;
        lifter.isSpawned = false;
        // The fall keeps the harvester disabled, so the re-gather window is
        // counted from the LANDING, not from the lifter's death.
        for (let i = 0; i < 200 && trait.isActive(); i++) {
            tickHarvester(trait, victim, game, 1);
        }
        expect(trait.isActive()).toBe(false);
        expect(victim.position.tileElevation).toBe(0);
        expect(victim.moveTrait.isDisabled()).toBe(false);
        expect(victim.zone).toBe(ZoneType.Ground);
        expect(victim.unitOrderTrait.getTasks()).toHaveLength(0);

        tickHarvester(trait, victim, game, REARM_TICKS + 2);
        const tasks = victim.unitOrderTrait.getTasks();
        expect(tasks).toHaveLength(1);
        expect(tasks[0]).toBeInstanceOf(GatherOreTask);
    });
});

// ---------------------------------------------------------------------------
// Task yr-magnetron-drop-on-lifter-cell. Bay of Pigs, 2026-09-05: a Magnetron
// lifted a Grizzly, let it go, and its beam caught the same tank again while
// it was still falling. The recorded sample: vic [80,167] == lift [80,167],
// elevation 0, alive 1800 ticks afterwards - the victim settled ON the
// Magnetron's own cell.
// ---------------------------------------------------------------------------

describe('refresh() itself refuses a victim it already has, held or falling', () => {
    test('a direct refresh() call on an already-falling victim is a no-op', () => {
        // Belt-and-braces coverage for MagnetizedTrait's OWN guard, separate
        // from the production gate in Projectile.ts (AC-7/AC-8): even called
        // directly, bypassing that gate, refresh() must not re-lift a victim
        // it is already tracking as falling.
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0, ry: 0 });
        const lifter = placeLifter(game, channelAt(fakeLifter(100, 0), victim));
        const trait = new MagnetizedTrait();

        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 40);
        lifter.attackTrait.currentTarget = undefined;
        tick(trait, victim, 1);
        expect(trait.getLifter()).toBeUndefined();
        const heightAtRelease = victim.position.tileElevation;
        expect(heightAtRelease).toBeGreaterThan(0);

        // The link is already gone (AC-5, cleared by the Stop above); a true
        // no-op means the repeat call below must not bring it back.
        expect(lifter.magnetronVictim).toBeUndefined();

        channelAt(lifter, victim);
        trait.refresh(victim, game, lifter, lifter.weapon);
        expect(trait.getLifter()).toBeUndefined();
        expect(lifter.magnetronVictim).toBeUndefined();
        tick(trait, victim, 1);
        expect(victim.position.tileElevation).toBeLessThan(heightAtRelease);
    });
});

/**
 * Blocks every cell on rings 1..maxRing around the lifter's tile (ring 0 is
 * left alone - the lifter itself already occupies it in the normal case).
 * Pushed past MAX_DESTINATION_RINGS (32, private to MagnetizedTrait), this
 * leaves findPullDestination with no candidate at all.
 */
function boxInAllRings(game: any, lifter: any, maxRing: number) {
    const base = lifter.position.tile;
    for (let ring = 1; ring <= maxRing; ring++) {
        for (let dx = -ring; dx <= ring; dx++) {
            for (let dy = -ring; dy <= ring; dy++) {
                if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) {
                    continue;
                }
                const tile = game.map.tiles.getByMapCoords(base.rx + dx, base.ry + dy);
                game.map.put(tile, {
                    name: 'wall', isTechno: () => true, zone: ZoneType.Ground,
                    isBuilding: () => false, isVehicle: () => false,
                });
            }
        }
    }
}

/**
 * The IsLocomotor branch of Projectile.detonate, driven against the REAL
 * MagnetizedTrait already on `victim` (unlike detonateBeamOn above, which
 * stubs the trait out) - the AC-1 replay needs the actual production gate
 * chain (Projectile.ts's `!isActive()` test, then MagnetizedTrait.refresh's
 * own `if (this.active) return`) to run, not a direct trait.refresh() call
 * that bypasses both.
 */
function detonateLocomotorBeamOn(game: any, lifter: any, victim: any) {
    const projectile: any = Object.create(Projectile.prototype);
    projectile.rules = { shrapnelCount: 0, shrapnelWeapon: undefined };
    projectile.fromObject = lifter;
    projectile.fromPlayer = lifter.owner;
    projectile.fromWeapon = {
        type: WeaponType.Primary,
        rules: { rof: ROF, damage: 5000, limboLaunch: false, isMagBeam: true },
        warhead: { rules: { isLocomotor: true }, canDamage: () => true },
    };
    projectile.baseDamageMultiplier = 1;
    projectile.veteranDamageMult = 1;
    projectile.position = fakePosition(victim.tile.rx, victim.tile.ry);
    Object.defineProperty(projectile, 'tile', { get: () => projectile.position.tile });
    Object.defineProperty(projectile, 'tileElevation', { get: () => 0 });
    projectile.collisionHelper = { computeDetonationZone: () => ZoneType.Ground };
    projectile.target = { obj: victim, tile: projectile.position.tile };
    // isPrismSupportBeam reads this even though the weapon is Primary, not
    // Secondary, and so never actually reaches it - same as detonateBeamOn.
    projectile.detonate({ ...game, rules: { ...game.rules, general: { prism: { type: 'GAPRIS' } } } });
}

describe('a re-hit mid-fall must never settle the victim on the Magnetron cell (AC-1)', () => {
    test('a genuine release followed by a re-hit while still falling does not re-lift, and never ends on the Magnetron cell', () => {
        // Bay of Pigs 2026-09-05: vic [80,167] == lift [80,167], elevation 0,
        // alive 1800 ticks. Reproduced with a GENUINE release (the Stop order,
        // exactly as AC-3's own test and the AC-9 e2e scenario's castStop
        // drive it) so the fall AC-1's own wording presupposes ("отпускает
        // её") actually happens, then a beam re-hit once the victim is
        // already falling - through Projectile.detonate, the way the
        // recorded replay's second beam actually reached MagnetizedTrait
        // (AC-7/AC-8's own gate), not a raw trait.refresh() call that
        // bypasses it.
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0, ry: 0 });
        // 6 tiles: the same offset "one beam hit holds the victim for the
        // whole climb and the whole pull" (above) uses to reach a stable
        // near-lifter gap by tick 300. A lifter 100 tiles off (the previous
        // setup) made the final assertion below vacuous - the victim is still
        // below the half-height drag gate at tick 40 (see below) and never
        // gets within 100 tiles of the lifter for the rest of the test, so it
        // could not land on the lifter's cell whatever findPullDestination
        // answered.
        const lifter = placeLifter(game, channelAt(fakeLifter(6, 0), victim));
        const trait = new MagnetizedTrait();
        victim.magnetizedTrait = trait;
        victim.invulnerableTrait = { isActive: () => false };

        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 40);
        expect(victim.position.tileElevation).toBeGreaterThan(0);
        // Still below the half-height drag gate (climb() reaches it at tick
        // 50 with these rules), so no horizontal pull has started yet.
        expect(victim.tile.rx).toBe(0);

        // Let the pull run most of the way in (measured: by tick 150 the
        // victim is one diagonal step from the lifter's own tile, still
        // short of the arrival ring - it does not naturally release before
        // the Stop below fires). That is the closeness the Bay of Pigs
        // replay recorded, and it is what actually exercises the ring-0
        // exclusion this test guards: a buggy fallback to the lifter's own
        // tile would have dragged the victim onto it well before this point.
        tick(trait, victim, 110);
        expect(trait.isActive()).toBe(true);
        expect(victim.tile.rx === lifter.tile.rx && victim.tile.ry === lifter.tile.ry).toBe(false);

        // The Stop order: a genuine release, not the boxed-in stall AC-2's own
        // test drives (there the hold never ends without this trigger).
        lifter.attackTrait.currentTarget = undefined;
        tick(trait, victim, 1);
        expect(trait.getLifter()).toBeUndefined();
        const heightAtRelease = victim.position.tileElevation;
        expect(heightAtRelease).toBeGreaterThan(0);

        // The beam catches the still-falling victim again. AC-7/AC-8's gate
        // (Projectile.ts's `!magnetizedTrait.isActive()`) must refuse it -
        // isActive() is still true, ReleaseLocomotor's flag survives the
        // release - so this must NOT re-lift, whatever findPullDestination
        // would have answered.
        channelAt(lifter, victim);
        detonateLocomotorBeamOn(game, lifter, victim);
        expect(trait.getLifter()).toBeUndefined();
        expect(trait.isActive()).toBe(true);
        tick(trait, victim, 1);
        // No renewed climb: the fall that was already under way just
        // continues, it never jumps back up toward a fresh hold.
        expect(victim.position.tileElevation).toBeLessThan(heightAtRelease);

        // Let the one hold's fall finish out.
        lifter.attackTrait.currentTarget = undefined;
        let i = 0;
        for (; i < 900 && trait.isActive(); i++) {
            tick(trait, victim, 1);
        }
        expect(i).toBeLessThan(900);
        expect(trait.isActive()).toBe(false);
        expect(victim.position.tileElevation).toBe(0);
        expect(victim.tile.rx === lifter.tile.rx && victim.tile.ry === lifter.tile.ry).toBe(false);
    });
});

describe('no free cell in range means no drop point at all, never the Magnetron cell (AC-2)', () => {
    test('a Magnetron boxed in past MAX_DESTINATION_RINGS never gives the victim a drop point', () => {
        // Retail: MapClass::NearByLocation writes CellStruct::Empty when its
        // candidate set is empty, and JumpjetLocomotionClass::MoveTo does not
        // write a locomotor Destination on that answer - there is no fallback
        // to the search's own centre (the Magnetron).
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0, ry: 0 });
        const lifter = placeLifter(game, channelAt(fakeLifter(10, 0), victim));
        boxInAllRings(game, lifter, 35);
        const trait = new MagnetizedTrait();

        trait.refresh(victim, game, lifter, lifter.weapon);
        // A real destination 10 tiles away at 14 leptons/tick would have long
        // since been reached (~183 ticks); with none, the hold cannot arrive
        // and nothing here ever ends it.
        tick(trait, victim, 900);
        expect(trait.isActive()).toBe(true);
        expect(trait.getLifter()).toBe(lifter);
    });
});

describe('with no destination the victim never drifts sideways (AC-3)', () => {
    test('a boxed-in Magnetron leaves the victim hanging over its own cell, and it falls straight down on release', () => {
        const game = fakeGame();
        const victim = fakeVictim({ rx: 0, ry: 0 });
        const lifter = placeLifter(game, channelAt(fakeLifter(10, 0), victim));
        boxInAllRings(game, lifter, 35);
        const trait = new MagnetizedTrait();
        const startTile = victim.tile;

        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 900);
        // No cell to pull toward: the victim never leaves its own column.
        expect(victim.tile.rx).toBe(startTile.rx);
        expect(victim.tile.ry).toBe(startTile.ry);

        // Release it: it falls straight down onto the cell it has been
        // hanging over the whole time, never the Magnetron's.
        lifter.attackTrait.currentTarget = undefined;
        tick(trait, victim, 400);
        expect(trait.isActive()).toBe(false);
        expect(victim.position.tileElevation).toBe(0);
        expect(victim.tile.rx).toBe(startTile.rx);
        expect(victim.tile.ry).toBe(startTile.ry);
    });
});

describe("the Magnetron's own cell stays excluded even while it is airborne (AC-4)", () => {
    test('an airborne Magnetron standing on its own cell is never picked as the drop point', () => {
        // Retail's UnitClass::MarkAllOccupationBits sets the unit's
        // OccupationFlags bit under its coordinate with no height or layer
        // test at all, and MapClass::CanPlaceAt refuses any cell with a
        // nonzero OccupationFlags - zone has nothing to do with it.
        const game = fakeGame();
        const victim = fakeVictim({ rx: 5, ry: 0 });
        const lifter = fakeLifter(0, 0);
        lifter.zone = ZoneType.Air;
        game.map.tileOccupation.occupyTileRange(lifter.tile, lifter);
        channelAt(lifter, victim);
        const trait = new MagnetizedTrait();

        trait.refresh(victim, game, lifter, lifter.weapon);
        expect(trait.isActive()).toBe(true);
        tick(trait, victim, 900);
        expect(trait.isActive()).toBe(false);
        expect(victim.tile.rx === lifter.tile.rx && victim.tile.ry === lifter.tile.ry).toBe(false);
    });
});

describe('release breaks the lifter link immediately, not at landing (AC-5)', () => {
    test('the moment the hold ends, lifter.magnetronVictim is cleared although the victim is still airborne', () => {
        // TechnoClass::ReleaseLocomotor 0x70FEE0 clears LocomotorTarget on
        // both sides at the release itself (0x2AC / 0x2B0), not once the
        // victim eventually lands.
        const game = fakeGame();
        const victim = fakeVictim();
        const lifter = placeLifter(game, channelAt(fakeLifter(60), victim));
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter, lifter.weapon);
        tick(trait, victim, 40);
        expect(lifter.magnetronVictim).toBe(victim);

        // The Stop order: the attack ends, but the victim keeps falling.
        lifter.attackTrait.currentTarget = undefined;
        tick(trait, victim, 1);
        expect(trait.isActive()).toBe(true);
        expect(victim.position.tileElevation).toBeGreaterThan(0);
        // The link must be gone right now, not once it lands.
        expect(lifter.magnetronVictim).toBeUndefined();
    });
});

describe('a falling victim is illegal for a non-AA weapon, even for the Magnetron that dropped it (AC-6)', () => {
    test('canTarget refuses the falling victim although a stale lifter link still points at it', () => {
        // [MagneticBeam] Projectile=InvisibleHigh, whose AA= is unset;
        // TechnoClass::GetFireError 0x6FC0B0 answers ILLEGAL(5) for any
        // airborne target once LocomotorTarget != target - which is what a
        // falling victim always is, the stale link notwithstanding.
        const ini = new IniFile('[InvisibleHigh]\nInviso=yes\nImage=none\nSubjectToElevation=yes\n');
        const projectileRules = new ProjectileRules(ObjectType.Projectile, ini.getSection('InvisibleHigh'), 0, {});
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
            zone: ZoneType.Air,
            isUnit: () => true,
            isInfantry: () => false,
            isVehicle: () => true,
            isAircraft: () => false,
            isBuilding: () => false,
            isTechno: () => true,
            // Falling: isHeldBy() answers false the moment the hold ends,
            // regardless of any stale magnetronVictim link (AC-5).
            magnetizedTrait: { isHeldBy: () => false },
        };
        const alliances: any = { areFriendly: () => false, isAlliedWithObject: () => false, alliances: { haveSharedIntel: () => true } };
        const context: any = { landType: LandType.Clear };

        // The link was supposed to be cleared at release (AC-5); this proves
        // the targeting rule holds even where it was not - the stale field
        // is no longer even read (WeaponTargeting reads the trait only).
        magnetron.magnetronVictim = victim;
        expect(targeting.canTarget(victim, context, alliances, false, false)).toBe(false);
    });
});

describe('Magnetron lift interactions', () => {
    test('AC-1/2 aircraft and vehicles strike buildings twice and vehicles once', () => {
        for (const aircraft of [false, true]) {
            for (const building of [false, true]) {
                const game = fakeGame();
                const victim = aircraft ? fakeAircraft({}) : fakeVictim();
                const under = fakeBystander(1000, { building, vehicle: !building });
                game.map.put(victim.tile, victim, under);
                const names: string[] = [];
                const resolve = game.rules.getWarhead;
                game.rules.getWarhead = (name: string) => {
                    names.push(name);
                    return resolve(name);
                };
                const trait = new MagnetizedTrait();
                trait.refresh(victim, game, undefined);
                trait.letGo();
                tick(trait, victim, 1);
                expect(under.damage.map(hit => hit.amount)).toEqual(building ? [300, 300] : [300]);
                expect(names).toEqual(building ? (aircraft ? ['Super'] : ['Crush', 'Super']) : ['Crush']);
            }
        }
    });

    function drop(height: number, occupants: any[] = [], fromDeck = false) {
        const game = fakeGame();
        const victim = fakeVictim();
        victim.position.tileElevation = height;
        victim.onBridge = fromDeck;
        victim.tile.landType = occupants.length ? LandType.Clear : LandType.Water;
        victim.tile.onBridgeLandType = LandType.Road;
        game.map.tileOccupation.getBridgeOnTile = (tile: any) => tile.onBridgeLandType ? { tileElevation: 4 } : undefined;
        const deck = Object.assign(fakeBystander(1500, {}), {
            isTechno: () => false, isOverlay: () => true, isBridge: () => true, onBridge: undefined,
        });
        game.map.put(victim.tile, victim, deck, ...occupants);
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, undefined);
        expect(victim.onBridge).toBe(false);
        expect(victim.position.tileElevation).toBe(height);
        if (fromDeck) {
            victim.position.moveToLeptons({ x: 512, y: 512 });
        }
        trait.letGo();
        tick(trait, victim, 400);
        expect(deck.damage).toHaveLength(0);
        return victim;
    }

    test('AC-10/11/12 only a crossing from above lands on the deck', () => {
        const off = drop(4, [], true);
        expect([off.onBridge, off.position.tileElevation, off.isDestroyed]).toEqual([false, 0, false]);
        const parked = Object.assign(fakeBystander(1000, { vehicle: true }), { onBridge: true });
        const below = drop(3, [parked]);
        expect(parked.damage).toHaveLength(0);
        expect([below.onBridge, below.position.tileElevation, below.isDestroyed]).toEqual([false, 0, false]);
        for (const height of [4, 6]) {
            const landed = drop(height);
            expect([landed.onBridge, landed.position.tileElevation, landed.zone, landed.isDestroyed])
                .toEqual([true, 4, ZoneType.Ground, false]);
        }
    });

    test('AC-13 either layer blocks a deck landing but only deck objects take damage', () => {
        for (const kind of ['vehicle', 'building', 'deck']) {
            const under = Object.assign(fakeBystander(1000, { vehicle: kind !== 'building', building: kind === 'building' }),
                { onBridge: kind === 'deck' });
            const victim = drop(5, [under]);
            expect(victim.isDestroyed).toBe(true);
            expect(under.damage).toHaveLength(kind === 'deck' ? 1 : 0);
        }
    });
});
