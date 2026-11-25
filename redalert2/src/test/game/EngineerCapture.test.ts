// CaptureBuildingTask drags in the task graph, which cycles back through the
// unit traits; importing HarvesterTrait first settles it.
import '@/game/gameobject/trait/HarvesterTrait';
import { afterEach, describe, expect, mock, spyOn, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { PointerType } from '@/engine/type/PointerType';
import { CaptureOrder } from '@/game/order/CaptureOrder';
import { CaptureBuildingTask } from '@/game/gameobject/task/CaptureBuildingTask';
import { engineersToCapture, retailEngineerHit } from '@/game/rules/engineerCapture';
import { Warhead } from '@/game/Warhead';

// Task engineer-capture-retail. Retail InfantryClass::What_Action 0x51E3B0
// (cursor: EngineerCaptureLevel, Rules+0x17F8, default 1.0) and
// InfantryClass::Mission_Enter 0x519630 (effect: ConditionRed, Rules+0x1708).

const CONDITION_RED = 0.25;
const STRENGTH = 1000;

const GENERAL_REQUIRED = [
    'ParadropPlane=PDPLANE',
    'PrerequisitePower=GAPOWR',
    'PrerequisiteFactory=GAWEAP',
    'PrerequisiteBarracks=GAPILE',
    'PrerequisiteRadar=GAAIRC',
    'PrerequisiteTech=GATECH',
    'PrerequisiteProc=GAREFN',
].join('\n');
const general = (extra: string) => {
    const rules = new GeneralRules();
    rules.readIni(new IniFile(`[General]\n${GENERAL_REQUIRED}\n${extra}\n`).getSection('General') as any);
    return rules;
};

function setup(opts: { multiEngineer: boolean; hp?: number; captureLevel?: number; neutral?: boolean }) {
    const damageEvents: any[] = [];
    const building: any = {
        rules: { capturable: true, needsEngineer: true, fraidycat: false },
        owner: { isNeutral: opts.neutral ?? false },
        traits: { filter: () => [] },
        onAttack: () => undefined,
        isTechno: () => true,
        isInfantry: () => false,
        isUnit: () => false,
        isVehicle: () => false,
        isDestroyed: false,
        // A tile and position so the old splash path (Warhead.detonate) would
        // have reached the neighbour on the same tile.
        tile: { rx: 10, ry: 10, z: 0 },
        position: { worldPosition: { x: 0, y: 0, z: 0 } },
    };
    building.healthTrait = new HealthTrait(STRENGTH, building, 0.5, CONDITION_RED);
    if (opts.hp !== undefined) {
        building.healthTrait.setHitPoints(opts.hp);
    }
    // A neighbour that would be hit by any splash-based damage path.
    const neighbour: any = { healthTrait: new HealthTrait(STRENGTH, {} as any, 0.5, CONDITION_RED) };
    const engineerOwner = { buildingsCaptured: 0 };
    // Not a techno here, so the entry damage adds no house anger (Warhead.addHitAnger);
    // anger has its own tests in HouseAngerNodes.test.ts.
    const engineer: any = { owner: engineerOwner, isTechno: () => false };
    const changedOwners: any[] = [];
    const game: any = {
        gameOpts: { multiEngineer: opts.multiEngineer },
        rules: {
            general: general(opts.captureLevel === undefined ? '' : `EngineerCaptureLevel=${opts.captureLevel}`),
            audioVisual: { conditionRed: CONDITION_RED },
            combatDamage: { c4Warhead: 'C4Warhead' },
            getWarhead: () => ({ name: 'C4Warhead', temporal: false, infDeath: 0 }),
        },
        traits: { filter: () => [] },
        events: { dispatch: (e: any) => damageEvents.push(e) },
        unspawnObject: () => undefined,
        changeObjectOwner: (obj: any, owner: any) => changedOwners.push({ obj, owner }),
        destroyObject: () => undefined,
        map: { getGroundObjectsOnTile: () => [neighbour] },
        createTarget: (obj: any, tile: any) => ({ obj, tile }),
    };
    const task = new CaptureBuildingTask(game, building);
    const order: any = new CaptureOrder(game);
    order.target = { obj: building };
    return { building, neighbour, engineer, engineerOwner, game, task, order, changedOwners };
}

describe('engineer capture, retail thresholds', () => {
    afterEach(() => mock.restore());

    test('AC-1: EngineerCaptureLevel defaults to 1.0 and reads an ini value', () => {
        expect(general('').engineerCaptureLevel).toBe(1);
        expect(general('EngineerCaptureLevel=0.5').engineerCaptureLevel).toBe(0.5);
    });

    test('AC-10 (yr-readdouble-float32-keys): EngineerCaptureLevel=0.33 holds the float32 0.33', () => {
        // RulesClass reads it by INIClass::ReadDouble and stores it by fstp dword at Rules+0x17F8
        // (asm 1076379-1076388): float32(0.33) = 0.33000001311..., not the old 1/65536 fixed
        // point (21626 / 65536 = 0.32998657...) nor the double 0.33.
        expect(general('EngineerCaptureLevel=0.33').engineerCaptureLevel).toBe(Math.fround(0.33));
    });

    test('AC-3: default level gives Occupy on a full-health enemy building', () => {
        const { order } = setup({ multiEngineer: true });
        expect(order.getPointerType(false)).toBe(PointerType.Occupy);
    });

    test('AC-4: level 0.5 and 80% health give the damage pointer, any owner, MultiEngineer off', () => {
        const { order } = setup({ multiEngineer: false, hp: 800, captureLevel: 0.5, neutral: true });
        expect(order.getPointerType(false)).toBe(PointerType.EngineerDamage);
    });

    test('AC-4: level 0.5 and 80% health give the damage pointer on an enemy owner, MultiEngineer on', () => {
        const { order } = setup({ multiEngineer: true, hp: 800, captureLevel: 0.5, neutral: false });
        expect(order.getPointerType(false)).toBe(PointerType.EngineerDamage);
    });

    test('AC-4: level 0.5 and 50% health give Occupy', () => {
        const { order } = setup({ multiEngineer: false, hp: 500, captureLevel: 0.5 });
        expect(order.getPointerType(false)).toBe(PointerType.Occupy);
    });

    test('AC-5, AC-6: MultiEngineer entry takes 1000 to 563 and keeps the owner', () => {
        const s = setup({ multiEngineer: true });
        s.task.onEnter(s.engineer);
        expect(s.building.healthTrait.getHitPoints()).toBe(563);
        expect(s.changedOwners).toHaveLength(0);
        expect(s.engineerOwner.buildingsCaptured).toBe(0);
    });

    test('AC-5: the second entry takes 563 to 126', () => {
        const s = setup({ multiEngineer: true, hp: 563 });
        s.task.onEnter(s.engineer);
        expect(s.building.healthTrait.getHitPoints()).toBe(126);
        expect(s.changedOwners).toHaveLength(0);
    });

    test('AC-7: at 126/1000 (below ConditionRed) the entry transfers the building', () => {
        const s = setup({ multiEngineer: true, hp: 126 });
        s.task.onEnter(s.engineer);
        expect(s.building.healthTrait.getHitPoints()).toBe(126);
        expect(s.changedOwners).toEqual([{ obj: s.building, owner: s.engineerOwner }]);
        expect(s.engineerOwner.buildingsCaptured).toBe(1);
    });

    test('AC-7: a NeedsEngineer building is not exempt from the damage branch', () => {
        const s = setup({ multiEngineer: true, neutral: true });
        s.task.onEnter(s.engineer);
        expect(s.building.healthTrait.getHitPoints()).toBe(563);
        expect(s.changedOwners).toHaveLength(0);
    });

    test('AC-5: the threshold is ConditionRed, not a wider ratio: 300/1000 is still damaged', () => {
        const s = setup({ multiEngineer: true, hp: 300 });
        s.task.onEnter(s.engineer);
        expect(s.building.healthTrait.getHitPoints()).toBe(125);
        expect(s.changedOwners).toHaveLength(0);
    });

    test('AC-8: MultiEngineer off captures a full-health building', () => {
        const s = setup({ multiEngineer: false });
        s.task.onEnter(s.engineer);
        expect(s.building.healthTrait.getHitPoints()).toBe(1000);
        expect(s.changedOwners).toHaveLength(1);
    });

    test('AC-9: the damage hits the target building only, with no splash', () => {
        const detonate = spyOn(Warhead.prototype, 'detonate');
        const inflict = spyOn(Warhead.prototype, 'inflictDamage');
        const s = setup({ multiEngineer: true });
        s.task.onEnter(s.engineer);
        expect(detonate).not.toHaveBeenCalled();
        expect(inflict).toHaveBeenCalledTimes(1);
        expect(inflict.mock.calls[0][0]).toBe(437);
        expect(inflict.mock.calls[0][1]).toBe(s.building);
        expect(s.neighbour.healthTrait.getHitPoints()).toBe(1000);
    });

    test('retailEngineerHit truncates toward zero at both steps', () => {
        expect(retailEngineerHit(1000, 1000, 0.25)).toBe(437);
        expect(retailEngineerHit(563, 1000, 0.25)).toBe(437);
        // trunc(1000 * 0.3 * 0.5) = 150; min(850, 425) = 425
        expect(retailEngineerHit(1000, 1000, 0.3)).toBe(425);
        // the inner term bounds the damage when health is low: 400 - 125 = 275 < 437.5
        expect(retailEngineerHit(400, 1000, 0.25)).toBe(275);
    });

    test('AC-10: the lobby shows 3 engineers at ConditionRed 0.25', () => {
        expect(engineersToCapture(0.25)).toBe(3);
        expect(engineersToCapture(0.25, 750)).toBe(3);
    });

    test('a modded ConditionRed with a non-positive hit does not hang the count', () => {
        // ConditionRed -1: 1000 -> 250 -> -500, then the hit is min(0, 750) = 0.
        expect(engineersToCapture(-1)).toBe(3);
    });
});
