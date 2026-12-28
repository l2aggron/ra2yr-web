import { test, expect } from 'bun:test';
import { attackSides, observeAttack } from './retailAttack.mjs';
import { tileInView } from './botMatch.mjs';

test('AC-15 group and atomic selection', () => {
    expect(attackSides()).toEqual(['Americans', 'Russians', 'YuriCountry']);
    expect(attackSides('Russians')).toEqual(['Russians']);
    expect(() => attackSides('unknown')).toThrow();
});

test('AC-15 contact camera', () => {
    const camera = { pan: { x: 0, y: 0 }, viewport: { width: 100, height: 100 }, zoom: 1 };
    expect(tileInView(camera, [0, 0, 0])).toBe(true);
    expect(tileInView(camera, [10, 0, 0])).toBe(false);
});

for (const [name, foundation, reach] of [['a unit', undefined, 6], ['a yard of 4x4', { width: 4, height: 4 }, 9]])
test('AC-15 living team vehicle, first hit and vehicle hit at ' + name, () => {
    let hit;
    const bot = { isAi: true };
    const target = { tile: { rx: 0, ry: 0 }, isSpawned: true, getFoundation: foundation && (() => foundation) };
    const me = target.owner = { getOwnedObjects: () => [target] };
    const unit = { name: 'tank', owner: bot, type: 2, tile: { rx: reach, ry: 0 }, isSpawned: false };
    const type = { name: 'rush', isGlobal: true };
    const game = {
        currentTick: 0, teams: [{ owner: bot, type, members: [unit] }], teamData: { teamTypes: [type] },
        getCombatants: () => [me, bot], events: { subscribe: (_, callback) => { hit = callback; } },
        mapShroudTrait: { getPlayerShroud: () => ({ isShrouded: () => false }) },
    };
    const debug = { game, localPlayer: me, worldScene: {
        cameraPan: { getPan: () => ({}) }, cameraZoom: { getZoom: () => 1 }, viewport: {},
    } };
    const record = {};
    const sample = observeAttack({ debug, record, vehicle: 2, damage: 1 });
    const strike = obj => hit({ attacker: { obj }, target, damageHitPoints: 2 });
    sample();
    strike(unit);
    unit.isSpawned = true;
    for (const change of [{ isDestroyed: true }, { isDestroyed: false, type: 1 }, { type: 2, owner: me },
        { owner: bot, tile: { rx: reach + 1, ry: 0 } }]) {
        Object.assign(unit, change);
        sample();
        expect(!!record.contact).toBe(false);
    }
    unit.tile.rx = reach;
    game.currentTick = 10;
    sample();
    expect(record.teams).toEqual([{ tick: 0, team: 'rush', members: ['tank'] }]);
    expect(record.contact).toMatchObject({ tick: 10, distance: 6, team: 'rush', unit: 'tank', global: true });
    strike({ owner: me, name: 'friendly' });
    strike({ owner: bot, name: 'soldier' });
    strike(unit);
    expect(record.damage.attacker).toBe('soldier');
    expect(record.vehicleDamage.attacker).toBe('tank');
});
