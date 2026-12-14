import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { CombatDamageRules } from '@/game/rules/CombatDamageRules';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';
import { EventType } from '@/game/event/EventType';
import { WeaponRules } from '@/game/rules/WeaponRules';

// Task yr-mastermind-overload: retail OverloadCount/OverloadDamage/OverloadFrames.
// Task yr-mastermind-links-overload: they sit in [CombatDamage], not [General] -
// read from [General] they came back empty against live rules and nothing ever
// overloaded, while a synthetic [General] section kept the tests green.
// Task yr-mastermind-overload-retail-timing: the countdown starts at 30 on
// creation and reloads in every tier (it never resets), the sound is an
// overloading cue at the first damaging tick, and capacity plus the right to
// overload at all come from the controlling weapon (Damage, InfiniteMindControl).

const RETAIL = { count: [3, 6, 10, 50], damage: [0, 50, 100, 500], frames: [30, 60, 60, 60] };
const noTraits = { filter: () => [] };

function makeController(overload = RETAIL, capacity = 3, infinite = true, verses = 1) {
    const destroyed: any[] = [];
    const events: any[] = [];
    const rocks: Array<[number, number]> = [];
    // Deterministic stand-in for the lockstep PRNG (Game.generateRandom); the
    // rock-sign tests flip it.
    const random = { value: 0.9 };
    const game: any = {
        rules: {
            combatDamage: { maxDamage: 10000, mindControlOverload: overload, c4Warhead: 'Super' },
            // Must be asked for the rules' C4Warhead key ('Super' in retail).
            getWarhead: (name: string) => {
                if (name !== 'Super') throw new Error('Unknown warhead ' + name);
                return { name, verses: new Map([['heavy', verses]]) };
            },
        },
        gameOpts: { destroyableBridges: true },
        generateRandom: () => random.value,
        traits: noTraits,
        events: { dispatch: (event: any) => { events.push(event); } },
        changeObjectOwner: () => undefined,
        destroyObject: (obj: any) => { destroyed.push(obj); obj.isDestroyed = true; },
    };
    const mastermind: any = {
        name: 'MIND', isDestroyed: false, traits: noTraits,
        isVehicle: () => true, isUnit: () => true, isTechno: () => true,
        isAircraft: () => false, isOverlay: () => false, isInfantry: () => false,
        isBuilding: () => false, isTerrain: () => false,
        rules: { armor: 'heavy' }, crateBonuses: { armor: 1 },
        invulnerableTrait: { isActive: () => false },
        applyRockingSpeed: (facing: number, speed: number) => { rocks.push([facing, speed]); },
    };
    mastermind.healthTrait = new HealthTrait(500, mastermind, 0.67, 0.33);
    const trait = new MindControllerTrait(mastermind, capacity, infinite);
    mastermind.mindControllerTrait = trait;
    const control = (n: number) => {
        for (let i = 0; i < n; i++) {
            trait.control({ name: 'T' + i, isDisposed: false, mindControllableTrait: { controlBy: () => undefined, restore: () => undefined } } as any, game);
        }
    };
    const tick = (n: number) => { for (let i = 0; i < n; i++) trait[NotifyTick.onTick](mastermind, game); };
    const overloadCues = () => events.filter((event) => event.type === EventType.MindControlOverload);
    const damageEvents = () => events.filter((event) => event.type === EventType.MindControlOverloadDamage);
    return { trait, mastermind, game, control, tick, destroyed, overloadCues, damageEvents, rocks, random, hp: () => mastermind.healthTrait.getHitPoints() };
}

