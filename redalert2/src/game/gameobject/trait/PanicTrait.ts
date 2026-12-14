import { NotifyTick } from './interface/NotifyTick';
import { StanceType } from '@/game/gameobject/infantry/StanceType';
import { SequenceType } from '@/game/art/SequenceType';
import {
    PANIC_PRONE_FRAMES,
    PANIC_RUN_FRAMES,
    PANIC_SEQUENCE_FRAMES,
    isFallingDown,
    isHumanHouse,
} from '@/game/gameobject/unit/crush';
import { queueScatter } from '@/game/gameobject/unit/scatterContent';
import { StandingMissionTask } from '@/game/gameobject/task/StandingMissionTask';
import { fnv32a } from '@/util/math';

/**
 * Retail's panic counter, InfantryClass+0x6D4. InfantryClass::ReceiveDamage
 * 0x517FA0 writes it (nextPanicFrames, called from Warhead); one sim tick here
 * is one retail frame. `prone` is retail's lying-down flag, InfantryClass+0x6DB;
 * Infantry's stance getter reads it as StanceType.Prone.
 */
export class PanicTrait {
    frames: number = 0;
    prone: boolean = false;

    /** The Panic sequence plays WHILE the counter is at least 200. */
    get isPanicked(): boolean {
        return this.frames >= PANIC_SEQUENCE_FRAMES;
    }

    /**
     * InfantryClass::ProcessIdleDeploy 0x5200B0 (asm:511019-511250), called
     * every frame from InfantryClass::Update (asm 504300), in this order:
     * - a move order stands up a prone human-house infantryman that is not a
     *   `Fraidycat` (asm:502384-502407; the `Cyborg` exemption there is not
     *   read, no stock type sets it). Retail does this when the order arrives;
     *   this engine has no mission layer, so the tick does it on the first
     *   frame the infantryman is not move-idle (task 5.5cc, decision F2);
     * - WHEN the counter is above 0 on entry (asm 511023-511025):
     *   - it drops by one, unless the type states `Fearless=yes` (+0xEBC; the
     *     FEARLESS ability is not read here) (asm 511026-511030);
     *   - a prone infantryman below 50 gets up (sequence 7, asm 511050-511071);
     *   - a standing one at 50 or more lies down (sequence 5) unless it is a
     *     `Fraidycat` (+0xEBF), and a human house's only while its NavCom
     *     (+0x5A4) is empty and its locomotor stands, which this engine reads
     *     as MoveTrait.isIdle (decision F1); an AI house's lies down on the
     *     move too (asm 511086-511118). The sequence setter 0x51D6F0 refuses
     *     Down without `Crawls` (+0xEBD, read from the art section), with no
     *     Down frames in the art, and while falling (asm 506712-506752);
     *   - both skip sequences 27..30 (Deploy..DeployedIdle): a Deployed
     *     infantryman never lies down, and Infantry's stance setter clears
     *     `prone` when it deploys, so a prone one never stays deployed;
     * - a `Fraidycat=yes` type with a counter above 50 calls Scatter(empty
     *   coordinate, 1, 0) WHEN its sequence is not Deploy..DeployedIdle (27..30),
     *   it is not falling (+0x8D, isFallingDown), its locomotor is not moving,
     *   and it has no Destination (+0x5A4). This engine has no mission layer:
     *   an infantryman with no task stands for one with no Destination, and so
     *   does one whose only task is a standing map mission (Sleep, Harmless,
     *   Sticky: StandingMissionTask), which has none. The run wakes it: Scatter
     *   ends in QueueMission(Move) (c:239893), and the standing task ends when
     *   the unit leaves its cell.
     *   The call passes ignoreMission=1 to a standing infantryman, so
     *   InfantryClass::Scatter's own filter lets it go for every house, and
     *   the deployed test above already covers its staysDeployed test.
     * ceiling: InfantryClass::Scatter also needs the current sequence to be
     * interruptible (none, Undeploy, or a set byte in the table 0x7EAF7C);
     * this engine has no sequence table, so the run is not held back by it.
     * A sequence layer adds the test here and in scattersFromCrushWarning.
     */
    [NotifyTick.onTick](infantry: any, game: any): void {
        if (this.prone &&
            !infantry.rules.fraidycat &&
            isHumanHouse(infantry.owner) &&
            !infantry.moveTrait.isIdle()) {
            this.prone = false;
        }
        const counting = this.frames > 0;
        if (counting && !infantry.rules.fearless) {
            this.frames--;
        }
        if (counting) {
            if (this.prone) {
                if (this.frames < PANIC_PRONE_FRAMES) {
                    this.prone = false;
                }
            }
            else if (this.frames >= PANIC_PRONE_FRAMES && canLieDown(infantry)) {
                this.prone = true;
            }
        }
        if (infantry.rules.fraidycat &&
            this.frames > PANIC_RUN_FRAMES &&
            infantry.stance !== StanceType.Deployed &&
            !isFallingDown(infantry) &&
            !infantry.moveTrait.isMoving() &&
            infantry.unitOrderTrait.getTasks().every((task: unknown) => task instanceof StandingMissionTask)) {
            queueScatter(game, infantry);
        }
    }

    getHash(): number {
        return fnv32a([this.frames, this.prone ? 1 : 0]);
    }

    debugGetState(): { frames: number; prone: boolean } {
        return { frames: this.frames, prone: this.prone };
    }
}

/** The Down gates of 0x5200B0 (asm 511086-511118) and of the sequence setter 0x51D6F0 (asm 506712-506752). */
function canLieDown(infantry: any): boolean {
    // ceiling: isFallingDown also refuses while a Magnetron holds the man;
    // retail's setter refuses only Paradrop + falling (asm 506718-506722).
    // No stock Magnetron lifts infantry, so no stock unit reaches the difference.
    if (infantry.rules.fraidycat ||
        infantry.stance === StanceType.Deployed ||
        isFallingDown(infantry)) {
        return false;
    }
    if (isHumanHouse(infantry.owner) && !infantry.moveTrait.isIdle()) {
        return false;
    }
    return !!infantry.art?.crawls && (infantry.art.sequences?.get(SequenceType.Down)?.frameCount ?? 0) > 0;
}
