import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { Mission } from '@/game/type/Mission';
import { ObjectType } from '@/engine/type/ObjectType';
import { MoveInsideTask } from '@/game/gameobject/task/move/MoveInsideTask';
import { nearByLocation } from '@/game/map/nearByLocation';
import { createTeam, resolveTeamOwner } from '@/game/team/Team';
import type { TeamType } from '@/game/team/TeamTypes';
import { openMission } from '@/test/support/missionRun';

async function scene(map: string, name: string, building: string, x: number, y: number, attend = false, isolated = false) {
    const game = await openMission(map);
    try {
        const target = game.world.getAllObjects().find((b: any) =>
            b.name === building && b.tile.rx === x && b.tile.ry === y)!;
        const type = game.teamData!.teamTypes.find((t: TeamType) => !t.isGlobal && t.name === name)!;
        const owner = resolveTeamOwner(game, type)!;
        const hut = target.cabHutTrait;
        if (name === 'Bridge1_Fixer') hut.demolishBridge(game, { player: owner });
        if (attend) {
            // Let the opening attack hit before staging an intact reactor.
            for (let i = 0; i < 25; i++) game.update();
            target.healthTrait.healToFull(target, game);
        }
        const done = () => hut ? hut.canRepairBridge() === (name === 'TM_Seal')
            : building === 'GAREFN' ? target.owner === owner : target.healthTrait.health === 100;
        expect(done()).toBe(attend);
        const team = createTeam(game, type, owner, true)!;
        const rules = game.rules.getObject(type.taskForce!.entries[0].typeName, ObjectType.Infantry);
        const unit = game.createUnitForPlayer(rules, owner);
        let start = nearByLocation(game, target.tile, rules.speedType)!;
        if (isolated) {
            const islands = game.map.terrain.getIslandIdMap(rules.speedType, true, false);
            const home = islands.get(start, false);
            // Across the water on all02umd, after the bridge has fallen.
            start = game.map.tiles.getByMapCoords(123, 43)!;
            expect(home).toBeDefined();
            expect(islands.get(start, false)).toBeDefined();
            expect(islands.get(start, false)).not.toBe(home);
        }
        game.spawnObject(unit, start);
        expect(team.addMember(unit)).toBe(true);
        team.countStrength();
        team.isRunning = team.isHasBeen = true;
        team.isUnderStrength = team.isReforming = false;
        if (isolated) {
            const searches: number[] = [];
            const proto = MoveInsideTask.prototype as any;
            const compute = proto.computePath;
            proto.computePath = function(mover: any, locomotor: any) {
                if (mover === unit) searches.push(game.currentTick);
                return compute.call(this, mover, locomotor);
            };
            try {
                for (let i = 0; i < 180; i++) game.update();
            } finally {
                delete proto.computePath;
            }
            const period = Math.trunc(game.rules.missionControl(Mission.Capture).rate * 900);
            expect(searches.length).toBeGreaterThan(1);
            for (let i = 1; i < searches.length; i++)
                expect(searches[i] - searches[i - 1]).toBeGreaterThanOrEqual(period);
            return;
        }
        let inside = false, exited = false;
        for (let i = 0; i < 900; i++) {
            game.update();
            if (attend && !exited) {
                if (game.map.tileOccupation.isTileOccupiedBy(unit.tile, target)) inside = true;
                else if (inside && unit.isSpawned) {
                    expect(target.healthTrait.health).toBe(100);
                    exited = true;
                    target.healthTrait.setHitPoints(100);
                }
            } else if (done()) break;
        }
        if (attend) expect(exited).toBe(true);
        expect(done()).toBe(true);
        if (building === 'GAREFN') expect(owner.name).toBe('BadGuy1 House');
        return game.getHash();
    } finally {
        game.dispose();
    }
}

test('AC-3,4 engineer exits an intact reactor and returns after damage', () =>
    scene('all01umd', 'TEAM_Nuke_Repair', 'NANRCT', 55, 72, true), 180000);
test('AC-18 reactor repair', () => scene('all01umd', 'TEAM_Nuke_Repair', 'NANRCT', 55, 72), 180000);
test('AC-19,22 repeatable refinery capture', async () => {
    const run = () => scene('sov02smd', 'Refinery Grabber BG1', 'GAREFN', 178, 128);
    const first = await run();
    expect(first).toBeDefined();
    expect(await run()).toBe(first);
}, 300000);
test('AC-20 bridge repair', () => scene('all02umd', 'Bridge1_Fixer', 'CABHUT', 102, 157), 180000);
test('AC-21 bridge demolition', () => scene('sov03umd', 'TM_Seal', 'CABHUT', 69, 120), 180000);
test('water separates the engineer from the hut', () =>
    scene('all02umd', 'Bridge1_Fixer', 'CABHUT', 102, 157, false, true), 180000);