describe('CombatDamageRules overload lists (AC-1)', () => {
    // Verbatim from retail rulesmd.ini [CombatDamage], inline comments and all -
    // that is where the block lives, three lines under the Tank Bunker keys.
    const RETAIL_EXCERPT = [
        '[CombatDamage]',
        ';***MasterMind Overload***',
        'OverloadCount=3,6,10,50\t\t;You fall into the biggest category you are equal or less than (last number arbitrary since past it will be last category anyway)',
        'OverloadDamage=0,50,100,500\t;You take this much damage',
        'OverloadFrames=30,60,60,60\t;This often',
        'ControlledAnimationType=MINDANIM',
        'PermaControlledAnimationType=MINDANIMR',
        '',
    ].join('\n');
    test('parses the three parallel lists and the ring animations off [CombatDamage]', () => {
        const ini = new IniFile(RETAIL_EXCERPT);
        const combatDamage = new CombatDamageRules().readIni(ini.getSection('CombatDamage') as any);
        expect(combatDamage.mindControlOverload).toEqual(RETAIL);
        expect(combatDamage.controlledAnimationType).toBe('MINDANIM');
        expect(combatDamage.permaControlledAnimationType).toBe('MINDANIMR');
        const ra2 = new CombatDamageRules().readIni(new IniFile('[CombatDamage]\n').getSection('CombatDamage') as any);
        expect(ra2.mindControlOverload).toEqual({ count: [], damage: [], frames: [] });
        expect(ra2.controlledAnimationType).toBe('');
    });
    test('[General] carries none of it, so nobody reads it from there again', () => {
        // The [General] keys GeneralRules refuses to default (ParadropRules, prerequisite categories).
        const required = '[General]\nParadropPlane=PDPLANE\nPrerequisitePower=GAPOWR\nPrerequisiteFactory=GAWEAP\nPrerequisiteBarracks=GAPILE\nPrerequisiteRadar=GAAIRC\nPrerequisiteTech=GATECH\nPrerequisiteProc=GAREFN\n';
        const general = new GeneralRules();
        general.readIni(new IniFile(required).getSection('General') as any);
        expect((general as any).mindControlOverload).toBeUndefined();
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
    test('AC-3 / round4 AC-1: four to six units -> 50, first at the 31st tick, then every 61', () => {
        const c = makeController();
        c.control(4);
        // The constructor's 30-frame countdown spends ticks 1..30; the 31st tick
        // is the expiry that evaluates the tier and applies the damage.
        c.tick(30);
        expect(c.hp()).toBe(500);
        c.tick(1);
        expect(c.hp()).toBe(450);
        // reloaded with OverloadFrames[1] = 60, so 60 quiet ticks then the hit
        c.tick(60);
        expect(c.hp()).toBe(450);
        c.tick(1);
        expect(c.hp()).toBe(400);
        const six = makeController();
        six.control(6);
        six.tick(31);
        expect(six.hp()).toBe(450);
    });
    test('AC-4: seven to ten units -> 100 per hit', () => {
        const c = makeController();
        c.control(7);
        c.tick(31);
        expect(c.hp()).toBe(400);
        const ten = makeController();
        ten.control(10);
        ten.tick(31);
        expect(ten.hp()).toBe(400);
    });
    test('AC-5/AC-6: more than ten units -> 500 at the first expiry, controller destroyed, flag set', () => {
        const c = makeController();
        c.control(11);
        c.tick(30);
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
        sixty.tick(31);
        expect(sixty.destroyed).toHaveLength(1);
    });
    test('AC-10: overload goes through the C4 warhead - an armor crate halves it, an invulnerable hull takes none', () => {
        // Wiki (Mastermind, Overloaded): "if it collected an armor crate, the
        // damage is halved". Retail HandleOverload calls ReceiveDamage with
        // Rules->C4Warhead, so crate armor, veterancy and invulnerability apply.
        const crate = makeController();
        crate.mastermind.crateBonuses.armor = 2;
        crate.control(4);
        crate.tick(31);
        expect(crate.hp()).toBe(475);
        // Verses of the C4 warhead against the controller's armor: 50% halves it.
        const soft = makeController(RETAIL, 3, true, 0.5);
        soft.control(4);
        soft.tick(31);
        expect(soft.hp()).toBe(475);
        const both = makeController(RETAIL, 3, true, 0.5);
        both.mastermind.crateBonuses.armor = 2;
        both.control(4);
        both.tick(31);
        expect(both.hp()).toBe(488);
        // A mod with no C4Warhead section burns raw instead of crashing the tick.
        const bare = makeController();
        bare.game.rules.getWarhead = () => { throw new Error('Unknown warhead'); };
        bare.control(4);
        bare.tick(31);
        expect(bare.hp()).toBe(450);
        const curtain = makeController();
        curtain.mastermind.invulnerableTrait.isActive = () => true;
        curtain.control(4);
        curtain.tick(31);
        expect(curtain.hp()).toBe(500);
    });
    test('round4 AC-2: the countdown runs on through a tier change and is never reset', () => {
        const c = makeController();
        c.control(3);
        // Tier 0 reloads OverloadFrames[0] = 30 at every expiry, so expiries
        // land on ticks 31, 62, 93 and the timer is 23 ticks into the next
        // cycle when the fourth unit is captured at tick 100.
        c.tick(100);
        expect(c.hp()).toBe(500);
        c.control(1);
        c.tick(23);
        expect(c.hp()).toBe(500);
        c.tick(1);
        expect(c.hp()).toBe(450);
    });
    test('round4 AC-2: dropping back to three stops the damage but not the countdown', () => {
        const c = makeController();
        c.control(4);
        c.tick(31);
        expect(c.hp()).toBe(450);
        c.trait.cleanTarget(c.trait.getTargets()[0]);
        c.tick(300);
        expect(c.hp()).toBe(450);
        // the cycle is still running: a free tier reloads frames[0] = 30 too
        expect(c.trait.debugGetState().overloadTimer).toBeGreaterThan(0);
    });
    test('AC-8: no lists (RA2 rules) -> never damages', () => {
        const c = makeController({ count: [], damage: [], frames: [] });
        c.control(11);
        c.tick(300);
        expect(c.hp()).toBe(500);
    });
    test('round4 AC-3: the overload cue plays once per episode', () => {
        const c = makeController();
        c.control(4);
        c.tick(31);
        expect(c.overloadCues()).toHaveLength(1);
        c.tick(61);
        expect(c.hp()).toBe(400);
        // still the same episode: three damaging ticks, one cue
        c.tick(61);
        expect(c.overloadCues()).toHaveLength(1);
        // back to a harmless tier: the next expiry there clears the flag
        c.trait.cleanTarget(c.trait.getTargets()[0]);
        c.tick(62);
        expect(c.hp()).toBe(350);
        c.control(1);
        c.tick(62);
        expect(c.hp()).toBeLessThan(350);
        expect(c.overloadCues()).toHaveLength(2);
    });
    test('round4 AC-5: capacity and the right to overload come from the weapon', () => {
        // MultipleMindControlTower: Damage=3, no InfiniteMindControl.
        const tower = makeController(RETAIL, 3, false);
        tower.control(4);
        expect(tower.trait.getTargets()).toHaveLength(3);
        expect(tower.trait.isAtCapacity()).toBe(true);
        tower.tick(600);
        expect(tower.hp()).toBe(500);
        // MultipleMindControlTank: Damage=3 and InfiniteMindControl=yes.
        const tank = makeController(RETAIL, 3, true);
        tank.control(4);
        expect(tank.trait.getTargets()).toHaveLength(4);
        expect(tank.trait.isAtCapacity()).toBe(false);
        tank.tick(31);
        expect(tank.hp()).toBe(450);
        // MindControl: Damage=1, finite - a clone swaps its victim instead.
        const clone = makeController(RETAIL, 1, false);
        clone.control(2);
        expect(clone.trait.getTargets()).toHaveLength(1);
        expect(clone.trait.getTargets()[0].name).toBe('T1');
    });
    test('round4 AC-5: WeaponRules exposes InfiniteMindControl', () => {
        const ini = new IniFile('[MultipleMindControlTank]\nDamage=3\nInfiniteMindControl=yes\nWarhead=MindControl\n[MultipleMindControlTower]\nDamage=3\nWarhead=MindControl\n');
        expect(new WeaponRules(ini.getSection('MultipleMindControlTank') as any).infiniteMindControl).toBe(true);
        expect(new WeaponRules(ini.getSection('MultipleMindControlTank') as any).damage).toBe(3);
        expect(new WeaponRules(ini.getSection('MultipleMindControlTower') as any).infiniteMindControl).toBe(false);
    });
});

describe('SoundHandler overload sound (round4 AC-3, AC-4)', () => {
    function handlerWithLog() {
        const played: string[] = [];
        const worldSound = { playEffect: (name: string) => { played.push(name); } };
        const game = { rules: { audioVisual: { masterMindOverloadDeathSound: 'MasterMindOverloadVoice' } } };
        const handler = new SoundHandler(game, worldSound, { play: () => undefined }, undefined, undefined, undefined, undefined, undefined);
        return { handler, played };
    }
    const target = (diedOfOverload: boolean) => ({
        isTechno: () => true, isBuilding: () => false, isUnit: () => true,
        rules: { dieSound: 'GenVehicleDie', spawned: false }, owner: {}, position: { worldPosition: {} },
        mindControllerTrait: { diedOfOverload },
    });
    test('AC-4: a controller that burned down dies with its normal DieSound', () => {
        const { handler, played } = handlerWithLog();
        (handler as any).handleObjectDestroySound({ type: EventType.ObjectDestroy, target: target(true) });
        (handler as any).handleObjectDestroySound({ type: EventType.ObjectDestroy, target: target(false) });
        expect(played).toEqual(['GenVehicleDie', 'GenVehicleDie']);
    });
    test('AC-3: the overload event plays MasterMindOverloadDeathSound', () => {
        const { handler, played } = handlerWithLog();
        (handler as any).handleMindControlOverloadSound({ type: EventType.MindControlOverload, target: target(false) });
        expect(played).toEqual(['MasterMindOverloadVoice']);
    });
});

// Task yr-mastermind-overload-anim: retail HandleOverload @0x471A50 spawns the
// spark burst on every damaging tick (the fx layer does that off a
// MindControlOverloadDamage event) and writes RockingSidewaysPerFrame directly:
// +-0.015 in tier 1, +-0.03 above, sign by Random(0,100) < 50, only while alive.
describe('overload visual (round5)', () => {
    test('round5 AC-1: one damage event per damaging tick', () => {
        const c = makeController();
        c.control(4);
        c.tick(31 + 61 + 61);
        expect(c.hp()).toBe(350);
        expect(c.damageEvents()).toHaveLength(3);
        for (const event of c.damageEvents()) {
            expect(event.target).toBe(c.mastermind);
            expect(event.tier).toBe(1);
            expect(event.damage).toBe(50);
        }
        // AC-10: the cue is still once per episode.
        expect(c.overloadCues()).toHaveLength(1);
        const seven = makeController();
        seven.control(7);
        seven.tick(31);
        expect(seven.damageEvents()).toHaveLength(1);
        expect(seven.damageEvents()[0].tier).toBe(2);
        expect(seven.damageEvents()[0].damage).toBe(100);
    });
    test('round5 AC-2: harmless tier is silent', () => {
        const c = makeController();
        c.control(3);
        c.tick(300);
        expect(c.damageEvents()).toHaveLength(0);
        expect(c.rocks).toHaveLength(0);
        expect(c.overloadCues()).toHaveLength(0);
    });
    test('round5 AC-3: release ends the visual', () => {
        const c = makeController();
        c.control(4);
        c.tick(31);
        expect(c.damageEvents()).toHaveLength(1);
        expect(c.rocks).toHaveLength(1);
        c.trait.cleanTarget(c.trait.getTargets()[0]);
        c.tick(61);
        expect(c.hp()).toBe(450);
        expect(c.damageEvents()).toHaveLength(1);
        expect(c.rocks).toHaveLength(1);
        // the harmless expiry cleared the episode: re-overloading plays the cue again
        c.control(1);
        c.tick(31);
        expect(c.damageEvents()).toHaveLength(2);
        expect(c.rocks).toHaveLength(2);
        expect(c.overloadCues()).toHaveLength(2);
    });
    test('round5 AC-4: lethal tick sparks, does not rock', () => {
        const c = makeController();
        c.control(11);
        c.tick(31);
        expect(c.destroyed).toEqual([c.mastermind]);
        expect(c.damageEvents()).toHaveLength(1);
        expect(c.damageEvents()[0].tier).toBe(3);
        expect(c.damageEvents()[0].damage).toBe(500);
        expect(c.rocks).toHaveLength(0);
        c.tick(200);
        expect(c.damageEvents()).toHaveLength(1);
        expect(c.rocks).toHaveLength(0);
    });
    test('round5 AC-5: rock speed by tier, sign by the lockstep random', () => {
        const four = makeController();
        four.random.value = 0.9;
        four.control(4);
        four.tick(31);
        expect(four.rocks).toEqual([[90, 0.015]]);
        four.random.value = 0.1;
        four.tick(61);
        expect(four.rocks).toEqual([[90, 0.015], [-90, 0.015]]);
        const seven = makeController();
        seven.random.value = 0.1;
        seven.control(7);
        seven.tick(31);
        expect(seven.rocks).toEqual([[-90, 0.03]]);
        const ten = makeController();
        ten.mastermind.healthTrait = new HealthTrait(5000, ten.mastermind, 0.67, 0.33);
        ten.random.value = 0.5;
        ten.control(11);
        ten.tick(31);
        expect(ten.rocks).toEqual([[90, 0.03]]);
    });
});
