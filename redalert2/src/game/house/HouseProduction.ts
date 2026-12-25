import { ObjectType } from "@/engine/type/ObjectType";
import type { Game } from "@/game/Game";
import type { Player } from "@/game/Player";
import type { Building } from "@/game/gameobject/Building";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { FactoryStatus } from "@/game/gameobject/trait/FactoryTrait";
import { FactoryType, type TechnoRules } from "@/game/rules/TechnoRules";
import { canBeRecruited, isHumanControlled, type TeamMember } from "@/game/team/Team";
import { ProductionTrait } from "@/game/trait/ProductionTrait";
import { computerCanBuild } from "./computerCanBuild";
import { chooseHarvester } from "./chooseHarvester";
import { HouseFactory } from "./HouseFactory";

const kinds = [ObjectType.Vehicle, ObjectType.Infantry, ObjectType.Aircraft];

function computer(house: Player, game: Game): boolean {
    return !house.isNeutral && !isHumanControlled(house, game.isCampaign);
}

/** One pass in scenario order. AI triggers (3.4) precede the chooser for the same house. */
export function updateComputerHouses(game: Game): void {
    for (const house of game.getAllPlayers()) {
        if (!computer(house, game)) continue;
        game.aiTriggers?.update(house);
        game.houseProduction?.chooseFor(house);
    }
}

function kindOf(factory: FactoryType): ObjectType | undefined {
    switch (factory) {
        case FactoryType.UnitType:
        case FactoryType.NavalUnitType: return ObjectType.Vehicle;
        case FactoryType.InfantryType: return ObjectType.Infantry;
        case FactoryType.AircraftType: return ObjectType.Aircraft;
    }
}

export class HouseProduction {
    private readonly choices = new Map<Player, Map<ObjectType, TechnoRules>>();
    private readonly noOre = new Set<Player>();
    private readonly latched = new Set<Player>();
    // Insertion order is FactoryClass creation order, including after a building starts again.
    private readonly items = new Map<Building, HouseFactory>();

    constructor(private readonly game: Game) {}

    item(building: Building): HouseFactory | undefined {
        return this.items.get(building);
    }

    *itemsFor(house: Player): Iterable<HouseFactory> {
        for (const [building, item] of this.items) {
            if (building.owner === house) yield item;
        }
    }

    choice(house: Player, kind: ObjectType): TechnoRules | undefined {
        return this.choices.get(house)?.get(kind);
    }

    markNoOre(house: Player): void {
        this.noOre.add(house);
    }

    chooseFor(house: Player): void {
        if (house.iq >= this.game.rules.iq.production) this.latched.add(house);
        if (this.game.currentTick % 8 !== 0) return;
        let open = this.choices.get(house);
        if (!open) this.choices.set(house, open = new Map());
        for (const kind of kinds) {
            if (open.has(kind)) continue;
            const harvester = kind === ObjectType.Vehicle
                ? chooseHarvester(house, this.game, this.noOre.has(house)) : undefined;
            const type = harvester ?? this.chooseType(house, kind);
            if (type) open.set(kind, type);
        }
    }

    private chooseType(house: Player, kind: ObjectType): TechnoRules | undefined {
        const game = this.game;
        const demand = new Map<string, { type: TechnoRules; missed: number; oldest: number }>();
        for (const team of game.teams) {
            if (team.owner !== house || !((team.type.reinforce && !team.isFullStrength)
                || (!team.isForcedActive && !team.isHasBeen))) continue;
            for (const entry of team.missingTypes()) {
                if (entry.type !== kind) continue;
                const need = demand.get(entry.typeName);
                if (need) {
                    need.missed++;
                    need.oldest = Math.min(need.oldest, team.creationTick);
                } else {
                    const type = game.rules.getObject(entry.typeName, kind) as TechnoRules;
                    demand.set(entry.typeName, { type, missed: 1, oldest: team.creationTick });
                }
            }
        }
        for (const obj of house.getOwnedObjectsByType(kind, true)) {
            const need = demand.get(obj.name);
            if (need?.missed && canBeRecruited(obj as unknown as TeamMember, house, game)) need.missed--;
        }
        let earliest: TechnoRules | undefined;
        let firstTick = Infinity;
        let maximum = 0;
        const list: TechnoRules[] = [];
        for (const { type, missed, oldest } of [...demand.values()].sort((a, b) => a.type.index - b.type.index)) {
            if (!missed || !computerCanBuild(house, type)
                || game.sellTrait.computePurchaseValue(type, house) > house.credits) continue;
            if (oldest < firstTick) {
                earliest = type;
                firstTick = oldest;
            }
            // asm:453392-453405. A smaller count skips only the restart.
            if (missed > maximum) {
                maximum = missed;
                list.length = 0;
            }
            list.push(type);
        }
        const r = game.generateRandomInt(0, 2147483646);
        if (game.rules.general.fillEarliestTeamProbability[house.difficultyIndex] * 0.01
            > r * 4.656612877414201e-10) return earliest;
        return list.length ? list[game.generateRandomInt(0, list.length - 1)] : undefined;
    }

