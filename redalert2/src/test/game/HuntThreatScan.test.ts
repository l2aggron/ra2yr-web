import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { Engine } from '@/engine/Engine';
import { ObjectType } from '@/engine/type/ObjectType';
import type { MapFile } from '@/data/MapFile';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { Rules } from '@/game/rules/Rules';
import { HuntTask } from '@/game/gameobject/task/HuntTask';
import { AttackMoveTask } from '@/game/gameobject/task/move/AttackMoveTask';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { movementRegion } from '@/game/map/movementRegion';
import { Terrain } from '@/game/map/Terrain';
import { MovementZone as Z } from '@/game/type/MovementZone';
import { TerrainType } from '@/engine/type/TerrainType';
import { LandType } from '@/game/type/LandType';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { building, centre, fakeGame, house, tank } from './teamFakes';

function scene(human = false) {
    const owner = house('Russians', { isAi: !human }), enemy = house('Americans');
    const game: any = fakeGame([owner, enemy]);
    game.map.isWithinBounds = (t: any) => t.rx >= 0 && t.rx < 10 && t.ry === 0;
    const unit: any = tank(owner, { x: centre(0), y: centre(0) });
    unit.tile = game.tileAt(0, 0);
    unit.rules.movementZone = Z.Normal;
    unit.berserkTrait = { isActive: () => human };
    const weapon = { rules: {}, projectileRules: { isAntiGround: true }, warhead: { rules: { verses: new Map([[0, 1]]) } } };
    unit.primaryWeapon = weapon;
    let rolls = 0;
    game.generateRandomInt = () => { rolls++; return 0; };
    game.areFriendly = game.isAlliedWithObject;
    Object.assign(owner, { difficultyIndex: 0 });
    Object.assign(game.rules.general, { disabledDisguiseDetectionPercent: [100], paradrop: {}, normalTargetingDelay: 27 });
    const attack: any = unit.attackTrait = Object.assign(new AttackTrait({} as any, game.map.tileOccupation), {
        isFireIllegal: () => false,
        chosenWeapon: () => weapon,
        vhpThreatScore: (obj: any) => 100000 - obj.x,
        createAttackTask: (_game: any, target: any, _tile: any, weapon: any) => ({ target, weapon }),
    });
    const plant = (x = 2, armed = false, value = 0) => {
        const b: any = building(enemy, x, 0, { weapon: armed ? weapon : undefined });
        b.rules.threatPosed = value;
        b.tile = game.tileAt(x, 0);
        return b;
    };
    const hunt = new HuntTask(game);
    const pick = () => attack.findGreatestThreat(unit, game).target?.id;
    return { unit, enemy, owner, game, attack, plant, hunt, pick, weapon, rolls: () => rolls };
}

