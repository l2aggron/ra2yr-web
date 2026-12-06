import { GameApi, PlayerData, TechnoRules, Tile, Vector2 } from "../../../game-api";
import {
    AiBuildingRules,
    awaitsCollector,
    getDefaultPlacementLocation,
    numBuildingsOwnedOfType,
    ownsWarFactory,
} from "./buildingRules";
import { GlobalThreat } from "../threat/threat";

export class BasicBuilding implements AiBuildingRules {
    constructor(
        protected basePriority: number,
        protected maxNeeded: number,
        protected onlyBuildWhenFloatingCreditsAmount?: number,
    ) {}

    getPlacementLocation(
        game: GameApi,
        playerData: PlayerData,
        technoRules: TechnoRules,
    ): { rx: number; ry: number } | undefined {
        // Prefer spawning close to conyard
        const conyardVectors = game
            .getVisibleUnits(playerData.name, "self", (r) => r.constructionYard)
            .map((r) => game.getGameObjectData(r)?.tile)
            .filter((t): t is Tile => !!t)
            .map((t) => new Vector2(t.rx, t.ry));

        if (conyardVectors.length === 0) {
            return undefined;
        }
        return getDefaultPlacementLocation(game, playerData, conyardVectors[0], technoRules, false, 2);
    }

    getPriority(
        game: GameApi,
        playerData: PlayerData,
        technoRules: TechnoRules,
        threatCache: GlobalThreat | null,
    ): number {
        const numOwned = numBuildingsOwnedOfType(game, playerData, technoRules);
        const calcMaxCount = this.getMaxCount(game, playerData, technoRules, threatCache);
        const max = calcMaxCount ?? this.maxNeeded;
        if (numOwned >= max) {
            return -100;
        }

        const priority = this.basePriority * (1.0 - numOwned / max);

        // SPEC-BOT-3b: a building with a floating-credits amount (radar,
        // airfield, tech, superweapon, depot) waits for the first war factory.
        // Retail's base plan (HouseClass_GenerateAIBuildList_EnsureSanity 0x5054B0) moves
        // [AI] BuildWeapons= to candidate slot 1, so the war factory is the
        // first building of the pass that lists its prerequisites, ahead of
        // the radar that the refinery also unlocks. Before this rule the tech
        // multipliers of a personality and a doctrine (turtle 2 x air 1.2)
        // lifted AMRADR to 24 over GAWEAP's 15, and an American bot had no
        // factory to buy its second collector from.
        // SPEC-BOT-3c: while that factory can supply a missing collector, such
        // a building and a further copy of an owned one (a second refinery, a
        // second war factory) wait for the collector. A guess with no retail
        // reference, kept for its measured effect: the radar (1000) started
        // beside the collector (1400) and took a share of the same bank.
        // 0 is the transient "not now": an item already in the queue is still
        // finished (baseBuildingMission floors it at 1).
        if (this.onlyBuildWhenFloatingCreditsAmount && !ownsWarFactory(game, playerData)) {
            return 0;
        }
        // ceiling: awaitsCollector tests only that the side owns a collector
        // type; a bot whose war factory can never build it (a tech level that
        // forbids it) keeps these buildings at 0 for good. Upgrade path: test
        // that the collector is buildable now, as queueController's hold does.
        if ((this.onlyBuildWhenFloatingCreditsAmount || numOwned > 0) && awaitsCollector(game, playerData)) {
            return 0;
        }

        if (this.onlyBuildWhenFloatingCreditsAmount && playerData.credits < this.onlyBuildWhenFloatingCreditsAmount) {
            const scale = playerData.credits / this.onlyBuildWhenFloatingCreditsAmount;
            // Retail techs on a SCHEDULE, not on a bank balance. A healthy bot
            // spends to zero every pass (that is the normal state), so scaling
            // desire by current credits meant radar/battle lab/superweapon
            // requests never formed at all — and the pause-to-save mechanism
            // can only save toward a request that exists. Once a war factory
            // stands (core base established), keep at least 40% desire so the
            // tech ladder enters the queue and completes as income arrives.
            return priority * Math.max(scale, 0.4);
        }

        return priority;
    }

    getMaxCount(
        game: GameApi,
        playerData: PlayerData,
        technoRules: TechnoRules,
        threatCache: GlobalThreat | null,
    ): number | null {
        return this.maxNeeded;
    }
}
