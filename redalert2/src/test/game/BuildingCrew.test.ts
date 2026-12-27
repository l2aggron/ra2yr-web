import { expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { openMission } from '@/test/support/missionRun';
import { ObjectType } from '@/engine/type/ObjectType';
import { CrewedTrait } from '@/game/gameobject/trait/CrewedTrait';
import { NotifyDestroy } from '@/game/gameobject/trait/interface/NotifyDestroy';
import { NotifySell } from '@/game/gameobject/trait/interface/NotifySell';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { SUB_CELLS } from '@/game/gameobject/infantry/subCells';
import { DestroyBuildingsExecutor } from '@/game/trigger/executor/DestroyBuildingsExecutor';
import { EVENT_HOUSE_VALUE } from '@/game/trigger/triggerHouse';

async function scene(name = 'YAPOWR', vehicle = false, recapture = false, placed = false) {
    const game: any = await openMission('all06umd');
    const owner = game.getPlayerByName('YuriCountry');
    const target = game.createObject(vehicle ? ObjectType.Vehicle : ObjectType.Building, name);
    game.changeObjectOwner(target, owner);
    const other = game.getWorld().getAllObjects().find((o: any) => o.isInfantry() && !game.isAlliedWithObject(target, o));
    target.position.tile = other.tile;
    if (recapture || placed) game.spawnObject(target, other.tile);
    if (recapture) {
        game.changeObjectOwner(target, other.owner);
        game.changeObjectOwner(target, owner);
    }
    const cells = [0, 1, 2, 3, 4].map(rx => ({ rx, ry: 0 }));
    game.map.tiles.getInRectangle = () => cells;
    game.map.isWithinBounds = () => true;
    game.map.terrain.getPassableSpeed = () => 1;
    // A dying building still occupies its own foundation.
    game.map.terrain.findObstacles = () => [{ obj: target }];
    game.sellTrait.computeRefundValue = () => 1500;
    const men: any[] = [];
    game.spawnObject = (man: any, tile: any) => {
        if (man.isInfantry()) men.push({ man, cell: tile.rx });
    };
    const calls: number[][] = [];
    const rolls: number[] = [];
    game.generateRandomInt = (min: number, max: number) => {
        calls.push([min, max]);
        return rolls.shift() ?? min;
    };
    const trait = new CrewedTrait();
    const sell = () => trait[NotifySell.onSell](target, game);
    const destroy = () => trait[NotifyDestroy.onDestroy](target, game, undefined, false);
    const tasks = () => men.map(({ man }) => man.unitOrderTrait.getTasks().map((t: any) => t.constructor));
    const names = () => men.map(({ man }) => man.name);
    return { game, owner, target, other, cells, men, calls, rolls, sell, destroy, tasks, names };
}

test('AC-1 Yuri sales use ThirdCrew and clamp refund / 750', async () => {
    const s = await scene();
    for (const [refund, count] of [[0, 1], [1499, 1], [1500, 2], [6000, 5]]) {
        s.game.sellTrait.computeRefundValue = () => refund;
        s.men.length = 0;
        s.sell();
        expect(s.names()).toEqual(Array(count).fill('INIT'));
        expect(s.men.every(({ man }) => man.healthTrait.getHitPoints() === man.rules.strength)).toBe(true);
    }
    s.game.rules.general.crew.thirdSurvivorDivisor = 0;
    s.men.length = 0;
    s.sell();
    expect(s.names()).toEqual([]);
});

test('AC-2 recapture still doubles the divisor and disables yard rolls', async () => {
    const s = await scene('YACNST', false, true);
    s.sell();
    expect(s.names()).toEqual(['INIT']);
    expect(s.calls).toEqual([[0, 4]]);
    s.calls.length = 0;
    s.destroy();
    expect(s.calls).toEqual(Array(5).fill([0, 8]));
});

test('AC-3 a sale rerolls a second engineer at the 25 percent boundary', async () => {
    const s = await scene('YACNST');
    s.rolls.push(24, 24, 25, 0, 0);
    s.sell();
    expect(s.names()).toEqual([s.game.rules.general.engineer, 'INIT']);
    expect(s.calls).toEqual([[0, 99], [0, 99], [0, 99], [0, 4], [0, 3]]);
});

test('AC-3 a sale ends when [General] names one type without the Engineer flag for the engineer and the crew', async () => {
    const s = await scene('YACNST');
    s.game.rules.general.engineer = s.game.rules.general.crew.thirdCrew = 'INIT';
    s.game.sellTrait.computeRefundValue = () => 2250;
    // The old name test looped here for ever; a fourth roll fails the test instead.
    let yardRolls = 0;
    const roll = s.game.generateRandomInt;
    s.game.generateRandomInt = (min: number, max: number) => {
        if (max === 99 && ++yardRolls > 3) throw new Error('the crew was rolled again');
        return roll(min, max);
    };
    s.sell();
    expect(s.names()).toEqual(['INIT', 'INIT', 'INIT']);
});

test('AC-4 armed crew roll Technician independently below 15', async () => {
    const s = await scene('GAPILL');
    s.rolls.push(14, 15, 0, 0);
    s.sell();
    expect(s.names()).toEqual(['CTECH', 'INIT']);
    expect(s.calls).toEqual([[0, 99], [0, 99], [0, 4], [0, 3]]);
});

test('AC-5 destruction skips blocked cells without spending crew and permits two engineers', async () => {
    const s = await scene('YACNST');
    s.game.map.terrain.getPassableSpeed = (tile: any) => Number(tile !== s.cells[1]);
    const before = new Set(s.owner.getOwnedObjects(true));
    s.rolls.push(2, 1, 24, 1, 24, 10, 1, 24, 20);
    s.destroy();
    const added = s.owner.getOwnedObjects(true).filter((obj: any) => !before.has(obj));
    expect(added.map((obj: any) => obj.id)).toEqual(s.men.map(({ man }) => man.id));
    expect(s.men.map(({ cell }) => cell)).toEqual([2, 3]);
    expect(s.names()).toEqual(Array(2).fill(s.game.rules.general.engineer));
    expect(s.calls).toEqual([[0, 2], [0, 2], [0, 99], [0, 2], [0, 99], [5, 75], [0, 2], [0, 99], [5, 75]]);
});

test('AC-6 destroyed crew roll health from five through strength', async () => {
    const s = await scene();
    s.rolls.push(1, 38);
    s.destroy();
    expect(s.men.map(({ man }) => man.healthTrait.getHitPoints())).toEqual([38]);
    expect(s.calls).toEqual([[0, 2], [5, s.men[0].man.rules.strength], ...Array(4).fill([0, 2])]);
});

test('AC-7 a computer hunts and a human scatters', async () => {
    const s = await scene();
    for (const ai of [true, false]) {
        s.owner.isAi = ai;
        s.rolls.push(1, 10);
        s.destroy();
    }
    expect(s.tasks()).toEqual([[HuntTask], [ScatterTask]]);
});

test('AC-8 a pending charge redirects crew to its planter', async () => {
    const s = await scene('YACNST');
    s.target.c4ChargeTrait.setCharge(10, { obj: s.other, player: s.other.owner });
    s.rolls.push(1, 25, 10);
    s.destroy();
    expect(s.tasks()).toEqual([[AttackTask]]);
    expect(s.calls).toEqual([[0, 1], [0, 99], [5, s.men[0].man.rules.strength], ...Array(4).fill([0, 1])]);
});

test('AC-8 a timed C4 detonation skips the crew roll', async () => {
    const s = await scene('YAPOWR', false, false, true);
    s.target.c4ChargeTrait.setCharge(1, { obj: s.other, player: s.other.owner });
    s.target.c4ChargeTrait[NotifyTick.onTick](s.target, s.game);
    expect(s.target.isDestroyed).toBe(true);
    expect(s.calls).not.toContainEqual([0, 2]);
    expect(s.names()).toEqual([]);
});

for (const dead of [true, false]) {
    test('AC-8 normal orders when the planter is ' + (dead ? 'dead' : 'in transport'), async () => {
        const s = await scene();
        s.owner.isAi = false;
        s.target.c4ChargeTrait.setCharge(10, { obj: s.other, player: s.other.owner });
        if (dead) s.other.isDestroyed = true;
        else s.other.limboData = { transport: {} };
        s.rolls.push(1, 10);
        s.destroy();
        expect(s.calls[0]).toEqual([0, dead ? 2 : 1]);
        expect(s.tasks()).toEqual([[ScatterTask]]);
        expect(s.target.c4ChargeTrait.hasCharge()).toBe(true);
    });
}

test('AC-9 action 120 destroys a computer Yuri base without rolling for crew', async () => {
    const s = await scene('YAPOWR', false, false, true);
    s.owner.isAi = true;
    s.owner.getOwnedObjects = () => [s.target];
    const action = new DestroyBuildingsExecutor({ params: [0, EVENT_HOUSE_VALUE] }, {});
    action.execute(s.game, [], { house: s.owner, eventHouse: s.owner });
    expect(s.target.isDestroyed).toBe(true);
    expect(s.calls).not.toContainEqual([0, 2]);
    expect(s.names()).toEqual([]);
});

test('AC-9 defeated houses consume no crew rolls', async () => {
    const s = await scene();
    s.target.owner = s.game.localPlayer;
    s.target.owner.defeated = true;
    s.destroy();
    expect(s.calls).toEqual([]);
    expect(s.names()).toEqual([]);
});

test('AC-10 vehicle escape gates one injured guard or hunter and excludes transports', async () => {
    const s = await scene('MTNK', true);
    s.game.rules.general.crew.crewEscape = 0.5;
    s.rolls.push(50, 49, 15, 10, 49, 14, 12);
    s.destroy();
    for (const ai of [false, true]) {
        s.owner.isAi = ai;
        s.destroy();
    }
    expect(s.names()).toEqual(['INIT', 'CTECH']);
    expect(s.tasks()).toEqual([[], [HuntTask]]);
    expect(s.men.map(({ man }) => man.healthTrait.getHitPoints())).toEqual([10, 12]);
    const half = s.men.map(({ man }) => Math.floor(man.rules.strength / 2));
    expect(s.calls).toEqual([[0, 99], [0, 99], [0, 99], [5, half[0]], [0, 99], [0, 99], [5, half[1]]]);
    s.calls.length = 0;
    s.target.rules.passengers = 1;
    s.destroy();
    expect(s.calls).toEqual([]);
});

for (const full of [false, true]) {
    test('AC-5 ' + (full ? 'a full cell refuses the man' : 'an occupied sub-cell leaves room beside it'), async () => {
        const s = await scene();
        const before = s.owner.getOwnedObjects(true).length;
        s.game.map.terrain.findObstacles = (_node: any, man: any) =>
            full || man.position.desiredSubCell === SUB_CELLS[0] ? [{ obj: s.other }] : [];
        s.rolls.push(1, 10);
        s.destroy();
        expect(s.men.map(({ man }) => man.position.desiredSubCell)).toEqual(full ? [] : [SUB_CELLS[1]]);
        expect(s.owner.getOwnedObjects(true)).toHaveLength(before + Number(!full));
    });
}

test('AC-10 a moving tank leaves its man in a free sub-cell', async () => {
    const s = await scene('MTNK', true);
    s.target.moveTrait.isMoving = () => true;
    s.game.map.terrain.findObstacles = (_node: any, man: any) =>
        man.position.desiredSubCell === SUB_CELLS[0] ? [{ obj: s.other }] : [];
    s.rolls.push(0, 15, 10);
    s.destroy();
    expect(s.men.map(({ man }) => man.position.desiredSubCell)).toEqual([SUB_CELLS[1]]);
});

test('AC-10 a vehicle of a defeated house still rolls for its man', async () => {
    const s = await scene('MTNK', true);
    s.owner.defeated = true;
    s.rolls.push(0, 15, 10);
    s.destroy();
    expect(s.men).toHaveLength(1);
});

test('AC-10 a vehicle marked on a bridge that is gone leaves its man on the ground', async () => {
    const s = await scene('MTNK', true);
    s.target.onBridge = true;
    s.game.map.tileOccupation.getBridgeOnTile = () => undefined;
    s.rolls.push(0, 15, 10);
    s.destroy();
    expect(s.men.map(({ man }) => [man.onBridge, man.position.tileElevation])).toEqual([[false, 0]]);
});

test('AC-10 a bridge crewman stands on the deck', async () => {
    const s = await scene('MTNK', true);
    s.target.onBridge = true;
    s.game.map.tileOccupation.getBridgeOnTile = () => ({ tileElevation: 4 });
    s.rolls.push(0, 15, 10);
    s.destroy();
    expect(s.men.map(({ man }) => [man.onBridge, man.position.tileElevation])).toEqual([[true, 4]]);
});
