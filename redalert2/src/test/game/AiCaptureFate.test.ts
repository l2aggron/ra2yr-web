import { describe, expect, test } from 'bun:test';
// MoveTask <-> harvester tasks sit in an import cycle; loading HarvesterTrait
// first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { GeneralRules } from '@/game/rules/GeneralRules';
import { MindControllableTrait } from '@/game/gameobject/trait/MindControllableTrait';
import { MindControllerTrait } from '@/game/gameobject/trait/MindControllerTrait';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { NotifyOwnerChange } from '@/game/gameobject/trait/interface/NotifyOwnerChange';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { PowerTrait } from '@/game/player/trait/PowerTrait';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { EnterRecyclerTask } from '@/game/gameobject/task/EnterRecyclerTask';
import { AbsorbIntoBuildingTask } from '@/game/gameobject/task/AbsorbIntoBuildingTask';
import { Task } from '@/game/gameobject/task/system/Task';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { Vector3 } from '@/game/math/Vector3';

// Task yr-ai-house-reflexes (yr-port 5.4n). Retail
// CaptureManagerClass::DecideUnitFate 0x4723B0 (gamemd.exe.asm:192450-192706),
// called from CaptureUnit after the owner change and from FreeUnit after the
// owner is restored. Leave when the victim's owner is a human house; pick a
// [General] AICapture* table by the CONTROLLER's house (money, power ratio)
// and the victim's health; roll Random(1,100); count table entries until
// their sum reaches the roll: 1 Team, 2 Grinder, 3 Bio, 4 Hunt, 5 nothing.

// [General] lines 327-334 of kflow/sources/gamemd-decompile/cache/rulesmd.ini,
// verbatim, plus the prerequisite lists GeneralRules.readIni refuses to go
// without (scaffolding).
const RULES_INI = `[General]
AICaptureNormal=75,5,5,15
AICaptureWounded=15,40,40,5
AICaptureLowPower=15,5,75,5
AICaptureLowMoney=15,75,5,5
AICaptureLowMoneyMark=2000;How low is 'low' for above consideration
AICaptureWoundedMark=.25;And how wounded is 'wounded'
NormalTargetingDelay=15
ParadropPlane=PDPLANE
PrerequisitePower=GAPOWR,NAPOWR,NANRCT,YAPOWR
PrerequisiteFactory=GAWEAP,NAWEAP,YAWEAP
PrerequisiteBarracks=NAHAND,GAPILE,YABRCK
PrerequisiteRadar=GAAIRC,NARADR,AMRADR,NAPSIS
PrerequisiteTech=GATECH,NATECH,YATECH
PrerequisiteProc=GAREFN,NAREFN,YAREFN
`;

function stockGeneral(): GeneralRules {
    const general = new GeneralRules();
    general.readIni(new IniFile(RULES_INI).getSection('General') as any);
    return general;
}

const LEPTONS = 256;

interface HouseOpts {
    isAi?: boolean;
    isNeutral?: boolean;
    credits?: number;
    /** Output and drain of the power tally; equal by default (ratio 1.0). */
    power?: number;
    drain?: number;
    blackoutFrames?: number;
}

function house(name: string, opts: HouseOpts = {}): any {
    const player: any = {
        name,
        isAi: opts.isAi ?? true,
        isNeutral: opts.isNeutral ?? false,
        credits: opts.credits ?? 10000,
        buildings: new Set<any>(),
    };
    // The real power tally, its fields set as the house's plants and loads
    // would leave them.
    const powerTrait: any = new PowerTrait(player);
    powerTrait.power = opts.power ?? 100;
    powerTrait.rawPower = opts.power ?? 100;
    powerTrait.drain = opts.drain ?? 100;
    powerTrait.blackoutFrames = opts.blackoutFrames ?? 0;
    player.powerTrait = powerTrait;
    return player;
}

/** A building of `owner` whose GetCoords is cell (rx, ry), added to its list. */
function building(owner: any, rx: number, ry: number, rules: any): any {
    const obj: any = {
        name: rules.name ?? 'BLDG',
        owner,
        rules: { passengers: 0, sizeLimit: 0, infantryAbsorb: false, unitAbsorb: false, grinding: false, ...rules },
        position: { worldPosition: new Vector3(rx * LEPTONS, 0, ry * LEPTONS) },
        isDestroyed: false,
        buildStatus: BuildStatus.Ready,
        warpedOutTrait: { isActive: () => false },
        isBuilding: () => true,
    };
    if (obj.rules.infantryAbsorb || obj.rules.unitAbsorb) {
        obj.absorbTrait = { units: [] };
    }
    owner.buildings.add(obj);
    return obj;
}

