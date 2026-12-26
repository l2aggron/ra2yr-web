import { describe, expect, test } from 'bun:test';
// Warhead -> GameObject sits in an import cycle with the trait registry;
// loading HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { IniFile } from '@/data/IniFile';
import { WarheadRules } from '@/game/rules/WarheadRules';
import { Warhead } from '@/game/Warhead';
import { Infantry } from '@/game/gameobject/Infantry';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { Task } from '@/game/gameobject/task/system/Task';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { VeteranAbility } from '@/game/gameobject/unit/VeteranAbility';
import { HealthLevel } from '@/game/gameobject/unit/HealthLevel';
import { ScatterPositionHelper } from '@/game/gameobject/unit/ScatterPositionHelper';
import { readMissionControls } from '@/game/rules/MissionControlRules';
import { Mission } from '@/game/type/Mission';
import * as crush from '@/game/gameobject/unit/crush';

// Task 5.3zz yr-fraidycat-receive-damage. Retail InfantryClass::ReceiveDamage
// 0x517FA0 (out/InfantryClass_ReceiveDamage_0x517FA0.c:78-122) runs, for a hit
// the infantryman survives: Scatter(attacker's coordinate, 0, 0) when there is
// an attacker object, then the panic counter (+0x6D4). InfantryClass::Scatter
// 0x51D0D0 with a coordinate (asm:506282-506332) runs away from the attacker
// over the eight neighbours, clockwise from the octant away from it plus a
// Random::Range(0, 4) - 2 roll. InfantryClass::ProcessIdleDeploy 0x5200B0
// (asm:511020-511250) lowers the counter by one a frame and sends a standing
// Fraidycat off again while it is above 50.

/** Verbatim excerpt of kflow/sources/gamemd-decompile/cache/rulesmd.ini:30467-30512. */
const STOCK_MISSIONS = `
[Attack]
Rate=.016
AARate=.016
Scatter=no ; Keep computer from scattering when shot by something it can't do something to

[Move]
Rate=.016

[Guard]
Rate=.030
AARate=.016
`;
const missionControls = readMissionControls(new IniFile(STOCK_MISSIONS));
const missionControl = (mission: Mission) => missionControls[mission];

const RULES_INI = `
[GunWH]
Verses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%
InfDeath=1
`;
const gun = () => new Warhead(new WarheadRules(new IniFile(RULES_INI).getSection('GunWH')) as any);

/** Retail's adjacency table 0x89F688 (sub_49F2F0): N, NE, E, SE, S, SW, W, NW as (rx, ry). */
const ADJACENT = [[0, -1], [1, -1], [1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1]];
const N = 0, NE = 1, E = 2, SE = 3, S = 4, SW = 5, W = 6, NW = 7;

const centre = (rx: number, ry: number) => ({ x: rx * 256 + 128, y: ry * 256 + 128 });

function grid(size = 20) {
    const rows: any[][] = [];
    for (let ry = 0; ry < size; ry++) {
        rows.push([]);
        for (let rx = 0; rx < size; rx++) {
            rows[ry].push({ rx, ry, z: 0, rampType: 0 });
        }
    }
    return { getByMapCoords: (rx: number, ry: number) => rows[ry]?.[rx] };
}

function fakeGame(o: { playerScatter?: boolean; roll?: number; blocked?: [number, number][] } = {}) {
    const tiles = grid();
    const blocked = new Set((o.blocked ?? []).map(([rx, ry]) => tiles.getByMapCoords(rx, ry)));
    const draws: [number, number][] = [];
    const game: any = {
        draws,
        rules: { combatDamage: { playerScatter: !!o.playerScatter }, missionControl },
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        destroyObject: () => undefined,
        generateRandomInt(min: number, max: number) {
            draws.push([min, max]);
            return o.roll ?? 2;
        },
        map: {
            tiles,
            mapBounds: { isWithinBounds: () => true },
            tileOccupation: { getBridgeOnTile: () => undefined },
            terrain: { getPassableSpeed: () => 1, findObstacles: ({ tile }: any) => (blocked.has(tile) ? [{ obj: { name: 'blocker' } }] : []) },
        },
    };
    return game;
}

