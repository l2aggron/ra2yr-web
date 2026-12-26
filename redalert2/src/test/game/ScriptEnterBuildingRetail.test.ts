import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { EventType } from '@/game/event/EventType';
import { ObjectType } from '@/engine/type/ObjectType';
import { nearByLocation } from '@/game/map/nearByLocation';
import type { TeamType } from '@/game/team/TeamTypes';
import { createTeam, resolveTeamOwner } from '@/game/team/Team';
import { openMission } from '@/test/support/missionRun';

async function opening() {
    const game = await openMission('all06umd');
    try {
        const parliament = game.world.getAllObjects().find((b: any) => b.name === 'CALOND04')!;
        const locks: boolean[] = [];
        game.events.subscribe(EventType.TriggerInputLock, (e: any) => locks.push(e.locked));
        const manager = game.triggers as any;
        const execute = manager.executeActions;
        let lost = false;
        manager.executeActions = function(instance: any, ...args: any[]) {
            if (instance.trigger.name === 'Player Loses') lost = true;
            return execute.call(this, instance, ...args);
        };
        let guests: string[] = [];
        for (let tick = 1; tick <= 6000; tick++) {
            game.update();
            if (tick === 2500) guests = parliament.garrisonTrait.units.map((u: any) => u.name).sort();
        }
        return { guests, hp: parliament.healthTrait.getHitPoints(), owner: parliament.owner.name,
            locks, lost, defeated: game.localPlayer.defeated, hash: game.getHash() };
    } finally {
        game.dispose();
    }
}

test('AC-9..12,14 Parliament receives the delegation and returns control at speed 6', async () => {
    const first = await opening();
    expect(first.guests).toEqual([
        ...Array(4).fill('E1'), 'PENTGEN', 'PENTGEN', 'PRES', 'PRES', 'RMNV', ...Array(12).fill('SSRV'),
    ]);
    expect(first.hp).toBe(5000);
    expect(first.owner).toBe('Neutral');
    expect(first.locks).toContain(true);
    expect(first.locks.at(-1)).toBe(false);
    expect(first.lost).toBe(false);
    expect(first.defeated).toBe(false);
    expect((await opening()).hash).toBe(first.hash);
}, 600_000);

test('AC-13 a sov04dmd Garrison Team enters its allied waypoint building', async () => {
    const game = await openMission('sov04dmd');
    try {
        const type = game.teamData!.teamTypes.find((t: TeamType) => !t.isGlobal && t.name.includes('_Garrison Team')) as TeamType;
        const index = type.script!.lines.findIndex(l => l.action === 1);
        const tile = game.map.getTileAtWaypoint(type.script!.lines[index].argument);
        const building = game.map.tileOccupation.getObjectsOnTile(tile).find((o: any) => o.isBuilding());
        const owner = resolveTeamOwner(game, type)!;
        const rules = game.rules.getObject('INIT', ObjectType.Infantry);
        const team = createTeam(game, type, owner, true)!;
        const unit = game.createUnitForPlayer(rules, owner);
        game.spawnObject(unit, nearByLocation(game, tile, rules.speedType)!);
        expect(building.owner.isNeutral).toBe(true);
        expect(game.isAlliedWithObject(unit, building)).toBe(true);
        expect(team.addMember(unit)).toBe(true);
        team.countStrength();
        team.isRunning = team.isHasBeen = true;
        team.isUnderStrength = team.isReforming = false;
        team.cursor = index - 1;
        team.update();
        for (let i = 0; i < 900 && !unit.limboData; i++) game.update();
        expect(building.garrisonTrait.units.includes(unit)).toBe(true);
    } finally {
        game.dispose();
    }
}, 300_000);
