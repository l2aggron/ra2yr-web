// Task yr-gattling-stage-sounds: the spin-up cue follows the stage, not the
// shot. Retail GattlingRateUp 0x70DE70 stops the playing cue and starts a
// random Report= of the new stage's ground weapon; TechnoClass::Fire 0x6FDD50
// plays no report for a gattling shot.
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { SoundHandler } from '@/gui/screen/game/SoundHandler';
import { SoundControl } from '@/engine/sound/SoundSpecs';
import { GattlingStageUpEvent } from '@/game/event/GattlingStageUpEvent';
import { WeaponFireEvent } from '@/game/event/WeaponFireEvent';

const LOOP_SPEC = { control: new Set([SoundControl.Loop]) };

function weaponWith(report: string[]): any {
    return { rules: { report }, warhead: { rules: {} } };
}

function setup(stageReports: string[][]) {
    const played: string[] = [];
    const handles: any[] = [];
    const worldSound = {
        playEffect: (name: string) => {
            played.push(name);
            const handle = { playing: true, stopped: 0, isPlaying() { return this.playing; }, stop() { this.stopped++; this.playing = false; } };
            handles.push(handle);
            return handle;
        },
    };
    const sound = { getSoundSpec: () => LOOP_SPEC };
    const handler: any = new SoundHandler({} as any, worldSound as any, {} as any, sound as any,
        undefined as any, undefined as any, undefined as any, undefined as any);
    const shooter: any = {
        owner: {}, isDestroyed: false, isCrashing: false, isSpawned: true,
        rules: { isGattling: true },
        attackTrait: { engaging: true, isDisabled: () => false, isEngagingTarget() { return this.engaging; } },
        armedTrait: { primaryWeapon: weaponWith(stageReports[0]) },
    };
    const stageUp = (stage: number) => {
        shooter.armedTrait.primaryWeapon = weaponWith(stageReports[stage]);
        handler.handleGameEvent(new GattlingStageUpEvent(shooter, stage));
    };
    const fire = () => handler.handleGameEvent(new WeaponFireEvent(weaponWith(stageReports[0]), shooter));
    return { handler, shooter, played, handles, stageUp, fire };
}

const withRandom = (value: number, body: () => void) => {
    const original = Math.random;
    Math.random = () => value;
    try {
        body();
    }
    finally {
        Math.random = original;
    }
};

describe('gattling stage sound', () => {
    test('AC-3: a stage-up stops the playing report of the shooter', () => {
        const t = setup([['L1'], ['L2']]);
        t.stageUp(0);
        expect(t.played).toEqual(['L1']);
        t.stageUp(1);
        expect(t.handles[0].stopped).toBe(1);
        expect(t.played).toEqual(['L1', 'L2']);
    });
    test('AC-4: a stage-up starts floor(random * n) of the new stage report', () => {
        withRandom(0.75, () => {
            const t = setup([['L1'], ['L2a', 'L2b']]);
            t.stageUp(1);
            expect(t.played).toEqual(['L2b']);
        });
        withRandom(0.25, () => {
            const t = setup([['L1'], ['L2a', 'L2b']]);
            t.stageUp(1);
            expect(t.played).toEqual(['L2a']);
        });
    });
    test('AC-5: no sound starts on a shot while the report plays', () => {
        const t = setup([['L1'], ['L2']]);
        t.stageUp(1);
        expect(t.played).toEqual(['L2']);
        t.fire();
        t.fire();
        expect(t.played).toEqual(['L2']);
        expect(t.handles[0].stopped).toBe(0);
    });
    test('AC-5: a non-looping report starts once per engagement and restarts after a disengage', () => {
        const t = setup([['S1'], ['S2']]);
        (t.handler as any).sound.getSoundSpec = () => ({ control: new Set() });
        t.stageUp(0);
        expect(t.played).toEqual(['S1']);
        // The one-shot cue ends; the gun keeps spinning up, so retail's
        // +0x4B8 flag stays set and later shots start nothing.
        t.handles[0].playing = false;
        t.handler.updateWeaponLoops();
        t.fire();
        t.fire();
        expect(t.played).toEqual(['S1']);
        // RateDown clears the flag: the next engagement starts the cue again.
        t.shooter.attackTrait.engaging = false;
        t.handler.updateWeaponLoops();
        t.shooter.attackTrait.engaging = true;
        t.stageUp(0);
        expect(t.played).toEqual(['S1', 'S1']);
    });
    test('an ended cue of a shooter taken off the map frees its entry', () => {
        const t = setup([['S1'], ['S2']]);
        t.stageUp(0);
        t.handles[0].playing = false;
        // Off the map the object stops ticking and never disengages.
        t.shooter.isSpawned = false;
        t.handler.updateWeaponLoops();
        expect((t.handler as any).weaponLoopHandles.has(t.shooter)).toBe(false);
    });
    test('AC-5: an anti-air shot starts nothing, the engagement starts the report of the ground weapon', () => {
        const t = setup([['G1'], ['G2']]);
        t.handler.handleGameEvent(new WeaponFireEvent(weaponWith(['AA1']), t.shooter));
        expect(t.played).toEqual([]);
        t.stageUp(0);
        expect(t.played).toEqual(['G1']);
    });
    test('AC-6: the report stops on the poll after the gun stops spinning up', () => {
        const t = setup([['L1'], ['L2']]);
        t.stageUp(1);
        t.handler.updateWeaponLoops();
        expect(t.handles[0].stopped).toBe(0);
        t.shooter.attackTrait.engaging = false;
        t.handler.updateWeaponLoops();
        expect(t.handles[0].stopped).toBe(1);
    });
});

import { GattlingTrait } from '@/game/gameobject/trait/GattlingTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';

test('9.13 AC-5 and 9.13 AC-6 stage zero plays once before the first shot', () => {
    const t = setup([['Spin']]);
    Object.assign(t.shooter.rules, { weaponStages: 1, weaponStage: [100], rateUp: 1 });
    t.shooter.isBuilding = () => false;
    const trait = new GattlingTrait();
    const game = { events: { dispatch: (e: any) => t.handler.handleGameEvent(e) } };
    trait[NotifyTick.onTick](t.shooter, game);
    expect(t.played).toEqual(['Spin']);
    trait[NotifyTick.onTick](t.shooter, game);
    t.fire();
    expect(t.played).toEqual(['Spin']);
});

test('9.13 AC-5 and 9.13 AC-6 a shot before the first engaged tick of the trait does not double the cue', () => {
    const t = setup([['Spin']]);
    Object.assign(t.shooter.rules, { weaponStages: 1, weaponStage: [100], rateUp: 1 });
    t.shooter.isBuilding = () => false;
    t.fire();
    new GattlingTrait()[NotifyTick.onTick](t.shooter, { events: { dispatch: (e: any) => t.handler.handleGameEvent(e) } });
    expect(t.played).toEqual(['Spin']);
    expect(t.handles[0].stopped).toBe(0);
});
