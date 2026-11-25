// AttackTrait drags in the attack/move task graph, which cycles back through
// the unit traits; importing HarvesterTrait first settles the cycle.
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { IniFile } from '@/data/IniFile';
import { ObjectType } from '@/engine/type/ObjectType';
import { TechnoRules } from '@/game/rules/TechnoRules';
import { AttackTrait, AttackState } from '@/game/gameobject/trait/AttackTrait';
import { GattlingTrait, isGattlingSpinningUp } from '@/game/gameobject/trait/GattlingTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { GattlingStageUpEvent } from '@/game/event/GattlingStageUpEvent';
import { EventType } from '@/game/event/EventType';
import { VeteranLevel } from '@/game/gameobject/unit/VeteranLevel';

// Task yr-gatling-stage-thresholds: retail drives the gattling escalation off
// the Stage<n>/EliteStage<n> thresholds (TechnoClass::GattlingRateUp 0x70DE70,
// GattlingRateDown 0x70E000, call site UpdateTechnoFiring 0x736E10), not off a
// fixed number of ticks per stage.

// [YTNK] verbatim (rulesmd.ini ~8481), trimmed to the gattling keys.
const YTNK = `[YTNK]
IsGattling=yes
TurretCount=1
WeaponCount=6
Weapon1=AGGattling
Weapon2=AAGattling
WeaponStages=3
Stage1=200
Stage2=400
Stage3=600
EliteStage1=100
EliteStage2=200
EliteStage3=300
RateUp=1
RateDown=50
`;

function makeRules(ini: string, section: string): any {
    return new TechnoRules(ObjectType.Vehicle, new IniFile(ini).getSection(section) as any, 0, {} as any);
}

function makeGattling(rules: any, elite: boolean = false, building: boolean = false) {
    const selected: number[] = [];
    const attackTrait: any = {
        disabled: false,
        engaging: true,
        // AttackState.Idle: no target at all (retail's mission is not Attack).
        idle: false,
        isDisabled() {
            return this.disabled;
        },
        isEngagingTarget() {
            return this.engaging;
        },
        isIdle() {
            return this.idle;
        },
    };
    const gameObject: any = {
        rules,
        attackTrait,
        isDestroyed: false,
        isCrashing: false,
        lastFireTick: -100,
        isBuilding: () => building,
        veteranLevel: elite ? VeteranLevel.Elite : VeteranLevel.None,
        armedTrait: {
            selectGattlingStage: (stage: number, isElite: boolean) => {
                selected.push(stage);
                gameObject.armedTrait.lastElite = isElite;
            },
            lastElite: undefined as boolean | undefined,
        },
    };
    const trait = new GattlingTrait();
    const events: any[] = [];
    const game: any = {
        currentTick: 0,
        rules: { general: { guardAreaTargetingDelay: 36 } },
        events: { dispatch: (event: any) => events.push(event) },
    };
    // As Game.update: the objects tick, then the frame counter moves on.
    const tick = (n: number) => {
        for (let i = 0; i < n; i++) {
            trait[NotifyTick.onTick](gameObject, game);
            game.currentTick++;
        }
    };
    return { trait, gameObject, attackTrait, game, tick, selected, events };
}

describe('TechnoRules gattling stage thresholds (AC-1)', () => {
    test('parses Stage1..StageN and EliteStage1..N', () => {
        const ytnk = makeRules(YTNK, 'YTNK');
        expect(ytnk.isGattling).toBe(true);
        expect(ytnk.weaponStages).toBe(3);
        expect(ytnk.weaponStage).toEqual([200, 400, 600]);
        expect(ytnk.eliteStage).toEqual([100, 200, 300]);
        expect(ytnk.rateUp).toBe(1);
        expect(ytnk.rateDown).toBe(50);
    });
    test('only as many keys as WeaponStages, and a missing key reads 0 as in retail', () => {
        const twoStages = makeRules(YTNK.replace('WeaponStages=3', 'WeaponStages=2'), 'YTNK');
        expect(twoStages.weaponStage).toEqual([200, 400]);
        expect(twoStages.eliteStage).toEqual([100, 200]);
        const bare = makeRules('[YAGGUN]\nIsGattling=yes\nWeaponStages=3\n', 'YAGGUN');
        expect(bare.weaponStage).toEqual([0, 0, 0]);
        expect(bare.eliteStage).toEqual([0, 0, 0]);
        // Not a gattling: no table at all, and no stage machinery to feed.
        expect(makeRules('[HTNK]\nCost=900\n', 'HTNK').weaponStage).toEqual([]);
    });
});