type Kind = 'infantry' | 'vehicle';

interface InfOpts {
    kind?: Kind;
    house?: 'ai' | 'human' | 'neutral';
    fraidycat?: boolean;
    fearless?: boolean;
    abilities?: VeteranAbility[];
    moving?: boolean;
    stance?: StanceType;
    panic?: number;
    hitPoints?: number;
    rx?: number;
    ry?: number;
}

function soldier(game: any, o: InfOpts = {}) {
    const kind = o.kind ?? 'infantry';
    const rx = o.rx ?? 10;
    const ry = o.ry ?? 10;
    const at = centre(rx, ry);
    const unit: any = {
        name: 'CIV1',
        rules: { fraidycat: o.fraidycat ?? true, fearless: !!o.fearless, insignificant: false },
        owner: {
            isAi: (o.house ?? 'ai') === 'ai',
            isNeutral: o.house === 'neutral',
            isCombatant: () => o.house !== 'neutral',
        },
        stance: o.stance ?? StanceType.None,
        tile: game.map.tiles.getByMapCoords(rx, ry),
        onBridge: false,
        position: { worldPosition: { x: at.x, y: 0, z: at.y } },
        panicTrait: { frames: o.panic ?? 0 },
        invulnerableTrait: { isActive: () => false },
        moveTrait: {
            isIdle: () => !o.moving,
            isMoving: () => !!o.moving,
            isDisabled: () => false,
            currentWaypoint: undefined,
            unreservePathNodes: () => undefined,
        },
        attackTrait: { isAnsweringHit: () => false },
        veteranTrait: { hasVeteranAbility: (ability: VeteranAbility) => (o.abilities ?? []).includes(ability) },
        isTechno: () => true,
        isUnit: () => true,
        isInfantry: () => kind === 'infantry',
        isVehicle: () => kind === 'vehicle',
        isAircraft: () => false,
        isBuilding: () => false,
        onAttack: () => undefined,
    };
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    unit.healthTrait = {
        hitPoints: o.hitPoints ?? 100,
        health: o.hitPoints ?? 100,
        getHitPoints() { return this.hitPoints; },
        getMaxHitPoints: () => 100,
        // ConditionYellow 0.5, ConditionRed 0.25, as HealthTrait.level reads them.
        get level() {
            return this.health > 50 ? HealthLevel.Green : this.health > 25 ? HealthLevel.Yellow : HealthLevel.Red;
        },
        inflictDamage(amount: number) {
            this.hitPoints = Math.max(0, this.hitPoints - amount);
            this.health = this.hitPoints;
        },
    };
    return unit;
}

/** An attacker object 4 tiles due east of (10, 10), the way a landed shot credits it. */
function eastAttacker(rx = 14, ry = 10) {
    const at = centre(rx, ry);
    return {
        obj: { name: 'MTNK', isTechno: () => true, isDestroyed: false, owner: { name: 'p' }, position: { worldPosition: { x: at.x, y: 0, z: at.y } } },
        player: { name: 'p' },
    };
}

function hit(game: any, target: any, weaponInfo: any = eastAttacker(), damage = 10) {
    gun().inflictDamage(damage, target, weaponInfo, game);
}

const scatterTasks = (unit: any): ScatterTask[] => unit.unitOrderTrait.getTasks().filter((t: Task) => t instanceof ScatterTask);
const awayFrom = (task: ScatterTask | undefined) => (task as any)?.options?.awayFrom;

function running<T extends Task>(task: T): T {
    task.status = TaskStatus.Running;
    return task;
}

async function panicTrait(frames: number) {
    const { PanicTrait } = await import('@/game/gameobject/trait/PanicTrait');
    const trait = new PanicTrait();
    trait.frames = frames;
    return trait;
}

