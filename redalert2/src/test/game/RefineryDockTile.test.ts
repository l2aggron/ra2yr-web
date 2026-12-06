import { describe, expect, test } from 'bun:test';
// AttackTrait sits in an import cycle (MoveTask <-> harvester tasks); loading
// HarvesterTrait first gives the order the app's own entry point produces.
import '@/game/gameobject/trait/HarvesterTrait';
import { ReturnOreTask } from '@/game/gameobject/task/harvester/ReturnOreTask';
import { DockTrait } from '@/game/gameobject/trait/DockTrait';
import { DockableTrait } from '@/game/gameobject/trait/DockableTrait';
import { NotifySpawn } from '@/game/gameobject/trait/interface/NotifySpawn';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { refineryDockMapCoords } from '@/game/gameobject/trait/refineryDock';

// Task yr-refinery-dock-offset (queue row 5.5ct), SPEC-HARV-33. Stock
// [NAREFN] comments DockingOffset0 out and [GAREFN] has none, so the art
// offset defaulted to 0 and DockTrait put the dock on the foundation centre
// (cell 2,1 of a 4x3), one cell left of the pad ReturnOreTask parks the
// harvester on (cell 3,1). DockTrait.onTick then undocked it one tick later.

const tiles = new Map<string, any>();
const tileAt = (rx: number, ry: number) => {
    const key = `${rx},${ry}`;
    if (!tiles.has(key)) tiles.set(key, { rx, ry });
    return tiles.get(key);
};
const world = { getByMapCoords: (x: number, y: number) => tileAt(x, y) } as any;

const FOUNDATION = { width: 4, height: 3 };
const ORIGIN = { rx: 10, ry: 20 };

function refinery(dockingOffset: { x: number; y: number; z: number }) {
    const building: any = {
        name: 'NAREFN',
        tile: tileAt(ORIGIN.rx, ORIGIN.ry),
        rules: { refinery: true, enslaves: false },
        getFoundation: () => FOUNDATION,
        warpedOutTrait: { isActive: () => false },
        // the foundation centre, as Building.getFoundationCenterOffset gives it
        position: { getMapPosition: () => ({ x: ORIGIN.rx * 256 + 512, y: ORIGIN.ry * 256 + 384 }) },
    };
    building.dockTrait = new DockTrait(building, world, 1, [dockingOffset]);
    building.dockTrait[NotifySpawn.onSpawn]();
    return building;
}

function harvesterOn(tile: any) {
    const dockable = new DockableTrait();
    return {
        name: 'HARV',
        tile,
        traits: { find: () => dockable, get: () => dockable },
    } as any;
}

function returnOrePad(building: any) {
    const task = new ReturnOreTask({
        map: { tiles: world, tileOccupation: { getBridgeOnTile: () => undefined } },
    } as any) as any;
    return task.findRefineryDockingTile(building);
}

describe('a refinery dock is the pad the harvester parks on (SPEC-HARV-33)', () => {
    test('AC-1: the dock tile of a 4x3 refinery is (rx + 3, ry + 1)', () => {
        const tile = refinery({ x: 0, y: 0, z: 0 }).dockTrait.getDockTile(0);
        expect({ rx: tile.rx, ry: tile.ry }).toEqual({ rx: 13, ry: 21 });
    });

    test('AC-2: the dock tile and ReturnOreTask pad are the same tile', () => {
        const building = refinery({ x: 0, y: 0, z: 0 });
        expect(building.dockTrait.getDockTile(0)).toBe(returnOrePad(building));
        expect(refineryDockMapCoords(building.tile, FOUNDATION)).toEqual({ x: 13, y: 21 });
    });

    test('AC-3: a harvester docked on the pad is still docked after a dock tick', () => {
        const building = refinery({ x: 0, y: 0, z: 0 });
        const harvester = harvesterOn(returnOrePad(building));
        building.dockTrait.dockUnitAt(harvester, 0);
        building.dockTrait[NotifyTick.onTick]();
        building.dockTrait[NotifyTick.onTick]();
        expect(building.dockTrait.isDocked(harvester)).toBe(true);
        expect(building.dockTrait.hasDockedUnits()).toBe(true);
    });

    test('AC-4: an art DockingOffset0 does not move a refinery dock', () => {
        // retail GetDockCoords 0x447B20 tests Refinery= before DockingOffset%d
        // -256 X: the offset path would give (11, 21); +256 X would land on the pad by chance.
        const tile = refinery({ x: -256, y: 0, z: 0 }).dockTrait.getDockTile(0);
        expect({ rx: tile.rx, ry: tile.ry }).toEqual({ rx: 13, ry: 21 });
    });

    test('AC-5: a non-refinery dock still follows its art DockingOffset', () => {
        const depot: any = {
            name: 'GADEPT',
            tile: tileAt(ORIGIN.rx, ORIGIN.ry),
            rules: { refinery: false },
            getFoundation: () => ({ width: 3, height: 3 }),
            warpedOutTrait: { isActive: () => false },
            position: { getMapPosition: () => ({ x: ORIGIN.rx * 256 + 384, y: ORIGIN.ry * 256 + 384 }) },
        };
        depot.dockTrait = new DockTrait(depot, world, 1, [{ x: 0, y: 0, z: 0 }]);
        depot.dockTrait[NotifySpawn.onSpawn]();
        const tile = depot.dockTrait.getDockTile(0);
        expect({ rx: tile.rx, ry: tile.ry }).toEqual({ rx: 11, ry: 21 });
    });
});
