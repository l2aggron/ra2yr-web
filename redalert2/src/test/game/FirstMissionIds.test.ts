import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { TagRepeatType } from '@/data/map/tag/TagRepeatType';
import { TriggerReader } from '@/data/map/trigger/TriggerReader';
import { ObjectType } from '@/engine/type/ObjectType';
import { Alliances } from '@/game/Alliances';
import { Game } from '@/game/Game';
import { Player } from '@/game/Player';
import { EventType } from '@/game/event/EventType';
import { HouseAngerTrait } from '@/game/trait/HouseAngerTrait';
import { TriggerConditionFactory } from '@/game/trigger/TriggerConditionFactory';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { harness, trigger } from './triggerHarness';

const reader: any = new TriggerReader();
const section = (line: string) => ({ entries: [['T', line]] });
function action(type: number, code = 0, last = 'A') {
    return reader.readActions(section(`1,${type},${code},8,0,0,0,0,${last}`)).actions.get('T')[0];
}

test('1.9a AC-1', () => {
    const list = reader.readEvents(section('3,4,0,8,60,2,1,NACNST,61,2,0,GACNST')).events.get('T');
    expect(list.map((e: any) => e.type)).toEqual([4, 60, 61]);
    expect(list[1].params).toEqual([2, '1', 'NACNST']);
});
test('1.9a AC-2', () => {
    for (const code of [5, 9, 11]) {
        expect(action(9, code, '90').params[6]).toBe(90);
        expect(action(9, code, 'none').params[6]).toBe(0);
    }
});
test('1.9a AC-3', () => {
    expect(action(9, 0, 'CA').params[6]).toBe(78);
});

function scene(repeat = TagRepeatType.Repeat, kind = 4) {
    const t = trigger({ id: 'T', repeat, events: [{ type: kind, params: [0, 99] }] });
    const obj = { id: 42, tag: t.tag, isTechno: () => true, isVehicle: () => false,
        isSpawned: true, isDestroyed: false, owner: {}, tile: {}, tileElevation: 2 };
    const h = harness([t], { objects: [obj], startTick: 1 });
    const human = {};
    const edge = {};
    const view = { visible: false, reads: 0 };
    h.context.localPlayer = human;
    h.context.map.tileOccupation = { calculateTilesForGameObject: () => [obj.tile, edge] };
    h.context.mapShroudTrait = { getPlayerShroud: (player: unknown) => ({
        isShrouded(tile: unknown, height: number) {
            view.reads++;
            return player !== human || tile !== edge || !view.visible || height !== 2;
        },
    }) };
    return { ...h, view, obj, human };
}
test('1.9a AC-4', () => {
    const h = scene();
    h.step();
    h.view.visible = true;
    h.step();
    expect(h.fired).toEqual([['T', 2]]);
});
for (const team of [false, true]) {
    test(`1.9a AC-4 first seen before taking a ${team ? 'team' : 'map'} tag`, () => {
        const h = scene();
        const tag = h.obj.tag;
        h.manager.tagChanged(h.obj, tag, undefined);
        h.step();
        h.view.visible = true;
        h.step();
        const next = team ? h.manager.createTeamTag(tag.id) : tag;
        expect(next).toBeDefined();
        h.manager.tagChanged(h.obj, undefined, next);
        h.step();
        expect(h.fired).toEqual([]);
        expect(h.manager.debugGetState().discovered).toEqual([42]);
    });
}
test('1.9a AC-7 a visible building changes hands', () => {
    const h = scene();
    Object.assign(h.obj, { owner: h.human, isBuilding: () => true });
    h.view.visible = true;
    h.step();
    h.obj.owner = {};
    h.step();
    expect(h.fired).toEqual([]);
});
test('1.9a AC-7 a foreign PlayerControl house', () => {
    const h = scene();
    h.obj.owner = { isInPlayerControl: true };
    h.step();
    h.view.visible = true;
    h.step();
    expect(h.fired).toEqual([['T', 2]]);
});
test('1.9a AC-5', () => {
    const h = scene();
    for (const visible of [false, true, true, false, true]) {
        h.view.visible = visible;
        h.step();
    }
    expect(h.fired).toEqual([['T', 2]]);
});
test('1.9a AC-6', () => {
    const h = scene();
    h.view.visible = true;
    h.step();
    h.step();
    expect(h.fired).toEqual([]);
    expect(h.manager.debugGetState().discovered).toEqual([42]);
});
test('1.9a AC-7', () => {
    const h = scene();
    h.obj.owner = h.human;
    h.step();
    h.view.visible = true;
    h.step();
    expect(h.fired).toEqual([]);
});
test('1.9a AC-8', () => {
    const h = scene(TagRepeatType.OnceAny);
    h.step();
    h.obj.isDestroyed = true;
    h.emit({ type: EventType.ObjectDestroy, target: h.obj, attackerInfo: { player: h.human } });
    h.step();
    expect(h.fired).toEqual([['T', 2]]);
});
test('1.9a AC-9 a campaign without event 4 skips discovery', () => {
    const h = scene(TagRepeatType.Repeat, 6);
    h.view.visible = true;
    h.step();
    expect(h.view.reads).toBe(0);
    expect(h.manager.debugGetState().discovered).toBeUndefined();
});
test('1.9a AC-9', () => {
    const h = scene();
    h.context.isCampaign = false;
    h.step();
    h.view.visible = true;
    h.step();
    expect(h.view.reads).toBe(0);
    expect(h.fired).toEqual([]);
});

