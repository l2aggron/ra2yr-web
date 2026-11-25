import { describe, expect, test } from 'bun:test';
// HarvesterTrait first breaks the MoveTask import cycle (same trick as the other MoveTask tests).
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { Mission } from '@/game/type/Mission';
import { readMissionControls } from '@/game/rules/MissionControlRules';
import { missionAllowsScatter } from '@/game/gameobject/unit/crush';
import { scatterCellContent } from '@/game/gameobject/unit/scatterContent';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { Task } from '@/game/gameobject/task/system/Task';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { TaskGroup } from '@/game/gameobject/task/system/TaskGroup';
import { CallbackTask } from '@/game/gameobject/task/system/CallbackTask';
import { WaitTicksTask } from '@/game/gameobject/task/system/WaitTicksTask';
import { WaitMinutesTask } from '@/game/gameobject/task/system/WaitMinutesTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { MoveTargetTask } from '@/game/gameobject/task/move/MoveTargetTask';
import { MoveInsideTask } from '@/game/gameobject/task/move/MoveInsideTask';
import { MoveOutsideTask } from '@/game/gameobject/task/move/MoveOutsideTask';
import { ExitFactoryTask } from '@/game/gameobject/task/move/ExitFactoryTask';
import { AttackMoveTask } from '@/game/gameobject/task/move/AttackMoveTask';
import { AttackMoveTargetTask } from '@/game/gameobject/task/move/AttackMoveTargetTask';
import { MoveInWeaponRangeTask } from '@/game/gameobject/task/move/MoveInWeaponRangeTask';
import { MoveAsideTask } from '@/game/gameobject/task/move/MoveAsideTask';
import { MoveToBlockTask } from '@/game/gameobject/task/move/MoveToBlockTask';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { EnterBuildingTask } from '@/game/gameobject/task/EnterBuildingTask';
import { AbsorbIntoBuildingTask } from '@/game/gameobject/task/AbsorbIntoBuildingTask';
import { EnterBunkerTask } from '@/game/gameobject/task/EnterBunkerTask';
import { EnterRecyclerTask } from '@/game/gameobject/task/EnterRecyclerTask';
import { GarrisonBuildingTask } from '@/game/gameobject/task/GarrisonBuildingTask';
import { InfiltrateBuildingTask } from '@/game/gameobject/task/InfiltrateBuildingTask';
import { EnterTransportTask } from '@/game/gameobject/task/EnterTransportTask';
import { EnterHospitalTask } from '@/game/gameobject/task/EnterHospitalTask';
import { CaptureBuildingTask } from '@/game/gameobject/task/CaptureBuildingTask';
import { RepairBuildingTask } from '@/game/gameobject/task/RepairBuildingTask';
import { PlantC4Task } from '@/game/gameobject/task/PlantC4Task';
import { GatherOreTask } from '@/game/gameobject/task/harvester/GatherOreTask';
import { ReturnOreTask } from '@/game/gameobject/task/harvester/ReturnOreTask';
import { TeleportMoveToRefineryTask } from '@/game/gameobject/task/harvester/TeleportMoveToRefineryTask';
import { EvacuateTransportTask } from '@/game/gameobject/task/EvacuateTransportTask';
import { DeployIntoTask } from '@/game/gameobject/task/morph/DeployIntoTask';
import { UndeployIntoTask } from '@/game/gameobject/task/morph/UndeployIntoTask';
import { MorphIntoTask } from '@/game/gameobject/task/morph/MorphIntoTask';
import { PackBuildingTask } from '@/game/gameobject/task/morph/PackBuildingTask';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { CheerTask } from '@/game/gameobject/task/CheerTask';
import { TurnTask } from '@/game/gameobject/task/TurnTask';
import { MoveToDockTask } from '@/game/gameobject/task/MoveToDockTask';
import { ParadropTask } from '@/game/gameobject/task/ParadropTask';
import { WaitForBuildUpTask } from '@/game/gameobject/task/WaitForBuildUpTask';

// Task 5.4w yr-crush-mission-scatter (AC-5..AC-9, AC-11, AC-12). Retail
// InfantryClass::Scatter 0x51D0D0 (gamemd.exe.c:239714-239763,
// asm:506145-506290): WHILE the locomotor Is_Moving, ignoreMission is cleared
// (asm:506205-506212) and the infantryman goes only WHEN its current mission's
// MissionControl states Scatter=yes, `GetMissionControl(this)[9]`
// (GetMissionControl 0x5B3A00, asm:506214-506221). The crush warn
// (UnitClass::TryCrushCell 0x7416A0) and AircraftClass::Mission_Attack 0x417FE0
// both reach it through CellClass::ScatterContent 0x481670 with
// ignoreMission=1, a4=0. This engine has no mission layer: the first task of
// the unit reports the mission (Task.getMission).

