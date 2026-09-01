import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';
import { EventType } from '@/game/event/EventType';

// Task yr-mastermind-overload: retail [General] OverloadCount/Damage/Frames.

const RETAIL = { count: [3, 6, 10, 50], damage: [0, 50, 100, 500], frames: [30, 60, 60, 60] };
const noTraits = { filter: () => [] };

function makeController(overload = RETAIL) {
    const destroyed: any[] = [];
    const game: any = {
        rules: { general: { mindControlOverload: overload } },
        traits: noTraits,
        events: { dispatch: () => undefined },
        changeObjectOwner: () => undefined,
        destroyObject: (obj: any) => { destroyed.push(obj); obj.isDestroyed = true; },
    };
    const mastermind: any = { name: 'MIND', isDestroyed: false, traits: noTraits };
    mastermind.healthTrait = new HealthTrait(500, mastermind, 0.67, 0.33);
    const trait = new MindControllerTrait(mastermind, Number.POSITIVE_INFINITY);
    mastermind.mindControllerTrait = trait;
    const control = (n: number) => {
        for (let i = 0; i < n; i++) {
            trait.control({ name: 'T' + i, isDisposed: false, mindControllableTrait: { controlBy: () => undefined, restore: () => undefined } } as any, game);
        }
    };
    const tick = (n: number) => { for (let i = 0; i < n; i++) trait[NotifyTick.onTick](mastermind, game); };
    return { trait, mastermind, game, control, tick, destroyed, hp: () => mastermind.healthTrait.getHitPoints() };
}

describe('GeneralRules overload lists (AC-1)', () => {
    test('parses the three parallel lists', () => {
        // The [General] keys GeneralRules refuses to default (ParadropRules, prerequisite categories).
        const required = '[General]\nParadropPlane=PDPLANE\nPrerequisitePower=GAPOWR\nPrerequisiteFactory=GAWEAP\nPrerequisiteBarracks=GAPILE\nPrerequisiteRadar=GAAIRC\nPrerequisiteTech=GATECH\nPrerequisiteProc=GAREFN\n';
        const ini = new IniFile(required + 'OverloadCount=3,6,10,50\nOverloadDamage=0,50,100,500\nOverloadFrames=30,60,60,60\n');
        const general = new GeneralRules();
        general.readIni(ini.getSection('General') as any);
        expect(general.mindControlOverload).toEqual(RETAIL);
        const ra2 = new GeneralRules();
        ra2.readIni(new IniFile(required).getSection('General') as any);
        expect(ra2.mindControlOverload).toEqual({ count: [], damage: [], frames: [] });
    });
});

describe('MindControllerTrait overload', () => {
    test('AC-2: up to three units are free', () => {
        const c = makeController();
        c.control(3);
        c.tick(300);
        expect(c.hp()).toBe(500);
        expect(c.destroyed).toHaveLength(0);
    });
    test('AC-3: four to six units -> 50 every 60 ticks', () => {
        const c = makeController();
        c.control(4);
        c.tick(59);
        expect(c.hp()).toBe(500);
        c.tick(1);
        expect(c.hp()).toBe(450);
        c.tick(60);
        expect(c.hp()).toBe(400);
        const six = makeController();
        six.control(6);
        six.tick(60);
        expect(six.hp()).toBe(450);
    });
    test('AC-4: seven to ten units -> 100 every 60 ticks', () => {
        const c = makeController();
        c.control(7);
        c.tick(60);
        expect(c.hp()).toBe(400);
        const ten = makeController();
        ten.control(10);
        ten.tick(60);
        expect(ten.hp()).toBe(400);
    });
    test('AC-5/AC-6: more than ten units -> 500 at tick 60, controller destroyed, flag set', () => {
        const c = makeController();
        c.control(11);
        c.tick(59);
        expect(c.hp()).toBe(500);
        c.tick(1);
        expect(c.hp()).toBe(0);
        expect(c.destroyed).toEqual([c.mastermind]);
        expect(c.trait.diedOfOverload).toBe(true);
        // no double kill once destroyed
        c.tick(120);
        expect(c.destroyed).toHaveLength(1);
        // far past the last listed count still lands in the last tier
        const sixty = makeController();
        sixty.control(60);
        sixty.tick(60);
        expect(sixty.destroyed).toHaveLength(1);
    });
    test('AC-7: dropping back to three stops the countdown', () => {
        const c = makeController();
        c.control(4);
        c.tick(30);
        c.trait.cleanTarget(c.trait.getTargets()[0]);
        c.tick(300);
        expect(c.hp()).toBe(500);
        expect(c.trait.getHash()).toBe(0);
    });
    test('AC-8: no lists (RA2 rules) -> never damages', () => {
        const c = makeController({ count: [], damage: [], frames: [] });
        c.control(11);
        c.tick(300);
        expect(c.hp()).toBe(500);
    });
});

describe('SoundHandler overload death sound (AC-9)', () => {
    test('plays MasterMindOverloadDeathSound for a controller that died of overload', () => {
        const played: string[] = [];
        const worldSound = { playEffect: (name: string) => { played.push(name); } };
        const game = { rules: { audioVisual: { masterMindOverloadDeathSound: 'MasterMindOverloadVoice' } } };
        const handler = new SoundHandler(game, worldSound, { play: () => undefined }, undefined, undefined, undefined, undefined, undefined);
        const target = (diedOfOverload: boolean) => ({
            isTechno: () => true, isBuilding: () => false, isUnit: () => true,
            rules: { dieSound: 'GenVehicleDie', spawned: false }, owner: {}, position: { worldPosition: {} },
            mindControllerTrait: { diedOfOverload },
        });
        (handler as any).handleObjectDestroySound({ type: EventType.ObjectDestroy, target: target(true) });
        (handler as any).handleObjectDestroySound({ type: EventType.ObjectDestroy, target: target(false) });
        expect(played).toEqual(['MasterMindOverloadVoice', 'GenVehicleDie']);
    });
});