const grinder = (owner: any, rx: number, ry: number) => building(owner, rx, ry, { name: 'YAGRND', grinding: true });
const bioReactor = (owner: any, rx: number, ry: number) =>
    building(owner, rx, ry, { name: 'NANRCT', infantryAbsorb: true, passengers: 5, sizeLimit: 1 });

/**
 * An infantryman of `owner` on cell (rx, ry) with `hitPoints` of 100. It is
 * armed (an AttackTrait, the engine's test for a weapon) unless `armed` is
 * false; the attack is disabled so a hunt tick scans nothing.
 */
function infantry(owner: any, rx = 0, ry = 0, hitPoints = 100, armed = true): any {
    const obj: any = {
        name: 'E1',
        owner,
        rules: { size: 1 },
        position: { worldPosition: new Vector3(rx * LEPTONS, 0, ry * LEPTONS) },
        isSpawned: true,
        isDestroyed: false,
        isDisposed: false,
        healthTrait: {
            getHitPoints: () => hitPoints,
            getMaxHitPoints: () => 100,
        },
        traits: { filter: () => [] },
        resetGuardModeToIdle: () => undefined,
        isBuilding: () => false,
        isInfantry: () => true,
        isVehicle: () => false,
    };
    if (armed) {
        obj.attackTrait = { isDisabled: () => true };
    }
    obj.unitOrderTrait = new UnitOrderTrait(obj);
    obj.mindControllableTrait = new MindControllableTrait(obj);
    // Every owner change runs the order trait's hook, as Game.changeObjectOwner
    // does through GameObject.onOwnerChange.
    obj.onOwnerChange = () => obj.unitOrderTrait[NotifyOwnerChange.onChange]();
    return obj;
}

function controllerOf(owner: any): any {
    const obj: any = { name: 'YURI', owner, isDestroyed: false };
    obj.mindControllerTrait = new MindControllerTrait(obj, 1);
    return obj;
}

/**
 * A Chrono Miner (CMIN: `Primary=none`, `Harvester=yes`, rulesmd.ini) of
 * `owner`: an unarmed vehicle (no AttackTrait).
 */
function chronoMiner(owner: any): any {
    const obj = infantry(owner, 0, 0, 100, false);
    obj.name = 'CMIN';
    obj.isInfantry = () => false;
    obj.isVehicle = () => true;
    return obj;
}

/** The game the capture runs in; `rolls` are what Random(1,100) answers, in order. */
function world(rolls: number[], general: any = stockGeneral()) {
    const calls: [number, number][] = [];
    const game: any = {
        currentTick: 0,
        rules: { general, missionControl: () => ({ rate: 0.016 }) },
        generateRandomInt: (min: number, max: number) => {
            calls.push([min, max]);
            if (!rolls.length) {
                throw new Error('unexpected roll');
            }
            return rolls.shift();
        },
        events: { dispatch: () => undefined },
        changeObjectOwner: (obj: any, owner: any) => {
            const old = obj.owner;
            obj.owner = owner;
            if (old !== owner) {
                obj.onOwnerChange();
            }
        },
    };
    return { game, calls };
}

const liveTasks = (unit: any) => unit.unitOrderTrait.getTasks().filter((task: any) => !task.isCancelling());

function capture(game: any, controller: any, victim: any) {
    controller.mindControllerTrait.control(victim, game);
}

describe('AC-1 a captured unit with a Hunt roll hunts', () => {
    test('Normal roll 90: one live task, a HuntTask; the work it had is cancelled', () => {
        const { game, calls } = world([90]);
        const victim = infantry(house('Victim', { isAi: false }));
        // A task already running when the capture lands.
        const previous = new (class extends Task {
            onTick(): boolean {
                return this.isCancelling();
            }
        })();
        victim.unitOrderTrait.addTask(previous);
        victim.unitOrderTrait[NotifyTick.onTick](victim, 0);
        expect(previous.isRunning()).toBe(true);

        capture(game, controllerOf(house('Yuri')), victim);

        expect(calls).toEqual([[1, 100]]);
        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(HuntTask);
        expect(previous.isCancelling()).toBe(true);
    });
});

