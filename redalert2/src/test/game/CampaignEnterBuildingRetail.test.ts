import { expect, test } from 'bun:test';
import type { TeamType } from '@/game/team/TeamTypes';

// Stage one member of a map TeamType beside a real building. Skip earlier
// lines and trigger prerequisites, then run the team step and the walk.
for (const name of ['sov04dmd.map', 'all05umd.map']) {
    test(`AC-11 ${name} building entry repeats at the same tick and hash`, async () => {
        const { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } = await import('@/test/support/headlessGame');
        const { createCampaignGameOpts } = await import('@/game/gameopts/CampaignGameOpts');
        const { createTeam, resolveTeamOwner } = await import('@/game/team/Team');
        const { ObjectType } = await import('@/engine/type/ObjectType');
        const { nearByLocation } = await import('@/game/map/nearByLocation');
        const engine = await loadHeadlessEngine(locateGameRes().dir!);
        async function replay() {
            const mapFile = loadMapFile(engine, name);
            const game = await createHeadlessGame({
                mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'campaign-entry',
                timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
            });
            try {
                game.start();
                const buildings = game.world.getAllObjects().filter((b: any) => b.isBuilding());
                for (const type of game.teamData!.teamTypes as readonly TeamType[]) {
                    if (type.isGlobal) continue;
                    const index = type.script?.lines.findIndex(l => l.action === 64 || l.action === 62) ?? -1;
                    if (index < 0) continue;
                    const line = type.script!.lines[index];
                    const owner = resolveTeamOwner(game, type);
                    const entry = type.taskForce?.entries.find(e => e.type === ObjectType.Infantry &&
                        (line.action === 62 || game.rules.getObject(e.typeName, e.type).occupier));
                    if (!owner || !entry) continue;
                    const rules = game.rules.getObject(entry.typeName, entry.type);
                    const building = buildings.find((b: any) => line.action === 64
                        ? b.owner.isNeutral && b.garrisonTrait?.canBeOccupied() && !b.garrisonTrait.units.length &&
                            game.map.isWithinBounds(b.tile)
                        : b.owner === owner && b.absorbTrait && b.absorbTrait.units.length < b.rules.passengers &&
                            (!b.poweredTrait || b.poweredTrait.isTurnedOn()));
                    if (!building) continue;
                    const tile = nearByLocation(game, building.tile, rules.speedType);
                    if (!tile) continue;
                    const team = createTeam(game, type, owner, true)!;
                    const unit = game.createUnitForPlayer(rules, owner);
                    game.spawnObject(unit, tile);
                    expect(team.addMember(unit)).toBe(true);
                    team.countStrength();
                    team.isRunning = team.isHasBeen = true;
                    team.isUnderStrength = team.isReforming = false;
                    team.cursor = index - 1;
                    team.update();
                    expect(team.cursor).toBe(index);
                    expect(team.stepCompleted).toBe(true);
                    expect(unit.team).toBeUndefined();
                    for (let tick = 1; tick <= 900; tick++) {
                        game.update();
                        const inside = buildings.find((b: any) =>
                            (line.action === 64 ? b.garrisonTrait : b.absorbTrait)?.units.includes(unit));
                        if (inside) return { tick, action: line.action, id: inside.id, hash: game.getHash() };
                    }
                    throw new Error(`${name} line ${line.action} did not put ${entry.typeName} inside`);
                }
                throw new Error(`No matching team and building on ${name}`);
            } finally {
                game.dispose();
            }
        }
        const first = await replay();
        expect(await replay()).toEqual(first);
    }, 300_000);
}
