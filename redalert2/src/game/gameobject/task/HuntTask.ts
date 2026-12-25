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
        // ceiling: skirmish keeps Hunt. Campaign AI still lacks the march to
        // the player's base (asm:371837-371888). Retail waits [Hunt] Rate x 900
        // plus Random(0,2), not NormalTargetingDelay (asm:371890-371905).
        const now = this.game.currentTick;
        if (now < this.nextScanTick) {
            return false;
        }
        this.nextScanTick = now + this.game.rules.general.normalTargetingDelay;
        const attackTrait = unit.attackTrait;
        if (unit.rules?.stupidHunt || !attackTrait || attackTrait.isDisabled()) {
            return false;
        }
        // ceiling: aircraft get 0 from prepareThreatFlags, find no target and stay in Hunt.
        // Retail tries 0x40 outside campaigns and leaves Hunt if both scans fail
        // (asm:38679-38740, row 1.6d-6).
        const { target, weapon } = attackTrait.findGreatestThreat(unit, this.game);
        if (!target) {
            return false;
        }
        const force = !!unit.berserkTrait?.isActive();
        this.children.push(attackTrait.createAttackTask(this.game, target, target.tile, weapon, { force }));
        return false;
    }
}
