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

// Task yr-bridge-collapse-roll, AC-1..AC-13 (spec SPEC-BRDG-22, -23, -34..-40).
//
// Retail MapClass::DamageArea 0x489280 (kflow/sources/gamemd-decompile/
// RA2YR_ReSource/decompile-results/gamemd.exe.c:110393-110483) damages a
// bridge only through one roll per blast, after the object loop and only for
// the blast cell: DestroyableBridges on, warhead Wall=yes (+0x144), the cell a
// bridge cell, a raised deck only when the blast Z lies in
// (deck - 2 levels, deck + 1 level], and then
// `Random::Range(1, [CombatDamage] BridgeStrength) < damage` on the raw
// DamageArea damage. A success advances the bridge one damage stage
// (0x587180); every bridge kind has two stages before it is gone (high deck
// frames 0-5 -> 6 -> destroyed, 0x576BA0 c:312082-312161; low span overlays
// 74-79 -> 80 -> 100, 0x57BCF0 c:315986-316031).

const BRIDGE_STRENGTH = 1500;      // stock rulesmd.ini [CombatDamage]
const DECK_ELEVATION = 4;          // a high-bridge overlay's tileElevation (Game.ts:252)
const HIGH_BRIDGE_ID = 24;         // high concrete bridge
const LOW_BRIDGE_ID = 74;          // low bridge span, not a head (heads are +18..+25)

const VERSES_FULL = 'Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%';
const VERSES_TENTH = 'Verses=10%,10%,10%,10%,10%,10%,10%,10%,10%,10%,10%';
// [AP] is the Rhino's warhead (Wall=yes). PercentAtMax=1 keeps a spread flat,
// so a piece outside the blast cell would take the full number if the spread
// still reached bridges.
const WARHEAD_INI = `[AP]
CellSpread=1.5
PercentAtMax=1
Wall=yes
${VERSES_FULL}
[APWEAK]
CellSpread=1.5
PercentAtMax=1
Wall=yes
${VERSES_TENTH}
[HE]
CellSpread=1.5
PercentAtMax=1
${VERSES_FULL}
[WOODY]
CellSpread=1.5
PercentAtMax=1
Wood=yes
${VERSES_FULL}
[ABSOLUTE]
CellSpread=1.5
PercentAtMax=1
Wall=yes
WallAbsoluteDestroyer=yes
${VERSES_FULL}
`;

const warheadIni = new IniFile(WARHEAD_INI);
const makeWarhead = (name: string) => new Warhead(new WarheadRules(warheadIni.getSection(name)) as any);

interface TestTile { rx: number; ry: number; z: number; dx: number; dy: number }

/** A 5x5 patch of flat cells around (5, 5). */
const TILES: TestTile[] = [];
for (let rx = 3; rx <= 7; rx++) {
    for (let ry = 3; ry <= 7; ry++) {
        TILES.push({ rx, ry, z: 0, dx: rx, dy: ry });
    }
}
const tileAt = (rx: number, ry: number) => TILES.find((tile) => tile.rx === rx && tile.ry === ry)!;
const CENTER = tileAt(5, 5);
const NEIGHBOUR = tileAt(6, 5);

function health(maxHitPoints: number) {
    let hitPoints = maxHitPoints;
    return {
        get health() { return (hitPoints / maxHitPoints) * 100; },
        lost: () => maxHitPoints - hitPoints,
        getHitPoints: () => hitPoints,
        getMaxHitPoints: () => maxHitPoints,
        inflictDamage: (amount: number) => { hitPoints = Math.max(0, hitPoints - amount); },
        healBy: () => undefined,
    };
}

/** A bridge overlay piece; `overlayId` decides high or low, `tile` where it lies. */
function makePiece(overlayId: number, tile: TestTile, elevation: number) {
    return {
        name: overlayId === HIGH_BRIDGE_ID ? 'BRIDGE1' : 'LOBRDG01',
        overlayId,
        isSpawned: true,
        isDisposed: false,
        isDestroyed: false,
        isCrashing: false,
        direction: 0,
        zone: ZoneType.Ground,
        owner: { isCombatant: () => false },
        healthTrait: health(BRIDGE_STRENGTH),
        onBridge: false,
        tileElevation: elevation,
        tile,
        position: {
            worldPosition: Coords.tile3dToWorld(tile.rx + 0.5, tile.ry + 0.5, tile.z + elevation),
            tileElevation: elevation,
        },
        rules: {
            armor: ArmorType.Concrete,
            warpable: true, immune: false, immuneToRadiation: false,
            immuneToPsionics: false, immuneToPsionicWeapons: false,
            immuneToPoison: false, invisibleInGame: false, fraidycat: false,
            insignificant: false, typeImmune: false, wall: false,
        },
        isTechno: () => false,
        isUnit: () => false,
        isBuilding: () => false,
        isInfantry: () => false,
        isAircraft: () => false,
        isVehicle: () => false,
        isOverlay: () => true,
        isTerrain: () => false,
        isBridge: () => true,
        onAttack: () => undefined,
        applyRocking: () => undefined,
    };
}
const highPiece = (tile = CENTER) => makePiece(HIGH_BRIDGE_ID, tile, DECK_ELEVATION);
const lowPiece = (tile = CENTER) => makePiece(LOW_BRIDGE_ID, tile, 0);