describe('AC-2 the Team outcome becomes Hunt (no teams in the engine)', () => {
    test('Normal roll 40 lands on Team and the unit hunts', () => {
        const { game } = world([40]);
        const victim = infantry(house('Victim', { isAi: false }));

        capture(game, controllerOf(house('Yuri')), victim);

        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(HuntTask);
    });
});

describe('AC-3 a Grinder roll sends the unit to the nearer Grinder of its house', () => {
    test('Normal roll 78, two Grinders: the nearer one', () => {
        const { game } = world([78]);
        const yuri = house('Yuri');
        const far = grinder(yuri, 20, 0);
        const near = grinder(yuri, 5, 0);
        const victim = infantry(house('Victim', { isAi: false }));

        capture(game, controllerOf(yuri), victim);

        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(EnterRecyclerTask);
        expect(live[0].target).toBe(near);
        expect(live[0].target).not.toBe(far);
    });

    test('on a tie the Grinder later in the list wins (retail walks it from the end with a strict <)', () => {
        const { game } = world([78]);
        const yuri = house('Yuri');
        grinder(yuri, 5, 0);
        const later = grinder(yuri, 0, 5);
        const victim = infantry(house('Victim', { isAi: false }));

        capture(game, controllerOf(yuri), victim);

        expect(liveTasks(victim)[0].target).toBe(later);
    });
});

describe('AC-4 a Grinder roll without a Grinder hunts', () => {
    test('Normal roll 78, no Grinder: one HuntTask', () => {
        const { game } = world([78]);
        const victim = infantry(house('Victim', { isAi: false }));

        capture(game, controllerOf(house('Yuri')), victim);

        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(HuntTask);
    });
});

describe('AC-5 a Bio roll sends the unit into a reactor that admits it', () => {
    test('Normal roll 83: an AbsorbIntoBuildingTask on the InfantryAbsorb reactor', () => {
        const { game } = world([83]);
        const yuri = house('Yuri');
        const reactor = bioReactor(yuri, 6, 0);
        const victim = infantry(house('Victim', { isAi: false }));

        capture(game, controllerOf(yuri), victim);

        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(AbsorbIntoBuildingTask);
        expect(live[0].target).toBe(reactor);
    });

    test('a nearer reactor that is full is passed over for one that admits', () => {
        const { game } = world([83]);
        const yuri = house('Yuri');
        const far = bioReactor(yuri, 20, 0);
        const full = bioReactor(yuri, 2, 0);
        full.absorbTrait.units = [{}, {}, {}, {}, {}];
        const victim = infantry(house('Victim', { isAi: false }));

        capture(game, controllerOf(yuri), victim);

        expect(liveTasks(victim)[0].target).toBe(far);
    });
});

describe('AC-6 a Bio roll with no reactor that admits the unit hunts', () => {
    test('Normal roll 83, the only reactor is full: one HuntTask', () => {
        const { game } = world([83]);
        const yuri = house('Yuri');
        const full = bioReactor(yuri, 2, 0);
        full.absorbTrait.units = [{}, {}, {}, {}, {}];
        const victim = infantry(house('Victim', { isAi: false }));

        capture(game, controllerOf(yuri), victim);

        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(HuntTask);
    });
});

describe('AC-7 a human capturing house draws nothing', () => {
    test('generateRandomInt is not called and the unit gets no task', () => {
        const { game, calls } = world([90]);
        const victim = infantry(house('Victim'));

        capture(game, controllerOf(house('Player', { isAi: false })), victim);

        expect(calls).toHaveLength(0);
        expect(liveTasks(victim)).toHaveLength(0);
    });
});

