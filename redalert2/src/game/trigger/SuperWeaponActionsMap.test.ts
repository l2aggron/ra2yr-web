import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { createCampaignGameOpts } from '../gameopts/CampaignGameOpts';
import { ProjectileState } from '../gameobject/Projectile';
import { SuperWeaponType } from '../type/SuperWeaponType';

const { dir } = locateGameRes();

test.skipIf(!dir)('AC-12 all03 Set_Nuke_Time lands a nuclear payload at waypoint 364', async () => {
    const name = 'all03umd.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(dir!), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), localPlayerName: mapFile.basic.player,
        gameId: 'superweapon-actions-test', timestamp: 1000,
    });
    game.start();
    const target = game.map.getTileAtWaypoint(364);
    expect(target).toBeDefined();
    const id = '0AFF8D8C';
    const instance = game.triggers.triggerInstances.get(id);
    expect(instance.trigger.name).toBe('Set_Nuke_Time');
    game.triggers.forceTrigger(id, game);
    const weapons = instance.house.superWeaponsTrait;
    expect(weapons.superWeaponTarget).toBe(target);
    const nuke = weapons.getAll().find((w: any) => w.rules.type === SuperWeaponType.MultiMissile);
    expect(nuke.rechargeTicks).toBe(4500);
    // The first charge was already running when 132 changed the next duration.
    const deadline = game.currentTick + nuke.chargeTicks + 1200;
    for (let tick = game.currentTick; tick < deadline; tick++) {
        game.update();
        const impact = game.world.getAllObjects().find((obj: any) =>
            obj.isNuke && obj.state === ProjectileState.Impact && obj.detonationHouse() === instance.house);
        if (impact) {
            expect(impact.tile).toBe(target);
            return;
        }
    }
    throw Error('No nuclear impact by tick ' + deadline);
}, 180000);
