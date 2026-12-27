import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { Object3D, Vector3 } from 'three';
import { BombClock, TntFxPlugin, isBombMarkShown } from '@/engine/renderable/entity/plugin/TntFxPlugin';
import { PointerType } from '@/engine/type/PointerType';
import { ObjectType } from '@/engine/type/ObjectType';
import { AttackOrder } from '@/game/order/AttackOrder';
import { DefaultActionHandler } from '@/gui/screen/game/worldInteraction/DefaultActionHandler';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';

const gameRes = locateGameRes();

async function minedTower() {
    const { NO_TEAM_ID } = await import('@/game/gameopts/constants');
    const engine = await loadHeadlessEngine(gameRes.dir!);
    const player = (name: string, id: number) => ({ name, countryId: 0, colorId: id, startPos: id, teamId: NO_TEAM_ID });
    const game: any = await createHeadlessGame({
        mapFile: loadMapFile(engine, 'xeb5.map'),
        gameOpts: {
            gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
            buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
            multiEngineer: false, noDogEngiKills: false, mapName: 'xeb5.map', mapTitle: 'xeb5.map', mapDigest: '',
            mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
            humanPlayers: [player('Human', 0), player('Enemy', 1)], aiPlayers: [undefined, undefined],
        } as any,
        gameId: 'disarm-cursor', timestamp: 1_765_670_400_000, localPlayerName: 'Human',
    });
    game.start();
    const [owner, enemy] = game.getCombatants();
    const start = game.map.startingLocations[owner.startLocation];
    const spawn = (object: any, d: number) => {
        const sign = (axis: 'x' | 'y') =>
            game.map.startingLocations.reduce((sum: number, s: any) => sum + s[axis], 0) / game.map.startingLocations.length >= start[axis] ? 1 : -1;
        game.spawnObject(object, game.map.tiles.getByMapCoords(start.x + sign('x') * d, start.y + sign('y') * 5));
        return object;
    };
    const tower = game.createObject(ObjectType.Building, 'TESLA');
    game.changeObjectOwner(tower, owner);
    spawn(tower, 9);
    const engineer = spawn(game.createUnitForPlayer(game.rules.getObject('ENGINEER', ObjectType.Infantry), owner), 5);
    tower.tntChargeTrait.setCharge(450, game.currentTick, { player: enemy });
    return { game, owner, tower, engineer, target: game.createTarget(tower, tower.tile) };
}

/** The real view plugin over the charge, with its art and animation stubbed. */
function drawMark(object: any, viewer: any, tick: () => number, engineerAt?: Vector3) {
    const node = new Object3D();
    const detectors = engineerAt ? [{ owner: viewer, rules: { bombSight: 4 }, position: { worldPosition: engineerAt } }] : [];
    const view = { ...viewer, isObserver: false, getOwnedObjects: () => detectors };
    detectors.forEach(d => { d.owner = view; });
    const plugin = new TntFxPlugin(object, object.tntChargeTrait, 1, { get3DObject: () => node },
        { findByObjectArt: () => ({ numImages: 8 }) }, { getObject: () => ({}) }, new BombClock(tick), view, undefined,
        () => ({ setRenderOrder() {}, create3DObject() {}, getAnimProps: () => ({ rate: 1 }), get3DObject: () => node.clone(), update() {}, dispose() {} }));
    plugin.onCreate();
    return plugin;
}

test.skipIf(!gameRes.dir)('SPEC-ALLY-13 the disarm action needs a visible bomb mark', async () => {
    const { game, owner, tower, engineer, target } = await minedTower();
    const handler: any = DefaultActionHandler.factory({}, {}, { getSelectedUnits: () => [engineer] }, owner, game.map, game, {});
    const offersDisarm = (ctrlKey = false) => {
        const action = handler.getDefaultAction(engineer, [engineer], { gameObject: tower, tile: tower.tile },
            2 /* ActionFilter.NoSelect */, false, false, { ctrlKey }, false);
        return action instanceof AttackOrder && action.getPointerType(false, [engineer] as any) === PointerType.DefuseBomb;
    };

    let tick = 0;
    const hidden = drawMark(tower, owner, () => tick);
    hidden.update(tick);
    tick = 1;
    hidden.update(tick);
    expect(isBombMarkShown(tower)).toBe(false);
    expect(offersDisarm()).toBe(false);
    // The simulation carries out an order it was given, whatever this machine shows.
    expect(new AttackOrder(game).set(engineer, target).isValid()).toBe(true);

    const seen = drawMark(tower, owner, () => tick, tower.position.worldPosition.clone());
    seen.update(tick);
    tick = 2;
    seen.update(tick);
    expect(isBombMarkShown(tower)).toBe(true);
    expect(offersDisarm()).toBe(true);
});