describe('GattlingTrait escalation (AC-2, AC-3)', () => {
    test('AC-2: the stage steps at Stage1/Stage2 and the value stops at Stage3', () => {
        const g = makeGattling(makeRules(YTNK, 'YTNK'));
        // Retail reads the value the tick STARTED with, so the step lands on
        // the tick after the threshold is reached.
        g.tick(200);
        expect(g.trait.getStage()).toBe(0);
        expect(g.trait.getValue()).toBe(200);
        g.tick(1);
        expect(g.trait.getStage()).toBe(1);
        g.tick(199);
        expect(g.trait.getStage()).toBe(1);
        g.tick(1);
        expect(g.trait.getStage()).toBe(2);
        expect(g.selected).toEqual([1, 2]);
        // Capped at Stage3 and no fourth stage exists.
        g.tick(1000);
        expect(g.trait.getValue()).toBe(600);
        expect(g.trait.getStage()).toBe(2);
        expect(g.selected).toEqual([1, 2]);
    });
    test('AC-3: an elite unit uses the EliteStage table', () => {
        const g = makeGattling(makeRules(YTNK, 'YTNK'), true);
        g.tick(100);
        expect(g.trait.getStage()).toBe(0);
        g.tick(1);
        expect(g.trait.getStage()).toBe(1);
        expect(g.gameObject.armedTrait.lastElite).toBe(true);
        g.tick(100);
        expect(g.trait.getStage()).toBe(2);
        g.tick(1000);
        expect(g.trait.getValue()).toBe(300);
        expect(g.trait.getStage()).toBe(2);
    });
});

describe('GattlingTrait spin-down (AC-4)', () => {
    test('holds at the top stage for (Stage3 - Stage2) / RateDown ticks', () => {
        const g = makeGattling(makeRules(YTNK, 'YTNK'));
        g.tick(1000);
        expect(g.trait.getStage()).toBe(2);
        g.attackTrait.engaging = false;
        g.tick(4); // 600 -> 400, still >= Stage2
        expect(g.trait.getStage()).toBe(2);
        expect(g.trait.getValue()).toBe(400);
        g.tick(1);
        expect(g.trait.getStage()).toBe(1);
        // and one stage per crossing on the way down, never two at once
        g.tick(3);
        expect(g.trait.getStage()).toBe(1);
        expect(g.trait.getValue()).toBe(200);
        g.tick(1);
        expect(g.trait.getStage()).toBe(0);
        g.tick(10);
        expect(g.trait.getValue()).toBe(0);
        expect(g.trait.getStage()).toBe(0);
    });
    test('RateDown=0 drops the value to zero at once', () => {
        const g = makeGattling(makeRules(YTNK.replace('RateDown=50', 'RateDown=0'), 'YTNK'));
        g.tick(1000);
        expect(g.trait.getValue()).toBe(600);
        g.attackTrait.engaging = false;
        g.tick(1);
        expect(g.trait.getValue()).toBe(0);
        expect(g.trait.getStage()).toBe(1);
        g.tick(1);
        expect(g.trait.getStage()).toBe(0);
    });
});

