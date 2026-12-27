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
import { BuildStatus } from '@/game/gameobject/BuildStatus';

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
        buildStatus: BuildStatus.Ready,
        veteranLevel: elite ? VeteranLevel.Elite : VeteranLevel.None,
        armedTrait: {
            primaryWeapon: { rules: { report: ['Spin'] } },
            selectGattlingStage: (stage: number, isElite: boolean) => {
                selected.push(stage);
                gameObject.armedTrait.lastElite = isElite;
            },
            lastElite: undefined as boolean | undefined,
        },
    };
    const trait = new GattlingTrait();
    const events: any[] = [];
    // The synced PRNG, stubbed: every call is recorded, and the next result is
    // `nextDraw` (stock [Guard] AARate .016 -> passes every 14 + draw ticks).
    const draws: { min: number; max: number; tick: number }[] = [];
    const game: any = {
        currentTick: 0,
        nextDraw: 0,
        rules: { general: { guardAreaTargetingDelay: 36 }, guardMission: { rate: 0.03, aaRate: 0.016 } },
        events: { dispatch: (event: any) => events.push(event) },
        generateRandomInt(min: number, max: number): number {
            draws.push({ min, max, tick: this.currentTick });
            return this.nextDraw;
        },
    };
    // As Game.update: the objects tick, then the frame counter moves on.
    const tick = (n: number) => {
        for (let i = 0; i < n; i++) {
            trait[NotifyTick.onTick](gameObject, game);
            game.currentTick++;
        }
    };
    return { trait, gameObject, attackTrait, game, tick, selected, events, draws };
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
        expect(g.events.length).toBe(3);
        expect(g.events.every((e: any) => e instanceof GattlingStageUpEvent && e.type === EventType.GattlingStageUp)).toBe(true);
        expect(g.events.map((e: any) => e.stage)).toEqual([0, 1, 2]);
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
// + 5 (strict). A unit has no such path. Since task 5.3za the guard pass's
// decay comes in batches (SPEC-GAT-21), so the idle building's numbers below
// follow the pass schedule: with every draw 0, passes at T+1, T+15, T+29, T+43.
const GRACE_RULES = YTNK.replace('RateUp=1', 'RateUp=50').replace('RateDown=50', 'RateDown=1');

/** Spin up to the top, fire one last shot at tick T, then lose the target. */
function spunUpAndShot(building: boolean, rulesIni: string = GRACE_RULES) {
    const g = makeGattling(makeRules(rulesIni, 'YTNK'), false, building);
    g.tick(20);
    const shotTick = g.game.currentTick;
    g.gameObject.lastFireTick = shotTick;
    g.tick(1);
    expect(g.trait.getValue()).toBe(600);
    g.attackTrait.engaging = false;
    g.attackTrait.idle = true;
    return { g, shotTick };
}

/** Run `n` ticks and record the value after each one. */
function trace(g: ReturnType<typeof makeGattling>, n: number): number[] {
    const values: number[] = [];
    for (let i = 0; i < n; i++) {
        g.tick(1);
        values.push(g.trait.getValue());
    }
    return values;
}

