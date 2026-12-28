import '@/game/gameobject/trait/HarvesterTrait';
import { expect, test } from 'bun:test';
import { Engine } from '@/engine/Engine';
import { ObjectType } from '@/engine/type/ObjectType';
import type { MapFile } from '@/data/MapFile';
import { AiDifficulty, type GameOpts } from '@/game/gameopts/GameOpts';
import { NO_TEAM_ID } from '@/game/gameopts/constants';
import { Rules } from '@/game/rules/Rules';
import { createHeadlessGame, loadHeadlessEngine, loadMapFile, locateGameRes } from '@/test/support/headlessGame';
import { encode, restore } from '@/game/snapshot';

import { TransportTrait } from '@/game/gameobject/trait/TransportTrait';
import { AttackTrait } from '@/game/gameobject/trait/AttackTrait';
import { DrainableTrait } from '@/game/gameobject/trait/DrainableTrait';
import { HoverBobTrait } from '@/game/gameobject/trait/HoverBobTrait';
import { DockableTrait } from '@/game/gameobject/trait/DockableTrait';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { LandType } from '@/game/type/LandType';
import { DeathType } from '@/game/gameobject/common/DeathType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';

import { EnterTransportTask } from '@/game/gameobject/task/EnterTransportTask';
import { StandingMissionTask } from '@/game/gameobject/task/StandingMission';
import { Mission } from '@/game/type/Mission';

const MAP_NAME = 'xeb5.map';
const SEED_GAME_ID = 'robot-shutdown-test';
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

async function skirmishGame(mapFile: MapFile, seed = 0) {
    return createHeadlessGame({
        mapFile, gameOpts: skirmishOpts(), gameId: SEED_GAME_ID, timestamp: SEED_TIMESTAMP + seed, localPlayerName: 'Human',
    });
}

const res = locateGameRes();
const world = test.skipIf(!res.dir);

async function scene(seed = 0) {
    const map = loadMapFile(await loadHeadlessEngine(res.dir!), MAP_NAME);
    const game = await skirmishGame(map, seed);
    game.start();
    const human = game.getPlayerByName('Human');
    const ai = game.getAllPlayers().find((p: any) => p.isAi && !p.isNeutral);
    const start = map.waypoints[0];
    function spawn(type: ObjectType, name: string, owner: any, x: number, y: number) {
        const obj = game.createObject(type, name);
        obj.placeFinished?.();
        game.changeObjectOwner(obj, owner);
        game.spawnObject(obj, game.map.tiles.getByMapCoords(start.rx + x, start.ry + 6 + y));
        return obj;
    }
    return { game, human, ai, spawn };
}

async function ready() {
    const { game, human, spawn } = await scene();
    spawn(ObjectType.Building, 'NAPOWR', human, -5, 0);
    spawn(ObjectType.Building, 'NAPOWR', human, -5, 3);
    const center = spawn(ObjectType.Building, 'GAROBO', human, 0, 0);
    const unit = spawn(ObjectType.Vehicle, 'ROBO', human, 4, 0);
    const bob = unit.traits.get(HoverBobTrait);
    const control = () => unit.robotControlTrait[NotifyTick.onTick](unit, game);
    for (let i = 0; i < 20; i++) game.update();
    expect(unit.robotControlTrait.isOffline()).toBe(false);
    expect(unit.position.tileElevation).toBeGreaterThan(0);
    return { game, unit, center, bob, control, spawn, human };
}

for (const before of [true, false]) {
    world(before ? 'AC-1 restored during lift' : 'AC-2 lost during lift', async () => {
        const { game, unit, center, control, spawn, human } = await ready();
        const lifter = spawn(ObjectType.Vehicle, 'TELE', human, 10, 0);
        if (before) {
            center.poweredTrait.setTurnedOn(false);
            for (let i = 0; i < 32; i++) game.update();
        }
        unit.magnetizedTrait.refresh(unit, game, lifter);
        center.poweredTrait.setTurnedOn(before);
        for (let i = 0; i < 16; i++) control();
        unit.magnetizedTrait.letGo();
        for (let i = 0; i < 80 && unit.magnetizedTrait.isActive(); i++) game.update();
        expect(unit.magnetizedTrait.isActive()).toBe(false);
        expect(unit.isDestroyed).toBe(false);
        expect(unit.moveTrait.isDisabled()).toBe(!before);
        expect(unit.attackTrait.isDisabled()).toBe(!before);
    }, 30000);
}

