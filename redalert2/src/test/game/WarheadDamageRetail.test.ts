import { describe, expect, test } from 'bun:test';
// GameObject sits in an import cycle with the trait registry; loading a trait
// first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ArmorType } from '@/game/type/ArmorType';
import { Coords } from '@/game/Coords';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { CollisionType } from '@/game/gameobject/unit/CollisionType';
import { Warhead } from '@/game/Warhead';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { TiberiumTrait } from '@/game/gameobject/trait/TiberiumTrait';

// Task yr-warhead-damage-retail, AC-1..AC-5 (SPEC-WHDET-12, -13, -15, -16).
// Retail MapClass::DamageArea 0x489280 and MapClass::GetTotalDamage 0x489180
// (kflow/sources/gamemd-decompile/RA2YR_ReSource/decompile-results/
// gamemd.exe.c:110103-110115, :110241-110244).

const ALL = 'Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%\n';
const INI = new IniFile(
    '[Flat]\nCellSpread=2\nPercentAtMax=0.5\n' + ALL +
    '[Boost]\nCellSpread=1\nPercentAtMax=1\nVerses=300%,300%,300%,300%,300%,300%,300%,300%,300%,300%,300%\n' +
    '[WallWH]\nCellSpread=2\nPercentAtMax=0.1\nWall=yes\nVerses=10%,10%,10%,10%,10%,10%,10%,10%,10%,10%,10%\n' +
    '[NoWallWH]\nCellSpread=2\nPercentAtMax=0.1\nVerses=10%,10%,10%,10%,10%,10%,10%,10%,10%,10%,10%\n' +
    '[BoostFall]\nCellSpread=2\nPercentAtMax=0.5\nVerses=300%,300%,300%,300%,300%,300%,300%,300%,300%,300%,300%\n' +
    '[TibWH]\nCellSpread=2\nPercentAtMax=1\nTiberium=yes\n' + ALL +
    '[PlainWH]\nCellSpread=2\nPercentAtMax=1\n' + ALL,
);
const makeWarhead = (name: string) => new Warhead(new WarheadRules(INI.getSection(name)) as any);

const CENTER = { rx: 5, ry: 5, z: 0, dx: 5, dy: 10 };
const RIM = { rx: 7, ry: 5, z: 0, dx: 7, dy: 12 };
const at = (dxTiles: number) => Coords.tile3dToWorld(CENTER.rx + 0.5 + dxTiles, CENTER.ry + 0.5, 0);

function health(hitPoints: number) {
    let taken = 0;
    return {
        health: 100,
        taken: () => taken,
        getHitPoints: () => hitPoints - taken,
        inflictDamage: (amount: number) => { taken += amount; },
        healBy: () => undefined,
    };
}

function baseObject(name: string) {
    return {
        name, isSpawned: true, isDisposed: false, isDestroyed: false, isCrashing: false,
        direction: 0, zone: ZoneType.Ground, owner: { isCombatant: () => true },
        healthTrait: health(100000) as any, tileElevation: 0,
        isTechno: () => false, isUnit: () => false, isBuilding: () => false, isInfantry: () => false,
        isAircraft: () => false, isVehicle: () => false, isOverlay: () => false, isTerrain: () => false,
        isBridge: () => false, onAttack: () => undefined, applyRocking: () => undefined,
    };
}

const TECHNO_RULES = {
    warpable: true, immune: false, immuneToRadiation: false, immuneToPsionics: false,
    immuneToPsionicWeapons: false, immuneToPoison: false, invisibleInGame: false,
    fraidycat: false, insignificant: false, typeImmune: false, wall: false,
};

function makeUnit(name: string, dxTiles: number, air: boolean) {
    return {
        ...baseObject(name),
        zone: air ? ZoneType.Air : ZoneType.Ground,
        tile: CENTER,
        position: { worldPosition: at(dxTiles), tileElevation: 0 },
        rules: { ...TECHNO_RULES, armor: ArmorType.Heavy },
        crateBonuses: { armor: 1 },
        moveTrait: { reservedPathNodes: [], isIdle: () => true },
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false },
        unitOrderTrait: { hasTasks: () => true, addTask: () => undefined },
        isTechno: () => true, isUnit: () => true,
        isVehicle: () => !air, isAircraft: () => air,
    };
}

function makeWall(tile: any) {
    return {
        ...baseObject('WALL'),
        overlayId: 0, tile,
        position: { worldPosition: Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, 0), tileElevation: 0 },
        rules: { ...TECHNO_RULES, armor: ArmorType.Wood, wall: true },
        isOverlay: () => true,
    };
}

function makeOre(tile: any, value: number, chainReaction: boolean) {
    const ore: any = {
        ...baseObject('TIB'), healthTrait: undefined, value, tile, overlayId: 0,
        rules: { ...TECHNO_RULES, tiberium: true, chainReaction },
        isOverlay: () => true, isTiberium: () => true,
    };
    const trait = new TiberiumTrait(ore);
    ore.traits = { get: () => trait };
    return ore;
}