describe('AC-8 low money outranks low power and wounds', () => {
    test('1999 credits, low power, 20% health, roll 50: Grinder (LowMoney 15/75/5/5)', () => {
        const { game } = world([50]);
        const yuri = house('Yuri', { credits: 1999, power: 50, drain: 100 });
        const target = grinder(yuri, 3, 0);
        const victim = infantry(house('Victim', { isAi: false }), 0, 0, 20);

        capture(game, controllerOf(yuri), victim);

        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(EnterRecyclerTask);
        expect(live[0].target).toBe(target);
    });

    test('the money read is the controller\'s house, not the victim\'s', () => {
        const { game } = world([50]);
        const yuri = house('Yuri', { credits: 1999 });
        grinder(yuri, 3, 0);
        // A rich victim house: reading its money would pick Normal, where 50 is Team.
        const victim = infantry(house('Victim', { isAi: false, credits: 50000 }));

        capture(game, controllerOf(yuri), victim);

        expect(liveTasks(victim)[0]).toBeInstanceOf(EnterRecyclerTask);
    });

    test('low money outranks wounds: 20% health, roll 60 is Grinder (LowMoney), not Bio (Wounded 15/40/40/5)', () => {
        const { game } = world([60]);
        const yuri = house('Yuri', { credits: 1999 });
        const target = grinder(yuri, 3, 0);
        bioReactor(yuri, 4, 0);
        const victim = infantry(house('Victim', { isAi: false }), 0, 0, 20);

        capture(game, controllerOf(yuri), victim);

        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(EnterRecyclerTask);
        expect(live[0].target).toBe(target);
    });
});

describe('AC-9 with money, a power ratio below 1.0 picks LowPower', () => {
    test('2000 credits, output 50 of drain 100, roll 50: Bio (LowPower 15/5/75/5)', () => {
        const { game } = world([50]);
        const yuri = house('Yuri', { credits: 2000, power: 50, drain: 100 });
        const reactor = bioReactor(yuri, 4, 0);
        const victim = infantry(house('Victim', { isAi: false }));

        capture(game, controllerOf(yuri), victim);

        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(AbsorbIntoBuildingTask);
        expect(live[0].target).toBe(reactor);
    });

    test('a blackout zeroes the output: drain 100 under a blackout is LowPower', () => {
        const { game } = world([50]);
        const yuri = house('Yuri', { power: 200, drain: 100, blackoutFrames: 30 });
        bioReactor(yuri, 4, 0);
        const victim = infantry(house('Victim', { isAi: false }));

        capture(game, controllerOf(yuri), victim);

        expect(liveTasks(victim)[0]).toBeInstanceOf(AbsorbIntoBuildingTask);
    });

    test('a blackout with no drain is still a ratio of 1.0 (GetPowerRatio), so Normal', () => {
        const { game } = world([50]);
        const yuri = house('Yuri', { power: 0, drain: 0, blackoutFrames: 30 });
        bioReactor(yuri, 4, 0);
        const victim = infantry(house('Victim', { isAi: false }));

        capture(game, controllerOf(yuri), victim);

        // Normal 75/5/5/15: 50 is Team, which hunts.
        expect(liveTasks(victim)[0]).toBeInstanceOf(HuntTask);
    });
});

describe('AC-10 a wounded unit on full power picks Wounded', () => {
    test('24% health, roll 60: Bio (Wounded 15/40/40/5)', () => {
        const { game } = world([60]);
        const yuri = house('Yuri');
        const reactor = bioReactor(yuri, 4, 0);
        const victim = infantry(house('Victim', { isAi: false }), 0, 0, 24);

        capture(game, controllerOf(yuri), victim);

        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(AbsorbIntoBuildingTask);
        expect(live[0].target).toBe(reactor);
    });
});

describe('AC-11 the wounded mark is strict', () => {
    test('exactly 25% health, roll 60: Normal Team, so a HuntTask', () => {
        const { game } = world([60]);
        const yuri = house('Yuri');
        bioReactor(yuri, 4, 0);
        const victim = infantry(house('Victim', { isAi: false }), 0, 0, 25);

        capture(game, controllerOf(yuri), victim);

        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(HuntTask);
    });
});

describe('AC-12 a release back to an AI house draws a fate', () => {
    test('a human controller lets go of an AI unit, roll 40: one HuntTask', () => {
        const { game, calls } = world([40]);
        const controller = controllerOf(house('Player', { isAi: false }));
        const original = house('Victim');
        const victim = infantry(original);
        capture(game, controller, victim);
        expect(calls).toHaveLength(0);

        controller.mindControllerTrait.releaseAll(game);

        expect(victim.owner).toBe(original);
        expect(calls).toEqual([[1, 100]]);
        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(HuntTask);
    });
});

