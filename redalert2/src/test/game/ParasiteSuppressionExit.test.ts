// Settles the import order (MoveTask <-> harvester tasks form a cycle).
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { ParasiteableTrait } from '@/game/gameobject/trait/ParasiteableTrait';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { NotifySell } from '@/game/gameobject/trait/interface/NotifySell';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { LandType } from '@/game/type/LandType';

// Task yr-parasite-suppression-and-exit (yr-port 5.4s). Retail, gamemd.exe:
// - FootClass::ReceiveDamage 0x4D7330:19-29 arms the parasite's SuppressionTimer
//   on a hit from anyone but the parasite whose damage exceeds the parasite type's
//   SuppressionThreshold: Start = frame, TimeLeft = 2d - T, an overwrite.
// - The timer lives on the parasite; TryInfect 0x62A980 does not reset it.
// - ParasiteClass::ExitUnit 0x62A4A0: start cell (Naval: the victim's octant
//   neighbour through AdjacentCell 0x89F688; otherwise the victim's cell),
//   IsClearToMove, else NearbyLocation 0x703590 (up to 32 rings), then the
//   victim-cell refusals of 0x62AB40; any failure is Health = 0 + UnInit.
// The sale with the window closed (0x62A260 -> placement) is the trigger used
// here for an exit; the sale with the window open is the observable timer.

const T = 50;

function setup(opts: { naval?: boolean; infantryParasite?: boolean } = {}) {
    const tileCache = new Map<string, any>();
    const tileAt = (rx: number, ry: number) => {
        const key = `${rx},${ry}`;
        let tile = tileCache.get(key);
        if (!tile) {
            tile = { rx, ry, landType: LandType.Clear };
            tileCache.set(key, tile);
        }
        return tile;
    };
    const objectsOn = new Map<any, any[]>();
    const put = (tile: any, obj: any) => objectsOn.set(tile, [...(objectsOn.get(tile) ?? []), obj]);
    const bridges = new Set<any>();
    const world = { passable: (_tile: any) => true };
    const obstacleQueries: any[] = [];
    const destroyed: any[] = [];
    const placed: any[] = [];
    const tasks: any[] = [];
    const makeParasite = () => ({
        rules: { organic: false, naval: !!opts.naval, speedType: 'Track', suppressionThreshold: T },
        owner: { name: 'drone-owner' },
        isDestroyed: false,
        deathType: undefined,
        limboData: {} as any,
        isInfantry: () => !!opts.infantryParasite,
        isVehicle: () => !opts.infantryParasite,
        position: { subCell: 0, tileElevation: 0 },
        onBridge: false,
        zone: undefined,
        resetGuardModeToIdle: () => undefined,
        invulnerableTrait: { isActive: () => false },
        unitOrderTrait: { addTaskToFront: (task: any) => tasks.push(task) },
        armedTrait: undefined,
    } as any);
    const makeHost = (rx: number, ry: number) => {
        const host: any = {
            tile: tileAt(rx, ry),
            onBridge: false,
            isDestroyed: false,
            direction: 0,
            zone: ZoneType.Ground,
            position: { subCell: 0 },
            owner: { name: 'host-owner' },
            isUnit: () => true,
            isBuilding: () => false,
            isTerrain: () => false,
            isAircraft: () => false,
        };
        put(host.tile, host);
        const trait = new ParasiteableTrait(host);
        host.parasiteableTrait = trait;
        return host;
    };
    const gameState: any = {
        currentTick: 0,
        map: {
            tiles: { getByMapCoords: tileAt },
            mapBounds: { isWithinBounds: () => true },
            terrain: {
                getPassableSpeed: (tile: any) => (world.passable(tile) ? 1 : 0),
                findObstacles: (node: any, unit: any) => {
                    obstacleQueries.push(node.tile);
                    return (objectsOn.get(node.tile) ?? [])
                        .filter((obj) => obj !== unit)
                        .map((obj) => ({ obj, static: false }));
                },
            },
            getObjectsOnTile: (tile: any) => objectsOn.get(tile) ?? [],
            getTileZone: () => ZoneType.Ground,
            tileOccupation: {
                getBridgeOnTile: (tile: any) => (bridges.has(tile) ? { tileElevation: 4 } : undefined),
            },
        },
        unlimboObject: (obj: any, tile: any) => placed.push({ obj, tile }),
        destroyObject: (...args: any[]) => {
            args[0].isDestroyed = true;
            destroyed.push(args);
        },
    };
    const weapon: any = {
        rules: { rof: 60 },
        warhead: { rules: { paralyzes: false } },
        expireCooldown: () => undefined,
    };
    const host = makeHost(5, 5);
    const trait: ParasiteableTrait = host.parasiteableTrait;
    const parasite = makeParasite();
    trait.infest(parasite, weapon);
    const hitAt = (tick: number, damage: number, attacker: any = { obj: { name: 'other' } }, on: any = host) => {
        gameState.currentTick = tick;
        on.parasiteableTrait[NotifyDamage.onDamage](on, gameState, damage, attacker);
    };
    const sellAt = (tick: number, on: any = host) => {
        gameState.currentTick = tick;
        on.parasiteableTrait[NotifySell.onSell](on, gameState);
    };
    const exit = () => sellAt(gameState.currentTick);
    const placedTile = () => placed.find((p) => p.obj === parasite)?.tile;
    const killed = () => destroyed.find((args) => args[0] === parasite);
    return {
        host, trait, parasite, weapon, gameState, world, tileAt, put, bridges, obstacleQueries,
        destroyed, placed, tasks, makeHost, makeParasite, hitAt, sellAt, exit, placedTile, killed,
    };
}

