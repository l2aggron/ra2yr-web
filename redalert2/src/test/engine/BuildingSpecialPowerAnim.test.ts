import { describe, expect, test } from 'bun:test';
// Settles the MoveTask <-> harvester-task import cycle before Building's graph
// pulls it in; without this the module never finishes evaluating.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';

const { AnimationType } = await import('@/engine/renderable/entity/building/AnimationType');
const { BuildingAnimArtProps } = await import('@/engine/renderable/entity/building/BuildingAnimArtProps');
const { Building } = await import('@/engine/renderable/entity/Building');

// Task yr-disc-drain-power-anim.
//
// Retail: a Floating Disc draining a power plant sets HouseClass::IsBeingDrained
// (HouseClass::UpdatePower @0x508C30, from TechnoClass::IsBeingDrained @0x70FEC0),
// which makes BuildingClass::IsPoweredActive @0x4555D0 return false for every
// PoweredSpecial=yes building of that house. BuildingClass::UpdatePowerAnims
// @0x4549B0 then ClearAnims() every slot whose art declares
// <Prop>PoweredSpecial and plays the LowPower family (slot 0x13) in its place.
//
// Stock data: rulesmd PoweredSpecial=yes on GAPOWR/NAPOWR/YAPOWR/NANRCT only;
// artmd ActiveAnimPoweredSpecial=true on GAPOWR/NAPOWR/NANRCT ActiveAnim only;
// LowPower= on NANRCT only. All four plants also carry ActiveAnimPowered=false,
// which is what keeps the ORDINARY brownout from stopping them.

const animObjectManager = {
    hasObject: () => true,
    getObject: (name: string) => ({
        art: new IniFile(`[${name}]\nLoopCount=-1\n`).getSection(name),
        translucent: false,
        translucency: 0,
    }),
};

const artPropsFor = (iniText: string, section: string) => {
    const props = new BuildingAnimArtProps();
    props.read(new IniFile(iniText).getSection(section) as any, animObjectManager as any);
    return props;
};

/** A Building carrying only what setActiveAnimationVisible / updateSpecialPowerAnims touch. */
function makeBuilding(options: {
    poweredSpecial: boolean;
    slots: { hideOnSpecialPowerLoss: boolean; showWhenUnpowered?: boolean; pauseWhenUnpowered?: boolean }[];
    lowPowerSlots?: number;
    powered?: boolean;
    specialPowerOnline?: boolean;
    powerTrait?: any;
}) {
    const emptyArt = { getString: () => '', getBool: () => false, getNumber: () => 0 };
    const animObjects = new Map<number, any[]>();
    const animations = new Map<any, any>();
    const makeSlots = (count: number) =>
        Array.from({ length: count }, () => {
            const object3d = { visible: true };
            const renderable = { get3DObject: () => object3d };
            animations.set(renderable, {
                props: { getArt: () => emptyArt },
                paused: false,
                pause() { this.paused = true; },
                unpause() { this.paused = false; },
            });
            return renderable;
        });
    const activeSlots = makeSlots(options.slots.length);
    animObjects.set(AnimationType.ACTIVE, activeSlots);
    animObjects.set(AnimationType.LOW_POWER, makeSlots(options.lowPowerSlots ?? 0));
    const byType = new Map<number, any[]>([
        [AnimationType.ACTIVE, options.slots.map((slot) => ({
            showWhenUnpowered: slot.showWhenUnpowered ?? true,
            pauseWhenUnpowered: slot.pauseWhenUnpowered ?? false,
            hideOnSpecialPowerLoss: slot.hideOnSpecialPowerLoss,
        }))],
    ]);
    const building: any = Object.create(Building.prototype);
    Object.assign(building, {
        gameObject: {
            healthTrait: { health: 100 },
            owner: { powerTrait: options.powerTrait },
        },
        objectRules: { refinery: false, storage: 0, poweredSpecial: options.poweredSpecial },
        currentAnimType: AnimationType.IDLE,
        animObjects,
        animations,
        animSounds: new Map(),
        animArtProps: { getByType: (type: number) => byType.get(type) ?? [] },
        powered: options.powered ?? true,
        specialPowerOnline: options.specialPowerOnline ?? true,
        worldSound: undefined,
    });
    const visible = (type: number) =>
        animObjects.get(type)!.map((slot) => slot.get3DObject().visible);
    const paused = (type: number) =>
        animObjects.get(type)!.map((slot) => animations.get(slot).paused);
    return { building, visible, paused };
}