describe('the attacker-directed scatter of 0x517FA0', () => {
    test('AC-1: an idle AI Fraidycat hit by a techno queues one ScatterTask carrying the attacker position', () => {
        const game = fakeGame();
        const unit = soldier(game);
        hit(game, unit);
        const tasks = scatterTasks(unit);
        expect(tasks).toHaveLength(1);
        expect(awayFrom(tasks[0])).toEqual(centre(14, 10));
    });

    test('AC-2: an attacker due east puts the first tried neighbour at W + roll - 2', () => {
        const expected = [S, SW, W, NW, N];
        for (let roll = 0; roll <= 4; roll++) {
            expect(crush.fleeFacing8(centre(10, 10), centre(14, 10), roll)).toBe(expected[roll]);
            const game = fakeGame({ roll });
            const unit = soldier(game);
            const position = new ScatterPositionHelper(game).findFleePosition(unit, centre(14, 10), game);
            const [dx, dy] = ADJACENT[expected[roll]];
            expect(position?.tile).toBe(game.map.tiles.getByMapCoords(10 + dx, 10 + dy));
        }
    });

    test('AC-2: the octant points away from the attacker on every side', () => {
        // Attacker south -> run north; attacker south-west -> run north-east; attacker north -> run south.
        expect(crush.fleeFacing8(centre(10, 10), centre(10, 14), 2)).toBe(N);
        expect(crush.fleeFacing8(centre(10, 10), centre(6, 14), 2)).toBe(NE);
        expect(crush.fleeFacing8(centre(10, 10), centre(10, 6), 2)).toBe(S);
        expect(crush.fleeFacing8(centre(10, 10), centre(6, 10), 2)).toBe(E);
        expect(crush.fleeFacing8(centre(10, 10), centre(14, 6), 2)).toBe(SW);
        expect(crush.fleeFacing8(centre(10, 10), centre(6, 6), 2)).toBe(SE);
    });

    test('AC-3: a blocked first neighbour passes the search on to the next clockwise free one', () => {
        // Roll 2: the sweep starts at W (9, 10).
        const oneBlocked = fakeGame({ roll: 2, blocked: [[9, 10]] });
        const a = new ScatterPositionHelper(oneBlocked).findFleePosition(soldier(oneBlocked), centre(14, 10), oneBlocked);
        expect(a?.tile).toBe(oneBlocked.map.tiles.getByMapCoords(9, 9)); // NW
        // W and NW blocked: the sweep wraps to N.
        const twoBlocked = fakeGame({ roll: 2, blocked: [[9, 10], [9, 9]] });
        const b = new ScatterPositionHelper(twoBlocked).findFleePosition(soldier(twoBlocked), centre(14, 10), twoBlocked);
        expect(b?.tile).toBe(twoBlocked.map.tiles.getByMapCoords(10, 9)); // N
        // Every neighbour blocked: no position, and the own cell is never offered.
        const all = fakeGame({ roll: 2, blocked: ADJACENT.map(([dx, dy]) => [10 + dx, 10 + dy] as [number, number]) });
        expect(new ScatterPositionHelper(all).findFleePosition(soldier(all), centre(14, 10), all)).toBeUndefined();
    });

    test('AC-4: the directed ScatterTask draws the flee roll once, as generateRandomInt(0, 4)', () => {
        const game = fakeGame({ roll: 4 });
        const unit = soldier(game);
        hit(game, unit);
        const [scatter] = scatterTasks(unit);
        expect(game.draws).toEqual([]);
        scatter.onStart(unit);
        expect(game.draws).toEqual([[0, 4]]);
        const move = scatter.children[0] as any;
        expect(move).toBeInstanceOf(MoveTask);
        // Roll 4 -> W + 2 = N.
        expect(move.targetTile).toBe(game.map.tiles.getByMapCoords(10, 9));
    });

    test('AC-5: a human-house Fraidycat without SCATTER and with PlayerScatter=no queues no ScatterTask', () => {
        const game = fakeGame({ playerScatter: false });
        const unit = soldier(game, { house: 'human' });
        hit(game, unit);
        expect(scatterTasks(unit)).toHaveLength(0);
    });

    test('AC-6: PlayerScatter=yes gives a human-house Fraidycat one directed ScatterTask', () => {
        const game = fakeGame({ playerScatter: true });
        const unit = soldier(game, { house: 'human' });
        hit(game, unit);
        const tasks = scatterTasks(unit);
        expect(tasks).toHaveLength(1);
        expect(awayFrom(tasks[0])).toEqual(centre(14, 10));
    });

    test('AC-7: a human-house Fraidycat holding SCATTER gets one directed ScatterTask', () => {
        const game = fakeGame({ playerScatter: false });
        const unit = soldier(game, { house: 'human', abilities: [VeteranAbility.SCATTER] });
        hit(game, unit);
        const tasks = scatterTasks(unit);
        expect(tasks).toHaveLength(1);
        expect(awayFrom(tasks[0])).toEqual(centre(14, 10));
    });

    test('AC-8: a standing Fraidycat whose first task reports a Scatter=no mission queues no ScatterTask', () => {
        const game = fakeGame();
        const unit = soldier(game);
        const attack = new AttackTask(game, { obj: { id: 'target' }, tile: { rx: 9, ry: 9 } } as any, { name: 'M60' } as any);
        unit.unitOrderTrait.addTask(attack);
        expect(attack.getMission()).toBe(Mission.Attack);
        hit(game, unit);
        expect(scatterTasks(unit)).toHaveLength(0);

        // Control: the same standing unit with a queued move (Move, Scatter=yes) runs.
        const mover = soldier(game);
        mover.unitOrderTrait.addTask(new MoveTask(game, game.map.tiles.getByMapCoords(5, 5), false));
        hit(game, mover);
        const tasks = scatterTasks(mover);
        expect(tasks).toHaveLength(1);
        expect(awayFrom(tasks[0])).toEqual(centre(14, 10));
    });

    test('AC-9: a Fraidycat walking under a MoveTask gets one directed ScatterTask ahead of the resumed move', () => {
        const game = fakeGame();
        const unit = soldier(game, { moving: true });
        const move = running(new MoveTask(game, game.map.tiles.getByMapCoords(2, 10), false));
        unit.unitOrderTrait.addTask(move);
        hit(game, unit);
        const tasks = unit.unitOrderTrait.getTasks();
        const scatterAt = tasks.findIndex((t: Task) => t instanceof ScatterTask);
        expect(scatterTasks(unit)).toHaveLength(1);
        expect(awayFrom(tasks[scatterAt])).toEqual(centre(14, 10));
        expect(move.isCancelling()).toBe(true);
        expect(tasks[scatterAt + 1]).toBeInstanceOf(MoveTask);
        expect(tasks[scatterAt + 1]).not.toBe(move);
    });
});

