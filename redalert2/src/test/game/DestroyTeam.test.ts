import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { createTeam } from '@/game/team/Team';
import { TriggerExecutorFactory } from '@/game/trigger/TriggerExecutorFactory';
import { E1, fakeGame, house, inf, teamType } from './teamFakes';

function fixture() {
    const a = house('a'), b = house('b');
    const type = teamType([E1(2)], { max: -1 });
    const other = teamType([E1(1)], { id: 'OTHER' });
    const game = fakeGame([a, b], { teamTypes: [type, other] });
    Object.assign(game.teamData!, { findTeamType: (id: string) => [type, other].find(t => t.id === id) });
    const team = createTeam(game, type, a)!;
    const unit = inf(a);
    expect(team.addMember(unit)).toBe(true);
    function fire(id = type.id) {
        const executor = new TriggerExecutorFactory().create({ type: 5, params: [0, id] }, {});
        executor!.execute(game as any);
    }
    return { game, type, other, a, b, team, unit, fire };
}

test('1.7b AC-20 all houses', () => {
    const { game, type, other, a, b, fire } = fixture();
    createTeam(game, type, a);
    createTeam(game, type, b);
    const survivor = createTeam(game, other, b);
    fire('UNKNOWN');
    expect(game.teams).toHaveLength(4);
    fire();
    expect(game.teams).toHaveLength(1);
    expect(game.teams[0] === survivor).toBe(true);
});

test('1.7b AC-21 members live', () => {
    const { unit, fire } = fixture();
    fire();
    expect(unit.team === undefined && unit.isSpawned && !unit.isDestroyed).toBe(true);
});

test('1.7b AC-22 passenger stays', () => {
    const { unit, fire } = fixture();
    unit.isSpawned = false;
    unit.unitOrderTrait.calls.length = 0;
    fire();
    expect(unit.team === undefined && !unit.isSpawned && !unit.isDestroyed).toBe(true);
    expect(unit.unitOrderTrait.calls).toEqual([]);
});
