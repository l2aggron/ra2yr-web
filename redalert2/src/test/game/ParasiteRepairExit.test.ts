// Settles the import order (MoveTask <-> harvester tasks form a cycle).
import '@/game/gameobject/trait/HarvesterTrait';
import { MagnetizedTrait } from '@/game/gameobject/trait/MagnetizedTrait';
import { describe, expect, test } from 'bun:test';
import { ParasiteableTrait } from '@/game/gameobject/trait/ParasiteableTrait';
import { NotifyHeal } from '@/game/gameobject/trait/interface/NotifyHeal';
import { HealthTrait } from '@/game/gameobject/trait/HealthTrait';
import { IronCurtainEffect } from '@/game/superweapon/IronCurtainEffect';

// Task yr-drone-repair-eviction (5.5bj): retail's repair arms the parasite's
// SuppressionTimer and calls ParasiteClass::ExitUnit (0x62A4A0). A non-Naval
// parasite is killed by UnInit with no killer and no DieSound (:39-53); a Naval
// one is placed and stunned (:66-70, :148-153). The split key is Naval, not
// Organic.

function setup(rules: { organic?: boolean; naval?: boolean; deathWeapon?: boolean } = {}) {
    const tasks: any[] = [];
    const destroyed: any[] = [];
    const placed: any[] = [];
    const parasite: any = {
        rules: { organic: !!rules.organic, naval: !!rules.naval, speedType: 'Track' },
        isDestroyed: false,
        deathType: undefined,
        limboData: {},
        isInfantry: () => false,
        isVehicle: () => true,
        position: { subCell: 0, tileElevation: 0 },
        onBridge: false,
        zone: undefined,
        resetGuardModeToIdle: () => undefined,
        unitOrderTrait: { addTaskToFront: (task: any) => tasks.push(task) },
        armedTrait: rules.deathWeapon ? { deathWeapon: { name: 'drone-death' } } : undefined,
    };
    const host: any = {
        tile: { rx: 5, ry: 5 },
        onBridge: false,
        isDestroyed: false,
        position: { subCell: 0 },
        isAircraft: () => false,
        traits: { filter: (s: any) => (s === NotifyHeal ? [trait] : []) },
    };
    const gameState: any = {
        traits: { filter: () => [] },
        events: { dispatch: () => undefined },
        map: {
            terrain: { getPassableSpeed: () => 1, findObstacles: () => [] },
            tiles: { getByMapCoords: (x: number, y: number) => ({ rx: x, ry: y }) },
            mapBounds: { isWithinBounds: () => true },
            getObjectsOnTile: () => [],
            getTileZone: () => 0,
            tileOccupation: { getBridgeOnTile: () => ({ tileElevation: 0 }) },
        },
        unlimboObject: (obj: any, tile: any) => placed.push({ obj, tile }),
        destroyObject: (...args: any[]) => {
            args[0].isDestroyed = true;
            // A death weapon still armed at destroy time is the one that would fire.
            args.push(args[0].armedTrait?.deathWeapon);
            destroyed.push(args);
        },
    };
    const weapon: any = {
        rules: { rof: 60 },
        warhead: { rules: { paralyzes: false } },
        expireCooldown: () => undefined,
    };
    const trait = new ParasiteableTrait(host);
    trait.infest(parasite, weapon);
    // The real HealthTrait, so the heal routes run through its hp < max gate.
    const healthTrait = new HealthTrait(100, host, 0.5, 0.25);
    host.healthTrait = healthTrait;
    const heal = (healer: any) => trait[NotifyHeal.onHeal](host, gameState, 10, healer);
    return { trait, host, parasite, tasks, destroyed, placed, heal, healthTrait, gameState };
}

describe('SPEC-DRON-12 an Iron Curtain exits the parasite through retail ExitUnit', () => {
    function curtain(rules: { naval?: boolean }) {
        const scene = setup(rules);
        const { host, gameState, trait } = scene;
        const order: string[] = [];
        Object.assign(host, {
            parasiteableTrait: trait, rules: {}, isTechno: () => true, isUnit: () => true, isVehicle: () => true,
            invulnerableTrait: { setActiveFor: () => order.push(trait.getParasite() ? 'ridden' : 'free') },
        });
        const game = {
            ...gameState, currentTick: 0, rules: { combatDamage: { ironCurtainDuration: 750 } },
            traits: { get: () => ({ addSuperweaponActivatedEvent() {} }), filter: () => [] },
            map: { ...gameState.map, getGroundObjectsOnTile: () => (order.length ? [] : [host]) },
        };
        host.tile = game.map.tiles.getByMapCoords(5, 5);
        game.map.tiles = { getByMapCoords: () => host.tile };
        new IronCurtainEffect({} as any, { name: 'launcher' } as any, host.tile).onStart(game as any);
        return { ...scene, order };
    }
    test('a Terror Drone dies and nobody gets the credit', () => {
        const { destroyed, placed, parasite, order } = curtain({});
        expect(destroyed.map(args => [args[0], args[1]])).toEqual([[parasite, undefined]]);
        expect(placed.length).toBe(0);
        expect(order).toEqual(['free']);
    });
    test('a Giant Squid is put on the map alive and stunned', () => {
        const { destroyed, placed, parasite, tasks } = curtain({ naval: true });
        expect(destroyed.length).toBe(0);
        expect(placed.map(p => p.obj)).toEqual([parasite]);
        expect(tasks.length).toBe(1);
    });
});