describe('the panic counter of 0x517FA0', () => {
    test('AC-10: a Fraidycat below 100 hit by an attacker goes to 300', () => {
        for (const start of [0, 99]) {
            const game = fakeGame();
            const unit = soldier(game, { panic: start });
            hit(game, unit);
            expect(unit.panicTrait.frames).toBe(300);
        }
        // A Fearless Fraidycat too: the Fraidycat test comes first.
        const game = fakeGame();
        const fearless = soldier(game, { fearless: true, panic: 10 });
        hit(game, fearless);
        expect(fearless.panicTrait.frames).toBe(300);
    });

    test('AC-11: a non-Fearless, non-Fraidycat infantryman below 100 hit by an attacker goes to 100', () => {
        const game = fakeGame();
        const unit = soldier(game, { fraidycat: false, panic: 30 });
        hit(game, unit);
        expect(unit.panicTrait.frames).toBe(100);
        expect(scatterTasks(unit)).toHaveLength(1); // the generic 0x701900 step, no coordinate
        expect(awayFrom(scatterTasks(unit)[0])).toBeUndefined();
    });

    test('AC-12: a Fearless type or a FEARLESS holder keeps its counter on an attacker hit', () => {
        const game = fakeGame();
        const type = soldier(game, { fraidycat: false, fearless: true, panic: 40 });
        hit(game, type);
        expect(type.panicTrait.frames).toBe(40);
        const ability = soldier(game, { fraidycat: false, abilities: [VeteranAbility.FEARLESS], panic: 40 });
        hit(game, ability);
        expect(ability.panicTrait.frames).toBe(40);
        // Control: without either, the same hit sets 100.
        const plain = soldier(game, { fraidycat: false, panic: 40 });
        hit(game, plain);
        expect(plain.panicTrait.frames).toBe(100);
        // The attackerless branch reads the same test.
        expect(crush.nextPanicFrames(40, { attacker: false, fraidycat: false, fearless: true, level: HealthLevel.Red })).toBe(40);
    });

    test('AC-13: a hit with no attacker adds 12, 25 or 50 at green, yellow or red health', () => {
        const cases: [number, number][] = [[100, 12], [51, 12], [50, 25], [26, 25], [25, 50], [5, 50]];
        for (const [hpAfter, added] of cases) {
            const game = fakeGame();
            const unit = soldier(game, { panic: 7, hitPoints: hpAfter + 1 });
            hit(game, unit, null, 1);
            expect([hpAfter, unit.panicTrait.frames]).toEqual([hpAfter, 7 + added]);
        }
        // A house with no attacker object (a gas cloud) is attackerless too.
        const game = fakeGame();
        const gas = soldier(game, { panic: 0 });
        hit(game, gas, { player: { name: 'p' } }, 1);
        expect(gas.panicTrait.frames).toBe(12);
        // An attacker hit at a counter of 100 or more takes the same branch.
        const game2 = fakeGame();
        const high = soldier(game2, { fraidycat: false, panic: 150, hitPoints: 20 });
        hit(game2, high, eastAttacker(), 1);
        expect(high.panicTrait.frames).toBe(200);
    });

    test('AC-14: a sum above 300 stores 300', () => {
        const game = fakeGame();
        const unit = soldier(game, { panic: 290, hitPoints: 11 });
        hit(game, unit, null, 1);
        expect(unit.panicTrait.frames).toBe(300);
        expect(crush.nextPanicFrames(299, { attacker: false, fraidycat: false, fearless: false, level: HealthLevel.Green })).toBe(300);
    });

    test('AC-15: an attackerless hit on an idle AI Fraidycat queues one ScatterTask with no coordinate', () => {
        const game = fakeGame();
        const unit = soldier(game);
        hit(game, unit, null, 1);
        const tasks = unit.unitOrderTrait.getTasks();
        expect(tasks).toHaveLength(1);
        expect(tasks[0]).toBeInstanceOf(ScatterTask);
        expect(awayFrom(tasks[0])).toBeUndefined();
        expect(unit.panicTrait.frames).toBe(12);
    });
});

