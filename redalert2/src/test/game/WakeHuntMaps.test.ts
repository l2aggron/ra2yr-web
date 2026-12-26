import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { isEnslaved } from '@/game/gameobject/unit/isEnslaved';
import { describe, expect, test } from 'bun:test';
import { createCampaignGameOpts } from '@/game/gameopts/CampaignGameOpts';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { actionHouse } from '@/game/trigger/triggerHouse';
import { Mission } from '@/game/type/Mission';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const resources = locateGameRes();
const name = 'all02umd.map';

describe.skipIf(!resources.dir)('3.2b ALL02', () => {
    let engine: ReturnType<typeof loadHeadlessEngine> | undefined;
    async function start(triggerName: string) {
        engine ??= loadHeadlessEngine(resources.dir!);
        const mapFile = loadMapFile(await engine, name);
        const game = await createHeadlessGame({
            mapFile, gameOpts: createCampaignGameOpts(name, 6), localPlayerName: mapFile.basic.player,
            gameId: 'wake-hunt-test', timestamp: 1_765_670_400_000,
        });
        game.start();
        const manager = game.triggers;
        const instance = [...manager.triggerInstances.values()].find(i => i.trigger.name === triggerName);
        expect(instance).toBeDefined();
        manager.setTriggerEnabled(instance.trigger.id, true);
        return { game, instance, fire: () => manager.forceTrigger(instance.trigger.id, game) };
    }

    test('AC-13 Wakeup_Prisoners ends Sleep for its prisoners', async () => {
        const { instance, fire } = await start('Wakeup_Prisoners');
        const asleep = (obj: any) => obj.unitOrderTrait?.getCurrentTask()?.getMission() === Mission.Sleep;
        const prisoners = [...instance.attached].filter(obj => obj.isSpawned && asleep(obj));
        expect(prisoners.length).toBeGreaterThan(0);
        fire();
        expect(prisoners.filter(asleep)).toHaveLength(0);
    }, 120000);

    test('AC-14 Main_Yuri_Hunt puts armed units on Hunt with repeatable hashes', async () => {
        async function run() {
            const { game, instance, fire } = await start('Main_Yuri_Hunt');
            const action = instance.trigger.actions.find((a: any) => a.type === 6);
            const house = actionHouse<any>(Number(action.params[1]), instance, game.getAllPlayers());
            const armed = house.getOwnedObjects().filter((unit: any) =>
                unit.isSpawned && !unit.isBuilding() && !isEnslaved(unit) && unit.attackTrait && unit.healthTrait.health > 0);
            expect(armed.length).toBeGreaterThan(0);
            const starts = armed.map((unit: any) => unit.tile);
            fire();
            expect(house.allToHunt).toBe(true);
            for (const unit of armed) {
                expect(unit.unitOrderTrait.getTasks().some((task: any) => task instanceof HuntTask)).toBe(true);
            }
            for (let tick = 0; tick < 300; tick++) game.update();
            const moved = armed.filter((unit: any, i: number) =>
                unit.isSpawned && !unit.isDestroyed && unit.owner === house &&
                (unit.tile.rx !== starts[i].rx || unit.tile.ry !== starts[i].ry));
            expect(moved.length).toBeGreaterThan(0);
            return game.getHash();
        }
        const first = await run();
        expect(await run()).toBe(first);
    }, 240000);
});