test('1.6d-5 AC-1 Hunt attacks the only power plant', () => {
    const { hunt, unit, plant } = scene();
    const b = plant();
    hunt.onTick(unit);
    expect((hunt.children[0] as any)?.target?.id).toBe(b.id);
});
test('1.6d-5 AC-2 nearer plant beats TESLA', () => {
    const { plant, pick } = scene();
    plant(6, true, 30).name = 'TESLA';
    const b = plant();
    expect(pick()).toBe(b.id);
});
test('1.6d-5 AC-3 StupidHunt never calls the scan', () => {
    const { hunt, unit, attack } = scene();
    unit.rules.stupidHunt = true;
    let scans = 0;
    attack.findGreatestThreat = () => { scans++; return {}; };
    hunt.onTick(unit);
    expect(scans).toBe(0);
});
for (const [ac, armed, value] of [[4, false, 20], [5, true, 0], [6, true, 1]] as const) {
    test(`1.6d-5 AC-${ac} human berserk, armed=${armed}, threat=${value}`, () => {
        const { plant, pick } = scene(true);
        const b = plant(2, armed, value);
        expect(pick()).toBe(ac === 6 ? b.id : undefined);
    });
}
test('1.6d-5 AC-7 human team bypasses both checks', () => {
    const { plant, pick, unit } = scene(true);
    unit.team = {};
    const b = plant();
    expect(pick()).toBe(b.id);
    b.primaryWeapon = unit.primaryWeapon;
    expect(pick()).toBe(b.id);
});
test('1.6d-5 AC-7 undeployable exception needs a single cell', () => {
    const { plant, pick } = scene(true);
    const b = plant();
    b.rules.undeploysInto = 'MTNK';
    b.getFoundation = () => ({ width: 1, height: 1 });
    expect(pick()).toBe(b.id);
    b.getFoundation = () => ({ width: 1, height: 2 });
    expect(pick()).toBeUndefined();
});
test('1.6d-5 AC-8 berserk accepts own tank', () => {
    const { owner, pick } = scene(true);
    const own = tank(owner, { x: centre(2), y: centre(0) });
    expect(pick()).toBe(own.id);
});
test('1.6d-5 AC-9 water divides ground regions', () => {
    const { plant, pick, game } = scene();
    plant(2, true, 20);
    game.tileAt(1, 0).landType = LandType.Water;
    expect(pick()).toBeUndefined();
});
test('1.6d-5 AC-10 lower id wins despite reverse enumeration', () => {
    const { enemy, plant, pick } = scene();
    const first = plant();
    plant();
    enemy.objects.reverse();
    expect(pick()).toBe(first.id);
});
test('1.6d-5 AC-11 passive buildings stay out of skirmish hunts', () => {
    const { enemy, plant, pick } = scene();
    enemy.isNeutral = true;
    plant(2, true, 20);
    expect(pick()).toBeUndefined();
});
test('1.6d-5 AC-12 attack uses chosenWeapon', () => {
    const { hunt, unit, plant, weapon, attack } = scene();
    plant();
    const selected = { ...weapon };
    attack.chosenWeapon = () => selected;
    hunt.onTick(unit);
    expect((hunt.children[0] as any)?.weapon).toBe(selected);
});
test('1.6d-5 AC-13 one blink roll through weapon handoff', () => {
    const { hunt, unit, enemy, rolls } = scene();
    const obj = tank(enemy, { x: centre(2), y: centre(0) });
    Object.assign(obj, { disguiseTrait: { isDisguised: () => true, hasTerrainDisguise: () => true, isFakeBlinking: () => true } });
    hunt.onTick(unit);
    expect([(hunt.children[0] as any)?.target.id, rolls()]).toEqual([obj.id, 3]); // timer, one blink, cadence
});
test('1.6d-5 AC-14 empty skirmish hunt stays active and scans again', () => {
    const { hunt, unit, plant, game } = scene();
    expect(hunt.onTick(unit)).toBe(false);
    expect(hunt.children).toHaveLength(0);
    plant();
    game.currentTick += 14;
    hunt.onTick(unit);
    expect(hunt.children).toHaveLength(1);
});

for (const condition of ['warped out', 'infested']) {
    test(`1.6d-5 Hunt skips a higher scoring ${condition} tank`, () => {
        const { enemy, attack, weapon, pick, unit } = scene();
        delete attack.isFireIllegal;
        const parasite = condition === 'infested';
        Object.assign(weapon.warhead.rules, { parasite });
        Object.assign(weapon, {
            getCooldownTicks: () => 0,
            targeting: { canTargetZone: () => true, canTarget: () => true },
        });
        const near: any = tank(enemy, { x: centre(2), y: centre(0) });
        const far = tank(enemy, { x: centre(5), y: centre(0) });
        for (const target of [near, far]) {
            target.isVehicle = () => true;
            target.parasiteableTrait = { isInfested: () => false };
        }
        expect(pick()).toBe(near.id);
        if (parasite) near.parasiteableTrait = { isInfested: () => true };
        else near.warpedOutTrait = { isInvulnerable: () => true };
        expect(pick()).toBe(far.id);
        unit.ammo = 0;
        expect(pick()).toBe(parasite ? near.id : far.id);
    });
}

