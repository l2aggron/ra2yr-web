import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test, spyOn } from 'bun:test';
import { PointerType } from '@/engine/type/PointerType';
import { ObjectType } from '@/engine/type/ObjectType';
import { AttackOrder } from '@/game/order/AttackOrder';
import { Mission } from '@/game/type/Mission';
import { replaceMission } from '@/game/gameobject/task/StandingMissionTask';
import { AttackMoveTask } from '@/game/gameobject/task/move/AttackMoveTask';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const gameRes = locateGameRes();
async function battle(allied: boolean) {
    const { Engine } = await import('@/engine/Engine');
    const { Rules } = await import('@/game/rules/Rules');
    const { NO_TEAM_ID } = await import('@/game/gameopts/constants');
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
            humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID },
                { name: 'Ally', countryId: countries.indexOf('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }],
            aiPlayers: [undefined, undefined],
        } as any,
        gameId: 'airstrike-friendly', timestamp: 1_765_670_400_000, localPlayerName: 'Human',
    });
    game.start();
    const near = (game: any, player: any, dx: number, dy: number) => {
        const starts: { x: number; y: number }[] = game.map.startingLocations;
        const start = starts[player.startLocation];
        const mx = starts.reduce((sum, s) => sum + s.x, 0) / starts.length;
        const my = starts.reduce((sum, s) => sum + s.y, 0) / starts.length;
        const tile = game.map.tiles.getByMapCoords(start.x + (mx >= start.x ? dx : -dx), start.y + (my >= start.y ? dy : -dy));
        if (!tile) {
            throw new Error(`no tile at ${dx},${dy} from start location ${player.startLocation}`);
        }
        return tile;
    };

    const [owner, ally] = game.getCombatants();

    game.alliances.makeAlly(owner, ally);
    game.alliances.makeAlly(ally, owner);
    const building = game.createObject(ObjectType.Building, 'TESLA');
    game.changeObjectOwner(building, allied ? ally : owner);
    game.spawnObject(building, near(game, owner, 9, 5));
    const boris = game.createUnitForPlayer(game.rules.getObject('BORIS', ObjectType.Infantry), owner);
    game.spawnObject(boris, near(game, owner, 5, 5));
    game.update();
    const target = game.createTarget(building, building.tile);
    return { game, boris, building, target, destination: near(game, owner, 5, 14) };
}

for (const allied of [false, true]) {
    const side = allied ? 'allied' : 'own';
    test.skipIf(!gameRes.dir)(side + ' AC-1,5 only forced attack selects Flare', async () => {
        const { game, boris, target } = await battle(allied);
        try {
            expect(new AttackOrder(game).set(boris, target).isValid()).toBe(false);
            const order = new AttackOrder(game, { forceAttack: true });
            order.set(boris, target);
            expect(boris.attackTrait.selectWeaponVersus(boris, target, game, true)?.rules.name).toBe('Flare');
            expect(order.isValid()).toBe(true);
        } finally { game.dispose(); }
    }, 120000);

    test.skipIf(!gameRes.dir)(side + ' AC-2,3 Flare starts a strike and MiGs damage the building', async () => {
        const { game, boris, building, target } = await battle(allied);
        try {
            const health = building.healthTrait;
            const order = new AttackOrder(game, { forceAttack: true });
            order.set(boris, target);
            boris.unitOrderTrait.addTask(order.process()[0]);
            const air = boris.airstrikeTrait;
            for (let i = 0; i < 100 && !air.isOnMission(); i++) game.update();
            expect(air.getTarget() === building).toBe(true);
            const fires = air.getPlanes().map((p: any) => spyOn(p.obj.primaryWeapon, 'fire'));
            for (let i = 0; i < 600 && health.health === 100; i++) game.update();
            expect(fires.some((f: any) => f.mock.calls.some(([shot]: any[]) => shot.obj === building))).toBe(true);
            expect(health.health).toBeLessThan(100);
        } finally { game.dispose(); }
    }, 120000);
}

test.skipIf(!gameRes.dir)('AC-4 control and cursor AC-2: the same tower becomes hostile', async () => {
    const { game, boris, building, target } = await battle(true);
    try {
        game.alliances.makeEnemy(boris.owner, building.owner);
        const order = new AttackOrder(game);
        order.set(boris, target);
        expect(order.isValid()).toBe(true);
        expect(order.getPointerType(false, [boris])).toBe(PointerType.PsychicReveal);
        const attack = boris.attackTrait;
        // The passive armor and threat gates run after weapon choice.
        const choices = spyOn(attack, 'chosenWeapon');
        attack.scanForTarget(boris, attack.selectDefaultWeapon(boris), game);
        const index = choices.mock.calls.findIndex(([, obj]) => obj === building);
        expect(index).toBeGreaterThanOrEqual(0);
        expect(choices.mock.results[index].value.rules.name).toBe('Flare');
    } finally { game.dispose(); }
}, 120000);

for (const mode of ['idle', 'guard', 'area guard', 'attack-move']) {
    test.skipIf(!gameRes.dir)('AC-4 no friendly acquisition on ' + mode, async () => {
        const { game, boris, building, destination } = await battle(true);
        try {
            if (mode === 'guard') replaceMission(boris, Mission.Guard, game);
            if (mode === 'area guard') replaceMission(boris, Mission.AreaGuard, game);
            if (mode === 'attack-move') boris.unitOrderTrait.addTask(new AttackMoveTask(game, destination, false));
            const attack = boris.attackTrait;
            const scans = spyOn(attack, 'scanTechnosAround');
            const targeting = boris.secondaryWeapon.targeting;
            expect(targeting.canTarget(building, building.tile, game, false, true)).toBe(false);
            expect(targeting.canTarget(building, building.tile, game, true, false)).toBe(true);
            for (let i = 0; i < 90; i++) game.update();
            expect(scans.mock.results.some(r => r.value.includes(building))).toBe(true);
            expect(boris.airstrikeTrait.getTarget()).toBeUndefined();
            expect(building.healthTrait.health).toBe(100);
        } finally { game.dispose(); }
    }, 120000);
}
