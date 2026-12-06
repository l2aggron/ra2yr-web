// Settles the import order (MoveTask <-> harvester tasks form a cycle).
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { ParasiteableTrait } from '@/game/gameobject/trait/ParasiteableTrait';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { LandType } from '@/game/type/LandType';

// Task yr-chronosphere-drone-eject (yr-port 5.4zi), SPEC-DRON-17.
// Retail: the Chronosphere's ChronoWarp arm (SuperClass::Launch 0x6CC390 case 4)
// piggybacks the Teleport locomotor (CLSID 0x7E9A90, call at 0x6CC99E) onto each
// warped unit, and TeleportLocomotionClass::Process 0x7192F0 calls a plain
// ParasiteClass::ExitUnit 0x62A4A0 at 0x7195CF with the victim still on its cell.
// So a Terror Drone leaves its host on a Chronosphere warp exactly as on a Chrono
// Miner teleport. ChronoSphereEffect calls teleportUnitToTile(tile, bridge, true,
// false, game): preserveMovement = false. The Chrono Miner passes true.
// These tests drive the real MoveTrait.teleportUnitToTile so the argument
// forwarding to the hook is part of what they check.

const T = 50;

function setup() {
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
    const destroyed: any[] = [];
    const placed: any[] = [];
    const tasks: any[] = [];
    const parasite: any = {
        rules: { organic: false, naval: false, speedType: 'Track', suppressionThreshold: T },
        owner: { name: 'drone-owner' },
        isDestroyed: false,
        deathType: undefined,
        limboData: {} as any,
        isInfantry: () => false,
        isVehicle: () => true,
        position: { subCell: 0, tileElevation: 0 },
        onBridge: false,
        zone: undefined,
        resetGuardModeToIdle: () => undefined,
        invulnerableTrait: { isActive: () => false },
        unitOrderTrait: { addTaskToFront: (task: any) => tasks.push(task) },
        armedTrait: undefined,
    };
    const origin = tileAt(5, 5);
    const host: any = {
        tile: origin,
        tileElevation: 0,
        onBridge: false,
        isDestroyed: false,
        direction: 0,
        zone: ZoneType.Ground,
        position: { subCell: 0, desiredSubCell: 0, tile: origin, tileElevation: 0 },
        owner: { name: 'host-owner' },
        isUnit: () => true,
        isVehicle: () => true,
        isBuilding: () => false,
        isTerrain: () => false,
        isAircraft: () => false,
    };
    put(origin, host);
    const trait = new ParasiteableTrait(host);
    host.parasiteableTrait = trait;
    host.traits = { filter: () => [trait] };
    const gameState: any = {
        currentTick: 0,
        map: {
            tiles: { getByMapCoords: tileAt },
            mapBounds: { isWithinBounds: () => true },
            terrain: {
                getPassableSpeed: () => 1,
                findObstacles: (node: any, unit: any) =>
                    (objectsOn.get(node.tile) ?? [])
                        .filter((obj) => obj !== unit)
                        .map((obj) => ({ obj, static: false })),
            },
            getObjectsOnTile: (tile: any) => objectsOn.get(tile) ?? [],
            getTileZone: () => ZoneType.Ground,
            tileOccupation: { getBridgeOnTile: () => undefined },
        },
        events: { dispatch: () => undefined },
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
    trait.infest(parasite, weapon);
    // The real teleportUnitToTile on a stand-in `this`: the hook loop and the
    // argument order are MoveTrait's own; the tile bookkeeping is stubbed out.
    const moveThis: any = {
        gameObject: host,
        handleTileChange: () => undefined,
        unreservePathNodes: () => undefined,
        velocity: { set: () => undefined },
    };
    const teleportAt = (tick: number, preserveMovement: boolean) => {
        gameState.currentTick = tick;
        MoveTrait.prototype.teleportUnitToTile.call(moveThis, tileAt(30, 30), undefined, true, preserveMovement, gameState);
    };
    const hitAt = (tick: number, damage: number) => {
        gameState.currentTick = tick;
        trait[NotifyDamage.onDamage](host, gameState, damage, { obj: { name: 'other' } });
    };
    const placedTile = () => placed.find((p) => p.obj === parasite)?.tile;
    const killed = () => destroyed.find((args) => args[0] === parasite);
    return { host, trait, parasite, gameState, tileAt, placed, tasks, teleportAt, hitAt, placedTile, killed };
}

describe('a Chronosphere warp ejects the parasite (SPEC-DRON-17)', () => {
    test('AC-1: a Chronosphere warp (preserveMovement = false) places the drone in ring 1 of the origin cell', () => {
        const s = setup();
        s.teleportAt(0, false);
        const tile = s.placedTile();
        expect(tile).toBeDefined();
        expect(Math.max(Math.abs(tile.rx - 5), Math.abs(tile.ry - 5))).toBe(1);
        expect(s.trait.getParasite()).toBeUndefined();
        expect(s.trait.isInfested()).toBe(false);
    });

    test('AC-2: the drone placed by a Chronosphere warp is stunned for 3 x ROF', () => {
        const s = setup();
        s.teleportAt(0, false);
        expect(s.tasks).toHaveLength(1);
        // stunParasite: a WaitTicksTask of 3 * weapon.rules.rof (60) ticks.
        expect((s.tasks[0] as any).ticks).toBe(180);
    });

    test('AC-3: a Chronosphere warp inside an open SuppressionTimer window destroys the drone uncredited', () => {
        const s = setup();
        s.hitAt(10, 100);
        s.teleportAt(100, false);
        expect(s.killed()).toBeDefined();
        expect(s.killed()[1]).toBeUndefined();
        expect(s.placed).toHaveLength(0);
    });

    test('AC-4: the Chrono Miner teleport (preserveMovement = true) still places the drone', () => {
        const s = setup();
        s.teleportAt(0, true);
        expect(s.placedTile()).toBeDefined();
    });
});