function corridor() {
    const sceneData = scene();
    const { game } = sceneData;
    const { map } = game;
    let change: any;
    let reads = 0;
    const middle = game.tileAt(1, 0);
    const occupation = map.tileOccupation;
    occupation.onChange = { subscribe: (fn: any) => change = fn };
    let resize: () => void;
    const onLocalResize = { subscribe: (fn: () => void) => resize = fn };
    map.terrain = new Terrain(map.tiles, 0, { onLocalResize } as any, occupation, game.rules);
    let obstacle: any;
    occupation.getGroundObjectsOnTile = (tile: any) => {
        reads++;
        return tile === middle && obstacle ? [obstacle] : [];
    };
    occupation.getBridgeOnTile = (tile: any) => tile === middle && obstacle?.isBridge() ? obstacle : undefined;
    return { ...sceneData, middle, resize: () => resize(), reads: () => reads, set(kind: string, present: boolean) {
        const object = {
            isBuilding: () => kind === 'wall', isTerrain: () => kind === 'tree',
            isOverlay: () => kind === 'overlay' || kind === 'bridge' || kind === 'ore', isBridge: () => kind === 'bridge',
            isTiberium: () => kind === 'ore', isBridgePlaceholder: () => false, tileElevation: 0,
            isAircraft: () => false, isVehicle: () => false, isInfantry: () => false, isSmudge: () => false,
            rules: { wall: kind === 'wall', invisibleInGame: true, isARock: kind === 'overlay',
                crate: true, getOccupationBits: () => 7 },
        };
        obstacle = present ? object : undefined;
        change({ tiles: [middle], object });
    } };
}
test('1.6d-5 AC-18 another start in the same zone reuses the flood', () => {
    const { unit, pick, plant, reads } = corridor();
    const b = plant(8);
    expect(pick()).toBe(b.id);
    const count = reads();
    unit.x = centre(3);
    expect(pick()).toBe(b.id);
    expect(reads()).toBe(count);
});
test('1.6d-5 AC-19 local resize matches a fresh flood', () => {
    const { pick, plant, game, middle, resize } = corridor();
    const b = plant(8);
    expect(pick()).toBe(b.id);
    const within = game.map.isWithinBounds;
    game.map.isWithinBounds = (tile: any) => tile !== middle && within(tile);
    resize();
    const fresh = movementRegion(game, Z.Normal, game.tileAt(0, 0));
    expect(fresh(b.tile, false)).toBe(false);
    expect(pick()).toBeUndefined();
});
for (const blocked of [false, true]) {
    test(`1.6d-5 AC-19 ore on ${blocked ? 'water' : 'clear'} matches a fresh flood`, () => {
        const { pick, plant, game, middle, set } = corridor();
        const b = plant(8);
        middle.terrainType = blocked ? TerrainType.Water : TerrainType.Clear;
        const base = blocked ? LandType.Water : LandType.Clear;
        middle.landType = base;
        expect(pick()).toBe(blocked ? undefined : b.id);
        for (const present of [true, false]) {
            const before = game.map.terrain.movementRegionVersion;
            middle.landType = present ? LandType.Tiberium : base;
            set('ore', present);
            expect(game.map.terrain.movementRegionVersion).toBe(before + Number(blocked));
            const fresh = movementRegion(game, Z.Normal, game.tileAt(0, 0));
            expect(fresh(b.tile, false)).toBe(present || !blocked);
            expect(pick()).toBe(present || !blocked ? b.id : undefined);
        }
    });
}
for (const kind of ['wall', 'overlay', 'tree', 'bridge']) {
    test(`1.6d-5 AC-19 ${kind} changes match fresh regions`, () => {
        const { pick, plant, game, middle, set } = corridor();
        const b = plant(8);
        if (kind === 'bridge') middle.landType = LandType.Water;
        const check = (reachable: boolean) => {
            const fresh = movementRegion(game, Z.Normal, game.tileAt(0, 0));
            expect(fresh(b.tile, false)).toBe(reachable);
            expect(pick()).toBe(reachable ? b.id : undefined);
        };
        check(kind !== 'bridge');
        set(kind, true);
        check(kind === 'bridge');
        set(kind, false);
        check(kind !== 'bridge');
    });
}

