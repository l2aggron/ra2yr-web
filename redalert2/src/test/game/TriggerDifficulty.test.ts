// yr-port 1.10 difficulty, AC-10..AC-13: a campaign trigger runs only when its
// Easy/Normal/Hard flag for the slider is 1 (TriggerClass ctor 0x725FA0
// c:664483-664491; action 53 Enable Trigger 0x6E2AF0 c:612397-612403).
// Spec: kflow/specs/triggers.md SPEC-TRIG-40, -41.
import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { TriggerManager } from '@/game/trigger/TriggerManager';

/**
 * A trigger whose one event is 13 "Elapsed time" with value 0: it fires on the first update when it is enabled. A
 * trigger is walked only inside a raise (SPEC-TRIG-121); event 13 puts its tag on the logic list (0x71F680), and the
 * logic loop raises 13 on it in every update (0x55AFB0 c:291288-291341), where the timer of 0 seconds has run out.
 */
function setup(flags: [boolean, boolean, boolean], opts: { campaign: boolean; slider: 0 | 1 | 2; disabled?: boolean }) {
    const tag = { id: 'tag', repeatType: 0, triggerId: 'T' };
    const manager: any = new TriggerManager();
    const fired: string[] = [];
    manager.executorFactory = { create: () => ({ execute: () => fired.push('T') }) };
    const context: any = {
        isCampaign: opts.campaign,
        gameOpts: { campaign: opts.campaign ? { scenario: 'x.map', difficulty: opts.slider } : undefined },
        map: {
            getInitialMapObjects: () => ({ technos: [] }),
            getCellTags: () => [],
            getVariables: () => [],
            getTags: () => [tag],
            getTriggers: () => [{
                id: 'T', houseName: '<none>', disabled: opts.disabled ?? false,
                difficulties: { easy: flags[0], medium: flags[1], hard: flags[2] },
                events: [{ triggerId: 'T', eventIndex: 0, type: 13, params: [0, '0'] }], actions: [{}], tag,
            }],
        },
        world: { getAllObjects: () => [] },
        events: { subscribe: () => ({ dispose: () => undefined }) },
        // The trigger house and the global names (trigger-houses, row 1.4): no house, no names.
        rules: { globalVariableNames: [] },
        getAllPlayers: () => [],
        currentTick: 0,
        countdownTimer: { stopIfExpired: () => undefined, isExpired: () => false },
    };
    manager.init(context);
    return { manager, context, fired };
}

describe('trigger difficulty flags', () => {
    test('AC-10: a flag of 0 for the slider keeps the trigger from running', () => {
        const { manager, context, fired } = setup([false, true, true], { campaign: true, slider: 0 });
        manager.update(context);
        expect(fired).toEqual([]);
    });

    test('AC-11: a flag of 1 for the slider lets an enabled trigger run', () => {
        const { manager, context, fired } = setup([true, false, false], { campaign: true, slider: 0 });
        manager.update(context);
        expect(fired).toEqual(['T']);
    });

    test('AC-11: the Hard flag is read at slider 2, the Normal flag at slider 1', () => {
        const hard = setup([false, false, true], { campaign: true, slider: 2 });
        hard.manager.update(hard.context);
        expect(hard.fired).toEqual(['T']);
        const normalOnHard = setup([false, true, false], { campaign: true, slider: 2 });
        normalOnHard.manager.update(normalOnHard.context);
        expect(normalOnHard.fired).toEqual([]);
    });

    test('AC-12: Enable Trigger leaves a trigger with a zero flag disabled, and enables one with a flag', () => {
        const off = setup([false, true, true], { campaign: true, slider: 0, disabled: true });
        off.manager.setTriggerEnabled('T', true);
        off.manager.update(off.context);
        expect(off.fired).toEqual([]);
        const on = setup([true, true, true], { campaign: true, slider: 0, disabled: true });
        on.manager.update(on.context);
        expect(on.fired).toEqual([]);
        on.manager.setTriggerEnabled('T', true);
        on.manager.update(on.context);
        expect(on.fired).toEqual(['T']);
    });

    test('Force Trigger runs no action of a trigger with a zero flag for the slider (0x7265C0 c:664659)', () => {
        const off = setup([false, true, true], { campaign: true, slider: 0 });
        off.manager.forceTrigger('T', off.context);
        expect(off.fired).toEqual([]);
        const on = setup([true, false, false], { campaign: true, slider: 0 });
        on.manager.forceTrigger('T', on.context);
        expect(on.fired).toEqual(['T']);
    });

    test('AC-13: outside a campaign the three flags are ignored', () => {
        const { manager, context, fired } = setup([false, false, false], { campaign: false, slider: 0 });
        manager.update(context);
        expect(fired).toEqual(['T']);
    });
});
