import { describe, expect, test } from 'bun:test';
// Warhead -> GameObject sits in an import cycle with the trait registry;
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { Warhead } from '@/game/Warhead';
import { FootLocomotor } from '@/game/gameobject/locomotor/FootLocomotor';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { ArmorType } from '@/game/type/ArmorType';
import { Vector2 } from '@/game/math/Vector2';
import { Vector3 } from '@/game/math/Vector3';

// Task 5.5cm yr-crawl-speed-and-prone-damage-rounding (SPEC-CRUSH-42f..42h).
// Crawl speed: the InfantryClass speed-factor method at vtable entry
// .rdata:007EB590 (gamemd.exe.asm:514078-514113). ProneDamage:
// InfantryClass::ReceiveDamage 0x517FA0 (gamemd.exe.asm:498300-498315),
// RoundToInt (truncates) with a minimum of 1, before Verses.

function stepOnce(baseSpeed: number, crawls: boolean, prone = true): number {
    const start = new Vector2(1000, 1000);
    const obj: any = {
        moveTrait: { baseSpeed, velocity: new Vector3() },
        position: { getMapPosition: () => start.clone() },
        direction: 0,
        stance: prone ? StanceType.Prone : StanceType.None,
        art: { crawls },
        isPanicked: false,
        rules: { fraidycat: false },
    };
    const loco = new FootLocomotor();
    const target = new Vector2(start.x + 1000, start.y);
    loco.onNewWaypoint(obj, target);
    return loco.tick(obj, target, start.clone()).distance.length();
}

function warhead(proneDamage: string, verses0: string) {
    const ini = `
[TestWH]
Verses=${verses0},100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
InfDeath=1
ProneDamage=${proneDamage}
`;
    return new Warhead(new WarheadRules(new IniFile(ini).getSection('TestWH')) as any);
}

function infantry(prone: boolean): any {
    return {
        isInfantry: () => true,
        isTechno: () => true,
        isAircraft: () => false,
        isOverlay: () => false,
        isBuilding: () => false,
        isTerrain: () => false,
        isUnit: () => false,
        invulnerableTrait: { isActive: () => false },
        veteranTrait: { getVeteranArmorMultiplier: () => 1 },
        crateBonuses: { armor: 1 },
        rules: { armor: ArmorType.None },
        stance: prone ? StanceType.Prone : StanceType.None,
        onBridge: false,
        tileElevation: 0,
    };
}

describe('crawl speed as retail (SPEC-CRUSH-42f)', () => {
    test('AC-1: a Crawls=yes infantryman crawls at s - trunc(s/3)', () => {
        expect(stepOnce(4, true)).toBe(3);
        expect(stepOnce(6, true)).toBe(4);
        expect(stepOnce(12, true)).toBe(8);
        expect(stepOnce(4, true, false)).toBe(4);
    });

    test('AC-2: a Crawls=no infantryman moves at s + trunc(s/2) while prone', () => {
        expect(stepOnce(4, false)).toBe(6);
        expect(stepOnce(5, false)).toBe(7);
    });
});

describe('ProneDamage rounding as retail (SPEC-CRUSH-42g, 42h)', () => {
    test('AC-3: the prone factor is truncated to an integer before Verses', () => {
        // Retail: trunc(3 * 0.5) = 1, then Verses 200% = 2. The float path gave 3.
        expect(warhead('50%', '200%').computeDamage(3, infantry(true), {} as any)).toBe(2);
        expect(warhead('50%', '200%').computeDamage(3, infantry(false), {} as any)).toBe(6);
    });

    test('AC-3: the prone product is taken under chop rounding (10 x 70% = 6, 10 x 30% = 2)', () => {
        // Retail fmul [wh+0xF8] runs with the x87 control word set to chop (WinMain
        // __controlfp(0x300, 0x300)); a round-to-nearest product gives 7 and 3.
        expect(warhead('70%', '100%').computeDamage(10, infantry(true), {} as any)).toBe(6);
        expect(warhead('30%', '100%').computeDamage(10, infantry(true), {} as any)).toBe(2);
    });

    test('AC-4: a positive hit on a prone infantryman keeps at least 1 before Verses', () => {
        expect(warhead('10%', '100%').computeDamage(1, infantry(true), {} as any)).toBe(1);
        expect(warhead('10%', '300%').computeDamage(2, infantry(true), {} as any)).toBe(3);
    });

    test('AC-5: a zero or negative amount skips the prone factor', () => {
        expect(warhead('50%', '100%').computeDamage(-10, infantry(true), {} as any)).toBe(-10);
        expect(warhead('50%', '100%').computeDamage(0, infantry(true), {} as any)).toBe(0);
    });
});
