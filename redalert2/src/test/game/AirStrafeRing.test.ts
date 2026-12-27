import "@/game/GameFactory";
import { expect, test } from "bun:test";
import { Building } from "@/game/gameobject/Building";
import { Vehicle } from "@/game/gameobject/Vehicle";
import { MoveState } from "@/game/gameobject/trait/MoveTrait";
import { MoveInWeaponRangeTask } from "@/game/gameobject/task/move/MoveInWeaponRangeTask";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { Vector2 } from "@/game/math/Vector2";
import { encode, restore } from "@/game/snapshot";
import { Mission } from "@/game/type/Mission";
import { MovementZone } from "@/game/type/MovementZone";
import { LocomotorType } from "@/game/type/LocomotorType";

const cell = (rx: number, ry = 30) => ({ rx, ry, z: 0 });

function fixture(draws: number[], x = 10, rot = 2) {
    const tiles = { getByMapCoords: cell };
    const game: any = {
        currentTick: 10, world: {}, gameOpts: {}, getHash: () => 1,
        rules: { tiles, attack: { rate: 0.016 }, missionControl(mission: Mission) {
            if (mission !== Mission.Attack) throw Error("Expected Attack mission");
            return this.attack;
        } },
        map: { tiles, mapBounds: { isWithinBounds: () => true },
            tileOccupation: { calculateTilesForGameObject: (tile: unknown) => [tile], getBridgeOnTile: () => undefined } },
        draws, calls: [],
        generateRandomInt(min: number, max: number) {
            this.calls.push([min, max]);
            return this.draws.shift() ?? 0;
        },
    };
    const plane = {
        rules: { movementZone: MovementZone.Fly, locomotor: LocomotorType.Aircraft, fighter: true },
        tile: cell(x), moveTrait: {}, ammo: 1, isInfantry: () => false,
        isUnit: () => true, isBuilding: () => false,
        position: { tileElevation: 2, worldPosition: { x: x * 256 + 128, z: 7808 },
            getMapPosition: () => new Vector2(x * 256 + 128, 7808) },
    };
    const weapon = { range: 6, minRange: 0, rules: {}, projectileRules: { iniRot: rot }, warhead: { rules: {} } };
    const task = game.world.task = new MoveInWeaponRangeTask(game, cell(30), false, weapon);
    function tick(at = 10) {
        game.currentTick = at;
        game.world.task.onTick(plane);
        return game.world.task.targetTile;
    }
    return { game, task, tick, weapon, plane: plane as any };
}

for (const [draw, y] of [[49, 30], [50, 32]]) {
    test(`AC-1 picks the nearest or displaced best at draw ${draw}`, () => {
        const { game, tick } = fixture([draw, 0, 2]);
        expect(tick()).toEqual(cell(25, y));
        expect(game.calls).toEqual([[0, 99], [0, 2], [0, 2]]);
    });
}

test("AC-2 holds through both waits and the two single ticks", () => {
    const { tick, game } = fixture([0, 1, 2]);
    const first = tick();
    for (let at = 11; at < 43; at++) expect(tick(at)).toBe(first);
    expect(game.calls).toHaveLength(3);
});

test("AC-3 uses Attack Rate and picks again at the deadline", () => {
    const { tick, game } = fixture([0, 1, 2, 99]);
    game.rules.attack.rate = 0.01;
    const first = tick();
    expect(tick(32)).toBe(first);
    expect(tick(33)).toEqual(cell(25, 32));
    expect(game.calls).toHaveLength(6);
});

test("AC-3 retarget picks immediately", () => {
    const { tick, task } = fixture([0]);
    tick();
    task.retarget(cell(31), false);
    expect(tick(11)).toEqual(cell(26));
});

test("AC-2 a report that the same target moved keeps the location until the deadline", () => {
    const { tick, task, game } = fixture([0]);
    const first = tick();
    task.retarget((task as any).target, false);
    expect(tick(11)).toBe(first);
    expect(game.calls).toHaveLength(3);
});

test("AC-2 a plane that arrives out of range hovers until the next pick", () => {
    const { tick, task, plane, game } = fixture([0]);
    plane.tile = tick();
    let stopped = 0;
    plane.moveTrait = { locomotor: {}, moveState: MoveState.ReachedNextWaypoint, isDisabled: () => false,
        velocity: { set: () => stopped++ } };
    task.isCloseEnoughToDest = () => false;
    game.currentTick = 20;
    expect(task.onTick(plane)).toBe(false);
    expect(stopped).toBe(1);
    expect((task as any).targetTile).toBe(plane.tile);
    expect(game.calls).toHaveLength(3);
});

test("AC-1 the ring of a 2x2 building runs round the middle of its foundation", () => {
    const { tick, task } = fixture([0]);
    const target = Object.assign(Object.create(Building.prototype), {
        position: { tile: cell(30), worldPosition: { x: 7936, y: 0, z: 7936 } }, centerTile: cell(30), getFoundation: () => ({ width: 2, height: 2 }),
    });
    task.retarget(target, false);
    // The middle is x 7936; 1280 leptons west of it is x 6656, the edge of cell 26.
    expect(tick().rx).toBe(26);
});

test("AC-4 flies outward on its own side inside the ring", () => {
    expect(fixture([0], 29).tick()).toEqual(cell(25));
});

test("AC-5 measures from a moving unit's destination", () => {
    const { game, task, tick } = fixture([0]);
    const move = new MoveTask(game, cell(45) as any, false);
    const target = Object.assign(Object.create(Vehicle.prototype), {
        position: { tile: cell(30), worldPosition: { x: 7808, z: 7808 } },
        unitOrderTrait: { getTasks: () => [move] },
    });
    task.retarget(target, false);
    expect(tick()).toEqual(cell(35));
});

test("AC-6 shrinks only an empty ring and reuses the sole best", () => {
    const { game, tick } = fixture([99]);
    game.map.mapBounds.isWithinBounds = ({ rx, ry }: ReturnType<typeof cell>) => rx === 26 && ry === 30;
    expect(tick()).toEqual(cell(26));
    expect(game.calls).toHaveLength(3);
});

test("AC-7 restores the chosen cell and the outstanding wait", () => {
    const a = fixture([99, 2, 2, 0]), b = fixture([]);
    a.tick();
    restore(b.game, encode(a.game));
    expect(b.tick(43)).toEqual(cell(25, 32));
    expect(b.game.calls).toHaveLength(3);
    expect(b.tick(44)).toEqual(cell(25));
});

test("AC-9 ROT 1 keeps the bombing approach without drawing", () => {
    const { tick, game, weapon } = fixture([], 10, 1);
    Object.assign(weapon, { getBurstsFired: () => 0 });
    expect(tick()).toEqual(cell(30));
    expect(game.calls).toEqual([]);
});