describe('a gattling building decays twice once the grace runs out', () => {
    test('AC-4: within GuardAreaTargetingDelay + 5 ticks of the shot, only the guard passes take the timer down', () => {
        const { g, shotTick } = spunUpAndShot(true);
        g.tick(41);
        expect(g.game.currentTick - 1).toBe(shotTick + 41);
        // Passes at T+1 (1 frame), T+15 and T+29 (14 frames each).
        expect(g.trait.getValue()).toBe(571);
    });
    test('AC-5: past it, a plain RateDown per tick on top of the passes, clamped at 0', () => {
        const { g } = spunUpAndShot(true);
        g.tick(41);
        g.tick(1);
        // T+42: the grace decay alone.
        expect(g.trait.getValue()).toBe(570);
        g.tick(10);
        // T+43: pass (14) + grace (1); T+44..T+52: grace only.
        expect(g.trait.getValue()).toBe(546);
        g.tick(1000);
        expect(g.trait.getValue()).toBe(0);
        expect(g.trait.getStage()).toBe(0);
    });
    test('AC-5 (5.3za AC-10): a building still on a target (mission Attack) gets no second decay and no batches', () => {
        const { g } = spunUpAndShot(true);
        // Out of range of the target it still holds: CheckRange, not Idle.
        g.attackTrait.idle = false;
        g.tick(52);
        expect(g.trait.getValue()).toBe(548);
        expect(g.draws).toEqual([]);
    });
    test('AC-5: the second decay steps the stage down on its own crossing', () => {
        const g = makeGattling(makeRules(YTNK.replace('RateDown=50', 'RateDown=40'), 'YTNK'), false, true);
        g.tick(1000);
        expect(g.trait.getStage()).toBe(2);
        g.attackTrait.engaging = false;
        g.attackTrait.idle = true;
        // lastFireTick is still -100, so the grace is long gone. The first
        // idle tick is a pass (1 frame): 600 -> 560, grace -> 520. Then the
        // grace alone, 40 per tick: 480, 440, 400 (still Stage2, no step),
        // then 360, where the second decay alone crosses it.
        g.tick(3);
        expect(g.trait.getValue()).toBe(440);
        expect(g.trait.getStage()).toBe(2);
        g.tick(1);
        expect(g.trait.getValue()).toBe(400);
        expect(g.trait.getStage()).toBe(2);
        g.tick(1);
        expect(g.trait.getValue()).toBe(360);
        expect(g.trait.getStage()).toBe(1);
        // A step down dispatches nothing, from either path.
        expect(g.events.map((e: any) => e.stage)).toEqual([0, 1, 2]);
    });
});

describe('a gattling unit has no grace path (AC-6)', () => {
    test('RateDown per tick whatever its lastFireTick is (5.3za AC-9: and no draw)', () => {
        const { g } = spunUpAndShot(false);
        // The stub reads Idle for the unit too: the batches belong to a
        // building's guard mission only.
        g.tick(41);
        expect(g.trait.getValue()).toBe(559);
        g.tick(1);
        expect(g.trait.getValue()).toBe(558);
        g.tick(100);
        expect(g.trait.getValue()).toBe(458);
        expect(g.draws).toEqual([]);
    });
});

