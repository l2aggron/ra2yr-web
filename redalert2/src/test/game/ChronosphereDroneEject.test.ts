// Settles the import order (MoveTask <-> harvester tasks form a cycle).
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { MoveTrait } from '@/game/gameobject/trait/MoveTrait';
import { ParasiteableTrait } from '@/game/gameobject/trait/ParasiteableTrait';
import { NotifyDamage } from '@/game/gameobject/trait/interface/NotifyDamage';
import { ChronoSphereEffect } from '@/game/superweapon/ChronoSphereEffect';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { LandType } from '@/game/type/LandType';

// Task yr-chronosphere-drone-eject (yr-port 5.4zi), SPEC-DRON-17. Retail, gamemd.exe:
// - TeleportLocomotionClass::Process 0x7192F0 calls ParasiteClass::ExitUnit
//   0x62A4A0 (0x7195CF, gamemd.exe.c:653029-653031) only in the branch it takes
//   while the unit's byte +0x27C is clear (gamemd.exe.c:652933): a teleport the
//   unit makes itself, the Chrono Miner's.
// - The ChronoWarp arm of SuperClass::Launch 0x6CC390 sets +0x27C
//   (out/SuperClass_Launch_0x6CC390.c:569). Process then runs the warp states
//   1..7 (gamemd.exe.c:653081-653205), which hold no ExitUnit call. A Terror
//   Drone stays in its host across a Chronosphere warp.
// - The same arm releases a Naval parasite at the launch (:393-400, the call at
//   0x6CC7B7), before its skips (:423-430), the Iron Curtain among them.
// The tests run the real ChronoSphereEffect, the real
// MoveTrait.teleportUnitToTile and the real ParasiteableTrait, so the argument
// that the effect passes to the hook is part of what they check.

const T = 50;
const AREA: readonly [number, number] = [5, 5];
const DEST: readonly [number, number] = [20, 20];