/** The window is open at `tick` when a sale then destroys the parasite. */
function windowOpenAt(prepare: (s: ReturnType<typeof setup>) => void, tick: number): boolean {
    const s = setup();
    prepare(s);
    s.sellAt(tick);
    return !!s.killed();
}

describe('the SuppressionTimer (FootClass::ReceiveDamage 0x4D7330:19-29)', () => {
    test('AC-1: an outside hit d > T opens the window until start + 2d - T', () => {
        const d = 100;
        const hit = (s: ReturnType<typeof setup>) => s.hitAt(10, d);
        expect(windowOpenAt(hit, 10 + 2 * d - T - 1)).toBe(true);
        expect(windowOpenAt(hit, 10 + 2 * d - T)).toBe(false);
    });

    test('AC-2: a second qualifying hit restarts the window with its own, shorter length', () => {
        const hits = (s: ReturnType<typeof setup>) => {
            s.hitAt(10, 200); // 350 ticks, to tick 360
            s.hitAt(20, 60); // 70 ticks, to tick 90
        };
        expect(windowOpenAt(hits, 89)).toBe(true);
        expect(windowOpenAt(hits, 90)).toBe(false);
    });

    test('AC-3: an outside hit d <= T leaves the running timer as it was', () => {
        const hits = (s: ReturnType<typeof setup>) => {
            s.hitAt(10, 100); // 150 ticks, to tick 160
            s.hitAt(20, T); // at the threshold: no arm
        };
        expect(windowOpenAt(hits, 159)).toBe(true);
        expect(windowOpenAt(hits, 160)).toBe(false);
        // With no timer running, a hit at the threshold opens nothing.
        expect(windowOpenAt((s) => s.hitAt(10, T), 11)).toBe(false);
    });

    test("AC-4: the parasite's own damage leaves the timer unchanged", () => {
        const hits = (s: ReturnType<typeof setup>) => {
            s.hitAt(10, 100); // to tick 160
            s.hitAt(150, 500, { obj: s.parasite }); // would run to 1100 if it armed
        };
        expect(windowOpenAt(hits, 159)).toBe(true);
        expect(windowOpenAt(hits, 160)).toBe(false);
        expect(windowOpenAt((s) => s.hitAt(10, 500, { obj: s.parasite }), 11)).toBe(false);
    });

    test('AC-5: a parasite that infests a new host carries its timer along', () => {
        const s = setup();
        s.hitAt(10, 100); // to tick 160, armed on the first host
        const second = s.makeHost(20, 20);
        s.host.parasiteableTrait.uninfest();
        expect(second.parasiteableTrait.infest(s.parasite, s.weapon)).toBe(true);
        s.sellAt(159, second);
        expect(s.killed()).toBeDefined();
        expect(s.placed).toHaveLength(0);
    });
});

// Retail octant neighbour for a Naval parasite, keyed by the port's facing
// (Vehicle.direction, degrees counter-clockwise from map north, FacingUtil).
const NAVAL_EXIT_OFFSET: Array<[number, number, number]> = [
    [0, 1, 0],
    [45, -1, 1],
    [90, 0, 1],
    [135, 1, 1],
    [180, 1, 0],
    [225, 1, -1],
    [270, 0, 1],
    [315, 1, 1],
];

