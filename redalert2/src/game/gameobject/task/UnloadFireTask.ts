import { Task } from "@/game/gameobject/task/system/Task";
import { Mission } from "@/game/type/Mission";
import { createOwnTileTarget } from "@/game/gameobject/trait/DeployerTrait";
/**
 * The vehicle branch of retail `UnitClass::Mission_Unload` 0x73D630
 * (gamemd.exe.asm:1427153-1427196; pseudocode
 * kflow/sources/gamemd-decompile/out/UnitClass_MissionUnload_0x73D630.c:62-73),
 * which a deploy order runs for a vehicle with DeployFire=yes and
 * IsSimpleDeployer=no (stock: the Chaos Drone):
 *
 * - each pass sets the unit's own cell as its target, asks
 *   `GetFireError(Target, 0, ignoreRange=1)` and, when that is 0, calls
 *   `Fire(Target, 0)` - weapon 0 is the Primary, not DeployFireWeapon;
 * - the pass returns `Random(0,2) + 14`, the ticks until the mission runs again;
 *   the first pass runs as soon as the mission starts;
 * - it never sets Deployed (only `UnitClass::Deploy` 0x739AC0 does), so the unit
 *   keeps driving orders, and the mission runs until another order replaces it.
 *
 * Determinism: the countdown is task state, not in the lockstep hash; the one
 * draw per pass goes through game.generateRandomInt, the shared seeded PRNG, in
 * the same tick on every client.
 *
 * ceiling: `GetFireError` is not traced; the Primary's cooldown stands in for its
 * RearmTimer test, so ammo and an EMP do not stop a pass here (a disabled
 * attackTrait does).
 * Upgrade path: route the pass through the shared fire-error check once one exists.
 *
 * ceiling: `SetTarget(own cell)` is reduced to the shot's target; its side
 * effects on the unit's Target field (target lines, what the unit reports it is
 * attacking, the turret facing) are not modelled. The retail condition
 * `BunkerLinked == 0` is not checked either: stock [CAOS] is Bunkerable=no.
 *
 * ceiling: the task never ends by itself, so an order shift-queued behind the
 * deploy never runs. Retail has no queued deploy (planning mode refuses it,
 * MSG:PlanningModeNoDeploy), so only our shift-queue reaches this dead end.
 */
export class UnloadFireTask extends Task {
    private game: any;
    private passDelay: number = 0;
    constructor(game: any) {
        super();
        this.game = game;
    }
    onTick(unit: any): boolean {
        if (this.isCancelling()) {
            return true;
        }
        if (this.passDelay > 0) {
            this.passDelay--;
            return false;
        }
        const primary = unit.primaryWeapon;
        // A disabled attack (a vehicle lifted by a Magnetron, SPEC-MAG-8) holds the
        // shot; the pass and its draw still run, as retail draws when GetFireError refuses.
        if (primary && !unit.attackTrait?.isDisabled() && primary.getCooldownTicks() === 0) {
            primary.fire(createOwnTileTarget(unit, this.game), this.game);
        }
        // The pass itself is tick 1 of the wait, so the next pass runs exactly
        // 14 + Random(0,2) ticks after this one.
        this.passDelay = 14 + this.game.generateRandomInt(0, 2) - 1;
        return false;
    }
    getMission(): Mission {
        return Mission.Unload;
    }
}