const depot: any = { rules: {}, owner: { name: 'healer-owner' } };

describe('repair exits a riding parasite as retail ExitUnit does', () => {
    test('AC-1: a UnitRepair step destroys a non-naval parasite', () => {
        const { parasite, destroyed, placed, trait, heal } = setup();
        heal(depot);
        expect(destroyed.length).toBe(1);
        expect(destroyed[0][0]).toBe(parasite);
        expect(placed.length).toBe(0);
        expect(trait.getParasite()).toBeUndefined();
    });

    test('AC-2: negative warhead damage (healBy from the repair IFV) destroys a non-naval parasite', () => {
        const { destroyed, healthTrait, gameState } = setup();
        healthTrait.setHitPoints(50);
        // Warhead.ts calls healthTrait.healBy(-finalDamage, sourceObj, gameWorld).
        healthTrait.healBy(10, { rules: {}, owner: { name: 'ifv-owner' } } as any, gameState);
        expect(destroyed.length).toBe(1);
    });

    test('AC-3: a HealBase crate (healToFull, no healer) destroys a non-naval parasite', () => {
        const { destroyed, healthTrait, gameState } = setup();
        healthTrait.setHitPoints(50);
        // CrateGeneratorTrait.grantHealBasePowerup calls healToFull(undefined, gameState).
        healthTrait.healToFull(undefined as any, gameState);
        expect(destroyed.length).toBe(1);
    });

    test('AC-4: an Organic non-naval parasite is destroyed, not evicted', () => {
        const { destroyed, placed, tasks, heal } = setup({ organic: true });
        heal(depot);
        expect(destroyed.length).toBe(1);
        expect(placed.length).toBe(0);
        expect(tasks.length).toBe(0);
    });

    test('AC-5: a Naval parasite is placed on the map', () => {
        const { parasite, destroyed, placed, trait, heal } = setup({ naval: true });
        heal(depot);
        expect(placed.length).toBe(1);
        expect(placed[0].obj).toBe(parasite);
        expect(destroyed.length).toBe(0);
        expect(trait.getParasite()).toBeUndefined();
    });

    test('AC-7: a Naval parasite that is not Organic is placed, not killed', () => {
        const { destroyed, placed, tasks, heal } = setup({ organic: false, naval: true });
        heal(depot);
        expect(placed.length).toBe(1);
        expect(destroyed.length).toBe(0);
        expect(tasks.length).toBe(1);
    });

    test('AC-8: the repair kill carries no killer', () => {
        const { destroyed, heal } = setup();
        heal(depot);
        expect(destroyed[0][1]).toBeUndefined();
    });

    test('AC-9: the repair kill marks the parasite destroyedByUnInit', () => {
        const { parasite, heal } = setup();
        heal(depot);
        expect(parasite.limboData.destroyedByUnInit).toBe(true);
    });

    test('AC-10: a vehicle at full hit points keeps its parasite (healBy fires no heal event)', () => {
        const { trait, destroyed, placed, healthTrait, gameState } = setup();
        healthTrait.healBy(10, depot, gameState);
        expect(trait.getParasite()).toBeDefined();
        expect(destroyed.length + placed.length).toBe(0);
    });

    test('AC-10 twin: the same healBy below full hit points does exit the parasite', () => {
        const { trait, destroyed, healthTrait, gameState } = setup();
        healthTrait.setHitPoints(50);
        healthTrait.healBy(10, depot, gameState);
        expect(trait.getParasite()).toBeUndefined();
        expect(destroyed.length).toBe(1);
    });

    test('SPEC-DRON-5a: the repair kill disarms the parasite death weapon', () => {
        const { parasite, destroyed, heal } = setup({ deathWeapon: true });
        heal(depot);
        expect(destroyed.length).toBe(1);
        expect(destroyed[0][3]).toBeUndefined();
        expect(parasite.armedTrait.deathWeapon).toBeUndefined();
    });

    test('AC-11: self-repair (healer === host) leaves the parasite riding', () => {
        const { host, trait, destroyed, placed, heal } = setup();
        heal(host);
        expect(trait.getParasite()).toBeDefined();
        expect(destroyed.length + placed.length).toBe(0);
    });
});

test('Magnetron AC-3/4 ejects and stuns only a Naval parasite on capture', () => {
    for (const naval of [false, true]) {
        const { trait, host, parasite, placed, gameState } = setup({ naval });
        host.parasiteableTrait = trait;
        gameState.currentTick = 12;
        new MagnetizedTrait().refresh(host, gameState, {});
        expect(trait.getParasite()).toBe(naval ? undefined : parasite);
        expect(placed).toHaveLength(naval ? 1 : 0);
        expect(parasite.unitOrderTrait.paralyzedUntil).toBe(naval ? 192 : undefined);
    }
});
