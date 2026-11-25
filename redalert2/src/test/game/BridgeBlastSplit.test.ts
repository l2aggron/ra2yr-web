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

// Task yr-bridge-line-of-fire, AC-15..AC-18.
//
// Retail MapClass::DamageArea 0x489280 (kflow/sources/gamemd-decompile/
// RA2YR_ReSource/decompile-results/gamemd.exe.c:110080, :110115) classifies a
// blast by its OWN altitude over the blast cell -
// `blastZ > BridgeHeight/2 + Cell::GetGroundHeight(cell)`, BridgeHeight = 416
// leptons = BridgeLevels(4) * LevelHeight(104) - and then admits only that
// side's occupant chain: cell->AltObject (+0xE8, on the deck) above the
// threshold, cell->FirstObject (+0xE4, under it) at or below. Our engine's
// equivalent of BridgeHeight is the bridge overlay's tileElevation, 4 for a
// high bridge (Game.ts:252), so the threshold is elevation > 2.
//
// ModEnc BridgeStrength: a bridge segment takes damage only from warheads with
// Wall=yes.

const DECK_ELEVATION = 4;

// Stock rulesmd.ini names. [AP] carries Wall=yes, [HE] here is trimmed to the
// keys this path reads and deliberately has no Wall. PercentAtMax=1 keeps the
// blast flat across the spread so a test reads "hit" vs "untouched" and never
// a falloff number; CellSpread=3 is wide enough that the ~1.63 tiles of
// vertical separation between the deck and the ground cannot spare anyone by
// distance alone - only the classification can.
const WARHEAD_INI = `[AP]
CellSpread=3
PercentAtMax=1
Wall=yes
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
[HE]
CellSpread=3
PercentAtMax=1
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
`;

const warheadIni = new IniFile(WARHEAD_INI);
const makeWarhead = (name: string) => new Warhead(new WarheadRules(warheadIni.getSection(name)) as any);

const TILE = { rx: 5, ry: 5, z: 0, dx: 5, dy: 10 };

function health(hitPoints: number) {
    let taken = 0;
    return {
        health: 100,
        taken: () => taken,
        getHitPoints: () => hitPoints - taken,
        getMaxHitPoints: () => hitPoints,
        inflictDamage: (amount: number) => { taken += amount; },
        healBy: () => undefined,
    };
}

function baseObject(name: string) {
    return {
        name,
        isSpawned: true,
        isDisposed: false,
        isDestroyed: false,
        isCrashing: false,
        direction: 0,
        zone: ZoneType.Ground,
        owner: { isCombatant: () => true },
        healthTrait: health(1000),
        isTechno: () => false,
        isUnit: () => false,
        isBuilding: () => false,
        isInfantry: () => false,
        isAircraft: () => false,
        isVehicle: () => false,
        isOverlay: () => false,
        isTerrain: () => false,
        isBridge: () => false,
        onAttack: () => undefined,
        applyRocking: () => undefined,
    };
}

/** A tank, either standing on the deck or standing under it. */
function makeTank(name: string, onBridge: boolean) {
    const elevation = onBridge ? DECK_ELEVATION : 0;
    return {
        ...baseObject(name),
        onBridge,
        tileElevation: elevation,
        tile: TILE,
        position: {
            worldPosition: Coords.tile3dToWorld(TILE.rx + 0.5, TILE.ry + 0.5, TILE.z + elevation),
            tileElevation: elevation,
        },
        rules: {
            armor: ArmorType.Heavy,
            warpable: true, immune: false, immuneToRadiation: false,
            immuneToPsionics: false, immuneToPsionicWeapons: false,
            immuneToPoison: false, invisibleInGame: false, fraidycat: false,
            insignificant: false, typeImmune: false, wall: false,
        },
        crateBonuses: { armor: 1 },
        moveTrait: { reservedPathNodes: [], isIdle: () => true },
        warpedOutTrait: { isInvulnerable: () => false },
        invulnerableTrait: { isActive: () => false },
        unitOrderTrait: { hasTasks: () => true, addTask: () => undefined },
        isTechno: () => true,
        isUnit: () => true,
        isVehicle: () => true,
    };
}

/** The high concrete bridge piece itself (overlay id 24). */
function makeBridgePiece() {
    return {
        ...baseObject('BRIDGE'),
        overlayId: 24,
        onBridge: false,
        tileElevation: DECK_ELEVATION,
        tile: TILE,
        position: {
            worldPosition: Coords.tile3dToWorld(TILE.rx + 0.5, TILE.ry + 0.5, TILE.z + DECK_ELEVATION),
            tileElevation: DECK_ELEVATION,
        },
        rules: {
            armor: ArmorType.Concrete,
            warpable: true, immune: false, immuneToRadiation: false,
            immuneToPsionics: false, immuneToPsionicWeapons: false,
            immuneToPoison: false, invisibleInGame: false, fraidycat: false,
            insignificant: false, typeImmune: false, wall: false,
        },
        isOverlay: () => true,
        isBridge: () => true,
    };
}

