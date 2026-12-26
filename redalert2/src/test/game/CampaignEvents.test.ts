import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { Game } from '@/game/Game';
import { Player } from '@/game/Player';
import { PowerTrait } from '@/game/player/trait/PowerTrait';
import { TriggerConditionFactory } from '@/game/trigger/TriggerConditionFactory';
import { SelectUnitsAction } from '@/game/action/SelectUnitsAction';
import { OrderActionContext } from '@/game/action/OrderActionContext';
import { events, harness, trigger } from './triggerHarness';
import { TagRepeatType } from '@/data/map/tag/TagRepeatType';

test('campaign AC-1 AC-2 full power uses the value house and holds without one', () => {
    const power: any = new PowerTrait({});
    const check = (output: number, drain: number, present = true, blackoutFrames = 0) => {
        Object.assign(power, { power: output, drain, blackoutFrames });
        power.updateLevel({ traits: { filter: () => [] }, events: { dispatch() {} } });
        const condition: any = new TriggerConditionFactory().create(events([58, 8])[0], {})!;
        condition.init({ getAllPlayers: () => present ? [{ country: { id: 8 }, powerTrait: power }] : [] } as any);
        return condition.check();
    };
    expect([check(99, 100), check(100, 100), check(0, 0), check(0, 100, false)])
        .toEqual([false, true, true, true]);
    expect([check(100, 100, true, 10), check(0, 0, true, 10)]).toEqual([false, true]);
});

test('campaign AC-3 AC-4 AC-5 selection raises once per new id in input order, including neutrals', () => {
    const player = new Player('A', { id: 0, isPassive: () => false } as any);
    const objects = [player, { country: { id: 1 } }].map((owner, id) => ({
        id, owner, rules: { selectable: true }, tag: { id: id + '-tag' }, isTechno: () => true,
    }));
    const h = harness(objects.map(({ id }) => trigger({
        id: String(id), events: events([33, 0], [37, 64]), repeat: TagRepeatType.Repeat,
    })), { objects });
    const select = new SelectUnitsAction({
        triggers: h.manager, world: { hasObjectId: (id: number) => id in objects },
        getObjectById(id: number) {
            if (!(id in objects)) throw new Error('stale selection');
            return objects[id];
        },
    }, new OrderActionContext());
    select.player = player;
    player.getOwnedObjectById = (id) => Number(id) === 0 ? objects[0] as any : undefined;
    const run = (...ids: number[]) => { select.unitIds = ids; select.process(); };
    h.manager.raiseEvent(h.manager.holderTag.get(objects[0]), 4, [], h.context, objects[0]);
    expect(h.fired).toEqual([]);
    const before = player.getHash();
    run(1, 0, 1);
    expect(h.fired.map(([id]) => id)).toEqual(['1', '0']);
    expect(player.getHash()).not.toBe(before);
    run(0, 1, 999);
    run(0);
    run(1, 0);
    expect(h.fired.map(([id]) => id)).toEqual(['1', '0', '1']);
});

test('campaign AC-3 shroud clears selection history for every issuer before the next click', () => {
    const player = new Player('A', { id: 0, isPassive: () => false } as any);
    const unit = { id: 7, isTechno: () => true, owner: {} };
    let raises = 0;
    const game = {
        getCombatants: () => [player], world: { hasObjectId: () => true },
        getObjectById: () => unit, triggers: { raiseSelected() { raises++; } },
        mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: () => true }) },
        map: { tileOccupation: { calculateTilesForGameObject: () => [{}] } },
    };
    const select = new SelectUnitsAction(game, new OrderActionContext());
    select.player = player;
    select.unitIds = [7];
    select.process();
    select.process();
    expect(raises).toBe(1);
    Game.prototype.clearShroudedSelections.call(game as any);
    select.process();
    expect(raises).toBe(2);
});

test('campaign AC-3 debug fields expose nonempty selection history', () => {
    const player = new Player('A', { id: 0, isPassive: () => false } as any);
    expect(player.debugGetFields()).not.toHaveProperty('previousSelection');
    player.previousSelection = [3, 7];
    expect(player.debugGetFields().previousSelection).toEqual([3, 7]);
});

test('campaign AC-6 disabled force target runs only after enable', () => {
    const h = harness([trigger({ id: 'T', disabled: true, events: events([13, 10]) })]);
    h.manager.forceTrigger('T', h.context);
    expect(h.fired).toEqual([]);
    h.manager.setTriggerEnabled('T', true);
    h.manager.forceTrigger('T', h.context);
    expect(h.fired.length).toBe(1);
});