describe('the panic tick of 0x5200B0', () => {
    function idleCivilian(o: InfOpts = {}) {
        const game = fakeGame();
        return { game, unit: soldier(game, o) };
    }

    test('AC-16: the tick lowers the counter by one unless the type is Fearless', async () => {
        const { game, unit } = idleCivilian({ fraidycat: false });
        const trait = await panicTrait(10);
        trait[NotifyTick.onTick](unit, game);
        expect(trait.frames).toBe(9);
        const zero = await panicTrait(0);
        zero[NotifyTick.onTick](unit, game);
        expect(zero.frames).toBe(0);
        const fearless = idleCivilian({ fraidycat: false, fearless: true });
        const held = await panicTrait(10);
        held[NotifyTick.onTick](fearless.unit, fearless.game);
        expect(held.frames).toBe(10);
    });

    test('AC-17: the infantryman reports isPanicked while the counter is at least 200', async () => {
        const unit = Object.create(Infantry.prototype);
        unit.panicTrait = await panicTrait(200);
        expect(unit.isPanicked).toBe(true);
        unit.panicTrait.frames = 199;
        expect(unit.isPanicked).toBe(false);
    });

    test('AC-18: a standing, task-free Fraidycat above 50 queues one ScatterTask per idle tick', async () => {
        const { game, unit } = idleCivilian();
        const trait = await panicTrait(52);
        trait[NotifyTick.onTick](unit, game);
        expect(trait.frames).toBe(51);
        expect(scatterTasks(unit)).toHaveLength(1);
        expect(awayFrom(scatterTasks(unit)[0])).toBeUndefined();
        // It now has a task: the next tick queues no second one.
        trait[NotifyTick.onTick](unit, game);
        expect(scatterTasks(unit)).toHaveLength(1);
    });

    test('AC-18: no run while moving, deployed, falling, busy or not a Fraidycat', async () => {
        const cases: InfOpts[] = [
            { moving: true },
            { stance: StanceType.Deployed },
            { stance: StanceType.Paradrop },
            { fraidycat: false },
        ];
        for (const o of cases) {
            const { game, unit } = idleCivilian(o);
            const trait = await panicTrait(200);
            trait[NotifyTick.onTick](unit, game);
            expect([o, scatterTasks(unit).length]).toEqual([o, 0]);
        }
    });

    test('1.6b-2b-2 review 1: a Fraidycat on a standing Sleep, Harmless or Sticky mission still runs (0x5200B0 reads no mission; Scatter ends in QueueMission(Move), c:239893)', async () => {
        const { StandingMissionTask } = await import('@/game/gameobject/task/StandingMissionTask');
        const { Mission } = await import('@/game/type/Mission');
        for (const mission of [Mission.Sleep, Mission.Harmless, Mission.Sticky] as const) {
            const { game, unit } = idleCivilian();
            unit.unitOrderTrait.addTask(new StandingMissionTask(mission));
            const trait = await panicTrait(52);
            trait[NotifyTick.onTick](unit, game);
            expect([mission, scatterTasks(unit).length]).toEqual([mission, 1]);
        }
    });

    test('AC-19: at 50 or less the tick queues no ScatterTask', async () => {
        for (const start of [51, 50, 0]) {
            const { game, unit } = idleCivilian();
            const trait = await panicTrait(start);
            trait[NotifyTick.onTick](unit, game);
            expect([start, scatterTasks(unit).length]).toEqual([start, 0]);
        }
    });
});

describe('who the directed scatter reaches', () => {
    test('AC-20: a Fraidycat=yes vehicle takes only the scattersFromDamage step', () => {
        const game = fakeGame();
        const ai = soldier(game, { kind: 'vehicle' });
        hit(game, ai);
        expect(scatterTasks(ai)).toHaveLength(1);
        expect(awayFrom(scatterTasks(ai)[0])).toBeUndefined();
        // A human house with PlayerScatter=no and no SCATTER: the generic step refuses it.
        const human = soldier(game, { kind: 'vehicle', house: 'human' });
        hit(game, human);
        expect(scatterTasks(human)).toHaveLength(0);
    });

    test('AC-21: one hit queues at most one ScatterTask, and the directed one wins', () => {
        const game = fakeGame();
        const unit = soldier(game);
        hit(game, unit);
        const tasks = unit.unitOrderTrait.getTasks();
        expect(tasks).toHaveLength(1);
        expect(awayFrom(tasks[0])).toEqual(centre(14, 10));
        hit(game, unit);
        expect(scatterTasks(unit)).toHaveLength(1);
    });
});