function setup(opts: { naval?: boolean; curtained?: boolean; warping?: boolean; hostAt?: readonly [number, number] } = {}) {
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
    const remove = (tile: any, obj: any) => objectsOn.set(tile, (objectsOn.get(tile) ?? []).filter((o) => o !== obj));
    const objectsAt = (tile: any) => [...(objectsOn.get(tile) ?? [])];
    const destroyed: any[] = [];
    const placed: any[] = [];
    const tasks: any[] = [];
    // [SQD] is Naval=yes Organic=yes; [DRON] is neither.
    const parasite: any = {
        rules: { organic: !!opts.naval, naval: !!opts.naval, speedType: 'Track', suppressionThreshold: T },
        owner: { name: 'parasite-owner' },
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
    const [hostX, hostY] = opts.hostAt ?? AREA;
    const origin = tileAt(hostX, hostY);
    let warpedOut = !!opts.warping;
    const host: any = {
        name: 'HOST',
        tile: origin,
        tileElevation: 0,
        onBridge: false,
        isDestroyed: false,
        isDisposed: false,
        isSpawned: true,
        // Port direction 0: a Naval parasite's first exit cell is (+1, 0)
        // (navalExitOffset in ParasiteableTrait.ts).
        direction: 0,
        zone: ZoneType.Ground,
        position: { subCell: 0, desiredSubCell: 0, tile: origin, tileElevation: 0 },
        owner: { name: 'host-owner' },
        rules: { organic: false, teleporter: false, speedType: 'Track' },
        isUnit: () => true,
        isVehicle: () => true,
        isInfantry: () => false,
        isBuilding: () => false,
        isTerrain: () => false,
        isAircraft: () => false,
        invulnerableTrait: { isActive: () => !!opts.curtained },
        warpedOutTrait: {
            isActive: () => warpedOut,
            setActive: (value: boolean) => { warpedOut = value; },
            setTimed: () => { warpedOut = false; },
        },
        unitOrderTrait: { getCurrentTask: () => undefined },
    };
    put(origin, host);
    const trait = new ParasiteableTrait(host);
    host.parasiteableTrait = trait;
    host.traits = { filter: () => [trait] };
    // The real teleportUnitToTile on a stand-in `this`: the hook loop and the
    // argument order are MoveTrait's own; the tile bookkeeping is a stub that
    // moves the host to the tile the teleport set.
    const moveThis: any = {
        gameObject: host,
        handleTileChange: (oldTile: any) => {
            remove(oldTile, host);
            host.tile = host.position.tile;
            put(host.tile, host);
        },
        unreservePathNodes: () => undefined,
        velocity: { set: () => undefined },
    };
    host.moveTrait = {
        teleportUnitToTile: (...args: any[]) => (MoveTrait.prototype.teleportUnitToTile as any).apply(moveThis, args),
    };
    const game: any = {
        currentTick: 0,
        rules: { general: { chronoDelay: 2, padAircraft: [] } },
        traits: { get: () => ({ addSuperweaponActivatedEvent: () => undefined }) },
        map: {
            tiles: { getByMapCoords: tileAt },
            mapBounds: { isWithinBounds: () => true },
            terrain: {
                getPassableSpeed: () => 1,
                findObstacles: (node: any, unit: any) =>
                    objectsAt(node.tile)
                        .filter((obj) => obj !== unit)
                        .map((obj) => ({ obj, static: false })),
            },
            getObjectsOnTile: objectsAt,
            getGroundObjectsOnTile: objectsAt,
            getTileZone: () => ZoneType.Ground,
            tileOccupation: { getBridgeOnTile: () => undefined, isTileOccupiedBy: () => false },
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
    const effect: any = new ChronoSphereEffect({}, { name: 'sphere-owner' }, tileAt(...AREA), tileAt(...DEST));
    const launch = () => effect.onStart(game);
    const finishWarp = () => {
        for (let ticks = 0; !effect.onTick(game); ticks++) {
            game.currentTick++;
            if (ticks > 100) {
                throw new Error('the Chronosphere effect never finished');
            }
        }
    };
    const hitAt = (tick: number, damage: number) => {
        game.currentTick = tick;
        trait[NotifyDamage.onDamage](host, game, damage, { obj: { name: 'other' } });
    };
    const placedTile = () => placed.find((p) => p.obj === parasite)?.tile;
    const queued = () => effect.objectsToTeleport.map((entry: any) => entry.obj);
    return { host, origin, trait, parasite, game, tileAt, placed, tasks, destroyed, launch, finishWarp, hitAt, placedTile, queued };
}

describe('a parasite on a Chronosphere warp (SPEC-DRON-17)', () => {
    // Fails on the first reading of this task (a hook that ejects on every
    // teleport): that version places the drone beside the origin and stuns it.
    test('AC-1: a Terror Drone stays in its host across a Chronosphere warp', () => {
        const s = setup();
        s.launch();
        s.finishWarp();
        // The warp itself ran: the host stands on the destination cell.
        expect(s.host.tile).toBe(s.tileAt(...DEST));
        expect(s.trait.getParasite()).toBe(s.parasite);
        expect(s.trait.isInfested()).toBe(true);
        expect(s.placed).toHaveLength(0);
        expect(s.tasks).toHaveLength(0);
        expect(s.destroyed).toHaveLength(0);
    });

    // Fails on the same first reading, which killed the drone uncredited when
    // the warp came inside an open SuppressionTimer window.
    test('AC-1 (window open): a warp inside an open SuppressionTimer window leaves the drone in its host', () => {
        const s = setup();
        // Start 10, TimeLeft 2 * 100 - 50 = 150: open until tick 160.
        s.hitAt(10, 100);
        s.game.currentTick = 100;
        s.launch();
        s.finishWarp();
        expect(s.host.tile).toBe(s.tileAt(...DEST));
        expect(s.trait.getParasite()).toBe(s.parasite);
        expect(s.destroyed).toHaveLength(0);
        expect(s.placed).toHaveLength(0);
    });

    // Fails on the code before this task (no exit at the launch: the Squid rode
    // the warp) and on the first reading (the exit came at the teleport tick,
    // not at the launch). The host stands on the east edge of the area, so the
    // Squid's exit cell (+1, 0) lies outside the 3x3 block.
    test('AC-2: a Squid leaves its ship at the launch, placed and stunned, and the ship warps without it', () => {
        const s = setup({ naval: true, hostAt: [AREA[0] + 1, AREA[1]] });
        s.game.currentTick = 40;
        s.launch();
        expect(s.placedTile()).toBe(s.tileAt(AREA[0] + 2, AREA[1]));
        // Launch writes the SuppressionTimer: start = the current frame, 500 left.
        expect(s.parasite.suppressionTimer).toEqual({ startTick: 40, timeLeft: 500 });
        expect(s.trait.getParasite()).toBeUndefined();
        expect(s.trait.isInfested()).toBe(false);
        expect(s.tasks).toHaveLength(1);
        // stunParasite: a WaitTicksTask of 3 * weapon.rules.rof (60) ticks.
        expect((s.tasks[0] as any).ticks).toBe(180);
        expect(s.destroyed).toHaveLength(0);
        expect(s.queued()).toHaveLength(1);
        expect(s.queued()[0]).toBe(s.host);
        s.finishWarp();
        expect(s.host.tile).toBe(s.tileAt(DEST[0] + 1, DEST[1]));
        expect(s.placed).toHaveLength(1);
    });

    // Fails on an exit placed after the effect's Iron Curtain skip, and on the
    // code before this task.
    test('AC-3: a Squid leaves an Iron-Curtained ship at the launch, and the ship is not warped', () => {
        const s = setup({ naval: true, curtained: true, hostAt: [AREA[0] + 1, AREA[1]] });
        s.launch();
        expect(s.placedTile()).toBe(s.tileAt(AREA[0] + 2, AREA[1]));
        expect(s.trait.isInfested()).toBe(false);
        expect(s.tasks).toHaveLength(1);
        expect((s.tasks[0] as any).ticks).toBe(180);
        expect(s.queued()).toHaveLength(0);
        s.finishWarp();
        expect(s.host.tile).toBe(s.origin);
        expect(s.destroyed).toHaveLength(0);
    });

    // Fails when the launch exit moves below the effect's already-warping skip
    // (retail tests +0x27C after the exit, SuperClass_Launch_0x6CC390.c:427-430).
    test('AC-3 (already warping): a Squid leaves a ship that is already mid-warp, and the ship is not queued again', () => {
        const s = setup({ naval: true, warping: true, hostAt: [AREA[0] + 1, AREA[1]] });
        s.launch();
        expect(s.placedTile()).toBe(s.tileAt(AREA[0] + 2, AREA[1]));
        expect(s.trait.isInfested()).toBe(false);
        expect(s.queued()).toHaveLength(0);
    });

    // A regression pin: it passes before and after this task. It fails on a
    // hook that no longer ejects on any teleport, and on a hook that reads
    // preserveMovement the wrong way round.
    test("AC-4: the Chrono Miner's own teleport (preserveMovement = true) places the drone beside the origin and stuns it", () => {
        const s = setup();
        s.host.moveTrait.teleportUnitToTile(s.tileAt(30, 30), undefined, true, true, s.game);
        const tile = s.placedTile();
        expect(tile).toBeDefined();
        expect(Math.max(Math.abs(tile.rx - AREA[0]), Math.abs(tile.ry - AREA[1]))).toBe(1);
        expect(s.trait.isInfested()).toBe(false);
        expect(s.tasks).toHaveLength(1);
        expect((s.tasks[0] as any).ticks).toBe(180);
    });
});