/** Verbatim excerpt of kflow/sources/gamemd-decompile/cache/rulesmd.ini:30467-30512. */
const STOCK_INI = `
; Special attack mission used by team logic.
[Attack]
Rate=.016
AARate=.016
Scatter=no ; Keep computer from scattering when shot by something it can't do something to

; Move to destination.
[Move]
Rate=.016

; Sit around and engage any enemy that wanders within weapon range.
[Guard]
Rate=.030
AARate=.016

; Engineer entry logic.
[Capture]
Retaliate=no
Recruitable=no
Scatter=no
Rate=.016
`;

function missionTable(ini: string) {
    const controls = readMissionControls(new IniFile(ini));
    return { missionControl: (mission: Mission) => controls[mission] };
}

const STOCK = missionTable(STOCK_INI);

/**
 * The mission a task class reports, on a bare instance off its prototype with
 * no children (the constructors need a live game; getMission reads no other
 * instance state).
 */
function missionOf(cls: { prototype: Task }): Mission {
    const task = Object.create(cls.prototype) as Task;
    task.children = [];
    return task.getMission();
}

function running<T extends Task>(task: T): T {
    task.status = TaskStatus.Running;
    return task;
}

/** A real AttackTask on a techno target; UnitOrderTrait.canResume lists it, so a warn may restart it. */
function attackTask(game: any): AttackTask {
    return new AttackTask(game, { obj: { id: 'target' }, tile: { rx: 9, ry: 9 } }, { name: 'M60' });
}

const aiHouse = () => ({ isAi: true, isNeutral: false, iq: 5 });

/** A Fraidycat infantryman of an AI house, with a real UnitOrderTrait. */
function civilian(moving: boolean, tile: any = { rx: 3, ry: 1 }) {
    const unit: any = {
        rules: { fraidycat: true },
        owner: aiHouse(),
        stance: StanceType.None,
        tile,
        onBridge: false,
        isInfantry: () => true,
        isVehicle: () => false,
        isTechno: () => true,
        moveTrait: {
            isMoving: () => moving,
            currentWaypoint: undefined,
            unreservePathNodes: () => {},
        },
    };
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    return unit;
}

function fakeGame(occupants: any[] = []) {
    const game: any = {
        rules: { ...STOCK, combatDamage: { playerScatter: false }, iq: { scatter: 2 } },
        map: {
            tileOccupation: {},
            tiles: {},
            getGroundObjectsOnTile: () => occupants,
        },
    };
    return game;
}

const scatters = (unit: any) => unit.unitOrderTrait.getTasks().filter((t: Task) => t instanceof ScatterTask).length;

/** The crush warn, MoveTask.scatterAhead, from a crusher's move order. */
const crushWarn = (game: any, victim: any) => (new MoveTask(game, victim.tile, false) as any).scatterAhead(victim, [victim]);

describe('each task reports its retail mission (AC-5, AC-6)', () => {
    test('AC-5: each task class reports its retail mission', () => {
        const table: [Mission, { prototype: Task }[]][] = [
            [Mission.Move, [MoveTask, MoveTargetTask, MoveInsideTask, MoveOutsideTask, ExitFactoryTask]],
            [Mission.AttackMove, [AttackMoveTask]],
            [Mission.Attack, [AttackTask, AttackMoveTargetTask, MoveInWeaponRangeTask]],
            [Mission.Hunt, [HuntTask]],
            [Mission.Enter, [
                EnterBuildingTask, AbsorbIntoBuildingTask, EnterBunkerTask, EnterRecyclerTask,
                GarrisonBuildingTask, InfiltrateBuildingTask, EnterTransportTask, EnterHospitalTask,
            ]],
            [Mission.Capture, [CaptureBuildingTask, RepairBuildingTask]],
            [Mission.Sabotage, [PlantC4Task]],
            [Mission.Harvest, [GatherOreTask, ReturnOreTask, TeleportMoveToRefineryTask]],
            [Mission.Unload, [EvacuateTransportTask, DeployIntoTask, UndeployIntoTask]],
            [Mission.Guard, [
                Task, ScatterTask, MoveAsideTask, MoveToBlockTask, MoveToDockTask, ParadropTask, CheerTask,
                TurnTask, MorphIntoTask, PackBuildingTask, WaitTicksTask, WaitMinutesTask, CallbackTask,
                TaskGroup, WaitForBuildUpTask,
            ]],
        ];
        for (const [mission, classes] of table) {
            for (const cls of classes) {
                expect([(cls as any).name, Mission[missionOf(cls)]]).toEqual([(cls as any).name, Mission[mission]]);
            }
        }
    });

    test('AC-6: attack-move reports Attack while engaging', () => {
        const task = Object.create(AttackMoveTask.prototype) as AttackMoveTask;
        task.children = [];
        expect(task.getMission()).toBe(Mission.AttackMove);
        task.children.push(attackTask(fakeGame()));
        expect(task.getMission()).toBe(Mission.Attack);
        // A child that is not an attack leaves it on Attack Move.
        task.children = [new WaitTicksTask(1)];
        expect(task.getMission()).toBe(Mission.AttackMove);
    });
});

