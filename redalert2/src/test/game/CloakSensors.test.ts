import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { EntityIntersectHelper } from '@/engine/util/EntityIntersectHelper';
import { Player } from '@/game/Player';
import { SharedDetectCloakTrait } from '@/game/trait/SharedDetectCloakTrait';
import { NotifySpawn } from '@/game/trait/interface/NotifySpawn';
import { NotifyTileChange } from '@/game/trait/interface/NotifyTileChange';
import { NotifyOwnerChange } from '@/game/trait/interface/NotifyOwnerChange';
import { NotifyUnspawn } from '@/game/trait/interface/NotifyUnspawn';
import { BuildStatus } from '@/game/gameobject/BuildStatus';
import { CloakableTrait, CloakState } from '@/game/gameobject/trait/CloakableTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { ObjectCloakPlugin } from '@/engine/renderable/entity/plugin/ObjectCloakPlugin';
import { WeaponTargeting } from '@/game/WeaponTargeting';
import { WeaponType } from '@/game/WeaponType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { ObjectType } from '@/engine/type/ObjectType';
import { evaluateCandidate } from '@/game/team/greatestThreat';
import { LandType } from '@/game/type/LandType';
import { CloakSensorMap } from '@/game/player/CloakSensorMap';
import { locateGameRes } from '@/test/support/headlessGame';

const at = (rx: number, ry = 30) => ({ rx, ry });
const tiles = {
    getMapSize: () => ({ width: 64 }),
    getByMapCoords: (x: number, y: number) => x >= 0 && y >= 0 && x < 64 && y < 64 ? at(x, y) : undefined,
    getAllNeighbourTiles: () => [at(31, 31)],
};

function fixture() {
    const trait = new SharedDetectCloakTrait();
    const a = new Player('A'), b = new Player('B'), enemy = new Player('E');
    const houses = [a, b, enemy];
    const nearby: any[] = [], radar: any[] = [], events: any[] = [];
    const game: any = {
        currentTick: 0, localPlayer: a, getAllPlayers: () => houses,
        rules: { audioVisual: { conditionRed: 0.25 } },
        events: { dispatch: (e: any) => events.push(e) },
        map: { tiles, isWithinBounds: () => true, tileOccupation: { getObjectsOnTile: () => nearby } },
        alliances: { haveSharedIntel: (h: Player, o: Player) => h === o, getAllies: () => [b] },
        areFriendly: (x: any, y: any) => x.owner === y.owner, isAlliedWithObject: (x: any, y: any) => x.owner === y.owner,
        traits: { get: () => ({ addEventForPlayer: (_: any, p: Player) => radar.push(p.name) }) },
    };
    const unit = (owner: Player, x: number) => ({
        id: x, owner, tile: at(x), rules: { sensorsSight: 8, cloakingSpeed: 1, navalTargeting: 0, landTargeting: 0 },
        isTechno: () => true, isBuilding: () => false, isVehicle: () => true, isUnit: () => true,
        isInfantry: () => false, isAircraft: () => false, zone: ZoneType.Ground, healthTrait: { health: 100 },
    });
    const squid: any = unit(enemy, 30);
    const cloak = squid.cloakableTrait = new CloakableTrait(squid, 0, 9, true);
    function hide() {
        cloak.cloak(game);
        for (let i = 0; i < 5; i++) {
            game.currentTick++;
            cloak[NotifyTick.onTick](squid, game);
        }
    }
    return { a, b, enemy, houses, trait, squid, cloak, hide, unit, game, nearby, radar, events };
}

test('small AC-6 only entering beside a hostile sensor breaks cloak and alerts allies once', () => {
    const { a, enemy, trait, squid, cloak, hide, unit, game, nearby, radar, events } = fixture();
    hide();
    nearby.push({ ...unit(enemy, 31), sensorsTrait: {} }, unit(a, 31));
    const enter = () => trait[NotifyTileChange.onTileChange](squid, game, at(29));
    enter();
    nearby.push(...[1, 2].map(() => ({ ...unit(a, 31), sensorsTrait: {} })));
    game.map.isWithinBounds = () => false;
    enter();
    expect(cloak.isCloaked()).toBe(true);
    game.map.isWithinBounds = () => true;
    enter();
    expect(cloak.getCloakState()).toBe(CloakState.Uncloaking);
    expect(events.at(-1).audible).toBe(true);
    expect(radar).toEqual(['A', 'B']);
});

