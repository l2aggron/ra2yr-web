import { NotifyTick } from './interface/NotifyTick';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { PANIC_RUN_FRAMES, PANIC_SEQUENCE_FRAMES, isFallingDown } from '@/game/gameobject/unit/crush';
import { queueScatter } from '@/game/gameobject/unit/scatterContent';

/**
 * Retail's panic counter, InfantryClass+0x6D4. InfantryClass::ReceiveDamage
 * 0x517FA0 writes it (nextPanicFrames, called from Warhead); one sim tick here
 * is one retail frame.
 */
export class PanicTrait {
    frames: number = 0;

    /** The Panic sequence plays WHILE the counter is at least 200. */
    get isPanicked(): boolean {
        return this.frames >= PANIC_SEQUENCE_FRAMES;
    }

    /**
     * InfantryClass::ProcessIdleDeploy 0x5200C0 (asm:511020-511250), called
     * every frame from InfantryClass::Update:
     * - a counter above 0 drops by one, unless the type states `Fearless=yes`
     *   (+0xEBC; the FEARLESS ability is not read here);
     * - a `Fraidycat=yes` type with a counter above 50 calls Scatter(empty
     *   coordinate, 1, 0) WHEN its sequence is not Deploy..DeployedIdle (27..30),
     *   it is not falling (+0x8D, isFallingDown), its locomotor is not moving,
     *   and it has no Destination (+0x5A4). This engine has no mission layer:
     *   an infantryman with no task stands for one with no Destination.
     *   The call passes ignoreMission=1 to a standing infantryman, so
     *   InfantryClass::Scatter's own filter lets it go for every house, and
     *   the deployed test above already covers its staysDeployed test.
     * ceiling: InfantryClass::Scatter also needs the current sequence to be
     * interruptible (none, Undeploy, or a set byte in the table 0x7EAF7C);
     * this engine has no sequence table, so the run is not held back by it.
     * A sequence layer adds the test here and in scattersFromCrushWarning.
     * ceiling: the prone half of the function (sequence 5 at 50 or more, 7 to
     * get up below 50, for a non-Fraidycat) is not here: SuppressionTrait's
     * 30-tick timer drives prone instead (task doc yr-fraidycat-receive-damage, D9).
     */
    [NotifyTick.onTick](infantry: any, game: any): void {
        if (this.frames > 0 && !infantry.rules.fearless) {
            this.frames--;
        }
        if (infantry.rules.fraidycat &&
            this.frames > PANIC_RUN_FRAMES &&
            infantry.stance !== StanceType.Deployed &&
            !isFallingDown(infantry) &&
            !infantry.moveTrait.isMoving() &&
            !infantry.unitOrderTrait.hasTasks()) {
            queueScatter(game, infantry);
        }
    }
}