describe('the spin-up gate (AC-5)', () => {
    test('a unit that cannot fire because of range or movement decays', () => {
        const g = makeGattling(makeRules(YTNK, 'YTNK'));
        g.tick(1000);
        // Driving toward an ordered target, or out of range of the current one.
        g.attackTrait.engaging = false;
        g.tick(2);
        expect(g.trait.getValue()).toBe(500);
        // A disabled gun decays even while the attack task still stands.
        g.attackTrait.engaging = true;
        g.attackTrait.disabled = true;
        g.tick(2);
        expect(g.trait.getValue()).toBe(400);
    });
    test('AttackTrait maps the engine states onto retail fire errors', () => {
        const attackTrait: any = new AttackTrait({} as any, {} as any);
        // OK / FACING / REARM / ROTATING -> climb
        for (const state of [AttackState.PrepareToFire, AttackState.FireUp, AttackState.Firing, AttackState.JustFired]) {
            attackTrait.attackState = state;
            expect(attackTrait.isEngagingTarget()).toBe(true);
        }
        // RANGE / MOVING / no target -> decay
        for (const state of [AttackState.Idle, AttackState.CheckRange]) {
            attackTrait.attackState = state;
            expect(attackTrait.isEngagingTarget()).toBe(false);
        }
    });
    test('the sound loop and the escalation ask the same question', () => {
        const g = makeGattling(makeRules(YTNK, 'YTNK'));
        expect(isGattlingSpinningUp(g.gameObject)).toBe(true);
        g.gameObject.isDestroyed = true;
        expect(isGattlingSpinningUp(g.gameObject)).toBe(false);
        g.gameObject.isDestroyed = false;
        g.gameObject.isCrashing = true;
        expect(isGattlingSpinningUp(g.gameObject)).toBe(false);
        g.gameObject.isCrashing = false;
        g.attackTrait.disabled = true;
        expect(isGattlingSpinningUp(g.gameObject)).toBe(false);
        g.attackTrait.disabled = false;
        g.attackTrait.engaging = false;
        expect(isGattlingSpinningUp(g.gameObject)).toBe(false);
    });
});

describe('GattlingStageUp event (task yr-gattling-stage-sounds)', () => {
    test('AC-1: one event per step up, carrying the new stage', () => {
        const g = makeGattling(makeRules(YTNK, 'YTNK'));
        g.tick(1000);
        expect(g.events.length).toBe(2);
        expect(g.events.every((e: any) => e instanceof GattlingStageUpEvent && e.type === EventType.GattlingStageUp)).toBe(true);
        expect(g.events.map((e: any) => e.stage)).toEqual([1, 2]);
        expect(g.events.every((e: any) => e.gameObject === g.gameObject)).toBe(true);
    });
    test('AC-2: a step down dispatches nothing', () => {
        const g = makeGattling(makeRules(YTNK, 'YTNK'));
        g.tick(1000);
        g.events.length = 0;
        g.attackTrait.engaging = false;
        g.tick(20);
        expect(g.trait.getStage()).toBe(0);
        expect(g.events).toEqual([]);
    });
});

// Task yr-gattling-building-decay-grace (AC-4..AC-6, SPEC-GAT-13). Besides
// the guard pass's decay, BuildingClass::Update 0x43FB20 (asm:114830-114848)
// takes a second, plain RateDown off an IsGattling building whose mission is
// not Attack once CurrentFrame - LastFireBulletFrame > GuardAreaTargetingDelay
// + 5 (strict). A unit has no such path.
const GRACE_RULES = YTNK.replace('RateUp=1', 'RateUp=50').replace('RateDown=50', 'RateDown=1');

/** Spin up to the top, fire one last shot at tick T, then lose the target. */
function spunUpAndShot(building: boolean) {
    const g = makeGattling(makeRules(GRACE_RULES, 'YTNK'), false, building);
    g.tick(20);
    const shotTick = g.game.currentTick;
    g.gameObject.lastFireTick = shotTick;
    g.tick(1);
    expect(g.trait.getValue()).toBe(600);
    g.attackTrait.engaging = false;
    g.attackTrait.idle = true;
    return { g, shotTick };
}

