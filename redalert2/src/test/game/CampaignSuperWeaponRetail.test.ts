import { expect, test } from 'bun:test';
import type { TeamType } from '@/game/team/TeamTypes';

test('3.3e AC-11 sov02smd line 56 lands a vehicle beside an enemy building', async () => {
    const { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } = await import('@/test/support/headlessGame');
    const { createCampaignGameOpts } = await import('@/game/gameopts/CampaignGameOpts');
    const { createTeam, resolveTeamOwner } = await import('@/game/team/Team');
    const { ObjectType } = await import('@/engine/type/ObjectType');
    const { SuperWeaponType } = await import('@/game/type/SuperWeaponType');
    const { nearByLocation } = await import('@/game/map/nearByLocation');
    const engine = await loadHeadlessEngine(locateGameRes().dir!);
    const name = 'sov02smd.map';
    const mapFile = loadMapFile(engine, name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'campaign-superweapon',
        timestamp: 1_765_670_400_000, localPlayerName: mapFile.basic.player,
    });
    try {
        game.start();
        const buildings = game.world.getAllObjects().filter((b: any) => b.isBuilding() && game.map.isWithinBounds(b.tile));
        const sphere = [...game.rules.superWeaponRules.values()].find(r => r.type === SuperWeaponType.ChronoSphere);
        for (const type of game.teamData!.teamTypes as readonly TeamType[]) {
            if (type.isGlobal) continue;
            const index = type.script?.lines.findIndex(l => l.action === 56) ?? -1;
            if (index < 0) continue;
            const owner = resolveTeamOwner(game, type);
            const entry = type.taskForce?.entries.find(e => e.type === ObjectType.Vehicle);
            if (!owner || !entry) continue;
            const rules = game.rules.getObject(entry.typeName, entry.type);
            const targetName = game.rules.getBuildingNameByIndex(type.script!.lines[index].argument & 0xffff);
            const base = buildings.find((b: any) => b.owner === owner);
            if (!base || !targetName) continue;
            const source = nearByLocation(game, base.tile, rules.speedType);
            if (!source) continue;
            // Stage the intended enemy structure if its construction depends on earlier triggers.
            let target = buildings.find((b: any) => b.name === targetName && b.owner === game.localPlayer);
            if (!target) {
                const anchor = buildings.find((b: any) => b.owner !== owner &&
                    Math.max(Math.abs(b.tile.rx - source.rx), Math.abs(b.tile.ry - source.ry)) > 25);
                if (!anchor) continue;
                target = game.createObject(ObjectType.Building, targetName);
                const { width, height } = target.getFoundation();
                const tile = nearByLocation(game, anchor.tile, rules.speedType, -1, width, height);
                if (!tile) {
                    target.dispose();
                    continue;
                }
                target.placeFinished();
                game.changeObjectOwner(target, game.localPlayer);
                game.spawnObject(target, tile);
            }
            Object.assign(owner, { enemyHouse: target.owner });
            const house = base.owner;
            house.powerTrait.power = Math.max(house.powerTrait.power, house.powerTrait.drain);
            house.superWeaponsTrait.add(game.createSuperWeapon(sphere.name, house, true));
            const team = createTeam(game, type, owner, true)!;
            const unit = game.createUnitForPlayer(rules, owner);
            game.spawnObject(unit, source);
            expect(team.addMember(unit)).toBe(true);
            team.countStrength();
            team.isRunning = team.isHasBeen = true;
            team.isUnderStrength = team.isReforming = false;
            team.cursor = index - 1;
            team.stepCompleted = true;
            team.update();
            expect(team.cursor).toBe(index);
            expect(team.stepCompleted).toBe(true);
            const chosen: any = team.missionTarget;
            expect(chosen?.name).toBe(targetName);
            expect(chosen.owner).toBe(target.owner);
            const centre = team.targetTile(chosen)!;
            const distance = () => Math.max(Math.abs(unit.tile.rx - centre.rx), Math.abs(unit.tile.ry - centre.ry));
            expect(distance()).toBeGreaterThan(8);
            for (let tick = 1; tick <= game.rules.general.chronoDelay + 3; tick++) {
                game.update();
                if (unit.isSpawned && distance() <= 4) return;
            }
            throw new Error(`Line 56 left the vehicle ${distance()} cells from ${targetName}`);
        }
        throw new Error('No sov02smd team with a vehicle and line 56');
    } finally {
        game.dispose();
    }
}, 300_000);
