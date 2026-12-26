import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { ObjectType } from '@/engine/type/ObjectType';
import { DeployOrder } from '@/game/order/DeployOrder';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const gameRes = locateGameRes();
test.skipIf(!gameRes.dir)('AC-6 SCHP stays deployed until ordered and starts folding on that order', async () => {
    const { Engine } = await import('@/engine/Engine');
    const { Rules } = await import('@/game/rules/Rules');
    const { NO_TEAM_ID } = await import('@/game/gameopts/constants');
    const { AiDifficulty } = await import('@/game/gameopts/GameOpts');
    const engine = await loadHeadlessEngine(gameRes.dir!);
    const mapFile = loadMapFile(engine, 'xeb5.map');
    const countries = new Rules(Engine.rules!).getMultiplayerCountries().map((country: any) => country.name);
    const game = await createHeadlessGame({
        mapFile,
        gameOpts: {
            gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
            buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
            multiEngineer: false, noDogEngiKills: false, mapName: 'xeb5.map', mapTitle: 'xeb5.map', mapDigest: '',
            mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
            humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
            aiPlayers: [{ difficulty: AiDifficulty.Brutal, countryId: countries.indexOf('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }, undefined, undefined],
        } as any,
        gameId: 'siege-chopper', timestamp: 1_765_670_400_000, localPlayerName: 'Human',
    });
    game.start();
    const owner = game.getCombatants().find((p: any) => !p.isAi);
    const unit = game.createUnitForPlayer(game.rules.getObject('SCHP', ObjectType.Vehicle), owner);
    const start = game.map.startingLocations[owner.startLocation];
    game.spawnObject(unit, game.map.tiles.getByMapCoords(start.x + 3, start.y + 3));
    const trait = unit.deployerTrait;
    trait.setDeployed(true);
    const step = (ticks: number) => { for (let i = 0; i < ticks; i++) game.update(); };
    step(100);
    expect(trait.isDeployed()).toBe(true);
    expect(trait.isTransitioning()).toBe(false);
    const order = () => unit.unitOrderTrait.addOrder(new DeployOrder(game, false).set(unit, undefined), false);
    order();
    step(1);
    expect(trait.isTransitioning()).toBe(true);
    expect(trait.getDeployTransition()).toEqual({ reverse: true, elapsedTicks: 1 });
    order();
    step(79);
    expect(trait.getDeployTransition()).toEqual({ reverse: true, elapsedTicks: 80 });
    step(2);
    expect(trait.isDeployed()).toBe(false);
    expect(trait.isTransitioning()).toBe(false);
}, 30000);