function makeWorld(byTile: Map<any, any[]>, maxDamage = 10000) {
    const unspawned: any[] = [];
    const world: any = {
        map: {
            tiles: { getByMapCoords: (x: number, y: number) => [CENTER, RIM].find(t => t.rx === x && t.ry === y) },
            mapBounds: { isWithinBounds: () => true },
            tileOccupation: { getObjectsOnTile: (t: any) => byTile.get(t) ?? [], getBridgeOnTile: () => undefined },
            getObjectsOnTile: (t: any) => byTile.get(t) ?? [],
        },
        alliances: { areAllied: () => false },
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        rules: {
            audioVisual: { weaponNullifyAnim: 'IRONFX', weatherConBoltExplosion: 'EXPLOLB' },
            combatDamage: { splashList: ['H2O_EXP1'], c4Warhead: 'C4Warhead', maxDamage },
        },
        gameOpts: { destroyableBridges: true },
        mapRadiationTrait: { createRadSite: () => undefined },
        animToInfantryTrait: { scheduleMutation: () => true },
        destroyObject: () => undefined,
        unspawnObject: (o: any) => unspawned.push(o),
        generateRandomInt: (min: number) => min,
    };
    world.unspawned = unspawned;
    return world;
}

function detonate(warhead: Warhead, world: any, baseDamage: number, zone = ZoneType.Ground) {
    warhead.detonate(world, baseDamage, CENTER as any, 0, at(0) as any, zone, CollisionType.None, {}, undefined, false, undefined);
}

describe('AC-1: an aircraft in the air measures half the distance', () => {
    test('the same blast deals more to an airborne aircraft than to a ground unit at the same distance', () => {
        const tank = makeUnit('tank', -1, false);
        const flyer = makeUnit('flyer', 1, true);
        // Air zone: ground units are not filtered out of it, flyers are admitted.
        detonate(makeWarhead('Flat'), makeWorld(new Map([[CENTER, [tank, flyer]]])), 100, ZoneType.Air);
        // CellSpread 2, PercentAtMax 0.5: 1 tile out is 75; half a tile out is 87.
        expect(tank.healthTrait.taken()).toBe(75);
        expect(flyer.healthTrait.taken()).toBe(87);
    });
});

describe('AC-2: one hit is capped at MaxDamage after falloff and Verses', () => {
    test('5000 at 300% would be 15000 and lands as 10000', () => {
        const tank = makeUnit('tank', 0, false);
        detonate(makeWarhead('Boost'), makeWorld(new Map([[CENTER, [tank]]])), 5000);
        expect(tank.healthTrait.taken()).toBe(10000);
    });
    test('at the rim: falloff, then Verses, then the cap (7500, not 5000)', () => {
        // 0x489180 (gamemd.exe.c:109847-109855): 5000 * 300% = 15000, half at
        // the rim = 7500, under the 10000 cap. Capping before falloff gives 5000.
        const tank = makeUnit('tank', 2, false);
        detonate(makeWarhead('BoostFall'), makeWorld(new Map([[CENTER, [tank]]])), 5000);
        expect(tank.healthTrait.taken()).toBe(7500);
    });
    test('the cap is the world rule, not a constant', () => {
        const tank = makeUnit('tank', 0, false);
        detonate(makeWarhead('Boost'), makeWorld(new Map([[CENTER, [tank]]]), 777), 5000);
        expect(tank.healthTrait.taken()).toBe(777);
    });
});

describe('AC-3: MaxDamage is read from [CombatDamage]', () => {
    test('parse', () => {
        const ini = new IniFile('[CombatDamage]\nMaxDamage=777;comment\n[General]\nMaxDamage=5\n');
        expect(new CombatDamageRules().readIni(ini.getSection('CombatDamage')).maxDamage).toBe(777);
    });
});

describe('AC-4: a wall in the spread takes the undiminished base damage', () => {
    test('Wall=yes at the rim: no Verses, no falloff', () => {
        const wall = makeWall(RIM);
        detonate(makeWarhead('WallWH'), makeWorld(new Map([[RIM, [wall]]])), 100);
        expect(wall.healthTrait.taken()).toBe(100);
    });
    test('a warhead without Wall still leaves the wall alone', () => {
        const wall = makeWall(RIM);
        detonate(makeWarhead('NoWallWH'), makeWorld(new Map([[RIM, [wall]]])), 100);
        expect(wall.healthTrait.taken()).toBe(0);
    });
});

describe('AC-5b: Tiberium=yes leaves ore without ChainReaction untouched (stock)', () => {
    test('stock ore (ChainReaction=no) keeps every bail under a Tiberium warhead', () => {
        const a = makeOre(CENTER, 10, false);
        const b = makeOre(RIM, 10, false);
        detonate(makeWarhead('TibWH'), makeWorld(new Map([[CENTER, [a]], [RIM, [b]]])), 55);
        expect(a.value).toBe(10);
        expect(b.value).toBe(10);
    });
});

describe('AC-5: ore whose overlay has ChainReaction=yes loses damage/10 bails', () => {
    test('both cells lose trunc(55/10) = 5 bails', () => {
        const a = makeOre(CENTER, 10, true);
        const b = makeOre(RIM, 10, true);
        detonate(makeWarhead('TibWH'), makeWorld(new Map([[CENTER, [a]], [RIM, [b]]])), 55);
        expect(a.value).toBe(5);
        expect(b.value).toBe(5);
    });
    test('a cell emptied to nothing is unspawned', () => {
        const a = makeOre(CENTER, 3, true);
        const world = makeWorld(new Map([[CENTER, [a]]]));
        detonate(makeWarhead('TibWH'), world, 100);
        expect(world.unspawned).toContain(a);
    });
    test('a Tiberium=yes overlay needs a Tiberium warhead', () => {
        const a = makeOre(CENTER, 10, true);
        detonate(makeWarhead('PlainWH'), makeWorld(new Map([[CENTER, [a]]])), 100);
        expect(a.value).toBe(10);
    });
    test('parse', () => {
        expect(new WarheadRules(INI.getSection('TibWH') as any).tiberium).toBe(true);
        expect(new WarheadRules(INI.getSection('PlainWH') as any).tiberium).toBe(false);
    });
});