describe('AC-13 the release table is the controller\'s, the Grinder the original owner\'s', () => {
    test('poor controller, rich original owner with a Grinder, roll 50: EnterRecyclerTask', () => {
        const { game } = world([50]);
        const controller = controllerOf(house('Player', { isAi: false, credits: 0 }));
        const original = house('Victim', { credits: 50000 });
        const target = grinder(original, 3, 0);
        const victim = infantry(original);
        capture(game, controller, victim);

        controller.mindControllerTrait.releaseAll(game);

        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(EnterRecyclerTask);
        expect(live[0].target).toBe(target);
    });
});

describe('AC-14 a roll past the end of the table does nothing', () => {
    test('Normal=10,10, roll 50: no task', () => {
        const general: any = stockGeneral();
        general.aiCaptureNormal = [10, 10];
        const { game, calls } = world([50], general);
        const victim = infantry(house('Victim', { isAi: false }));

        capture(game, controllerOf(house('Yuri')), victim);

        expect(calls).toHaveLength(1);
        expect(liveTasks(victim)).toHaveLength(0);
    });

    test('the fifth entry is "do nothing"', () => {
        const general: any = stockGeneral();
        general.aiCaptureNormal = [10, 10, 10, 10, 60];
        const { game } = world([50], general);
        const victim = infantry(house('Victim', { isAi: false }));

        capture(game, controllerOf(house('Yuri')), victim);

        expect(liveTasks(victim)).toHaveLength(0);
    });
});

describe('AC-18 an order given to a hunting captured unit cancels the hunt', () => {
    test('the running HuntTask is cancelled by a direct order', () => {
        const { game } = world([90, 0, 0]);
        const victim = infantry(house('Victim', { isAi: false }));
        capture(game, controllerOf(house('Yuri')), victim);
        const hunt = liveTasks(victim)[0];
        expect(hunt).toBeInstanceOf(HuntTask);
        victim.unitOrderTrait[NotifyTick.onTick](victim, 0);
        expect(hunt.isRunning()).toBe(true);

        victim.unitOrderTrait.addOrder({
            orderType: 'move',
            isValid: () => true,
            isAllowed: () => true,
            process: () => [],
            onAdd: () => true,
        });

        expect(hunt.isCancelling()).toBe(true);
    });
});

describe('an unarmed victim takes Hunt as retail does (Mission_Hunt 0x73EFC0 has no weapon test)', () => {
    for (const [outcome, roll] of [['Hunt', 90], ['Team', 40]] as const) {
        test(`${outcome} roll ${roll}: an unarmed Chrono Miner holds one HuntTask, the roll drawn once`, () => {
            const { game, calls } = world([roll]);
            const victim = chronoMiner(house('Victim', { isAi: false }));

            capture(game, controllerOf(house('Yuri')), victim);

            expect(calls).toEqual([[1, 100]]);
            const live = liveTasks(victim);
            expect(live).toHaveLength(1);
            expect(live[0]).toBeInstanceOf(HuntTask);
        });
    }

    test('an unarmed victim still takes a Grinder it can reach (roll 78)', () => {
        const { game } = world([78]);
        const yuri = house('Yuri');
        const target = grinder(yuri, 5, 0);
        const victim = chronoMiner(house('Victim', { isAi: false }));

        capture(game, controllerOf(yuri), victim);

        const live = liveTasks(victim);
        expect(live).toHaveLength(1);
        expect(live[0]).toBeInstanceOf(EnterRecyclerTask);
        expect(live[0].target).toBe(target);
    });
});

describe('GeneralRules reads the AICapture keys', () => {
    test('four tables and two marks from [General]', () => {
        const general: any = stockGeneral();
        expect(general.aiCaptureNormal).toEqual([75, 5, 5, 15]);
        expect(general.aiCaptureWounded).toEqual([15, 40, 40, 5]);
        expect(general.aiCaptureLowPower).toEqual([15, 5, 75, 5]);
        expect(general.aiCaptureLowMoney).toEqual([15, 75, 5, 5]);
        expect(general.aiCaptureLowMoneyMark).toBe(2000);
        expect(general.aiCaptureWoundedMark).toBe(Math.fround(0.25));
    });
});
