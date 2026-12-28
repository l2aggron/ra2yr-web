import { isQuietAi, isRetailAiHouse } from '../house/isRetailAiHouse';
import { fireSuperWeapons } from '../house/fireSuperWeapons';
import { fnv32a } from '@/util/math';
import { AllianceStatus } from '@/game/Alliances';
import type { Player } from '@/game/Player';
import { NotifyTick } from './interface/NotifyTick';
import { NotifyAllianceChange } from './interface/NotifyAllianceChange';

/** Retail HouseClass::AI @0x4FD500 returns `105 + Random::Range(1, 7)` as the next AITimer delay. */
const AI_TIMER_BASE = 105;
const AI_TIMER_ROLL_MIN = 1;
const AI_TIMER_ROLL_MAX = 7;

/**
 * The anger steps outside the damage path (task yr-house-anger-nodes):
 *
 * - The Expert AI step of retail HouseClass::AI @0x4FD500, which
 *   HouseClass::Update runs when the house's AITimer (+0x5634) runs out
 *   (gamemd.exe.asm:443132-443178). The timer starts expired, so the first
 *   step runs on the house's first frame, and every step sets the next one
 *   `105 + Random::Range(1,7)` frames later on the synchronised PRNG
 *   (SPEC-TGT-40). A human house never runs it (+0x1EC), nor a
 *   MultiplayPassive one (SPEC-TGT-41).
 * - MakeAlly @0x4F9B70 and MakeEnemy @0x4F9F90, the alliance writers
 *   (SPEC-TGT-43, SPEC-TGT-44).
 *
 * The damage step lives in Warhead.addHitAnger (SPEC-TGT-36), the pick in
 * Player.updateAnger (SPEC-TGT-38).
 *
 * ceiling: a defeated house runs no step here; whether retail still runs
 * HouseClass::AI for one was not read. Its enemy cannot matter, it owns
 * nothing that targets.
 * ceiling: the other readers of +0x5600 - TeamType targets, automatic
 * superweapon targeting, the AI base planning, the Hunter-Seeker, and the
 * `+0x249` rule in CanAutoTargetObject @0x6F7CA0 - are not modelled
 * (kflow/specs/targeting.md, Known gaps).
 */
export class HouseAngerTrait {
    /** Retail AITimer +0x5634 as the frame of the next step; a house without an entry is due now. */
    private nextStepTick = new Map<Player, number>();

    [NotifyTick.onTick](game: any): void {
        // Retail runs HouseClass::Update per house in array order; the player
        // list is that order here.
        for (const house of game.getAllPlayers() as Player[]) {
            if (isQuietAi(house, game) || !house.isAi || house.isNeutral || house.isObserver || house.defeated) {
                continue;
            }
            if (!game.isCampaign && game.houseProduction && isRetailAiHouse(house, game)) continue;
            this.updateHouse(house, game);
        }
    }

    updateHouse(house: Player, game: any): void {
        const due = this.nextStepTick.get(house) ?? game.currentTick;
        if (game.currentTick < due) {
            return;
        }
        this.aiStep(house, game);
        if (isRetailAiHouse(house, game)) fireSuperWeapons(house, game);
        if (!game.isCampaign && isRetailAiHouse(house, game)) game.houseProduction?.aiStep(house);
        this.nextStepTick.set(house,
            game.currentTick + AI_TIMER_BASE + game.generateRandomInt(AI_TIMER_ROLL_MIN, AI_TIMER_ROLL_MAX));
    }