describe('the exit cell (ParasiteClass::ExitUnit 0x62A4A0, 0x62AB40)', () => {
    test('AC-6: a Naval parasite starts at the octant neighbour of the host heading, for all 8 headings', () => {
        for (const [direction, dx, dy] of NAVAL_EXIT_OFFSET) {
            const s = setup({ naval: true });
            s.host.direction = direction;
            s.exit();
            expect({ direction, tile: s.placedTile() }).toEqual({ direction, tile: s.tileAt(5 + dx, 5 + dy) });
        }
    });

    test("AC-7: a non-naval parasite starts at the host's own cell", () => {
        const live = setup();
        live.exit();
        expect(live.obstacleQueries[0]).toBe(live.tileAt(5, 5));
        // The live host occupies that cell, so the search moves on to ring 1.
        expect(live.placedTile()).not.toBe(live.tileAt(5, 5));

        // A destroyed host is no obstacle: the parasite takes the host cell.
        const dead = setup();
        dead.host.isDestroyed = true;
        dead.exit();
        expect(dead.placedTile()).toBe(dead.tileAt(5, 5));
    });

    test('AC-8: with ring 1 fully blocked the exit places the parasite in ring 2', () => {
        const s = setup();
        s.world.passable = (tile: any) => Math.max(Math.abs(tile.rx - 5), Math.abs(tile.ry - 5)) !== 1;
        s.exit();
        const tile = s.placedTile();
        expect(tile).toBeDefined();
        expect(Math.max(Math.abs(tile.rx - 5), Math.abs(tile.ry - 5))).toBe(2);
        expect(s.killed()).toBeUndefined();
    });

    test('AC-9: a host in the air zone destroys the parasite', () => {
        for (const naval of [false, true]) {
            const s = setup({ naval });
            s.host.zone = ZoneType.Air;
            s.exit();
            expect(s.killed()).toBeDefined();
            expect(s.placed).toHaveLength(0);
        }
    });

    test("AC-10: a terrain object on the host cell destroys a non-naval vehicle parasite", () => {
        const tree = { isUnit: () => false, isBuilding: () => false, isTerrain: () => true };
        const s = setup();
        s.put(s.tileAt(5, 5), tree);
        s.exit();
        expect(s.killed()).toBeDefined();
        expect(s.placed).toHaveLength(0);
        // The refusal reads only a non-naval Unit parasite (0x62AB40, WhatAmI == Unit).
        for (const opts of [{ naval: true }, { infantryParasite: true }]) {
            const other = setup(opts);
            other.put(other.tileAt(5, 5), tree);
            other.exit();
            expect(other.killed()).toBeUndefined();
            expect(other.placed).toHaveLength(1);
        }
    });

    test('AC-11: a Water, Rock or Beach host cell with no bridge destroys a non-naval parasite', () => {
        for (const landType of [LandType.Water, LandType.Rock, LandType.Beach]) {
            const s = setup();
            s.tileAt(5, 5).landType = landType;
            s.exit();
            expect({ landType, killed: !!s.killed() }).toEqual({ landType, killed: true });
            expect(s.placed).toHaveLength(0);
        }
        const naval = setup({ naval: true });
        naval.tileAt(5, 5).landType = LandType.Water;
        naval.exit();
        expect(naval.killed()).toBeUndefined();
    });

    test('AC-12: the same land under a bridge lets the parasite out', () => {
        for (const landType of [LandType.Water, LandType.Rock, LandType.Beach]) {
            const s = setup();
            s.tileAt(5, 5).landType = landType;
            s.bridges.add(s.tileAt(5, 5));
            s.exit();
            expect({ landType, placed: s.placed.length }).toEqual({ landType, placed: 1 });
            expect(s.killed()).toBeUndefined();
        }
    });

    test('AC-13: a building on the host cell destroys the parasite, a Naval one included', () => {
        for (const naval of [false, true]) {
            const s = setup({ naval });
            s.put(s.tileAt(5, 5), { isUnit: () => false, isBuilding: () => true, isTerrain: () => false });
            s.exit();
            expect({ naval, killed: !!s.killed() }).toEqual({ naval, killed: true });
            expect(s.placed).toHaveLength(0);
        }
    });

    test('AC-14: a failed exit destroys the parasite with no killer', () => {
        const nowhere = setup();
        nowhere.world.passable = () => false;
        nowhere.exit();
        expect(nowhere.killed()).toBeDefined();
        expect(nowhere.killed()[1]).toBeUndefined();

        const refused = setup();
        refused.host.zone = ZoneType.Air;
        refused.exit();
        expect(refused.killed()[1]).toBeUndefined();
    });

    test('AC-15: a failed exit marks the parasite limboData.destroyedByUnInit', () => {
        const s = setup();
        const limboData = s.parasite.limboData;
        s.world.passable = () => false;
        s.exit();
        expect(s.killed()).toBeDefined();
        expect(limboData.destroyedByUnInit).toBe(true);
    });
});