/**
 * A world stub reaching exactly as far as Warhead.detonate does: one cell,
 * carrying a bridge unless `withBridge` is false.
 */
function makeWorld(objects: any[], withBridge = true) {
    // The deck piece is what makes the cell a bridge cell, so it is part of the
    // cell's contents unless the test is the off-a-bridge control.
    const contents = withBridge && !objects.some(o => o.isOverlay() && o.isBridge())
        ? [...objects, makeBridgePiece()]
        : objects;
    return {
        map: {
            tiles: { getByMapCoords: (x: number, y: number) => (x === TILE.rx && y === TILE.ry ? TILE : undefined) },
            mapBounds: { isWithinBounds: () => true },
            tileOccupation: { getObjectsOnTile: () => contents, getBridgeOnTile: (tile: any) => contents.find((obj: any) => obj.isOverlay?.() && obj.isBridge?.()) },
            getObjectsOnTile: () => contents,
        },
        alliances: { areAllied: () => false },
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        rules: {
            audioVisual: { weaponNullifyAnim: 'IRONFX', weatherConBoltExplosion: 'EXPLOLB' },
            combatDamage: { maxDamage: 10000, splashList: ['H2O_EXP1'], c4Warhead: 'C4Warhead', bridgeStrength: 1500 },
        },
        gameOpts: { destroyableBridges: true },
        mapRadiationTrait: { createRadSite: () => undefined },
        animToInfantryTrait: { scheduleMutation: () => true },
        destroyObject: () => undefined,
        generateRandomInt: (min: number) => min,
    } as any;
}

/** Detonates `warhead` in the bridge cell at `elevation` levels over its ground. */
function detonateAt(warhead: Warhead, world: any, elevation: number, zone = ZoneType.Ground, collisionType = CollisionType.None) {
    warhead.detonate(world, 100, TILE as any,
        elevation,
        Coords.tile3dToWorld(TILE.rx + 0.5, TILE.ry + 0.5, TILE.z + elevation) as any,
        zone, collisionType, {}, undefined, false, undefined);
}

describe('bridge blast split', () => {
    test('a blast on the deck spares what stands under it', () => {
        const onDeck = makeTank('onDeck', true);
        const underneath = makeTank('underneath', false);
        const world = makeWorld([onDeck, underneath]);
        // Above half the deck elevation -> retail takes the AltObject chain.
        detonateAt(makeWarhead('HE'), world, DECK_ELEVATION);
        expect(onDeck.healthTrait.taken()).toBeGreaterThan(0);
        expect(underneath.healthTrait.taken()).toBe(0);
    });

    test('a blast under the deck spares what stands on it', () => {
        const onDeck = makeTank('onDeck', true);
        const underneath = makeTank('underneath', false);
        const world = makeWorld([onDeck, underneath]);
        // Exactly half is still under: the retail test is `>`, not `>=`.
        detonateAt(makeWarhead('HE'), world, DECK_ELEVATION / 2);
        expect(underneath.healthTrait.taken()).toBeGreaterThan(0);
        expect(onDeck.healthTrait.taken()).toBe(0);
    });

    test('a Wall=yes shell costs the deck one damage stage when its roll passes', () => {
        const piece = makeBridgePiece();
        const world = makeWorld([piece]);
        // The stub's roll is always 1, below the 100 damage: one stage is half
        // the piece's hit points (BridgeCollapseRoll.test.ts covers the roll).
        detonateAt(makeWarhead('AP'), world, DECK_ELEVATION);
        expect(piece.healthTrait.taken()).toBe(500);
    });

    test('a warhead without Wall leaves the deck untouched', () => {
        const piece = makeBridgePiece();
        const world = makeWorld([piece]);
        detonateAt(makeWarhead('HE'), world, DECK_ELEVATION);
        expect(piece.healthTrait.taken()).toBe(0);
    });

    test('a flyer over the bridge is on neither chain', () => {
        const flyer = { ...makeTank('flyer', false), zone: ZoneType.Air, isVehicle: () => false, isAircraft: () => true };
        const world = makeWorld([flyer]);
        // An AA burst detonates in the air zone, above half the deck, so the
        // split picks the on-deck chain - which a flyer is not in either.
        // Filtering it out would make every AA burst over a bridge harmless.
        detonateAt(makeWarhead('HE'), world, DECK_ELEVATION, ZoneType.Air);
        expect(flyer.healthTrait.taken()).toBeGreaterThan(0);
    });

    test('off a bridge the split is a no-op', () => {
        const ground = makeTank('ground', false);
        const airborne = makeTank('airborne', true);
        const world = makeWorld([ground, airborne], false);
        detonateAt(makeWarhead('HE'), world, 0);
        expect(ground.healthTrait.taken()).toBeGreaterThan(0);
        // No bridge on the cell, so nothing is classified away - the `onBridge`
        // flag alone must not filter anyone.
        expect(airborne.healthTrait.taken()).toBeGreaterThan(0);
    });
});