world('AC-3 independent disable reasons, both release orders', async () => {
    const { unit } = await ready();
    for (const trait of [unit.moveTrait, unit.attackTrait]) {
        for (let a = 1; a <= 128; a *= 2) for (let b = 1; b <= 128; b *= 2) {
            if (a === b) continue;
            trait.setDisabled(true, a);
            trait.setDisabled(true, b);
            trait.setDisabled(false, a);
            expect(trait.isDisabled()).toBe(true);
            trait.setDisabled(false, b);
            expect(trait.isDisabled()).toBe(false);
        }
    }
});

world('AC-4 Building.update preserves drain until release', async () => {
    const { game, human, spawn } = await ready();
    const defense = spawn(ObjectType.Building, 'ATESLA', human, 8, 0);
    const disc = spawn(ObjectType.Vehicle, 'DISK', human, 9, 0);
    defense.update(game);
    expect(defense.attackTrait.isDisabled()).toBe(false);
    defense.drainableTrait.startDrain(disc, game);
    defense.update(game);
    expect(defense.attackTrait.isDisabled()).toBe(true);
    defense.drainableTrait.stopDrain(disc, game);
    defense.update(game);
    expect(defense.attackTrait.isDisabled()).toBe(false);
});

world('AC-5 last center lost', async () => {
    const { game, center, unit } = await ready();
    game.destroyObject(center);
    game.update();
    expect(unit.robotControlTrait.isOffline()).toBe(true);
});

for (const inside of [true, false]) {
    world(inside ? 'AC-6 powered in the factory' : 'AC-7 stops on exit and releases the factory', async () => {
        const { game, human, spawn } = await scene();
        const factory = spawn(ObjectType.Building, 'GAWEAP', human, 0, 0);
        const delivery = factory.factoryTrait;
        delivery.deliver(factory, { rules: game.rules.getObject('ROBO', ObjectType.Vehicle) }, game);
        const unit = delivery.deliveringUnit;
        for (let i = 0; i < 200 && !delivery.unitHasClearedFactory(unit, factory, game); i++) {
            game.update();
            if (inside && !delivery.unitHasClearedFactory(unit, factory, game))
                expect(unit.robotControlTrait.isOffline()).toBe(false);
        }
        expect(delivery.unitHasClearedFactory(unit, factory, game)).toBe(true);
        expect(unit.robotControlTrait.isOffline()).toBe(true);
        for (let i = 0; i < 100 && delivery.deliveringUnit; i++) game.update();
        expect(!!delivery.deliveringUnit).toBe(false);
        if (!inside) {
            for (let i = 0; i < 80; i++) game.update();
            delivery.deliver(factory, { rules: game.rules.getObject('MTNK', ObjectType.Vehicle) }, game);
            const next = delivery.deliveringUnit;
            for (let i = 0; i < 240 && delivery.deliveringUnit; i++) game.update();
            expect(delivery.unitHasClearedFactory(next, factory, game)).toBe(true);
        }
    });
}

world('AC-6/7 repair depot releases the tank before shutdown on the first clear cell', async () => {
    const { game, human, spawn } = await scene();
    spawn(ObjectType.Building, 'NAPOWR', human, -5, 0);
    spawn(ObjectType.Building, 'NAPOWR', human, -5, 3);
    const center = spawn(ObjectType.Building, 'GAROBO', human, 0, 0);
    const depot = spawn(ObjectType.Building, 'GADEPT', human, 4, 0);
    const unit = game.createObject(ObjectType.Vehicle, 'ROBO');
    game.changeObjectOwner(unit, human);
    game.spawnObject(unit, depot.dockTrait.getDockTile(0));
    unit.healthTrait.health = 80;
    depot.dockTrait.dockUnitAt(unit, 0);
    game.update();
    const dockable = unit.traits.get(DockableTrait);
    expect(dockable.dock === depot).toBe(true);
    center.poweredTrait.setTurnedOn(false);
    const onPad = () => game.map.tileOccupation.isTileOccupiedBy(unit.tile, depot);
    let releasedOnPad = false;
    for (let i = 0; i < 300 && onPad(); i++) {
        game.update();
        if (onPad()) {
            expect(unit.robotControlTrait.isOffline()).toBe(false);
            if (!dockable.dock) releasedOnPad = true;
        }
    }
    expect(releasedOnPad).toBe(true);
    expect(unit.healthTrait.health).toBe(100);
    expect(onPad()).toBe(false);
    expect(unit.robotControlTrait.isOffline()).toBe(true);
});