describe('a gattling building decays twice once the grace runs out', () => {
    test('AC-4: within GuardAreaTargetingDelay + 5 ticks of the shot, RateDown per tick', () => {
        const { g, shotTick } = spunUpAndShot(true);
        g.tick(41);
        expect(g.game.currentTick - 1).toBe(shotTick + 41);
        expect(g.trait.getValue()).toBe(559);
    });
    test('AC-5: past it, 2 x RateDown per tick, clamped at 0', () => {
        const { g } = spunUpAndShot(true);
        g.tick(41);
        g.tick(1);
        expect(g.trait.getValue()).toBe(557);
        g.tick(10);
        expect(g.trait.getValue()).toBe(537);
        g.tick(1000);
        expect(g.trait.getValue()).toBe(0);
        expect(g.trait.getStage()).toBe(0);
    });
    test('AC-5: a building still on a target (mission Attack) gets no second decay', () => {
        const { g } = spunUpAndShot(true);
        // Out of range of the target it still holds: CheckRange, not Idle.
        g.attackTrait.idle = false;
        g.tick(52);
        expect(g.trait.getValue()).toBe(548);
    });
    test('AC-5: the second decay steps the stage down on its own crossing', () => {
        const g = makeGattling(makeRules(YTNK.replace('RateDown=50', 'RateDown=40'), 'YTNK'), false, true);
        g.tick(1000);
        expect(g.trait.getStage()).toBe(2);
        g.attackTrait.engaging = false;
        g.attackTrait.idle = true;
        // lastFireTick is still -100, so the grace is long gone and each tick
        // takes 40 twice: 600 -> 560 -> 520, 480 -> 440, then 400 (still
        // Stage2, no step) -> 360, where the second decay alone crosses it.
        g.tick(2);
        expect(g.trait.getValue()).toBe(440);
        expect(g.trait.getStage()).toBe(2);
        g.tick(1);
        expect(g.trait.getValue()).toBe(360);
        expect(g.trait.getStage()).toBe(1);
        // A step down dispatches nothing, from either path.
        expect(g.events.map((e: any) => e.stage)).toEqual([1, 2]);
    });
});

describe('a gattling unit has no grace path (AC-6)', () => {
    test('RateDown per tick whatever its lastFireTick is', () => {
        const { g } = spunUpAndShot(false);
        g.tick(41);
        expect(g.trait.getValue()).toBe(559);
        g.tick(1);
        expect(g.trait.getValue()).toBe(558);
        g.tick(100);
        expect(g.trait.getValue()).toBe(458);
    });
});

// Task yr-gattling-barrel-hva-ungated: retail UnitClass::UpdateTechnoFiring
// 0x736DF0 adds 1 to TechnoClass+0x148 once per tick while GattlingValue > 0
// (asm:1417307-1417369); the barrel HVA frame is read from that counter.
describe('GattlingTrait barrel counter (AC-1..3)', () => {
    test('AC-1: stays 0 while the firing value stays 0', () => {
        const { trait, attackTrait, tick } = makeGattling(makeRules(YTNK, 'YTNK'));
        attackTrait.engaging = false;
        tick(20);
        expect(trait.getValue()).toBe(0);
        expect(trait.getBarrelCounter()).toBe(0);
    });
    test('AC-2: goes up by exactly 1 per tick while the value is above 0', () => {
        const { trait, tick } = makeGattling(makeRules(YTNK, 'YTNK'));
        tick(7);
        expect(trait.getBarrelCounter()).toBe(7);
        tick(1);
        expect(trait.getBarrelCounter()).toBe(8);
    });
    test('AC-3: after the gun stops at value 600 with RateDown 50 it steps 11 more times, then stays', () => {
        const { trait, attackTrait, tick } = makeGattling(makeRules(YTNK, 'YTNK'));
        tick(700);
        expect(trait.getValue()).toBe(600);
        const before = trait.getBarrelCounter();
        attackTrait.engaging = false;
        tick(30);
        expect(trait.getValue()).toBe(0);
        expect(trait.getBarrelCounter()).toBe(before + 11);
    });
});