test('small AC-1/2/3 greatest threat follows the moving DEST disc without surfacing SQD', () => {
    const { a, trait, unit, game, hide, squid, cloak, radar } = fixture();
    sensors(a);
    game.isValidTarget = () => true;
    game.createTarget = (obj: any) => ({ obj });
    game.rules.missionControl = () => ({ noThreat: false });
    squid.type = ObjectType.Vehicle;
    squid.healthTrait.getHitPoints = () => 100;
    const dest: any = {
        ...unit(a, 25), sensorsTrait: {},
        attackTrait: {
            isFireIllegal: () => false,
            chosenWeapon: () => ({ warhead: { rules: { verses: { get: () => 1 } } } }),
            vhpThreatScore: () => 10,
        },
    };
    hide();
    trait[NotifySpawn.onSpawn](dest, game);
    const score = () => evaluateCandidate(dest, squid, 0x10, 2, undefined, false, game);
    expect(score()).toBe(10);
    dest.tile = at(42);
    trait[NotifyTileChange.onTileChange](dest, game, at(25));
    expect(score()).toBeUndefined();
    expect(cloak.isCloaked()).toBe(true);
    expect(radar).toEqual([]);
});

test('small AC-2/3/8 weapon and view follow only their own sensor on a stationary squid', () => {
    const { a, b, game, squid, hide, unit } = fixture();
    hide();
    const mesh = { visible: true };
    const plugin = new ObjectCloakPlugin(squid, a, game.alliances, { get3DObject: () => mesh });
    const weapon = new WeaponTargeting(WeaponType.Primary, { isAntiGround: true, isAntiAir: false },
        { damage: 50 }, {}, unit(a, 25) as any, { prism: { type: 'ATESLA' } });
    for (const viewer of [b, a, b]) {
        (a as any).cloakSensors = { senses: () => viewer === a };
        (b as any).cloakSensors = { senses: () => viewer === b };
        plugin.update(0);
        expect(weapon.canTarget(squid, undefined, game)).toBe(viewer === a);
        expect(mesh.visible).toBe(viewer === a);
    }
});

test('small AC-7 cloak drops unsensed attacks even for an ally with shared intel', () => {
    const { a, houses, game, squid, hide, unit } = fixture();
    game.alliances.haveSharedIntel = () => true;
    const dropped: string[] = [];
    for (const house of houses) {
        (house as any).cloakSensors = { senses: () => house === a };
        house.addOwnedObject({ ...unit(house, 25), attackTrait: {
            currentTarget: { obj: squid }, dropTarget: () => dropped.push(house.name),
            setCurrentTarget: () => {},
        } } as any);
    }
    hide();
    expect(dropped).toEqual(['B']);
});

function sensors(player: Player) {
    return player.cloakSensors = new CloakSensorMap(tiles);
}

test('small AC-4 strict disc, clipping, sparse signed hash independent of insertion', () => {
    const { a, b } = fixture();
    const x = sensors(a), y = sensors(b);
    x.add(at(0, 0), 5);
    expect(x.senses(at(3, 4))).toBe(false);
    expect(x.senses(at(3, 3))).toBe(true);
    expect(x.debugGetState().length).toBe(22);
    x.remove(at(0, 0), 5);
    expect(x.debugGetState()).toEqual([]);
    x.remove(at(5), 2);
    expect(a.getHash()).not.toBe(b.getHash());
    x.add(at(40), 3);
    y.add(at(40), 3);
    y.remove(at(5), 2);
    expect(a.getHash()).toBe(b.getHash());
    expect(x.debugGetState()).toEqual(y.debugGetState());
});

test('small AC-5 moving, captured and unspawned SensorsSight without Sensors', () => {
    const { a, b, trait, game, unit } = fixture();
    const x = sensors(a), y = sensors(b);
    const dest = unit(a, 25);
    trait[NotifySpawn.onSpawn](dest, game);
    expect(x.senses(at(30))).toBe(true);
    dest.tile = at(45);
    trait[NotifyTileChange.onTileChange](dest, game, at(25));
    expect(x.senses(at(30))).toBe(false);
    expect(x.senses(at(45))).toBe(true);
    dest.owner = b;
    trait[NotifyOwnerChange.onChange](dest, a, game);
    expect(x.debugGetState()).toEqual([]);
    expect(y.senses(at(45))).toBe(true);
    trait[NotifyUnspawn.onUnspawn](dest, game);
    expect(y.debugGetState()).toEqual([]);
});

test('small AC-5 NAPSIS samples power once and subtracts 20 for its final owner', () => {
    const { a, b, trait, game, unit } = fixture();
    const x = sensors(a), y = sensors(b);
    let powered = true;
    const array = {
        ...unit(a, 29), isBuilding: () => true, buildStatus: BuildStatus.Ready,
        rules: { sensorArray: true, sensorsSight: 15, cloakRadiusInCells: 20 },
        poweredTrait: { isPoweredOn: () => powered },
        getFoundationCenterSpot: () => ({ tile: at(30) }),
    };
    trait[NotifySpawn.onSpawn](array, game);
    expect(x.senses(at(44))).toBe(true);
    expect(x.senses(at(45))).toBe(false);
    powered = false;
    array.owner = b;
    trait[NotifyOwnerChange.onChange](array, a, game);
    trait[NotifyUnspawn.onUnspawn](array, game);
    expect(x.senses(at(44))).toBe(true);
    y.add(at(30), 21);
    expect([30, 45, 49, 50].map(rx => y.senses(at(rx)))).toEqual([false, false, false, true]);
    array.owner = a;
    trait[NotifySpawn.onSpawn](array, game);
    powered = true;
    trait[NotifyUnspawn.onUnspawn](array, game);
    x.add(at(45), 8);
    expect([44, 45, 49, 50].map(rx => x.senses(at(rx)))).toEqual([true, false, false, true]);
});

