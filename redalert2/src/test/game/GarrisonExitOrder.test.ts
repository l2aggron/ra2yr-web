import { describe, expect, test } from 'bun:test';
// Breaks the MoveTask <-> harvester-tasks import cycle, as the other Garrison*.test.ts files do.
import '@/game/gameobject/trait/HarvesterTrait';
import { GarrisonTrait } from '@/game/gameobject/trait/GarrisonTrait';

// Retail eject sweep @0x457DE0: one exit cell on the ring around the
// foundation, tested against occupant 0; occupants leave from Count-1 down.

interface Placed { name: string; tile: any; }

function context(passable: (rx: number, ry: number, speedType: string) => boolean) {
    const placed: Placed[] = [];
    const destroyed: string[] = [];
    const tiles = new Map<string, any>();
    const ctx: any = {
        map: {
            tiles: {
                getByMapCoords: (x: number, y: number) => {
                    const key = `${x},${y}`;
                    if (!tiles.has(key)) {
                        tiles.set(key, { rx: x, ry: y, z: 0 });
                    }
                    return tiles.get(key);
                },
            },
            mapBounds: { isWithinBounds: () => true },
            terrain: {
                getPassableSpeed: (tile: any, speedType: string) => passable(tile.rx, tile.ry, speedType) ? 1 : 0,
                findObstacles: () => [],
            },
        },
        unlimboObject: (unit: any, tile: any) => placed.push({ name: unit.name, tile }),
        destroyObject: (unit: any) => destroyed.push(unit.name),
        events: { dispatch: () => undefined },
    };
    return { ctx, placed, destroyed };
}

function occupant(name: string, speedType = 'Foot'): any {
    return { name, rules: { speedType }, owner: {}, unitOrderTrait: { addTask: () => undefined } };
}

function garrisonOf(names: any[]): GarrisonTrait {
    const foundation = { width: 2, height: 2 };
    const building: any = {
        tile: { rx: 10, ry: 10, z: 0 },
        art: { foundation },
        rules: { techLevel: 1 },
        owner: {},
        // Destroyed, so evacuate skips the weapon swap and the owner change:
        // this file pins only the exit order and the exit cell.
        isDestroyed: true,
    };
    const trait = new GarrisonTrait(building, 0.25, 5, {} as any);
    (trait as any).units.push(...names);
    return trait;
}

describe('SPEC-GAR-16 occupants leave from the last-filled slot down', () => {
    test('AC-1: three men entered A, B, C leave C, B, A', () => {
        const { ctx, placed } = context(() => true);
        const trait = garrisonOf([occupant('A'), occupant('B'), occupant('C')]);
        trait.evacuate(ctx);
        expect(placed.map((p) => p.name)).toEqual(['C', 'B', 'A']);
        expect(trait.isOccupied()).toBe(false);
    });

    test('AC-3: with no exit cell, the men are destroyed in the same order', () => {
        const { ctx, destroyed } = context(() => false);
        const trait = garrisonOf([occupant('A'), occupant('B'), occupant('C')]);
        trait.evacuate(ctx);
        expect(destroyed).toEqual(['C', 'B', 'A']);
        expect(trait.isOccupied()).toBe(false);
    });
});

describe('SPEC-GAR-18 every occupant leaves onto the one cell chosen for occupant 0', () => {
    test('AC-2: men of two SpeedTypes share occupant 0\'s exit cell', () => {
        // Only occupant 0's SpeedType decides the cell; the first ring cell
        // passable for Foot is not passable for Amphibious, and vice versa.
        const { ctx, placed } = context((rx, ry, speedType) =>
            speedType === 'Foot' ? rx === 12 && ry === 12 : rx === 9 && ry === 9);
        const trait = garrisonOf([occupant('A', 'Foot'), occupant('B', 'Amphibious'), occupant('C', 'Foot')]);
        trait.evacuate(ctx);
        expect(placed.map((p) => p.name)).toEqual(['C', 'B', 'A']);
        for (const p of placed) {
            expect([p.tile.rx, p.tile.ry]).toEqual([12, 12]);
        }
    });
});

describe('SPEC-GAR-18 the exit cell is the first one on retail\'s ring walk (@0x457DE0)', () => {
    // Foundation 2x2 at (10, 10): x0 = 10, y0 = 10, W = H = 2. The ring is
    // x 9..12, y 9..12. Retail tests the right column (12, 12..9), then the
    // bottom row (11..9, 12), then the top row (10..12, 9), then the left
    // column (9, 10..12); (9, 9) is never tested.
    function exitOf(open: Array<[number, number]>): [number, number] | undefined {
        const { ctx, placed } = context((rx, ry) => open.some(([x, y]) => x === rx && y === ry));
        garrisonOf([occupant('A')]).evacuate(ctx);
        return placed.length ? [placed[0].tile.rx, placed[0].tile.ry] : undefined;
    }

    test('AC-4: the right column, bottom to top, wins over the bottom-left corner', () => {
        expect(exitOf([[9, 12], [12, 9]])).toEqual([12, 9]);
    });

    test('AC-4: the bottom row, right to left, wins over the top row', () => {
        expect(exitOf([[10, 9], [9, 12]])).toEqual([9, 12]);
    });

    test('AC-4: the top row wins over the left column', () => {
        expect(exitOf([[9, 10], [11, 9]])).toEqual([11, 9]);
    });

    test('AC-5: the top-left corner is never an exit cell', () => {
        const { ctx, placed, destroyed } = context((rx, ry) => rx === 9 && ry === 9);
        garrisonOf([occupant('A')]).evacuate(ctx);
        expect(placed).toEqual([]);
        expect(destroyed).toEqual(['A']);
    });
});