// Task 5.3za yr-gattling-guard-pass-batches (SPEC-GAT-21). Retail
// BuildingClass::Mission_Guard 0x4496B0 (asm:129206-129215) takes RateDown x
// the frames since the last pass off an IsGattling building in one call of
// 0x70E000 (one stage step at most, asm:1347326-1347330), and the next pass
// comes trunc([Guard] AARate x 900) + Random(0, 2) frames later
// (asm:129284-129297): 14 + 0..2 at stock .016.
describe('an idle gattling building decays in guard-pass batches', () => {
    test('AC-5: the first pass runs on the first idle tick', () => {
        const { g, shotTick } = spunUpAndShot(true);
        g.tick(1);
        expect(g.trait.getValue()).toBe(599);
        expect(g.draws.map((d) => d.tick)).toEqual([shotTick + 1]);
    });
    test('AC-3: between passes the timer stays put before the grace', () => {
        const { g } = spunUpAndShot(true);
        // T+1 .. T+14
        expect(trace(g, 14)).toEqual(new Array(14).fill(599));
        g.tick(1);
        expect(g.trait.getValue()).toBe(585);
    });
    test('AC-4: stock YAGGUN numbers: 550 at stage 2, then 0 at stage 1, then stage 0, one step per pass', () => {
        // [YAGGUN] carries the YTNK gattling keys (cache/rulesmd.ini:13654-13672):
        // Stage 200/400/600, RateDown 50.
        const { g } = spunUpAndShot(true, YTNK.replace('RateUp=1', 'RateUp=50'));
        g.tick(1); // T+1: 1 frame
        expect(g.trait.getValue()).toBe(550);
        expect(g.trait.getStage()).toBe(2);
        g.tick(13); // T+14: no pass yet
        expect(g.trait.getValue()).toBe(550);
        expect(g.trait.getStage()).toBe(2);
        g.tick(1); // T+15: 14 frames x 50 = 700, clamped at 0, one step only
        expect(g.trait.getValue()).toBe(0);
        expect(g.trait.getStage()).toBe(1);
        g.tick(13); // T+28
        expect(g.trait.getStage()).toBe(1);
        g.tick(1); // T+29: the next pass takes the last step
        expect(g.trait.getValue()).toBe(0);
        expect(g.trait.getStage()).toBe(0);
        expect(g.selected.slice(-2)).toEqual([1, 0]);
    });
    test('AC-6: a draw of 2 puts the next pass 16 ticks later', () => {
        const { g } = spunUpAndShot(true);
        g.game.nextDraw = 2;
        g.tick(16); // T+1 .. T+16
        expect(g.trait.getValue()).toBe(599);
        g.tick(1); // T+17: 16 frames
        expect(g.trait.getValue()).toBe(583);
    });
    test('AC-6: [Guard] AARate .032 puts the next pass trunc(28.8) = 28 ticks later', () => {
        const { g } = spunUpAndShot(true);
        g.game.rules.guardMission.aaRate = 0.032;
        g.tick(28); // T+1 .. T+28
        expect(g.trait.getValue()).toBe(599);
        g.tick(1); // T+29: 28 frames
        expect(g.trait.getValue()).toBe(571);
    });
    test('AC-7: each pass draws Random(0, 2) exactly once off the game PRNG', () => {
        const { g, shotTick } = spunUpAndShot(true);
        g.tick(41);
        expect(g.draws).toEqual([
            { min: 0, max: 2, tick: shotTick + 1 },
            { min: 0, max: 2, tick: shotTick + 15 },
            { min: 0, max: 2, tick: shotTick + 29 },
        ]);
    });
    test('AC-8: once value and stage are both 0 an idle building draws nothing', () => {
        const { g } = spunUpAndShot(true, YTNK.replace('RateUp=1', 'RateUp=50'));
        g.tick(29); // the third pass takes the last stage step (AC-4)
        expect(g.trait.getValue()).toBe(0);
        expect(g.trait.getStage()).toBe(0);
        const drawn = g.draws.length;
        expect(drawn).toBe(3);
        g.tick(200);
        expect(g.draws.length).toBe(drawn);
    });
    test('AC-8: a building being sold makes no guard pass and draws nothing', () => {
        const { g } = spunUpAndShot(true, YTNK.replace('RateUp=1', 'RateUp=50'));
        g.gameObject.buildStatus = BuildStatus.BuildDown;
        g.tick(29);
        expect(g.draws).toEqual([]);
    });
    test('AC-8: a building that never fired draws nothing while idle', () => {
        const g = makeGattling(makeRules(YTNK, 'YTNK'), false, true);
        g.attackTrait.engaging = false;
        g.attackTrait.idle = true;
        g.tick(100);
        expect(g.draws).toEqual([]);
    });
    test('AC-10: a building that holds a target out of range decays per tick', () => {
        const { g } = spunUpAndShot(true);
        g.attackTrait.idle = false;
        expect(trace(g, 3)).toEqual([599, 598, 597]);
    });
    test('AC-11: a pass and the grace on the same tick, the pass first', () => {
        const { g } = spunUpAndShot(true);
        g.tick(41);
        expect(trace(g, 2)).toEqual([570, 555]); // T+42 grace; T+43 pass 14, then grace 1
    });
    test('a return to Attack restarts the schedule: the first idle tick after it is a pass again', () => {
        const { g } = spunUpAndShot(true);
        g.tick(5); // T+1 pass, T+2..T+5 nothing
        expect(g.trait.getValue()).toBe(599);
        g.attackTrait.idle = false; // T+6: per tick
        g.tick(1);
        expect(g.trait.getValue()).toBe(598);
        g.attackTrait.idle = true; // T+7: the frames before the Attack tick are gone
        g.tick(1);
        expect(g.trait.getValue()).toBe(597);
        expect(g.draws.length).toBe(2);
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

test('9.13 AC-5 and 9.13 AC-6 one cue per engagement before firing', () => {
    const g = makeGattling(makeRules(YTNK, 'YTNK'));
    g.tick(1);
    expect(g.events.map(e => e.stage)).toEqual([0]);
    g.tick(2);
    expect(g.events.length).toBe(1);
    g.trait.rateDown(g.gameObject, 1);
    g.tick(1);
    expect(g.events.map(e => e.stage)).toEqual([0, 0]);
});
