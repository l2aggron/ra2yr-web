import '@/game/gameobject/trait/HarvesterTrait'; // settles the MoveTask import cycle
import { describe, expect, test } from 'bun:test';
import { Vector2 } from '@/game/math/Vector2';
import { MovementZone } from '@/game/type/MovementZone';
import { SpeedType } from '@/game/type/SpeedType';
import { ZoneType } from '@/game/gameobject/unit/ZoneType';
import { ObjectType } from '@/engine/type/ObjectType';
import { CombatSquad } from '@/game/ai/thirdpartbot/builtIn/bot/logic/mission/missions/squads/combatSquad';

// Task bot-allied-structure-assault (yr-port 5.6i), AC-1..AC-6; SPEC-BOT-8.
//
// Measured in a headless match (riverram, Americans against YuriCountry): the
// attack squads re-picked their approach waypoint every 150 ticks from the
// leader's current position, so the waypoint slid along with the squad and the
// leaders orbited 28-55 cells from the target without ever reaching a
// building. These tests drive CombatSquad's approach routing through its
// private seam (getApproachPoint) over successive ticks.
//
// Geometry: target (100,64). With the leader near (20,64) the midpoint is
// (60,64) and the perpendicular is +y, so the flank lane's candidates are
// (60,44), (60,52), (60,76), (60,84). With no threat anywhere the shortest
// detour wins, and of the two equal ones the first scored: (60,52).

const TARGET = new Vector2(100, 64);
const RALLY = new Vector2(10, 64);

/**
 * A stub GameApi: a 128x128 map; `reachable` decides the island map.
 * `reachabilityRequests` records each getReachabilityMap call.
 */
function stubGame(reachable: (x: number, y: number) => boolean = () => true) {
    const reachabilityRequests: { speedType: SpeedType; isInfantry: boolean }[] = [];
    const mapApi: any = {
        getTile: (x: number, y: number) =>
            x >= 0 && y >= 0 && x < 128 && y < 128 ? { rx: x, ry: y } : undefined,
        getReachabilityMap: (speedType: SpeedType, isInfantry: boolean) => {
            reachabilityRequests.push({ speedType, isInfantry });
            return { isReachable: (_from: any, to: any) => reachable(to.tile.rx, to.tile.ry) };
        },
    };
    return { mapApi, map: mapApi, reachabilityRequests } as any;
}

/** No threat anywhere: candidates are scored by detour length alone. */
const quietAwareness: any = { getSectorCache: () => ({ getCell: () => undefined }) };

/** A ground (or air) leader standing at (x,y); a vehicle unless `type` says otherwise. */
function leaderAt(x: number, y: number, air = false, type: ObjectType = ObjectType.Vehicle): any {
    return {
        id: 1,
        type,
        tile: { rx: x, ry: y },
        onBridge: false,
        zone: air ? ZoneType.Air : ZoneType.Ground,
        rules: {
            movementZone: air ? MovementZone.Fly : MovementZone.Normal,
            speedType: air ? SpeedType.Winged : SpeedType.Track,
        },
    };
}

/** The approach point the squad returns this tick with its leader at (x,y). */
function approach(
    squad: CombatSquad,
    game: any,
    x: number,
    y: number,
    tick: number,
    air = false,
    type: ObjectType = ObjectType.Vehicle,
): Vector2 {
    return (squad as any).getApproachPoint(
        game,
        quietAwareness,
        new Vector2(x, y),
        (squad as any).targetArea,
        tick,
        leaderAt(x, y, air, type),
    );
}

const key = (v: Vector2) => `${v.x},${v.y}`;