test('small AC-8 a hidden building cannot be picked through the tile under it', () => {
    const building = { isBuilding: () => true };
    const mesh = { visible: true };
    const renderable = { gameObject: building, get3DObject: () => mesh };
    const helper = new EntityIntersectHelper(
        { getObjectsOnTile: () => [building] } as any,
        { getRenderableByGameObject: () => renderable } as any,
        {} as any, {} as any, {} as any, {} as any,
    );
    const pick = () => (helper as any).getBuildingRenderableOnTile(at(30));
    expect(pick()).toBe(renderable);
    mesh.visible = false;
    expect(pick()).toBeUndefined();
});

test('small AC-8 selection survives overlap and clears on leaving the last disc', () => {
    const { a, trait, unit, game, hide, squid } = fixture();
    sensors(a);
    const dest = unit(a, 25);
    trait[NotifySpawn.onSpawn](dest, game);
    hide();
    let selected = true;
    game.unitSelection = {
        getSelectedUnits: () => selected ? [squid] : [],
        isSelected: () => selected,
        removeFromSelection: () => { selected = false; },
    };
    for (const x of [26, 42]) {
        const old = dest.tile;
        dest.tile = at(x);
        trait[NotifyTileChange.onTileChange](dest, game, old);
        expect(selected).toBe(x === 26);
    }
});

const { dir } = locateGameRes();
test.skipIf(!dir)('sov04dmd AC-1/2/4/5 retail SQD, DEST and the NAPSIS removal ring', async () => {
    const { createHeadlessGame, loadHeadlessEngine, loadMapFile } = await import('@/test/support/headlessGame');
    const { createCampaignGameOpts } = await import('@/game/gameopts/CampaignGameOpts');
    const name = 'sov04dmd.map';
    const mapFile = loadMapFile(await loadHeadlessEngine(dir!), name);
    const game = await createHeadlessGame({
        mapFile, gameOpts: createCampaignGameOpts(name, 6), gameId: 'cloak-sensors',
        timestamp: 1765670400000, localPlayerName: mapFile.basic.player!,
    });
    try {
        const player = game.localPlayer;
        const enemy = game.getCombatants().find((p: Player) => !game.alliances.haveSharedIntel(player, p));
        const squid = game.createUnitForPlayer(game.rules.getObject('SQD', ObjectType.Vehicle), enemy);
        const dest = game.createUnitForPlayer(game.rules.getObject('DEST', ObjectType.Vehicle), player);
        // A Cloakable object that spawns off the playfield starts Cloaked (SPEC-CLK-29).
        game.spawnObject(squid, game.map.tiles.getAll().find((t: any) =>
            t.landType === LandType.Water && !game.map.isWithinBounds(t)));
        const free = (t: any) => t && game.map.isWithinBounds(t) && t.landType === LandType.Water &&
            !game.map.tileOccupation.getObjectsOnTile(t).length;
        const offset = (t: any) => game.map.tiles.getByMapCoords(t.rx + 5, t.ry);
        const tile = game.map.tiles.getAll().find((t: any) => free(t) && free(offset(t)) &&
            !player.cloakSensors.senses(t) && game.map.tiles.getAllNeighbourTiles(t).every(free));
        expect(tile).toBeDefined();
        squid.moveTrait.teleportUnitToTile(tile, undefined, true, false, game);
        const near = offset(tile);
        game.spawnObject(dest, near);
        expect(squid.cloakableTrait.isCloaked()).toBe(true);
        expect(player.cloakSensors.senses(tile)).toBe(true);
        expect(dest.attackTrait.selectWeaponVersus(dest, game.createTarget(squid, tile), game)).toBeTruthy();
        expect(evaluateCandidate(dest, squid, 0x10, 2, undefined, false, game)).toBeDefined();
        game.unspawnObject(dest);
        expect(player.cloakSensors.senses(tile)).toBe(false);
        expect(evaluateCandidate(dest, squid, 0x10, 2, undefined, false, game)).toBeUndefined();
        const rules = game.rules.getObject('NAPSIS', ObjectType.Building);
        expect([rules.sensorArray, rules.sensorsSight, rules.cloakRadiusInCells]).toEqual([true, 15, 20]);
        const map = sensors(new Player('test'));
        const origin = at(30);
        map.add(origin, rules.sensorsSight);
        map.remove(origin, rules.cloakRadiusInCells);
        map.add(at(47), dest.rules.sensorsSight);
        expect(map.senses(at(47))).toBe(false);
        expect(map.senses(at(50))).toBe(true);
    } finally {
        game.dispose();
    }
}, 120_000);
