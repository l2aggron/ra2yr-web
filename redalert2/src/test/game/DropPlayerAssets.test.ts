import { expect, test } from 'bun:test';
import { lossGame } from './lossHarness';
import { DockTrait } from '@/game/gameobject/trait/DockTrait';
import { DropPlayerAction } from '@/game/action/DropPlayerAction';
import { ResignGameAction } from '@/game/action/ResignGameAction';
import { AllianceStatus } from '@/game/Alliances';
import { Player } from '@/game/Player';
import { ObjectType } from '@/engine/type/ObjectType';
import { IniFile } from '@/data/IniFile';
import { WarheadRules } from '@/game/rules/WarheadRules';

function match(mustAlly = true, allyChangeAllowed = false) {
    const { game, soviet: lost, allied: first, spawn } = lossGame();
    lost.isAi = first.isAi = false;
    lost.credits = 101;
    game.playerList.addPlayer(new Player('Enemy', { id: 6, isPassive: () => false } as any, 6));
    game.rules.mpDialogSettings = { mustAlly, allyChangeAllowed };
    game.rules.combatDamage = { c4Warhead: 'Super' };
    const ini = new IniFile('[Super]\nVerses=100%,100%,100%,100%,100%,100%,100%,100%,100%,100%,100%');
    game.rules.getWarhead = (name: string) => new WarheadRules(ini.getSection(name) as any);
    const ally = (player: Player) => game.alliances.setAlliance(lost, player, AllianceStatus.Formed);
    const action = new DropPlayerAction(game, first.name);
    action.player = lost;
    return { game, lost, first, spawn, ally, drop: () => action.process() };
}

function fixedTeam() {
    const setup = match();
    const best = new Player('Best', { id: 5, isPassive: () => false } as any, 5);
    best.isAi = false;
    best.score = 50;
    setup.game.playerList.addPlayer(best);
    setup.ally(setup.first);
    setup.ally(best);
    return { ...setup, best };
}

test('fixed teams: the best ally gets the army', () => {
    const { lost, best, spawn, drop } = fixedTeam();
    const tank = spawn('MTNK', lost);
    const passenger = spawn('E1', lost);
    passenger.limboData = { container: tank };
    drop();
    expect(tank.owner.name).toBe(best.name);
    expect(passenger.owner.name).toBe(best.name);
    expect(lost.getOwnedObjects(true)).toHaveLength(0);
});

test('fixed teams: the credits are split', () => {
    const { first, best, drop } = fixedTeam();
    drop();
    expect([first.credits, best.credits]).toEqual([51, 50]);
});

for (const [name, mode] of [
    ['a computer ally gets nothing', 'ai'],
    ['a defeated ally gets nothing', 'defeated'],
    ['free for all', 'ffa'],
    ['alliances may change: a formed ally gets nothing', 'change'],
    ['no fixed teams: a formed ally gets nothing', 'loose'],
    ['an ally who dropped in the same turn gets nothing', 'dropped'],
    ['an ally who resigned in the same turn gets nothing', 'resigned'],
] as const) {
    test(name, () => {
        const { first, lost, ally, spawn, drop } = match(mode !== 'ffa' && mode !== 'loose', mode === 'change');
        if (mode !== 'ffa') ally(first);
        first.isAi = mode === 'ai';
        first.defeated = mode === 'defeated';
        first.dropped = mode === 'dropped';
        first.resigned = mode === 'resigned';
        const tank = spawn('MTNK', lost);
        drop();
        expect(tank.isDestroyed).toBe(true);
        expect(first.credits).toBe(0);
    });
}

for (const Leave of [DropPlayerAction, ResignGameAction]) {
    test(`${Leave.name}: two allies leave in one turn, the third gets everything once`, () => {
        const { game, lost, first, best, spawn } = fixedTeam();
        game.alliances.setAlliance(best, first, AllianceStatus.Formed);
        const tank = spawn('MTNK', lost);
        // The second record of `best` hands nothing over again.
        for (const player of [best, lost, best]) {
            const action = new Leave(game, first.name);
            action.player = player;
            action.process();
        }
        expect(tank.owner.name).toBe(first.name);
        expect([first.credits, best.credits, lost.credits]).toEqual([101, 0, 0]);
    });
}

test('a hand-over is not a kill', () => {
    const { game, lost, first, best, spawn, drop } = fixedTeam();
    const building = spawn('GAPOWR', lost);
    // DockTrait transfers the aircraft inside the building's owner-change callback.
    const aircraft = spawn('ORCA', lost);
    const dock = new DockTrait(building, game.map.tiles, 1, []);
    const guest = spawn('MTNK', first);
    Object.assign(dock, { unitsByDockNumber: [aircraft, guest] });
    building.addTrait(dock);
    best.setJustBuilt(ObjectType.Building, 42);
    drop();
    expect(aircraft.owner.name).toBe(best.name);
    expect(guest.owner.name).toBe(best.name);
    expect(building.owner.name).toBe(best.name);
    expect([best.score, best.getUnitsKilled(), best.getJustBuilt(ObjectType.Building)]).toEqual([50, 0, 42]);
});
