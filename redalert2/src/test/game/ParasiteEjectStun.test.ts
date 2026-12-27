// Settles the import order (MoveTask <-> harvester tasks form a cycle).
import '@/game/gameobject/trait/HarvesterTrait';
import { describe, expect, test } from 'bun:test';
import { ParasiteableTrait } from '@/game/gameobject/trait/ParasiteableTrait';
import { NotifyTeleport } from '@/game/gameobject/trait/interface/NotifyTeleport';
import { NotifyAttack } from '@/game/gameobject/trait/interface/NotifyAttack';
import { CloakableTrait, CloakState } from '@/game/gameobject/trait/CloakableTrait';
import { NotifyTick } from '@/game/gameobject/trait/interface/NotifyTick';
import { NotifyHeal } from '@/game/gameobject/trait/interface/NotifyHeal';

// Task yr-drone-eject-stun-duration: retail's ParasiteClass::ExitUnit
// (gamemd.exe 0x62A4A0:148-153) holds an evicted parasite still for
// 3 * the infesting weapon's raw rules ROF ticks, not a hardcoded ten
// seconds. Teleport eviction is used as the trigger for most cases here
// because it needs no weapon setup; like every other route it places the
// parasite through evictOrDestroyParasite's cell search (SPEC-DRON-20).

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

function setup(rof: number, options: { rofGetter?: number; route?: 'teleport' | 'sonic' | 'navalHeal' } = {}) {
    const route = options.route ?? 'teleport';
    const tasks: any[] = [];
    const parasite: any = {
        rules: { organic: false, naval: route === 'navalHeal', speedType: 'Track' },
        isDestroyed: false,
        isInfantry: () => false,
        isVehicle: () => true,
        position: { subCell: 0, tileElevation: 0 },
        onBridge: false,
        zone: undefined,
        resetGuardModeToIdle: () => undefined,
        unitOrderTrait: { addTaskToFront: (task: any) => tasks.push(task), getCurrentTask: () => undefined },
    };
    // A tile-shaped object rather than a bare string, since every route here
    // (teleport, sonic, naval heal) runs evictOrDestroyParasite's search
    // (ParasiteableTrait.findExitTile).
    const hostTile: any = { rx: 5, ry: 5 };
    const host: any = {
        tile: hostTile,
        onBridge: false,
        isDestroyed: false,
        position: { subCell: 0 },
        isAircraft: () => false,
    };
    const gameState: any = {
        currentTick: 7,
        rules: { audioVisual: { conditionRed: 0.25 } },
        events: { dispatch: () => {} },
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
    Object.assign(parasite, {
        isBuilding: () => false, healthTrait: { health: 100 }, tileElevation: 0,
        temporalTrait: { getTarget: () => undefined },
    });
    Object.assign(parasite.rules, { underwater: true, cloakingSpeed: 1 });
    const cloak = parasite.cloakableTrait = new CloakableTrait(parasite, 0, 9);
    cloak.cloak(gameState);
    gameState.currentTick = 12;
    for (let i = 0; i < 5; i++) {
        cloak[NotifyTick.onTick](parasite, gameState);
        gameState.currentTick++;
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
    return { tasks, parasite, cloak, gameState };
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

    test('AC-3: exit paralysis surfaces a cloaked parasite on update and lasts exactly 3 x ROF', () => {
        const { parasite, cloak, gameState } = setup(60, { route: 'navalHeal' });
        expect(cloak.isCloaked()).toBe(true);
        for (let i = 0; i <= 180; i++, gameState.currentTick++) {
            cloak[NotifyTick.onTick](parasite, gameState);
            expect(cloak.getCloakState()).toBe(i < 8 ? CloakState.Uncloaking :
                i < 180 ? CloakState.Uncloaked : CloakState.Cloaking);
        }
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
        const { tasks, parasite, gameState } = setup(60, { rofGetter: 30 });
        expect(countTicks(tasks[0])).toBe(180);
        expect(parasite.unitOrderTrait.paralyzedUntil - gameState.currentTick).toBe(180);
    });
});