    tickItems(): void {
        for (const [building, item] of this.items) item.tick(this.game.currentTick, building.owner);
    }

    abandon(building: Building, oldOwner: Player): void {
        const item = this.item(building);
        if (!item) return;
        item.refund(oldOwner, this.game.sellTrait.computePurchaseValue(item.rules, oldOwner));
        this.choices.get(oldOwner)?.delete(item.rules.type);
        this.items.delete(building);
    }

    /** 0x4500F0. Completion precedes the gates for starting another item. */
    updateBuilding(building: Building): void {
        const house: Player = building.owner;
        const trait = building.factoryTrait!;
        if (trait.isCloningVats || building.warpedOutTrait.isActive() || !computer(house, this.game)) return;
        const kind = kindOf(trait.type);
        if (kind === undefined) return;
        const item = this.item(building);
        const now = this.game.currentTick;
        if (item) {
            if (!item.isComplete || now < item.retryAt) return;
            // ceiling: Delivering approximates the radio link until the port models its release frame.
            const busy = kind === ObjectType.Infantry && trait.status === FactoryStatus.Delivering;
            if (!busy) this.choices.get(house)?.delete(kind);
            const answer = busy ? "blocked" : trait.deliver(building, item, this.game);
            if (answer === "blocked") {
                item.retryAt = now + Math.trunc(this.game.rules.general.placementDelay * 900);
                return;
            }
            if (answer === "refused") this.abandon(building, house);
            else {
                this.items.delete(building);
                house.addUnitsBuilt(item.rules, 1);
            }
            return;
        }
        if ((!house.productionBegun && !this.latched.has(house))
            || building.buildStatus !== BuildStatus.Ready || house.credits <= 10) return;
        const type = this.choice(house, kind);
        if (!type || (kind === ObjectType.Vehicle && building.rules.naval !== type.naval)) return;
        const production = house.production!;
        const timing = this.game.traits.get(ProductionTrait) as ProductionTrait;
        // ProductionTrait maintains this private factor on every power change.
        const frames = timing.getBuildTimeFrames(type, production.getFactoryCount(trait.type), production["buildSpeedModifier"]);
        const price = this.game.sellTrait.computePurchaseValue(type, house);
        this.items.set(building, new HouseFactory(type, price, frames, now));
    }

    debugState() {
        return {
            houses: this.game.getAllPlayers().map((house: Player) => ({
                noOre: this.noOre.has(house),
                latched: this.latched.has(house),
                choices: kinds.map(kind => this.choice(house, kind)?.index ?? -1),
            })),
            items: [...this.items].map(([building, item]) => ({
                building: building.id, kind: item.rules.type, index: item.rules.index,
                stage: item.stage, rate: item.rate, timerStart: item.timerStart, price: item.creditsEach,
                balance: item.balance, onHold: item.onHold, retryAt: item.retryAt,
            })),
        };
    }

    pushHash(out: number[]): void {
        const { houses, items } = this.debugState();
        out.push(houses.length);
        for (const h of houses) out.push(+h.latched, +h.noOre, ...h.choices);
        out.push(items.length);
        for (const i of items) out.push(i.building, i.kind, i.index, i.stage, i.rate, i.timerStart,
            i.price, i.balance, +i.onHold, i.retryAt);
    }
}
