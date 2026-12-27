import { expect, test } from 'bun:test';
import '@/game/gameobject/trait/HarvesterTrait';
import { TerrainType } from '@/engine/type/TerrainType';
import { Infantry } from '@/game/gameobject/Infantry';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { ScatterTask } from '@/game/gameobject/task/ScatterTask';
import { IdleActionTrait } from '@/game/gameobject/trait/IdleActionTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { UnitOrderTrait } from '@/game/gameobject/trait/UnitOrderTrait';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { Terrain } from '@/game/map/Terrain';
import { packGraphs, restoreGraphs } from '@/game/snapshot/hooks';
import { TileCollection } from '@/game/map/TileCollection';
import { TileOccupation } from '@/game/map/TileOccupation';
import { LandType } from '@/game/type/LandType';
import { SpeedType } from '@/game/type/SpeedType';

function scene(detour = 4) {
    const width = detour + 1;
    const tiles = Array.from({ length: width * 3 }, (_, i) => {
        const rx = i % width, ry = Math.floor(i / width);
        return { rx, ry, id: rx + '_' + ry, terrainType: TerrainType.Clear, landType: LandType.Clear,
            z: ry === 1 && rx > 0 && rx < detour ? 3 : 0 };
    });
    const collection = Object.assign(Object.create(TileCollection.prototype), {
        tiles, tilesByRxy: tiles, rSize: { width, height: 3 },
    });
    const occupation = new TileOccupation(collection);
    const mapBounds: any = { isWithinBounds: Boolean, onLocalResize: { subscribe() {} } };
    const rules: any = { getLandRules: () => ({ getSpeedModifier: () => 1 }), audioVisual: { idleActionFrequency: .15 } };
    const terrain = new Terrain(collection, 'temperate' as any, mapBounds, occupation as any, rules);
    const game: any = {
        rules, generateRandom: () => 0,
        map: { terrain, tileOccupation: occupation, mapBounds, isWithinBounds: mapBounds.isWithinBounds,
            getObjectsOnTile: occupation.getObjectsOnTile.bind(occupation),
            getGroundObjectsOnTile: occupation.getGroundObjectsOnTile.bind(occupation) },
        areFriendly: () => false,
        isAlliedWithObject: (from: any, to: any) => from.ally === to,
    };
    const unit: any = {
        tile: tiles[0], rules: { speedType: SpeedType.Track }, isInfantry: () => false,
        moveTrait: {}, isSpawned: true, zone: ZoneType.Ground,
    };
    unit.unitOrderTrait = new UnitOrderTrait(unit);
    const gate: any = {
        tile: tiles[width], rules: { gate: true }, gateTrait: { isOpen: () => false },
        getFoundation: () => ({ width: 1, height: 1 }),
        isBuilding: () => true, isTechno: () => true, isOverlay: () => false,
        isVehicle: () => false, isTerrain: () => false, isInfantry: () => false,
    };
    const build = () => occupation.occupyTileRange(gate.tile, gate);
    const remove = () => occupation.unoccupyTileRange(gate.tile, gate);
    const path = (goal = tiles[2 * width]) => {
        const task: any = new MoveTask(game, goal as any, false);
        return task.computeGroundPath(unit).path.map((n: any) => n.tile.id);
    };
    return { game, gate, unit, build, remove, path };
}

const straight = ['0_2', '0_1', '0_0'];

test('AC-1 closed allied gate costs one in the gate owner direction', () => {
    const s = scene();
    s.build();
    s.unit.ally = s.gate;
    expect(s.path()).not.toContain('0_1');
    s.gate.ally = s.unit;
    expect(s.path()).toEqual(straight);
});