describe('missionAllowsScatter reads the first task (AC-7, AC-8)', () => {
    test('AC-7: no task reads [Guard]', () => {
        expect(missionAllowsScatter(civilian(true), STOCK)).toBe(true);
        // The same idle unit against a [Guard] that states Scatter=no: the
        // answer follows that key, so the Guard record is the one read.
        expect(missionAllowsScatter(civilian(true), missionTable('[Guard]\nScatter=no\n'))).toBe(false);
        expect(missionAllowsScatter(civilian(true), missionTable('[Move]\nScatter=no\n'))).toBe(true);
    });

    test('AC-8: Capture refuses although its child move is Move', () => {
        const unit = civilian(true);
        const capture = running(Object.create(CaptureBuildingTask.prototype) as CaptureBuildingTask);
        capture.children = [running(new MoveTask(fakeGame() as any, { rx: 5, ry: 5 } as any, false))];
        unit.unitOrderTrait.addTask(capture);
        expect(capture.children[0].getMission()).toBe(Mission.Move);
        expect(missionAllowsScatter(unit, STOCK)).toBe(false);

        // Control: the same unit on a plain move is on Move, Scatter=yes.
        const mover = civilian(true);
        mover.unitOrderTrait.addTask(running(new MoveTask(fakeGame() as any, { rx: 5, ry: 5 } as any, false)));
        expect(missionAllowsScatter(mover, STOCK)).toBe(true);
    });
});

describe('the crush warn and the aircraft path read the mission (AC-9, AC-11, AC-12)', () => {
    test('AC-9: a moving Fraidycat under Attack gets no crush scatter', () => {
        const game = fakeGame();
        const victim = civilian(true);
        const attack = running(attackTask(game));
        victim.unitOrderTrait.addTask(attack);
        crushWarn(game, victim);
        expect(scatters(victim)).toBe(0);
        expect(victim.unitOrderTrait.getTasks()).toEqual([attack]);
        expect(attack.status).toBe(TaskStatus.Running);

        // Control: the same walker with [Attack] Scatter=yes is sent.
        const yesGame = fakeGame();
        yesGame.rules = { ...yesGame.rules, ...missionTable('[Attack]\nScatter=yes\n') };
        const sent = civilian(true);
        sent.unitOrderTrait.addTask(running(attackTask(yesGame)));
        crushWarn(yesGame, sent);
        expect(scatters(sent)).toBe(1);
    });

    test('AC-11: a standing one goes whatever its mission', () => {
        const game = fakeGame();
        const victim = civilian(false);
        victim.unitOrderTrait.addTask(running(attackTask(game)));
        crushWarn(game, victim);
        expect(scatters(victim)).toBe(1);
    });

    test('AC-12: the aircraft path reads the mission', () => {
        const tile = { rx: 3, ry: 1 };
        const victim = civilian(true, tile);
        const game = fakeGame([victim]);
        const attack = running(attackTask(game));
        victim.unitOrderTrait.addTask(attack);
        scatterCellContent(game, tile as any);
        expect(scatters(victim)).toBe(0);
        expect(victim.unitOrderTrait.getTasks()).toEqual([attack]);

        // Control: the same walker on a move order is sent by the same shot.
        const walker = civilian(true, tile);
        const moveGame = fakeGame([walker]);
        walker.unitOrderTrait.addTask(running(new MoveTask(moveGame, tile as any, false)));
        scatterCellContent(moveGame, tile as any);
        expect(scatters(walker)).toBe(1);
    });
});
