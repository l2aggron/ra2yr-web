// Settles the import order (MoveTask <-> harvester tasks form a cycle).
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { ParasiteableTrait } from '@/game/gameobject/trait/ParasiteableTrait';
import { NotifyTeleport } from '@/game/gameobject/trait/interface/NotifyTeleport';
import { NotifyAttack } from '@/game/gameobject/trait/interface/NotifyAttack';
import { NotifyHeal } from '@/game/gameobject/trait/interface/NotifyHeal';

// Task yr-drone-eject-stun-duration: retail's ParasiteClass::ExitUnit
// (gamemd.exe 0x62A4A0:148-153) holds an evicted parasite still for
// 3 * the infesting weapon's raw rules ROF ticks, not a hardcoded ten
// seconds. Teleport eviction is used as the trigger for most cases here
// because, unlike the sonic/heal eviction paths, it skips RadialTileFinder
// and drops the parasite straight back on the host's own tile.

/** Counts how many ticks a WaitTicksTask-derived task stays not-done. */
function countTicks(task: any): number {
    let ticks = 0;
    while (!task.onTick()) {
        ticks++;
        if (ticks > 100000) {
            throw new Error('runaway task');
        }
    }
    return ticks;
}

function setup(rof: number, options: { submergible?: boolean; rofGetter?: number; route?: 'teleport' | 'sonic' | 'navalHeal' } = {}) {
    const route = options.route ?? 'teleport';
    const tasks: any[] = [];
    const cooldowns: number[] = [];
    const parasite: any = {
        rules: { organic: false, naval: route === 'navalHeal', speedType: 'Track' },
        isDestroyed: false,
        isInfantry: () => false,
        isVehicle: () => true,
        position: { subCell: 0, tileElevation: 0 },
        onBridge: false,
        zone: undefined,
        resetGuardModeToIdle: () => undefined,
        unitOrderTrait: { addTaskToFront: (task: any) => tasks.push(task) },
    };
    if (options.submergible) {
        parasite.submergibleTrait = {
            emerge: () => undefined,
            setCooldown: (ticks: number) => cooldowns.push(ticks),
        };
    }
    // A tile-shaped object rather than a bare string, since the sonic and
    // naval-heal routes run evictOrDestroyParasite's RadialTileFinder search
    // (the teleport route skips it: ParasiteableTrait.findExitTile).
    const hostTile: any = { rx: 5, ry: 5 };
    const host: any = {
        tile: hostTile,
        onBridge: false,
        isDestroyed: false,
        position: { subCell: 0 },
        isAircraft: () => false,
    };
    const gameState: any = {
        map: {
            terrain: {
                getPassableSpeed: () => 1,
                findObstacles: () => [],
            },
            tiles: { getByMapCoords: (x: number, y: number) => ({ rx: x, ry: y }) },
            mapBounds: { isWithinBounds: () => true },
            getObjectsOnTile: () => [],
            getTileZone: () => 0,
            tileOccupation: { getBridgeOnTile: () => ({ tileElevation: 0 }) },
        },
        unlimboObject: () => undefined,
    };
    const weapon: any = {
        rules: { rof },
        warhead: { rules: { paralyzes: false } },
        expireCooldown: () => undefined,
    };
    if (options.rofGetter !== undefined) {
        Object.defineProperty(weapon, 'rof', { get: () => options.rofGetter });
    }
    const trait = new ParasiteableTrait(host);
    trait.infest(parasite, weapon);
    switch (route) {
        case 'sonic': {
            const attacker: any = {
                weapon: {
                    rules: { damage: 0 },
                    warhead: {
                        rules: { sonic: true },
                        canDamage: () => false,
                        computeDamage: () => 0,
                        inflictDamage: () => undefined,
                    },
                },
            };
            trait[NotifyAttack.onAttack](host, attacker, gameState);
            break;
        }
        case 'navalHeal': {
            const healer: any = { rules: {} };
            trait[NotifyHeal.onHeal](host, gameState, 10, healer);
            break;
        }
        default:
            trait[NotifyTeleport.onBeforeTeleport](host, gameState, 'fromTile', 'toTile');
    }
    return { tasks, cooldowns };
}

describe('ParasiteableTrait stuns an evicted parasite for 3 x the infesting weapon ROF', () => {
    test('AC-1: a weapon with ROF=20 stuns for 60 ticks', () => {
        const { tasks } = setup(20);
        expect(tasks.length).toBe(1);
        expect(countTicks(tasks[0])).toBe(60);
    });

    test('AC-1: a weapon with ROF=90 stuns for 270 ticks', () => {
        const { tasks } = setup(90);
        expect(countTicks(tasks[0])).toBe(270);
    });

    test('AC-2: stock [DroneJump] (ROF=60) stuns for 180 ticks, not the 150 WaitMinutesTask(10/60) used to yield', () => {
        const { tasks } = setup(60);
        const ticks = countTicks(tasks[0]);
        expect(ticks).toBe(180);
        expect(ticks).not.toBe(150);
    });

    test('AC-3: a submergible parasite has its dive cooldown set to the same 3 x ROF ticks, not 10 * GameSpeed.BASE_TICKS_PER_SECOND', () => {
        const { cooldowns } = setup(60, { submergible: true });
        expect(cooldowns.length).toBe(1);
        expect(cooldowns[0]).toBe(180);
        expect(cooldowns[0]).not.toBe(150);
    });

    test('AC-2 sonic route: a sonic warhead hit that evicts a parasite stuns it for 3 x ROF too', () => {
        const { tasks } = setup(60, { route: 'sonic' });
        expect(tasks.length).toBe(1);
        expect(countTicks(tasks[0])).toBe(180);
    });

    test('AC-2 naval-heal route: healing a host past a naval parasite stuns it for 3 x ROF too', () => {
        const { tasks } = setup(60, { route: 'navalHeal' });
        expect(tasks.length).toBe(1);
        expect(countTicks(tasks[0])).toBe(180);
    });

    test('AC-4: a veteran/elite parasite still stuns for 3 x the raw rules ROF, unscaled by the veteran ROF multiplier', () => {
        // Simulates an elite Terror Drone whose DroneJump fires twice as fast:
        // weapon.rof (TechnoClass::GetROF-equivalent) reads 30, but the raw
        // rules value the trait must key on is still 60.
        const { tasks, cooldowns } = setup(60, { rofGetter: 30, submergible: true });
        expect(countTicks(tasks[0])).toBe(180);
        expect(cooldowns[0]).toBe(180);
    });
});