for (const moving of [false, true]) {
    world(moving ? 'AC-8 full spin between cell centers under Move' : 'AC-8 first turn on shutdown, decay continues after restoration', async () => {
        const { game, center, unit } = await ready();
        if (moving) {
            const target = game.map.tiles.getByMapCoords(unit.tile.rx, unit.tile.ry + 12);
            unit.unitOrderTrait.addTask(new MoveTask(game, target, false));
            for (let i = 0; i < 100; i++) {
                game.update();
                if (unit.moveTrait.hoverMotion?.speedFraction >= 0.8 &&
                    Math.abs(unit.position.getMapPosition().y % 256 - 128) > 64) break;
            }
            expect(unit.moveTrait.hoverMotion.speedFraction).toBeGreaterThanOrEqual(0.8);
            expect(Math.abs(unit.position.getMapPosition().y % 256 - 128)).toBeGreaterThan(64);
        }
        // Orders may turn the hull before Power_Off draws the initial spin.
        let start = unit.direction;
        const draws: number[][] = [];
        const random = game.generateRandomInt.bind(game);
        game.generateRandomInt = (a: number, b: number) => {
            const value = random(a, b);
            if (a === 20 && b === 30) start = unit.direction;
            draws.push([a, b, value]);
            return value;
        };
        center.poweredTrait.setTurnedOn(false);
        game.update();
        const index = draws.findIndex(([a,b]) => a === 20 && b === 30);
        expect(index).toBeGreaterThanOrEqual(0);
        expect(draws[index + 1].slice(0, 2)).toEqual([0, 99]);
        const sign = draws[index + 1][2] < 50 ? 1 : -1;
        let angle = start;
        if (!moving) center.poweredTrait.setTurnedOn(true);
        for (let speed = draws[index][2]; speed > 0; speed--) {
            if (moving && unit.position.tileElevation === 0) break;
            angle = (angle + sign * speed * 360 / 256 + 360) % 360;
            expect(unit.direction).toBeCloseTo(angle, 2);
            game.update();
        }
        expect(unit.direction).toBeCloseTo(angle, 2);
    });
}

for (const water of [true, false]) {
    world(water ? 'AC-9 sinks without credit' : 'AC-10 settles on land', async () => {
        const { game, center, unit, bob } = await ready();
        let killer: unknown = 'alive';
        const destroy = game.destroyObject.bind(game);
        game.destroyObject = (obj: any, source: any, ...rest: any[]) => {
            if (obj === unit) killer = source;
            return destroy(obj, source, ...rest);
        };
        if (water) {
            unit.tile.landType = LandType.Water;
            unit.zone = ZoneType.Water;
        }
        center.poweredTrait.setTurnedOn(false);
        game.update();
        expect(bob.debugGetState().spinning).toBe(true);
        for (let i = 0; i < 32 && !unit.isDestroyed; i++) game.update();
        expect(unit.isDestroyed).toBe(water);
        if (water) {
            expect(killer === undefined).toBe(true);
            expect(unit.deathType).toBe(DeathType.Sink);
        } else {
            expect(unit.position.tileElevation).toBe(0);
            expect(bob.debugGetState().spinning).toBe(false);
        }
    });
}

world('AC-11 loss during lift consumes no spin draws', async () => {
    const { game, unit, center, bob, control, spawn, human } = await ready();
    unit.magnetizedTrait.refresh(unit, game, spawn(ObjectType.Vehicle, 'TELE', human, 10, 0));
    center.poweredTrait.setTurnedOn(false);
    game.generateRandomInt = () => { throw Error('unexpected draw'); };
    control();
    expect(unit.robotControlTrait.isOffline()).toBe(true);
    expect(bob.debugGetState().spinning).toBe(false);
});