const MAP_NAME = 'xeb5.map';
const SEED_GAME_ID = 'hunt-threat-test';
const SEED_TIMESTAMP = 1_765_670_400_000;
function skirmishOpts(): GameOpts {
    const rules = new Rules(Engine.rules!);
    const countries = rules.getMultiplayerCountries().map((country) => country.name);
    return {
        gameMode: 1, gameSpeed: 6, credits: 10000, unitCount: 0, shortGame: true, superWeapons: false,
        buildOffAlly: false, mcvRepacks: true, cratesAppear: false, destroyableBridges: true,
        multiEngineer: false, noDogEngiKills: false, mapName: MAP_NAME, mapTitle: MAP_NAME, mapDigest: '',
        mapSizeBytes: 0, maxSlots: 4, mapOfficial: true,
        humanPlayers: [{ name: 'Human', countryId: countries.indexOf('Americans'), colorId: 0, startPos: 0, teamId: NO_TEAM_ID }],
        aiPlayers: [{ difficulty: AiDifficulty.Brutal, countryId: countries.indexOf('Russians'), colorId: 1, startPos: 1, teamId: NO_TEAM_ID }, undefined, undefined],
    };
}

async function skirmishGame(mapFile: MapFile) {
    return createHeadlessGame({
        mapFile, gameOpts: skirmishOpts(), gameId: SEED_GAME_ID, timestamp: SEED_TIMESTAMP, localPlayerName: 'Human',
    });
}

const res = locateGameRes();
/** `walker`: the side of the E2; the plant is the other side's. The human's own MCV stands beside them. */
async function skirmish(walker: 'ai' | 'human' = 'ai') {
    const map = loadMapFile(await loadHeadlessEngine(res.dir!), MAP_NAME);
    const game: any = await skirmishGame(map);
    game.start();
    const human = game.getPlayerByName('Human');
    const ai = game.getAllPlayers().find((p: any) => p.isAi && !p.isNeutral);
    const start = map.waypoints[0];
    const tile = (x: number) => game.map.tiles.getByMapCoords(start.rx + x, start.ry + 4);
    const spawn = (type: ObjectType, name: string, owner: any, x: number) => {
        const obj = game.createObject(type, name);
        game.changeObjectOwner(obj, owner);
        game.spawnObject(obj, tile(x));
        return obj;
    };
    const plant = spawn(ObjectType.Building, 'GAPOWR', walker === 'ai' ? human : ai, 0);
    const unit = spawn(ObjectType.Infantry, 'E2', walker === 'ai' ? ai : human, -3);
    unit.unitOrderTrait.clearOrders();
    unit.unitOrderTrait.cancelAllTasks();
    return { game, unit, plant, tile };
}
test.skipIf(!res.dir)('1.6d-5 AC-3 stock SPY reads StupidHunt', async () => {
    const { game } = await skirmish();
    expect(game.createObject(ObjectType.Infantry, 'SPY').rules.stupidHunt).toBe(true);
}, 120000);
test.skipIf(!res.dir)('1.6d-5 AC-15 idle scan ignores an enemy plant', async () => {
    const { game, unit, plant } = await skirmish();

    const scan = () => unit.attackTrait.scanForTarget(unit, unit.primaryWeapon, game).target;
    expect(scan()?.id).toBeUndefined();
    plant.rules.threatPosed = 10;
    expect(scan()?.id).toBe(plant.id);
}, 120000);
for (const threat of [0, 10]) {
    test.skipIf(!res.dir)(`1.6d-5 AC-16 attack move past a plant of threat ${threat}`, async () => {
        const { game, unit, plant, tile } = await skirmish('human'); // the bot gives a human's unit no orders
        plant.rules.threatPosed = threat;
        const hp = plant.healthTrait.getHitPoints();
        const hit = () => plant.healthTrait.getHitPoints() < hp;
        unit.unitOrderTrait.addTask(new AttackMoveTask(game, tile(4), false));
        for (let i = 0; i < 600 && unit.tile !== tile(4) && !hit(); i++) game.update();
        expect({ hit: hit(), arrived: unit.tile === tile(4) }).toEqual({ hit: threat > 0, arrived: threat === 0 });
    }, 120000);
}
test.skipIf(!res.dir)('1.6d-5 AC-17 real AI Conscript damages GAPOWR', async () => {
    const { game, unit, plant } = await skirmish();
    expect(unit.owner.isAi).toBe(true);

    unit.unitOrderTrait.addTask(new HuntTask(game));
    const hp = plant.healthTrait.getHitPoints();
    let ticks = 0;
    while (ticks < 200 && plant.healthTrait.getHitPoints() === hp) {
        game.update();
        ticks++;
    }
    console.info('E2 first damage tick', ticks);
    expect(plant.healthTrait.getHitPoints()).toBeLessThan(hp);
}, 120000);
