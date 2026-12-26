import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { createCampaignGameOpts } from '../gameopts/CampaignGameOpts';
import { SuperWeaponType as SW } from '../type/SuperWeaponType';
import { SuperWeaponsTrait } from '../trait/SuperWeaponsTrait';
import { ObjectType } from '@/engine/type/ObjectType';
import { nearByLocation } from '../map/nearByLocation';
import { SpeedType } from '../type/SpeedType';
import { fireSuperWeapons } from './fireSuperWeapons';

const { dir } = locateGameRes();

test.skipIf(!dir)('AC-12 all03 AI launches at a player building without Set_Nuke_Time', async () => {
    const name = 'all03umd.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(dir!), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), localPlayerName: mapFile.basic.player,
        gameId: 'superweapon-target-test', timestamp: 1000,
    });
    game.start();
    const house = game.triggers.triggerInstances.get('0AFF8D8C').house;
    const player = game.localPlayer;
    expect(house.isAi).toBe(true);
    // Stage a player yard without relying on the mission's opening forces.
    const origin = game.map.getTileAtWaypoint(364);
    const site = nearByLocation(game, origin, SpeedType.Foot, -1, 4, 4);
    expect(site).toBeDefined();
    const yard = game.createObject(ObjectType.Building, 'GACNST');
    yard.placeFinished();
    game.changeObjectOwner(yard, player);
    game.spawnObject(yard, site);
    house.enemyHouse = player;
    const weapons = house.superWeaponsTrait;
    expect(weapons.superWeaponTarget).toBeUndefined();
    const nuke = weapons.getAll().find((w: any) => w.rules.type === SW.MultiMissile);
    nuke.chargeTicks = 1;
    nuke.update(game);
    expect(nuke.canFire()).toBe(true);
    fireSuperWeapons(house, game);
    expect(nuke.canFire()).toBe(false);
    const effect = game.traits.get(SuperWeaponsTrait).debugGetState().effects.find((e: any) =>
        e.type === SW.MultiMissile && e.owner === house.name);
    expect(effect).toBeDefined();
    const tile = game.map.tiles.getByMapCoords(effect.tileRx, effect.tileRy);
    expect(game.map.getGroundObjectsOnTile(tile).some((o: any) => o.isBuilding() && o.owner === player)).toBe(true);
}, 180000);