world('AC-12 save and resume mid-spin', async () => {
    const { game, center, bob } = await ready();
    center.poweredTrait.setTurnedOn(false);
    game.update();
    expect(bob.debugGetState().spinning).toBe(true);
    const other = (await scene()).game;
    restore(other, encode(game));
    for (let i = 0; i < 32; i++) {
        other.update();
        game.update();
        expect(other.getHash()).toBe(game.getHash());
    }
}, 30000);

for (const mission of [Mission.Enter, Mission.Sleep] as const) {
    world(`AC-8 skips ${Mission[mission]} before cancellation`, async () => {
        const { game, center, unit, bob, control } = await ready();
        unit.unitOrderTrait.addTask(mission === Mission.Enter
            ? new EnterTransportTask(game, center) : new StandingMissionTask(mission));
        center.poweredTrait.setTurnedOn(false);
        game.generateRandomInt = () => { throw Error('unexpected draw'); };
        control();
        expect(unit.robotControlTrait.isOffline()).toBe(true);
        expect(bob.debugGetState().spinning).toBe(false);
    });
}

world('AC-4 a newly armed bunker inherits drain and buildup independently', async () => {
    const { game, human, spawn } = await scene();
    const bunker = game.createObject(ObjectType.Building, 'NABNKR');
    game.changeObjectOwner(bunker, human);
    const disc = spawn(ObjectType.Vehicle, 'DISK', human, 9, 0);
    bunker.drainableTrait = new DrainableTrait(bunker);
    bunker.drainableTrait.startDrain(disc, game);
    bunker.attackTrait = new AttackTrait(game.map.tiles, game.map.tileOccupation);
    bunker.addTrait(bunker.attackTrait);
    expect(bunker.attackTrait.isDisabled()).toBe(true);
    bunker.drainableTrait.stopDrain(disc, game);
    expect(bunker.attackTrait.isDisabled()).toBe(true);
    bunker.placeFinished();
    game.spawnObject(bunker, game.map.tiles.getByMapCoords(disc.tile.rx - 5, disc.tile.ry));
    bunker.update(game);
    expect(bunker.attackTrait.isDisabled()).toBe(false);
});

world('AC-5 entering limbo during orders skips the remaining power check', async () => {
    const { game, unit, center, control } = await ready();
    game.limboObject(unit, { inTransport: true });
    center.poweredTrait.setTurnedOn(false);
    control();
    expect(unit.robotControlTrait.isOffline()).toBe(false);
});

world('AC-9 sinking leaves no amphibious passenger', async () => {
    const { game, unit, center, spawn, human } = await ready();
    const passenger = spawn(ObjectType.Vehicle, 'ROBO', human, 8, 0);
    game.limboObject(passenger, { inTransport: true });
    unit.transportTrait = new TransportTrait(unit);
    unit.addTrait(unit.transportTrait);
    unit.transportTrait.units.push(passenger);
    unit.tile.landType = LandType.Water;
    unit.zone = ZoneType.Water;
    center.poweredTrait.setTurnedOn(false);
    for (let i = 0; i < 32 && !unit.isDestroyed; i++) game.update();
    expect(unit.isDestroyed).toBe(true);
    expect(passenger.isDestroyed).toBe(true);
});

world('AC-9 a high deck clears the water threshold', async () => {
    const { game, unit, center, control, bob } = await ready();
    unit.tile.landType = LandType.Water;
    unit.onBridge = true;
    game.map.tileOccupation.getBridgeOnTile = () => ({ tileElevation: 4 });
    center.poweredTrait.setTurnedOn(false);
    control();
    for (let i = 0; i < 32 && !unit.isDestroyed; i++) bob[NotifyTick.onTick](unit, game);
    expect(unit.isDestroyed).toBe(false);
    expect(unit.position.tileElevation).toBe(4);
    expect(bob.debugGetState().spinning).toBe(false);
});