describe('PoweredSpecial parsing', () => {
    test('rulesmd PoweredSpecial reaches the rules, and defaults to no', () => {
        const ini = new IniFile('[GAPOWR]\nPower=200\nDrainable=yes\nPoweredSpecial=yes\n[GAWEAP]\nCost=2000\n');
        expect(new TechnoRules(ObjectType.Building, ini.getSection('GAPOWR'), 0, {}).poweredSpecial).toBe(true);
        expect(new TechnoRules(ObjectType.Building, ini.getSection('GAWEAP'), 1, {}).poweredSpecial).toBe(false);
    });

    test('artmd <Prop>PoweredSpecial and the LowPower family are read', () => {
        // [NANRCT] as retail ships it.
        const props = artPropsFor(
            '[NANRCT]\nActiveAnim=NANRCT_A\nActiveAnimPoweredSpecial=true\nActiveAnimPowered=false\n' +
            'LowPower=NANRCT_P\nLowPowerPowered=false\n',
            'NANRCT');
        const active = props.getByType(AnimationType.ACTIVE);
        expect(active.length).toBe(1);
        expect(active[0].hideOnSpecialPowerLoss).toBe(true);
        expect(active[0].pauseWhenUnpowered).toBe(false);
        const lowPower = props.getByType(AnimationType.LOW_POWER);
        expect(lowPower.length).toBe(1);
        expect(lowPower[0].name).toBe('NANRCT_P');
    });

    test('a slot that does not declare it is not flagged (YAPOWR keeps its anims)', () => {
        const props = artPropsFor('[YAPOWR]\nActiveAnim=YAPOWR_A\nActiveAnimTwo=YAPOWR_B\n', 'YAPOWR');
        expect(props.getByType(AnimationType.ACTIVE).map((a: any) => a.hideOnSpecialPowerLoss))
            .toEqual([false, false]);
        expect(props.getByType(AnimationType.LOW_POWER)).toEqual([]);
    });
});