    /**
     * The two anger steps of HouseClass::AI @0x4FD500, in its order.
     *
     * 1. Without an enemy (gamemd.exe.asm:450872-451031): retail measures
     *    RoundToInt(sqrt(dx²+dy²+dz²)) from the house's GetBaseCenter() to the
     *    base centre of each other house that is not MultiplayPassive and not
     *    defeated, and adds 1 anger toward the nearest by a strict `<`. Both
     *    ends of the measure read this house's own centre (`[ebx+5494h]` /
     *    `[ebx+5490h]` inside the loop, ebx = this; IDA's pseudocode reads
     *    `this + 21652` / `this + 21648` the same way), so every distance is 0
     *    and the first such house in array order gets the 1 - allies included,
     *    though updateAnger never makes an ally the enemy (SPEC-TGT-39). The
     *    skirmish step waits for the hate timer and a base centre.
     *    Campaign and bot houses retain the start location test.
     * 2. When the enemy is defeated (gamemd.exe.asm:451035-451070): the anger
     *    toward it is cancelled with UpdateAngerNodes(-anger) and the enemy
     *    is set to none (SPEC-TGT-42).
     */
    private aiStep(house: Player, game: any): void {
        const isAllied = (other: Player) => game.alliances.areAllied(house, other);
        const ready = !game.isCampaign && isRetailAiHouse(house, game)
            ? game.currentTick >= house.hateUntil && game.houseProduction?.base(house).tile
            : house.startLocation !== undefined;
        if (house.enemyHouse === undefined && ready) {
            const first = house.angerNodes.find(node => !node.house.isNeutral && !node.house.defeated);
            if (first) {
                house.updateAnger(1, first.house, isAllied);
            }
        }
        const enemy = house.enemyHouse;
        if (enemy !== undefined && enemy.defeated) {
            house.updateAnger(-house.angerToward(enemy), enemy, isAllied);
            house.enemyHouse = undefined;
        }
    }

    /**
     * Retail keeps one alliance bit per side; here an alliance is one shared
     * pair, so a formed one runs MakeAlly for both sides, and a broken one
     * runs MakeEnemy as its initiator would. A cancelled request
     * (status Requested) was never an alliance and changes no anger.
     */
    [NotifyAllianceChange.onChange](alliance: any, formed: boolean, game: any, initiator?: Player): void {
        if (alliance.status !== AllianceStatus.Formed) {
            return;
        }
        const { first, second } = alliance.players as { first: Player; second: Player };
        if (formed) {
            this.makeAlly(first, second, game);
            this.makeAlly(second, first, game);
            return;
        }
        const from = initiator === second ? second : first;
        HouseAngerTrait.makeEnemy(from, from === first ? second : first, game, true, true);
    }

    /**
     * MakeAlly @0x4F9B70 (HouseClass_HandleAlliance in IDA's pseudocode):
     * after the alliance bit is set, UpdateAngerNodes(-anger) cancels the
     * anger toward the new ally and re-picks the enemy, and an enemy that is
     * the ally becomes none (SPEC-TGT-43).
     */
    private makeAlly(house: Player, ally: Player, game: any): void {
        if (house.angerNodes.some(node => node.house === ally)) {
            house.updateAnger(-house.angerToward(ally), ally, (other: Player) => game.alliances.areAllied(house, other));
        }
        if (house.enemyHouse === ally) {
            house.enemyHouse = undefined;
        }
    }

    /**
     * MakeEnemy @0x4F9F90 (HouseClass_SetAlliance in IDA's pseudocode): the
     * initiator adds 1 toward the other house while its own alliance bit is
     * still set, so that pick still skips the other house; then both bits
     * are cleared and the other house runs UpdateAngerNodes(1, itself),
     * which adds nothing and re-picks its enemy (SPEC-TGT-44). The engine
     * reports the break after it happened, so the first pick counts the
     * former ally as still allied.
     */
    static makeEnemy(initiator: Player, other: Player, game: any, wasAllied: boolean, mutual: boolean): void {
        initiator.updateAnger(1, other,
            (house: Player) => house === other ? wasAllied : game.alliances.isAlliedWith(initiator, house));
        if (mutual) {
            other.updateAnger(1, other, (house: Player) => game.alliances.isAlliedWith(other, house));
        }
    }

    getHash(): number {
        return fnv32a([...this.nextStepTick.values()]);
    }

    debugGetState(): Record<string, number> {
        const state: Record<string, number> = {};
        this.nextStepTick.forEach((tick, house) => {
            state[house.name] = tick;
        });
        return state;
    }
}