/**
 * A world stub reaching exactly as far as Warhead.detonate does. `rolls` is
 * the scripted PRNG: each draw takes the next value, and every draw's range is
 * recorded in `draws`.
 */
function makeWorld(pieces: ReturnType<typeof makePiece>[], rolls: number[], destroyableBridges = true) {
    const draws: [number, number][] = [];
    const destroyed: unknown[] = [];
    const onTile = (tile: any) => pieces.filter((piece) => piece.tile.rx === tile.rx && piece.tile.ry === tile.ry && !piece.isDestroyed);
    const world = {
        map: {
            tiles: { getByMapCoords: (x: number, y: number) => TILES.find((tile) => tile.rx === x && tile.ry === y) },
            mapBounds: { isWithinBounds: () => true },
            tileOccupation: {
                getObjectsOnTile: onTile,
                getBridgeOnTile: (tile: any) => onTile(tile).find((piece) => piece.tileElevation > 0),
            },
            getObjectsOnTile: onTile,
        },
        alliances: { areAllied: () => false },
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        rules: {
            audioVisual: { weaponNullifyAnim: 'IRONFX', weatherConBoltExplosion: 'EXPLOLB' },
            combatDamage: { maxDamage: 10000, splashList: ['H2O_EXP1'], c4Warhead: 'C4Warhead', bridgeStrength: BRIDGE_STRENGTH },
        },
        gameOpts: { destroyableBridges },
        mapRadiationTrait: { createRadSite: () => undefined },
        animToInfantryTrait: { scheduleMutation: () => true },
        destroyObject: (obj: any) => { obj.isDestroyed = true; destroyed.push(obj); },
        unspawnObject: () => undefined,
        generateRandomInt: (min: number, max: number) => {
            draws.push([min, max]);
            if (!rolls.length) throw new Error('unscripted random draw');
            return rolls.shift()!;
        },
    } as any;
    return { world, draws, destroyed };
}

/** Detonates `warhead` for `damage` in the centre cell, `elevation` levels over its ground. */
function detonateAt(warhead: Warhead, world: any, elevation: number, damage = 90) {
    warhead.detonate(world, damage, CENTER as any,
        elevation,
        Coords.tile3dToWorld(CENTER.rx + 0.5, CENTER.ry + 0.5, CENTER.z + elevation) as any,
        ZoneType.Ground, CollisionType.None, {}, undefined, false, undefined);
}

const HALF_STRENGTH = Math.ceil(BRIDGE_STRENGTH / 2);