describe('combat squad approach waypoint (task 5.6i)', () => {
    test('AC-1: the waypoint stays put while the leader advances but has not reached it', () => {
        const squad = new CombatSquad(RALLY, TARGET, 10, true, 'flank');
        const game = stubGame();
        const first = approach(squad, game, 20, 64, 1000);
        expect(key(first)).toBe('60,52');
        // The leader walks toward the waypoint, never within 6 cells of it.
        const seen = [
            approach(squad, game, 28, 62, 1160),
            approach(squad, game, 36, 60, 1320),
            approach(squad, game, 44, 58, 1480),
        ].map(key);
        expect(seen).toEqual(['60,52', '60,52', '60,52']);
    });

    test('AC-2: after 900 ticks without reaching the waypoint the squad heads straight for the target', () => {
        const squad = new CombatSquad(RALLY, TARGET, 10, true, 'flank');
        const game = stubGame();
        approach(squad, game, 20, 64, 1000);
        // Stalled short of the waypoint (still far from it) past the give-up limit.
        expect(key(approach(squad, game, 30, 64, 1901))).toBe(key(TARGET));
    });

    test('AC-2: when the leader comes within 6 cells of the waypoint the squad heads straight for the target', () => {
        const squad = new CombatSquad(RALLY, TARGET, 10, true, 'flank');
        const game = stubGame();
        approach(squad, game, 20, 64, 1000);
        expect(key(approach(squad, game, 57, 54, 1400))).toBe(key(TARGET));
    });

    test('AC-3: after the waypoint is reached no further waypoint is picked for that target', () => {
        const squad = new CombatSquad(RALLY, TARGET, 10, true, 'flank');
        const game = stubGame();
        approach(squad, game, 20, 64, 1000);
        approach(squad, game, 57, 54, 1400); // reached
        // The leader keeps walking in; still more than 16 cells out, so a
        // re-pick would offer a fresh detour.
        const seen = [
            approach(squad, game, 64, 56, 1600),
            approach(squad, game, 70, 58, 1800),
            approach(squad, game, 76, 60, 2000),
        ].map(key);
        expect(seen).toEqual([key(TARGET), key(TARGET), key(TARGET)]);
    });

    test('AC-3: after the 900-tick give-up no further waypoint is picked for that target', () => {
        const squad = new CombatSquad(RALLY, TARGET, 10, true, 'flank');
        const game = stubGame();
        approach(squad, game, 20, 64, 1000);
        approach(squad, game, 30, 64, 1901); // gave up
        const seen = [
            approach(squad, game, 36, 64, 2100),
            approach(squad, game, 42, 64, 2300),
            approach(squad, game, 48, 64, 2500),
        ].map(key);
        expect(seen).toEqual([key(TARGET), key(TARGET), key(TARGET)]);
    });

    test('AC-4: a new attack area gets exactly one new waypoint, held while the leader advances', () => {
        const squad = new CombatSquad(RALLY, TARGET, 10, true, 'flank');
        const game = stubGame();
        approach(squad, game, 20, 64, 1000);
        approach(squad, game, 57, 54, 1400); // reached, approach done
        // Retarget: leader at (60,40), new target (60,120). Midpoint (60,80),
        // perpendicular -x, so the flank's -12 candidate is (72,80).
        squad.setAttackArea(new Vector2(60, 120));
        const first = approach(squad, game, 60, 40, 1500);
        expect(key(first)).toBe('72,80');
        const seen = [
            approach(squad, game, 62, 48, 1660),
            approach(squad, game, 64, 56, 1820),
        ].map(key);
        expect(seen).toEqual(['72,80', '72,80']);
    });

    test('AC-5: a candidate the ground leader cannot reach is rejected', () => {
        const squad = new CombatSquad(RALLY, TARGET, 10, true, 'flank');
        // (60,52), the cheapest detour, lies across the river.
        const game = stubGame((x, y) => !(x === 60 && y === 52));
        expect(key(approach(squad, game, 20, 64, 1000))).toBe('60,76');
    });

    test('AC-6: with no reachable candidate the squad heads straight for the target', () => {
        const squad = new CombatSquad(RALLY, TARGET, 10, true, 'flank');
        const game = stubGame((x) => x !== 60);
        expect(key(approach(squad, game, 20, 64, 1000))).toBe(key(TARGET));
    });

    test('an air leader keeps the plain scoring without the reachability filter', () => {
        const squad = new CombatSquad(RALLY, TARGET, 10, true, 'flank');
        const game = stubGame(() => false);
        expect(key(approach(squad, game, 20, 64, 1000, true))).toBe('60,52');
    });

    test('a stuck reset (waypointPickedAt = null) allows one fresh pick, which is then held', () => {
        const squad = new CombatSquad(RALLY, TARGET, 10, true, 'flank');
        const game = stubGame();
        approach(squad, game, 20, 64, 1000);
        approach(squad, game, 30, 64, 1901); // gave up, approach done
        (squad as any).waypointPickedAt = null; // what stuck detection does
        // Leader (30,64): midpoint (65,64), the -12 candidate is (65,52).
        expect(key(approach(squad, game, 30, 64, 2000))).toBe('65,52');
        const seen = [
            approach(squad, game, 36, 62, 2160),
            approach(squad, game, 42, 60, 2320),
        ].map(key);
        expect(seen).toEqual(['65,52', '65,52']);
    });

    test('AC-5: an infantry leader requests the foot island map (isInfantry = true)', () => {
        const squad = new CombatSquad(RALLY, TARGET, 10, true, 'flank');
        const game = stubGame();
        approach(squad, game, 20, 64, 1000, false, ObjectType.Infantry);
        expect(game.reachabilityRequests.length).toBeGreaterThan(0);
        expect(game.reachabilityRequests.every((r: any) => r.isInfantry === true)).toBe(true);
    });

    test('AC-5: a vehicle leader on a bridge requests the non-foot island map (isInfantry = false)', () => {
        const squad = new CombatSquad(RALLY, TARGET, 10, true, 'flank');
        const game = stubGame();
        // On a bridge, so a bridge flag passed in the isInfantry slot shows.
        const leader = { ...leaderAt(20, 64), onBridge: true };
        (squad as any).getApproachPoint(game, quietAwareness, new Vector2(20, 64), TARGET, 1000, leader);
        expect(game.reachabilityRequests.length).toBeGreaterThan(0);
        expect(game.reachabilityRequests.every((r: any) => r.isInfantry === false)).toBe(true);
    });

    test('AC-1: re-sending the same attack area (defence squads do it every update) keeps the held waypoint', () => {
        const squad = new CombatSquad(RALLY, TARGET, 10, true, 'flank');
        const game = stubGame();
        expect(key(approach(squad, game, 20, 64, 1000))).toBe('60,52');
        // Same x,y in a fresh Vector2, as a defence mission re-sends it.
        squad.setAttackArea(new Vector2(TARGET.x, TARGET.y));
        // From (36,60) a fresh pick would give midpoint (68,62) and a new detour.
        expect(key(approach(squad, game, 36, 60, 1160))).toBe('60,52');
        squad.setAttackArea(new Vector2(TARGET.x, TARGET.y));
        expect(key(approach(squad, game, 44, 58, 1320))).toBe('60,52');
    });
});
