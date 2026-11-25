import { Mission } from "@/game/type/Mission";
import { Task } from "@/game/gameobject/task/system/Task";
/**
 * Retail Mission::Hunt (0x0F): seek out the greatest threat anywhere on the
 * map and attack it, then the next one. The retail chain is
 * InfantryClass::Mission_Hunt @0x51F540 -> the FootClass hunt body @0x4D5350
 * -> TechnoClass::TargetAndEstimateDamage @0x709820 -> GreatestThreat
 * @0x6F8DF0 with flags 0, which `AttackTrait.findGreatestThreat` stands in
 * for. The attack itself runs as an `AttackTask` child (the AttackMoveTask
 * pattern), so the approach, the fire gate and the target loss are the
 * ordinary attack's. The task never ends on its own: it hunts until it is
 * cancelled.
 *
 * WHILE the techno is berserk the attack carries `force: true`, so the attack
 * keeps a friendly victim (retail TechnoClass::Update @0x6F9E50 keeps an
 * allied target while Berzerk is set, SPEC-BSRK-11).
 */
export class HuntTask extends Task {
    /** Retail Hunt. */
    getMission(): Mission {
        return Mission.Hunt;
    }
    private game: any;
    private nextScanTick: number = Number.NEGATIVE_INFINITY;
    constructor(game: any) {
        super();
        this.game = game;
        this.useChildTargetLines = true;
    }
    /**
     * The same hunt, restarted: what an interruption (an AI unit's override
     * attack on its attacker, a ramp scatter) puts back once it is over, as
     * retail Restore_Mission returns to Mission::Hunt. It rescans at once.
     */
    duplicate(): HuntTask {
        return new HuntTask(this.game);
    }
    onTick(unit: any): boolean {
        if (this.isCancelling()) {
            return true;
        }
        // The attack child is blocking: the runner reaches this only once it is gone.
        if (this.children.length) {
            return false;
        }
        // ceiling: with no target the hunt waits and rescans once per
        // [General] NormalTargetingDelay frames. Retail's no-target branch
        // (loc_4D54EE in the hunt body @0x4D5350) is an open question with two
        // readings: RA2YR_ReSource src/object/foot.cpp:1524-1532 reconstructs it
        // as QueueMission(Guard), while the asm at loc_4D54EE in gamemd.exe.asm
        // reads as a House::IsCurrentPlayer / GameMode check, not a Guard
        // switch. Whether the rescan delay is that key is unread too. Settle
        // both from the decompile before relying on idle-hunt behaviour.
        const now = this.game.currentTick;
        if (now < this.nextScanTick) {
            return false;
        }
        this.nextScanTick = now + this.game.rules.general.normalTargetingDelay;
        const attackTrait = unit.attackTrait;
        if (!attackTrait || attackTrait.isDisabled()) {
            return false;
        }
        const { target, weapon } = attackTrait.findGreatestThreat(unit, this.game);
        if (!target) {
            return false;
        }
        const force = !!unit.berserkTrait?.isActive();
        this.children.push(attackTrait.createAttackTask(this.game, target, target.tile, weapon, { force }));
        return false;
    }
}