const yard = { type: ObjectType.Building, name: 'NACNST' };
function exists(players: Player[], kind: number, threshold: number, name = yard.name) {
    const game = { getAllPlayers: () => players, rules: {
        hasObject: (id: string, type: number) => id === yard.name && type === yard.type,
    } };
    const condition: any = new TriggerConditionFactory().create({ type: kind, params: [2, threshold, name] }, {});
    condition.init(game);
    return condition.check(game);
}
test('1.9a AC-10', () => {
    const a = new Player('A'), b = new Player('B');
    a.addOwnedObject({ ...yard } as any);
    b.addOwnedObject({ ...yard, limboData: {} } as any);
    expect(exists([a, b], 60, 2)).toBe(true);
    expect(exists([a, b], 60, 3)).toBe(false);
});
for (const threshold of [0, -1]) {
    test(`1.9a AC-10 P2=${threshold} needs any techno`, () => {
        const p = new Player('A');
        expect(exists([p], 60, threshold)).toBe(false);
        p.addOwnedObject({ type: ObjectType.Vehicle, name: 'HTNK' } as any);
        expect(exists([p], 60, threshold)).toBe(true);
        expect(exists([p], 60, threshold, 'missing')).toBe(false);
    });
}
test('1.9a AC-11', () => {
    const p = new Player('A');
    const items = [{ rules: { ...yard, name: 'GACNST' }, quantity: 1 }, { rules: yard, quantity: 4 }];
    p.production = { getAllQueues: () => [{ getFirst: () => items[0] }] } as any;
    expect(exists([p], 60, 1)).toBe(false);
    expect(exists([p], 60, 0)).toBe(true);
    items.shift();
    expect(exists([p], 60, 1)).toBe(true);
    expect(exists([p], 60, 2)).toBe(false);
    expect(exists([p], 61, 0)).toBe(false);
});
test('1.9a AC-12', () => {
    const p = new Player('A');
    expect(exists([p], 61, 0)).toBe(true);
    p.addOwnedObject({ ...yard } as any);
    expect(exists([p], 61, 5)).toBe(false);
});
test('1.9a AC-13', () => {
    for (const kind of [60, 61]) expect(exists([], kind, 0, 'nacnst')).toBe(false);
});