test('AC-2 armed enemy compares 20 + 1 with detours of 20.83 and 22.83', () => {
    for (const distance of [10, 11]) {
        const s = scene(distance);
        s.build();
        s.unit.attackTrait = {
            isDisabled: () => false, isIdle: () => true,
            selectWeaponVersus: () => ({ name: '105mm', rules: {}, warhead: { rules: {} } }),
        };
        const route = s.path();
        expect(route[0]).toBe('0_2');
        expect(route).toContain(distance === 10 ? '10_1' : '0_1');
    }
});

test('AC-3 unarmed enemy can target the gate but cannot cross it', () => {
    const s = scene(15);
    s.build();
    expect(s.path(s.gate.tile)).toEqual(['0_1', '0_0']);
    expect(s.path()).toContain('15_1');
});

test('AC-4 an open gate costs one even for an unarmed enemy on the same graph', () => {
    const s = scene();
    s.build();
    expect(s.path()).toContain('4_1');
    s.gate.gateTrait.isOpen = () => true;
    expect(s.path()).toEqual(straight);
});

test('AC-5 building and removing a gate refreshes the cached graph', () => {
    const s = scene();
    expect(s.path()).toEqual(straight);
    s.build();
    expect(s.path()).toContain('4_1');
    s.remove();
    expect(s.path()).toEqual(straight);
});

function infantryScene() {
    const s = scene();
    s.build();
    s.unit.isInfantry = () => true;
    s.unit.tile = s.gate.tile;
    const idle = new IdleActionTrait();
    const tick = () => idle[NotifyTick.onTick](s.unit, s.game);
    return { ...s, tick, tasks: () => s.unit.unitOrderTrait.getTasks() };
}

test('AC-6 infantry on a deck stays, then scatters from a closed gate on the ground', () => {
    const s = infantryScene();
    s.unit.onBridge = true;
    s.tick();
    expect(s.tasks()).toHaveLength(0);
    s.unit.onBridge = false;
    s.tick();
    expect(s.tasks()[0]).toBeInstanceOf(ScatterTask);
});

for (const kind of ['open gate', 'invisible building', 'own miner']) {
    test('AC-7 infantry stays on ' + kind + ' until the exception ends', () => {
        const s = infantryScene();
        s.gate.rules.gate = kind === 'open gate';
        s.gate.gateTrait.isOpen = () => s.gate.rules.gate;
        s.gate.rules.invisibleInGame = kind === 'invisible building';
        if (kind === 'own miner') s.unit.slaveOwnerMiner = s.gate;
        s.tick();
        expect(s.tasks()).toHaveLength(0);
        s.gate.gateTrait.isOpen = () => false;
        s.gate.rules.invisibleInGame = false;
        s.unit.slaveOwnerMiner = undefined;
        s.tick();
        expect(s.tasks()[0]).toBeInstanceOf(ScatterTask);
    });
}

test('AC-8 an open gate leaves all three infantry places free', () => {
    const s = infantryScene();
    s.gate.gateTrait.isOpen = () => true;
    const task: any = new MoveTask(s.game, s.gate.tile, false);
    const taken = task.getOccupiedSubCells(s.unit, { tile: s.gate.tile });
    expect(Infantry.SUB_CELLS.filter(cell => !taken.includes(cell))).toEqual([2, 4, 3]);
});

test('AC-9 the gate-free route retains its original nodes', () => {
    expect(scene().path()).toEqual(straight);
});

test('AC-2 a unit that is carrying out an attack still counts as armed', () => {
    const s = scene(11);
    s.build();
    s.unit.attackTrait = {
        isDisabled: () => false, isIdle: () => false,
        selectWeaponVersus: () => ({ name: '105mm', rules: {}, warhead: { rules: {} } }),
    };
    expect(s.path()).toEqual(straight);
});

test('AC-3 a loaded game still knows its gates', () => {
    const s = scene();
    s.build();
    const before = s.path();
    expect(before).toContain('4_1');
    const terrain: any = s.game.map.terrain;
    terrain.passabilityGraphs = packGraphs(terrain.passabilityGraphs);
    restoreGraphs(terrain);
    expect(s.path()).toEqual(before);
});
