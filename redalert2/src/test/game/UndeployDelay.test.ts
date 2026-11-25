import { describe, expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { DeployerTrait } from '@/game/gameobject/trait/DeployerTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { DeployOrder } from '@/game/order/DeployOrder';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { PointerType } from '@/engine/type/PointerType';

// Task yr-mind-control-retail-gaps (5.5m), SPEC-DEP-8. Retail reads UndeployDelay
// with default -1 (gamemd.exe.asm:1352615, read 1357263-1357271): at or above 0 the
// deployed infantryman folds up by itself after that many ticks
// (Mission_Unload 0x51F6E0 -> 0x521330), and while it is deployed or its weapon
// reloads CanDeploySlashUnload (asm 1326233-1326259) refuses the deploy command.

const rules = (section: string, body: string) =>
    new TechnoRules(ObjectType.Infantry, new IniFile(`[${section}]\n${body}`).getSection(section) as any, 0, {} as any);

const GI = rules('E1', 'Name=GI\n');
const YURIPR = rules('YURIPR', 'Name=Yuri Prime\nUndeployDelay=75\n');
const YURI = rules('YURI', 'Name=Yuri Clone\nUndeployDelay=150\n');

function infantry(r: TechnoRules, cooldown = 0) {
    const weapon = { rules: {}, fire: () => undefined, getCooldownTicks: () => cooldown, resetCooldown: () => undefined };
    const obj: any = {
        rules: r,
        stance: StanceType.None,
        ammo: -1,
        zone: 0,
        art: { fireUp: 0 },
        isFiring: false,
        onBridge: false,
        tile: {},
        primaryWeapon: weapon,
        isInfantry: () => true,
        isVehicle: () => false,
        isBuilding: () => false,
        setCooldown: (c: number) => { cooldown = c; },
    };
    obj.deployerTrait = new DeployerTrait(obj);
    return obj;
}
const ctx: any = { events: { dispatch: () => undefined } };
const tick = (obj: any, n = 1) => { for (let i = 0; i < n; i++) obj.deployerTrait[NotifyTick.onTick](obj, ctx); };
const order = (obj: any) => new DeployOrder({ events: ctx.events }, false).set(obj, undefined) as DeployOrder;

describe('SPEC-DEP-8 UndeployDelay', () => {
    test('AC-11 the rules default UndeployDelay to -1, and read the stock values', () => {
        expect(GI.undeployDelay).toBe(-1);
        expect(YURIPR.undeployDelay).toBe(75);
        expect(YURI.undeployDelay).toBe(150);
    });

    // In the running game the deploy happens inside UnitOrderTrait's tick, which
    // runs before DeployerTrait's tick in the same game tick (ObjectFactory.ts:144).
    // Retail starts the UndeployDelay mission timer when Mission_Unload 0x51F6E0
    // returns, so the man stands exactly UndeployDelay ticks.
    const ticksUntilUndeploy = (obj: any) => {
        obj.deployerTrait.toggleDeployed();
        tick(obj);
        expect(obj.deployerTrait.isDeployed()).toBe(true);
        for (let t = 1; t <= 1000; t++) {
            tick(obj);
            if (!obj.deployerTrait.isDeployed()) {
                return t;
            }
        }
        return -1;
    };

    test('AC-12 a delay of 75 folds the man up 75 ticks after the deploy tick, not before', () => {
        expect(ticksUntilUndeploy(infantry(YURIPR))).toBe(75);
    });

    test('AC-12 a delay of 0 folds the man up on the next tick, not in the deploy tick', () => {
        expect(ticksUntilUndeploy(infantry(rules('YURIZ', 'Name=Zero\nUndeployDelay=0\n')))).toBe(1);
    });

    test('AC-13 while deployed the deploy order is refused with the NoDeploy pointer', () => {
        const yuri = infantry(YURIPR);
        expect(order(yuri).isAllowed()).toBe(true);
        yuri.deployerTrait.toggleDeployed();
        expect(order(yuri).isAllowed()).toBe(false);
        expect(order(yuri).getPointerType()).toBe(PointerType.NoDeploy);
        // The first tick is the deploy tick itself, then 75 more.
        tick(yuri, 76);
        expect(order(yuri).isAllowed()).toBe(true);
    });

    test('AC-14 while a weapon cooldown runs the deploy order is refused', () => {
        const yuri = infantry(YURIPR, 12);
        expect(order(yuri).isAllowed()).toBe(false);
        yuri.setCooldown(0);
        expect(order(yuri).isAllowed()).toBe(true);
    });

    test('AC-15 the queued deploy callback of a locked man keeps his state', () => {
        const yuri = infantry(YURIPR);
        yuri.deployerTrait.toggleDeployed();
        yuri.deployerTrait.toggleDeployed();
        expect(yuri.deployerTrait.isDeployed()).toBe(true);
        const reloading = infantry(YURIPR, 5);
        reloading.deployerTrait.toggleDeployed();
        expect(reloading.deployerTrait.isDeployed()).toBe(false);
    });

    test('AC-15 a queued deploy callback refused by the lock sends no deploy event', () => {
        const events: any[] = [];
        const game: any = { events: { dispatch: (e: any) => events.push(e) } };
        const reloading = infantry(YURIPR, 5);
        const tasks = new DeployOrder(game, false).set(reloading, undefined).process()!;
        tasks[0].onTick(reloading);
        expect(reloading.deployerTrait.isDeployed()).toBe(false);
        expect(events.length).toBe(0);
        reloading.setCooldown(0);
        tasks[0].onTick(reloading);
        expect(reloading.deployerTrait.isDeployed()).toBe(true);
        expect(events.length).toBe(1);
    });

    test('AC-16 a delay of -1 never folds up and never refuses a deploy order', () => {
        const gi = infantry(GI, 7);
        expect(order(gi).isAllowed()).toBe(true);
        gi.setCooldown(0);
        gi.deployerTrait.toggleDeployed();
        tick(gi, 1000);
        expect(gi.deployerTrait.isDeployed()).toBe(true);
        expect(order(gi).isAllowed()).toBe(true);
        gi.deployerTrait.toggleDeployed();
        expect(gi.deployerTrait.isDeployed()).toBe(false);
    });

    test('AC-19 the countdown is part of the hash', () => {
        const yuri = infantry(YURIPR);
        yuri.deployerTrait.toggleDeployed();
        const hashes = new Set<number>();
        for (let i = 0; i < 5; i++) {
            hashes.add(yuri.deployerTrait.getHash());
            tick(yuri);
        }
        expect(hashes.size).toBe(5);
    });
});
