import { Box2, GameApi, GameMath, PlayerData, TechnoRules, Tile, Vector2 } from "../../../game-api";
import { GlobalThreat } from "../threat/threat";
import { BasicBuilding } from "./basicBuilding";
import { getDefaultPlacementLocation } from "./buildingRules";
import { getCachedTechnoRules } from "../common/rulesCache";
import { isRefineryBuilding } from "../common/utils";

const NO_REFINERY_DISTANCE = 10;
const REFINERY_HARD_LIMIT = 6;
// SPEC-BOT-3a. Above the highest barracks priority, 12 x 2 (cash-rich) x 1.8
// (the barracks-first opening) = 43.2, and below a power plant on low power (100).
const FIRST_REFINERY_PRIORITY = 50;

export class ResourceCollectionBuilding extends BasicBuilding {
    constructor(basePriority: number, maxNeeded: number, onlyBuildWhenFloatingCreditsAmount?: number) {
        super(basePriority, maxNeeded, onlyBuildWhenFloatingCreditsAmount);
    }

    getPlacementLocation(
        game: GameApi,
        playerData: PlayerData,
        technoRules: TechnoRules,
    ): { rx: number; ry: number } | undefined {
        // Prefer spawning close to ore.
        const conyardVectors = game
            .getVisibleUnits(playerData.name, "self", (r) => r.constructionYard)
            .map((r) => game.getGameObjectData(r)?.tile)
            .filter((t): t is Tile => !!t)
            .map((t) => new Vector2(t.rx, t.ry));

        if (conyardVectors.length === 0) {
            return undefined;
        }

        var closeOre: Tile | undefined;
        var closeOreDist: number | undefined;
        let selectedLocation: Vector2 = conyardVectors[0];

        for (const conyard of conyardVectors) {
            let allTileResourceData = game.mapApi.getAllTilesResourceData();
            for (let i = 0; i < allTileResourceData.length; ++i) {
                let tileResourceData = allTileResourceData[i];
                if (tileResourceData.spawnsOre) {
                    let dist = GameMath.sqrt(
                        (conyard.x - tileResourceData.tile.rx) ** 2 + (conyard.y - tileResourceData.tile.ry) ** 2,
                    );
                    if (closeOreDist == undefined || dist < closeOreDist) {
                        closeOreDist = dist;
                        closeOre = tileResourceData.tile;
                    }
                }
            }
        }
        if (closeOre) {
            selectedLocation = new Vector2(closeOre.rx, closeOre.ry);
        }
        return getDefaultPlacementLocation(game, playerData, selectedLocation, technoRules, false, 2);
    }

    getPriority(
        game: GameApi,
        playerData: PlayerData,
        technoRules: TechnoRules,
        threatCache: GlobalThreat | null,
    ): number {
        const priority = super.getPriority(game, playerData, technoRules, threatCache);
        if (priority <= 0) {
            return priority;
        }
        // SPEC-BOT-3a: the first refinery goes right after the first power
        // plant, ahead of the barracks. This is NOT the order of retail's AI,
        // whose base plan (HouseClass_GenerateAIBuildList_EnsureSanity 0x5054B0) reads
        // construction yard, power, barracks, refinery, war factory. Measured
        // headless: with the barracks first, infantry spent about 2700 credits
        // during the refinery's 1250 ticks, before the war factory entered the
        // queue and raised the collector reserve (SPEC-BOT-14), and the Soviet
        // bot had its second collector by tick 5400 in 2 of 9 matches.
        if (game.getVisibleUnits(playerData.name, "self", isRefineryBuilding).length === 0) {
            return Math.max(priority, FIRST_REFINERY_PRIORITY);
        }
        return priority;
    }

    // Don't build/start selling these if we don't have any harvesters
    getMaxCount(
        game: GameApi,
        playerData: PlayerData,
        technoRules: TechnoRules,
        threatCache: GlobalThreat | null,
    ): number | null {
        const harvesters = game.getVisibleUnits(playerData.name, "self", (r) => r.harvester).length;
        // if there is no refinery within distance of a conyard, that conyard wants an expansion
        const conyardBoxes = game
            .getVisibleUnits(playerData.name, "self", (r) => r.constructionYard)
            .map((r) => game.getGameObjectData(r)?.tile)
            .filter((t): t is Tile => !!t)
            .map((t) => new Vector2(t.rx, t.ry))
            .map((v) => new Box2(v.clone().subScalar(NO_REFINERY_DISTANCE), v.clone().addScalar(NO_REFINERY_DISTANCE)));
        const conyardsWithRefineries = conyardBoxes
            .map((b) => game.getUnitsInArea(b))
            .filter((unitIds) =>
                unitIds.some((unitId) => {
                    const rules = getCachedTechnoRules(game, unitId);
                    return !!rules && isRefineryBuilding(rules);
                }),
            );
        const conyardsWithoutRefineries = conyardBoxes.length - conyardsWithRefineries.length;

        // Retail causality: a refinery SPAWNS a free miner, so refineries lead
        // and harvesters follow. Deriving the cap from harvesters inverted that
        // — at 0 harvesters the cap evaluated to max(1, 0) = ONE refinery, so a
        // bot that had not yet received a miner (or had lost one) could never
        // build its way out. Allow a solid economic base up front, then let
        // harvester count justify further expansion.
        const BASE_REFINERIES = 3;
        return Math.max(
            BASE_REFINERIES,
            Math.min(REFINERY_HARD_LIMIT, harvesters + 2 * conyardsWithoutRefineries),
        );
    }
}
