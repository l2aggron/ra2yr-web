import { ObjectType } from '@/engine/type/ObjectType';
import type { Game } from '@/game/Game';
import type { Player } from '@/game/Player';
import { TriggerCondition } from '@/game/trigger/TriggerCondition';

const technoTypes = [ObjectType.Building, ObjectType.Infantry, ObjectType.Vehicle, ObjectType.Aircraft];

/** SPEC-TRIG-130, 0x71E940 c:657427-657500. Both events read the global array on each walk. */
export class TechnoTypeExistsCondition extends TriggerCondition {
    private type?: ObjectType;
    private readonly name: string;
    private readonly threshold: number;

    constructor(event: any, trigger: any, private readonly inverted: boolean) {
        super(event, trigger);
        this.name = event.params[2];
        this.threshold = inverted ? 1 : Number(event.params[1]);
    }

    init(game: Game, _house?: Player): void {
        this.type = technoTypes.find(type => game.rules.hasObject(this.name, type));
    }

    check(game: Game): boolean {
        if (this.type === undefined) return false;
        // Retail checks the count after each techno, even a nonmatch (c:657455-657463).
        const anyTechno = this.threshold <= 0;
        let count = 0;
        for (const player of game.getAllPlayers() as readonly Player[]) {
            if (anyTechno
                ? technoTypes.some(type => player.hasOwnedObject(() => true, true, type))
                : player.hasOwnedObject(obj => obj.name === this.name && ++count >= this.threshold, true, this.type)) {
                return !this.inverted;
            }
            // DemandProduction creates one object at the start (c:168708). The port keeps it
            // as the head item through placement, even when its quantity exceeds one.
            for (const item of game.houseProduction?.itemsFor(player) ?? []) {
                if (anyTechno) return true;
                if (item.rules.type === this.type && item.rules.name === this.name && ++count >= this.threshold) {
                    return !this.inverted;
                }
            }
            for (const queue of player.production?.getAllQueues() ?? []) {
                const rules = queue.getFirst()?.rules;
                if (anyTechno && rules && technoTypes.includes(rules.type)) return true;
                if (rules?.type === this.type && rules.name === this.name && ++count >= this.threshold) {
                    return !this.inverted;
                }
            }
        }
        return this.inverted;
    }
}