function pair(passive?: string, isCampaign = false) {
    const house = (name: string, id: number) => new Player(name, { id, isPassive: () => name === passive } as any);
    const a = house('YuriCountry', 9), b = house('Russians', 8);
    a.addAngerNode(b);
    b.addAngerNode(a);
    const civilian = house('Civilian', 10);
    const playerList = { getAll: () => [a, b, civilian] };
    const alliances = new Alliances(playerList as any);
    const changes: unknown[] = [];
    const game = Object.assign(Object.create(Game.prototype), {
        playerList, alliances, getAllPlayers: playerList.getAll, getCivilianPlayer: () => civilian, isCampaign,
        traits: { filter: () => [new HouseAngerTrait()] },
        events: { dispatch: (event: unknown) => changes.push(event) },
        rules: { combatDamage: {}, getWarhead: () => ({}) },
    });
    function run(type: number) {
        const executor: any = new TriggerExecutorFactory().create(action(type), {});
        executor.execute(game, [], { house: a, eventHouse: undefined });
    }
    return { a, b, alliances, changes, run, civilian, game };
}
test('1.9a AC-14', () => {
    const { a, b, run, changes } = pair();
    run(38);
    expect([a.angerToward(b), b.angerToward(a), changes.length]).toEqual([1, 1, 0]);
});
for (const passive of ['YuriCountry', 'Russians']) {
    test(`1.9a AC-14 MakeEnemy skips passive ${passive} outside campaigns`, () => {
        const { a, b, game, alliances, changes } = pair(passive);
        alliances.makeAlly(a, b);
        alliances.makeAlly(b, a);
        game.makeEnemy(a, b);
        expect([a.angerToward(b), changes.length]).toEqual([0, 0]);
        expect(alliances.isAlliedWith(a, b)).toBe(true);
        expect(alliances.isAlliedWith(b, a)).toBe(true);
        game.isCampaign = true;
        game.makeEnemy(a, b);
        expect(alliances.isAlliedWith(a, b)).toBe(false);
    });
}
test('1.9a AC-15', () => {
    const { a, b, run, alliances, changes } = pair();
    alliances.makeAlly(a, b);
    alliances.makeAlly(b, a);
    run(38);
    expect([alliances.isAlliedWith(a, b), alliances.isAlliedWith(b, a)]).toEqual([false, false]);
    expect([a.angerToward(b), b.angerToward(a), changes.length]).toEqual([1, 1, 1]);
    expect(a.enemyHouse).toBeUndefined();
    expect(b.enemyHouse).toBe(a);
});
test('1.9a AC-16', () => {
    for (const reverse of [false, true]) {
        const { a, b, run, alliances, changes } = pair();
        const [from, to] = reverse ? [b, a] : [a, b];
        alliances.makeAlly(from, to);
        run(38);
        expect(alliances.isAlliedWith(from, to)).toBe(false);
        expect(alliances.isAlliedWith(to, from)).toBe(false);
        expect(from.enemyHouse).toBeUndefined();
        expect(to.enemyHouse).toBe(from);
        expect(changes).toHaveLength(0);
    }
});
test('1.9a AC-17', () => {
    const { a, b, run } = pair();
    run(38);
    expect(a.enemyHouse).toBe(b);
});
test('1.9a AC-18', () => {
    const { a, b, run, civilian } = pair();
    function unit(owner: Player, original: Player) {
        const obj = { type: ObjectType.Vehicle, name: 'HTNK', owner, isBuilding: () => false, isDestroyed: false,
            mindControllableTrait: { getOriginalOwner: () => original, repointOriginalOwner: (next: Player) => { original = next; } },
            healthTrait: { health: 1, getHitPoints: () => 1, inflictDamage: () => { obj.isDestroyed = true; } } };
        owner.addOwnedObject(obj as any);
        return obj;
    }
    const targets = [unit(b, b), unit(a, b), unit(b, a)];
    run(119);
    expect(targets.map(obj => obj.isDestroyed)).toEqual([true, false, false]);
    expect(targets[1].mindControllableTrait.getOriginalOwner()).toBe(civilian);
});
test('1.9a AC-19', () => {
    const { b, run } = pair();
    run(119);
    expect(b.defeated).toBe(false);
});
test('1.9a AC-20', () => {
    const { a, b, run } = pair();
    run(3);
    expect([a.productionBegun, b.productionBegun]).toEqual([false, true]);
});
test('1.9a AC-21', () => {
    const { b, run } = pair();
    expect(b.aiTriggersActive).toBe(false);
    run(74);
    expect(b.aiTriggersActive).toBe(true);
    run(75);
    expect(b.aiTriggersActive).toBe(false);
});
test('1.9a AC-22', () => {
    const { b, run } = pair();
    const initial = b.getHash();
    run(74);
    const ai = b.getHash();
    run(75);
    expect(b.getHash()).toBe(initial);
    run(3);
    expect(new Set([initial, ai, b.getHash()]).size).toBe(3);
    const h = scene();
    const hidden = scene();
    h.view.visible = true;
    h.step();
    hidden.step();
    expect(h.manager.getHash()).not.toBe(hidden.manager.getHash());
});
