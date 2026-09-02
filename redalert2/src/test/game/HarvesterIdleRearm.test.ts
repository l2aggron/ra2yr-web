import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import { HarvesterTrait, HarvesterStatus } from '@/game/gameobject/trait/HarvesterTrait';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { ReturnOreTask } from '@/game/gameobject/task/harvester/ReturnOreTask';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { MagnetizedTrait } from '@/game/gameobject/trait/MagnetizedTrait';
import { WaitMinutesTask } from '@/game/gameobject/task/system/WaitMinutesTask';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { GameSpeed } from '@/game/GameSpeed';
import { LandType } from '@/game/type/LandType';

// Task yr-harvester-idle-rearm: an Idle harvester with an empty queue and no
// order (a bot never issues one) used to stay Idle for the rest of the match.

const REARM_TICKS = 20 * GameSpeed.BASE_TICKS_PER_SECOND;

function fakeGame() {
    return {
        rules: {
            ai: { tiberiumNearScan: 5, tiberiumFarScan: 20 },
            general: { closeEnough: 2 },
        },
        map: { tileOccupation: {} },
        afterTick: (callback: () => void) => callback(),
    };
}

function fakeHarvester(opts: { refinery?: boolean; combatant?: boolean; moveDisabled?: boolean } = {}) {
    const owner = {
        isCombatant: () => opts.combatant !== false,
        buildings: new Set<any>(),
    };
    if (opts.refinery !== false) {
        owner.buildings.add({ rules: { refinery: true } });
    }
    const unit: any = {
        name: 'HARV',
        isSpawned: true,
        owner,
        tile: { landType: LandType.Clear },
        moveTrait: { isDisabled: () => opts.moveDisabled === true },
        traits: { filter: () => [] },
        resetGuardModeToIdle: () => undefined,
    };
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    unit.harvesterTrait = new HarvesterTrait(10);
    return unit;
}

function tick(unit: any, game: any, count: number) {
    for (let i = 0; i < count; i++) {
        unit.harvesterTrait[NotifyTick.onTick](unit, game);
    }
}

describe('idle re-arm (AC-1)', () => {
    test('an Idle harvester with an empty queue and no order gathers again', () => {
        const game = fakeGame();
        const unit = fakeHarvester();
        expect(unit.harvesterTrait.status).toBe(HarvesterStatus.Idle);
        expect(unit.unitOrderTrait.isIdle()).toBe(true);

        tick(unit, game, REARM_TICKS);
        expect(unit.unitOrderTrait.getTasks().length).toBe(0);

        tick(unit, game, 2);
        const tasks = unit.unitOrderTrait.getTasks();
        expect(tasks.length).toBe(1);
        expect(tasks[0]).toBeInstanceOf(GatherOreTask);
    });

    test('it stays idle without a refinery to unload into', () => {
        const game = fakeGame();
        const unit = fakeHarvester({ refinery: false });
        tick(unit, game, 4 * REARM_TICKS);
        expect(unit.unitOrderTrait.getTasks().length).toBe(0);
    });

    test('it stays idle while it cannot move, and re-arms once released', () => {
        const game = fakeGame();
        let held = true;
        const unit = fakeHarvester();
        unit.moveTrait = { isDisabled: () => held };
        tick(unit, game, 2 * REARM_TICKS);
        expect(unit.unitOrderTrait.getTasks().length).toBe(0);
        held = false;
        tick(unit, game, REARM_TICKS + 2);
        expect(unit.unitOrderTrait.getTasks().length).toBe(1);
    });

    test('a non-combatant owner is left alone', () => {
        const game = fakeGame();
        const unit = fakeHarvester({ combatant: false });
        tick(unit, game, 4 * REARM_TICKS);
        expect(unit.unitOrderTrait.getTasks().length).toBe(0);
    });

    test('a queued task suppresses the re-arm', () => {
        const game = fakeGame();
        const unit = fakeHarvester();
        unit.unitOrderTrait.addTask(new WaitMinutesTask(1));
        tick(unit, game, 4 * REARM_TICKS);
        expect(unit.unitOrderTrait.getTasks().length).toBe(1);
        expect(unit.unitOrderTrait.getTasks()[0]).toBeInstanceOf(WaitMinutesTask);
    });

    test('the explicit-order fast path still fires on the same tick', () => {
        const game = fakeGame();
        const unit = fakeHarvester();
        unit.tile = { landType: LandType.Tiberium };
        unit.harvesterTrait.autoGatherOnNextIdle = true;
        tick(unit, game, 1);
        const tasks = unit.unitOrderTrait.getTasks();
        expect(tasks.length).toBe(1);
        expect(tasks[0]).toBeInstanceOf(GatherOreTask);
        expect(unit.harvesterTrait.autoGatherOnNextIdle).toBe(false);
    });
});

describe('returnOreIfPossible (AC-2)', () => {
    function gatherScenario(queueLength: number) {
        const game = fakeGame();
        const unit = fakeHarvester();
        const task = new GatherOreTask(game, undefined);
        unit.unitOrderTrait.addTask(task);
        for (let i = 1; i < queueLength; i++) {
            unit.unitOrderTrait.addTask(new WaitMinutesTask(1));
        }
        unit.harvesterTrait.status = HarvesterStatus.Harvesting;
        (task as any).returnOreIfPossible(unit);
        return { unit, task };
    }

    test('a lone gather task queues the return as before', () => {
        const { unit } = gatherScenario(1);
        expect(unit.unitOrderTrait.getTasks()[1]).toBeInstanceOf(ReturnOreTask);
        expect(unit.harvesterTrait.status).toBe(HarvesterStatus.Harvesting);
    });

    test('a queue it cannot append to hands the harvester to the refinery scan', () => {
        const { unit } = gatherScenario(2);
        expect(unit.unitOrderTrait.getTasks().length).toBe(2);
        expect(unit.harvesterTrait.status).toBe(HarvesterStatus.LookingForRefinery);
    });

    test('ending the gather task keeps LookingForRefinery', () => {
        const { unit, task } = gatherScenario(2);
        task.onEnd(unit);
        expect(unit.harvesterTrait.status).toBe(HarvesterStatus.LookingForRefinery);
    });
});

describe('magnetron drop damage (AC-3)', () => {
    test('is attributed to the lifter, its owner and its weapon', () => {
        const game = { traits: { filter: () => [] }, events: { dispatch: () => undefined } };
        const lifterOwner = { name: 'yuri' };
        const lifterWeapon = { warhead: { rules: {} }, rules: { name: 'MagBeam' } };
        const lifter = { name: 'MAGN', owner: lifterOwner, primaryWeapon: lifterWeapon };
        let source: any;
        const victim: any = {
            rules: { strength: 400 },
            isDestroyed: false,
            healthTrait: { inflictDamage: (_amount: number, damageSource: any) => { source = damageSource; } },
            moveTrait: { setDisabled: () => undefined },
            attackTrait: { setDisabled: () => undefined },
        };
        const trait = new MagnetizedTrait();
        trait.refresh(victim, game, lifter);
        for (let i = 0; i < 40; i++) {
            trait[NotifyTick.onTick](victim);
        }
        expect(trait.isActive()).toBe(false);
        expect(source?.obj).toBe(lifter);
        expect(source?.player).toBe(lifterOwner);
        expect(source?.weapon).toBe(lifterWeapon);
    });
});
