import { describe, expect, test } from 'bun:test';
// Game sits in the task-module import cycle; HarvesterTrait first gives the app's load order.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { TerrainType } from '@/engine/type/TerrainType';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { MapShroud, ShroudType } from '@/game/map/MapShroud';
import { PsychicRevealEffect } from '@/game/superweapon/PsychicRevealEffect';

// Task yr-psychic-reveal-radius. SuperClass::Launch case 11 (0x6CD70C) hands
// Rules->PsychicRevealRadius to MapClass::RevealArea2 (0x5678E0), which returns
// on a radius of 0 and clamps anything above 10 - so the shipped [CombatDamage]
// PsychicRevealRadius=15 clears 10, and there is no reshroud timer in the arm.

// Verbatim from kflow/sources/gamemd-decompile/cache/rulesmd.ini:800 and
// :871-876 (the [CombatDamage] header and the block PsychicRevealRadius sits in).
const RULES_INI = `[CombatDamage]
DeathWeapon=DefaultDeathWeapon ;gs Can't use the unit's weapon anymore now that spread is fixed.  Damage will be based on hitpoints
IronCurtainDuration=750 ;gs In frames 900 is a minute for 15fps
FirestormWarhead=FirestormWH ;	the warhead that the firestorm defense uses when active
IonCannonWarhead=IonCannonWH ;	the warhead that the ion cannon uses
VeinholeWarhead=VeinholeWH
PsychicRevealRadius=15 ;GEF radius in cells that the PsychicReveal Super should clear
`;

const MAP_SIZE = 60;
const CENTER = 30;

/** [CombatDamage] with PsychicRevealRadius overridden, everything else absent. */
function radiusIni(radius: number) {
    return '[CombatDamage]\nPsychicRevealRadius=' + radius + '\n';
}

function combatDamage(iniText: string = RULES_INI) {
    return new CombatDamageRules().readIni(new IniFile(iniText).getSection('CombatDamage'));
}

/** A flat square map, so shroud coords equal tile coords (maxTileHeight 0 -> padding 0). */
function flatMap() {
    const tiles: any[] = [];
    for (let rx = 0; rx < MAP_SIZE; rx++) {
        for (let ry = 0; ry < MAP_SIZE; ry++) {
            tiles.push({ rx, ry, z: 0, terrainType: TerrainType.Clear });
        }
    }
    return {
        getMapSize: () => ({ width: MAP_SIZE, height: MAP_SIZE }),
        getMaxTileHeight: () => 0,
        getAll: () => tiles,
        getByMapCoords: (rx: number, ry: number) => tiles[rx * MAP_SIZE + ry],
    };
}

/** Fires the real effect through the real MapShroud and returns the shroud. */
function fireReveal(iniText: string = RULES_INI) {
    const owner: any = { name: 'Yuri' };
    const shroud = new MapShroud().fromTiles(flatMap() as any);
    const game: any = {
        rules: { combatDamage: combatDamage(iniText) },
        mapShroudTrait: { getPlayerShroud: (player: any) => (player === owner ? shroud : undefined) },
    };
    const tile = { rx: CENTER, ry: CENTER, z: 0 };
    new PsychicRevealEffect({}, owner, tile).onStart(game);
    shroud.update();
    return shroud;
}

function isRevealed(shroud: MapShroud, dx: number, dy: number) {
    return shroud.getShroudTypeByTileCoords(CENTER + dx, CENTER + dy, 0) === ShroudType.Explored;
}

describe('AC-1: PsychicRevealRadius comes from [CombatDamage]', () => {
    test('the shipped rulesmd value parses as 15', () => {
        expect(combatDamage().psychicRevealRadius).toBe(15);
    });
    test('a section without the key keeps the engine default', () => {
        expect(combatDamage('[CombatDamage]\nDeathWeapon=DefaultDeathWeapon\n').psychicRevealRadius).toBe(10);
    });
});

describe('AC-2: the revealed radius is min(PsychicRevealRadius, 10)', () => {
    test('15 reveals 10 cells out and no further', () => {
        const shroud = fireReveal();
        expect(isRevealed(shroud, 10, 0)).toBe(true);
        expect(isRevealed(shroud, 11, 0)).toBe(false);
    });
    test('a value under the cap is used as written', () => {
        const shroud = fireReveal(radiusIni(6));
        expect(isRevealed(shroud, 6, 0)).toBe(true);
        expect(isRevealed(shroud, 7, 0)).toBe(false);
    });
    // RevealArea2 returns before it touches a cell when the radius is 0.
    test('a radius of 0 reveals nothing', () => {
        const shroud = fireReveal(radiusIni(0));
        expect(isRevealed(shroud, 0, 0)).toBe(false);
        expect(isRevealed(shroud, 1, 0)).toBe(false);
    });
});

describe('AC-3: the revealed area is a disc, not a square', () => {
    // At radius 10 the corner of a square would be 14.1 cells out. (7,7) is
    // 9.9 away and inside; (8,8) is 11.3 away and outside.
    test('the diagonal is measured by Euclidean distance', () => {
        const shroud = fireReveal();
        expect(isRevealed(shroud, 7, 7)).toBe(true);
        expect(isRevealed(shroud, 8, 8)).toBe(false);
    });
});

describe('AC-4: the reveal is permanent', () => {
    test('no reshroud after 1000 ticks', () => {
        const shroud = fireReveal();
        for (let tick = 0; tick < 1000; tick++) {
            shroud.update();
        }
        expect(isRevealed(shroud, 0, 0)).toBe(true);
        expect(isRevealed(shroud, 10, 0)).toBe(true);
        expect(isRevealed(shroud, 7, 7)).toBe(true);
    });
});