describe('the drained plant stops its working animation', () => {
    test('a PoweredSpecial slot is hidden and stopped while the special power is lost', () => {
        const { building, visible, paused } = makeBuilding({
            poweredSpecial: true,
            slots: [{ hideOnSpecialPowerLoss: true }],
            specialPowerOnline: false,
        });
        building.setActiveAnimationVisible();
        expect(visible(AnimationType.ACTIVE)).toEqual([false]);
        expect(paused(AnimationType.ACTIVE)).toEqual([true]);
    });

    test('and comes back when the link is released', () => {
        const { building, visible, paused } = makeBuilding({
            poweredSpecial: true,
            slots: [{ hideOnSpecialPowerLoss: true }],
            specialPowerOnline: true,
        });
        building.setActiveAnimationVisible();
        expect(visible(AnimationType.ACTIVE)).toEqual([true]);
        expect(paused(AnimationType.ACTIVE)).toEqual([false]);
    });

    test('a slot without the key is untouched (YAPOWR is drainable but keeps animating)', () => {
        const { building, visible, paused } = makeBuilding({
            poweredSpecial: true,
            slots: [{ hideOnSpecialPowerLoss: false }, { hideOnSpecialPowerLoss: false }],
            specialPowerOnline: false,
        });
        building.setActiveAnimationVisible();
        expect(visible(AnimationType.ACTIVE)).toEqual([true, true]);
        expect(paused(AnimationType.ACTIVE)).toEqual([false, false]);
    });

    test('a building whose rules lack PoweredSpecial is never gated on it', () => {
        const { building, visible } = makeBuilding({
            poweredSpecial: false,
            slots: [{ hideOnSpecialPowerLoss: true }],
            specialPowerOnline: false,
        });
        building.setActiveAnimationVisible();
        expect(visible(AnimationType.ACTIVE)).toEqual([true]);
    });

    test('the ordinary brownout does not stop it (ActiveAnimPowered=false)', () => {
        const { building, visible } = makeBuilding({
            poweredSpecial: true,
            // ActiveAnimPowered=false -> showWhenUnpowered stays true and the
            // slot is not paused; only the PoweredSpecial path may stop it.
            slots: [{ hideOnSpecialPowerLoss: true, showWhenUnpowered: true }],
            powered: false,
            specialPowerOnline: true,
        });
        building.setActiveAnimationVisible();
        expect(visible(AnimationType.ACTIVE)).toEqual([true]);
    });

    test('releasing the drain does not un-pause a slot the brownout still holds', () => {
        const { building, paused } = makeBuilding({
            poweredSpecial: true,
            // Not a stock combination -- no plant declares both keys -- but the
            // two retail rules are independent and either may hold the anim.
            slots: [{ hideOnSpecialPowerLoss: true, pauseWhenUnpowered: true, showWhenUnpowered: true }],
            powered: false,
            specialPowerOnline: true,
        });
        building.setActiveAnimationVisible();
        expect(paused(AnimationType.ACTIVE)).toEqual([false]);
        building.animations.get(building.animObjects.get(AnimationType.ACTIVE)[0]).pause();
        building.setActiveAnimationVisible();
        expect(paused(AnimationType.ACTIVE)).toEqual([true]);
    });

    test('the LowPower art takes its place and hides again on release (NANRCT)', () => {
        const offline = makeBuilding({
            poweredSpecial: true,
            slots: [{ hideOnSpecialPowerLoss: true }],
            lowPowerSlots: 1,
            specialPowerOnline: false,
        });
        offline.building.setActiveAnimationVisible();
        expect(offline.visible(AnimationType.ACTIVE)).toEqual([false]);
        expect(offline.visible(AnimationType.LOW_POWER)).toEqual([true]);

        const online = makeBuilding({
            poweredSpecial: true,
            slots: [{ hideOnSpecialPowerLoss: true }],
            lowPowerSlots: 1,
            specialPowerOnline: true,
        });
        online.building.setActiveAnimationVisible();
        expect(online.visible(AnimationType.ACTIVE)).toEqual([true]);
        expect(online.visible(AnimationType.LOW_POWER)).toEqual([false]);
    });
});

describe('the state follows the house, not the building', () => {
    const powerTrait = (state: { drained: boolean; blackout?: number }) => ({
        isDrained: () => state.drained,
        getBlackoutDuration: () => state.blackout ?? 0,
    });

    test('a drain anywhere in the house takes the plant offline and back', () => {
        const state = { drained: false, blackout: 0 };
        const { building, visible } = makeBuilding({
            poweredSpecial: true,
            slots: [{ hideOnSpecialPowerLoss: true }],
            powerTrait: powerTrait(state),
        });
        building.updateSpecialPowerAnims();
        expect(building.specialPowerOnline).toBe(true);
        expect(visible(AnimationType.ACTIVE)).toEqual([true]);

        state.drained = true;
        building.updateSpecialPowerAnims();
        expect(building.specialPowerOnline).toBe(false);
        expect(visible(AnimationType.ACTIVE)).toEqual([false]);

        state.drained = false;
        building.updateSpecialPowerAnims();
        expect(building.specialPowerOnline).toBe(true);
        expect(visible(AnimationType.ACTIVE)).toEqual([true]);
    });

    test('a power blackout does the same', () => {
        const state = { drained: false, blackout: 90 };
        const { building, visible } = makeBuilding({
            poweredSpecial: true,
            slots: [{ hideOnSpecialPowerLoss: true }],
            powerTrait: powerTrait(state),
        });
        building.updateSpecialPowerAnims();
        expect(visible(AnimationType.ACTIVE)).toEqual([false]);
    });

    test('a building without PoweredSpecial never reads the house state', () => {
        let reads = 0;
        const { building } = makeBuilding({
            poweredSpecial: false,
            slots: [{ hideOnSpecialPowerLoss: true }],
            powerTrait: { isDrained: () => { reads++; return true; }, getBlackoutDuration: () => 0 },
        });
        building.updateSpecialPowerAnims();
        expect(reads).toBe(0);
        expect(building.specialPowerOnline).toBe(true);
    });
});