describe('bridge collapse roll', () => {
    test('AC-1: a Wall blast that rolls below its damage costs the piece half its strength', () => {
        const piece = highPiece();
        const { world } = makeWorld([piece], [89]);
        detonateAt(makeWarhead('AP'), world, DECK_ELEVATION, 90);
        expect(piece.healthTrait.lost()).toBe(HALF_STRENGTH);
    });

    test('AC-2: a roll that is not below the damage costs nothing', () => {
        const piece = highPiece();
        const { world, draws } = makeWorld([piece], [90]);
        detonateAt(makeWarhead('AP'), world, DECK_ELEVATION, 90);
        expect(draws.length).toBe(1);
        expect(piece.healthTrait.lost()).toBe(0);
    });

    test('AC-3: the roll is drawn over [1, BridgeStrength]', () => {
        const piece = highPiece();
        const { world, draws } = makeWorld([piece], [1500]);
        detonateAt(makeWarhead('AP'), world, DECK_ELEVATION, 90);
        expect(draws).toEqual([[1, BRIDGE_STRENGTH]]);
    });

    test('AC-4: the roll compares the raw damage, not the Verses-scaled one', () => {
        // Verses 10% would make the damage 9; the roll of 50 is below the raw 90.
        const piece = highPiece();
        const { world } = makeWorld([piece], [50]);
        detonateAt(makeWarhead('APWEAK'), world, DECK_ELEVATION, 90);
        expect(piece.healthTrait.lost()).toBe(HALF_STRENGTH);
    });

    test('AC-5: a warhead without Wall draws no number', () => {
        const wallless = makeWorld([highPiece()], [1]);
        detonateAt(makeWarhead('HE'), wallless.world, DECK_ELEVATION, 90);
        expect(wallless.draws.length).toBe(0);
        // Control: the same blast with Wall=yes does draw.
        const wall = makeWorld([highPiece()], [1]);
        detonateAt(makeWarhead('AP'), wall.world, DECK_ELEVATION, 90);
        expect(wall.draws.length).toBe(1);
    });

    test('AC-6: with destroyable bridges off no number is drawn', () => {
        const off = makeWorld([highPiece()], [1], false);
        detonateAt(makeWarhead('AP'), off.world, DECK_ELEVATION, 90);
        expect(off.draws.length).toBe(0);
        const on = makeWorld([highPiece()], [1], true);
        detonateAt(makeWarhead('AP'), on.world, DECK_ELEVATION, 90);
        expect(on.draws.length).toBe(1);
    });

    test('AC-7: a spread that covers a piece outside the blast cell costs it nothing', () => {
        const centre = highPiece(CENTER);
        const beside = highPiece(NEIGHBOUR);
        const { world } = makeWorld([centre, beside], [1]);
        detonateAt(makeWarhead('AP'), world, DECK_ELEVATION, 90);
        expect(beside.healthTrait.lost()).toBe(0);
        expect(centre.healthTrait.lost()).toBe(HALF_STRENGTH);
    });

    test('AC-8: one detonation draws at most one bridge roll', () => {
        const pieces = [highPiece(CENTER), highPiece(NEIGHBOUR), highPiece(tileAt(4, 5))];
        const { world, draws } = makeWorld(pieces, [1, 1, 1]);
        detonateAt(makeWarhead('AP'), world, DECK_ELEVATION, 90);
        expect(draws.length).toBe(1);
    });

    test('AC-9: a blast more than one level above the deck gets no roll', () => {
        const above = highPiece();
        const high = makeWorld([above], [1]);
        detonateAt(makeWarhead('AP'), high.world, DECK_ELEVATION + 1.01, 90);
        expect(high.draws.length).toBe(0);
        expect(above.healthTrait.lost()).toBe(0);
        // Control: exactly one level above is still inside (deck + 1 level].
        const edge = highPiece();
        const atEdge = makeWorld([edge], [1]);
        detonateAt(makeWarhead('AP'), atEdge.world, DECK_ELEVATION + 1, 90);
        expect(edge.healthTrait.lost()).toBe(HALF_STRENGTH);
    });

    test('AC-10: a blast at or below half the deck elevation gets no roll', () => {
        const low = makeWorld([highPiece()], [1]);
        detonateAt(makeWarhead('AP'), low.world, DECK_ELEVATION / 2, 90);
        expect(low.draws.length).toBe(0);
        // Control: just above the lower bound is inside (deck - 2 levels, ...].
        const edge = highPiece();
        const justAbove = makeWorld([edge], [1]);
        detonateAt(makeWarhead('AP'), justAbove.world, DECK_ELEVATION / 2 + 0.01, 90);
        expect(edge.healthTrait.lost()).toBe(HALF_STRENGTH);
    });

    test('AC-11: a low-bridge span takes the roll at any blast elevation', () => {
        for (const elevation of [0, 3, 9]) {
            const piece = lowPiece();
            const { world, draws } = makeWorld([piece], [1]);
            detonateAt(makeWarhead('AP'), world, elevation, 90);
            expect(draws.length).toBe(1);
            expect(piece.healthTrait.lost()).toBe(HALF_STRENGTH);
        }
    });

    test('AC-12: two successful rolls destroy the piece', () => {
        const piece = highPiece();
        const { world, destroyed } = makeWorld([piece], [1, 1]);
        detonateAt(makeWarhead('AP'), world, DECK_ELEVATION, 90);
        expect(destroyed.length).toBe(0);
        detonateAt(makeWarhead('AP'), world, DECK_ELEVATION, 90);
        expect(piece.healthTrait.getHitPoints()).toBe(0);
        expect(destroyed).toEqual([piece]);
    });

    test('AC-13: computeDamage returns 0 for a bridge overlay under every warhead', () => {
        for (const name of ['AP', 'APWEAK', 'HE', 'WOODY', 'ABSOLUTE']) {
            for (const piece of [highPiece(), lowPiece()]) {
                const { world } = makeWorld([piece], []);
                expect(makeWarhead(name).computeDamage(90, piece as any, world)).toBe(0);
            }
        }
    });
});

describe('[CombatDamage] BridgeStrength', () => {
    // Retail RulesClass::Constructor 0x665650 stores 1000 at Rules+0x1740
    // (`mov dword ptr [esi+1740h], 3E8h`, gamemd.exe.asm:1062893), and
    // Rules__ReadCombatINI keeps it as the read default (asm:1070140-1070148).
    const read = (text: string) => new CombatDamageRules().readIni(new IniFile(text).getSection('CombatDamage'));
    test('a [CombatDamage] with no BridgeStrength key keeps the constructor value 1000', () => {
        expect(read('[CombatDamage]\nC4Delay=0.03\n').bridgeStrength).toBe(1000);
    });
    test('the stock BridgeStrength=1500 is read', () => {
        expect(read('[CombatDamage]\nBridgeStrength=1500\n').bridgeStrength).toBe(1500);
    });
});
