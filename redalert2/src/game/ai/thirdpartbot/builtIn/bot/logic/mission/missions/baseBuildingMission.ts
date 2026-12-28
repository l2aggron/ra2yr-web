import { ObjectType, GameApi, PlayerData, QueueStatus, QueueType, TechnoRules } from "../../../../game-api";
import { MissionContext } from "../../common/context";
import { DebugLogger } from "../../common/utils";
import { buildStructureAtLocation, Mission, MissionAction, noop } from "../mission";
import { GlobalThreat } from "../../threat/threat";
import {
    BUILDING_NAME_TO_RULES,
    canPlanDefences,
    isStaticDefence,
    DEFAULT_BUILDING_PRIORITY,
    getDefaultPlacementLocation,
} from "../../building/buildingRules";
import { AntiGroundStaticDefence } from "../../building/antiGroundStaticDefence";
import { AntiAirStaticDefence } from "../../building/antiAirStaticDefence";
import { PowerPlant } from "../../building/powerPlant";
import { queueTypeToName } from "../../building/queueController";
import { EffectiveBotConfig } from "../../../../botProfiles";

// Tier/tech unlock structures: a teching personality rushes these, a rusher
// deprioritizes them. Superweapon buildings ride the same knob.
const TECH_STRUCTURE_NAMES = new Set([
    "GATECH", "NATECH", "YATECH",
    "GAAIRC", "AMRADR", "NARADR", "NAPSIS", "NACLON",
    "GAWEAT", "GACSPH", "NAMISL", "NAIRON", "YAPPET", "YAGNTC",
    "GASPYSAT", "GAOREP", "GAGAP", "GAROBO",
]);

// Production buildings that a cash-rich bot doubles down on (OpenRA's
// "spend as fast as we earn" rule): parallel factories instead of a bank.
const PRODUCTION_STRUCTURE_NAMES = new Set([
    "GAWEAP", "NAWEAP", "YAWEAP",
    "GAPILE", "NAHAND", "YABRCK",
]);
const CASH_RICH_THRESHOLD = 5000;

// Planned ground defences per building past the fourth. 2 is measured (scripts/bot-waves.ts), not
// retail; the easier levels keep the ratio of AlliedBaseDefenseCounts=25,20,6.
const PLAN_RATIO: Record<string, number> = { brutal: 2, normal: 1.6, easy: 0.5 };
// Give a planned gun a request even when the threat estimate is zero.
const PLANNED_DEFENSE_PRIORITY = 1;

// Retail difficulty texture (probed rulesmd): easy AIs are nearly undefended
// (6 statics vs 25 on brutal), run leaner economies (AIExtraRefineries=2,1,0;
// AISlaveMinerNumber=4,3,2).
// Must sit BELOW the sum of the per-type limits in buildingRules.ts (~10-12 per
// faction) or the difficulty budget can never bind and every difficulty
// fortifies identically.
const DEFENSE_CAP_BY_DIFFICULTY: Record<string, number> = { brutal: 11, normal: 7, easy: 3 };
const EXTRA_REFINERIES_BY_DIFFICULTY: Record<string, number> = { brutal: 2, normal: 1, easy: 0 };
const SLAVE_MINERS_BY_DIFFICULTY: Record<string, number> = { brutal: 4, normal: 3, easy: 2 };
const REFINERY_NAMES = new Set(["GAREFN", "NAREFN"]);
const SLAVE_MINER_NAME = "YAREFN";

// Safety net: absolute per-type copy cap for non-defense structures.
const SAME_STRUCTURE_HARD_CAP = 8;

// While a structure is in production, the placement search only needs to be
// fresh when the building actually completes — not every mission pass.
const QUEUED_PLACEMENT_REFRESH_TICKS = 60;

// On an idle queue, the options tried for a placement per pass, best first.
// ceiling: a placement search scores hundreds of tiles, so a pass stops after
// this many misses; a fourth-ranked option with room waits until one of the
// first three is placed or drops out. A miss of the default placement runs two
// searches (the 2-cell gap, then the 1-cell fallback in buildingRules.ts
// getDefaultPlacementLocation), so a pass can run up to twice this number of
// failed searches (6). Upgrade path: cache misses per name for a few hundred
// ticks and walk further down the list.
const MAX_PLACEMENT_SEARCHES_PER_PASS = 3;

// Legacy mission encompassing the old "build queue" logic.
export class BaseBuildingMission extends Mission {
    private cachedPlacement: { name: string; location: { rx: number; ry: number }; at: number } | null = null;

    constructor(
        private queueType: QueueType,
        logger: DebugLogger,
        private config?: EffectiveBotConfig,
    ) {
        super(`building-mission-${queueTypeToName(queueType)}`, logger);
    }

    _onAiUpdate(context: MissionContext): MissionAction {
        const options = context.player.production.getAvailableObjects(this.queueType);
        const playerData = context.game.getPlayerData(context.player.name);

        // Structure queues hold a single item, so while something is in
        // production the "best available" recomputation flips to the next-best
        // building. Committing to a new choice every tick makes the queue
        // controller dequeue the in-progress item and the bot oscillates
        // forever without completing anything. Stick with the current item
        // until it is placed.
        const queueData = context.player.production.getQueueData(this.queueType);
        if (queueData.status !== QueueStatus.Idle && queueData.items.length > 0) {
            const current = queueData.items[0].rules;
            // The full placement search (adjacency + crowding scoring over
            // hundreds of tiles) used to run EVERY pass for the whole
            // multi-hundred-tick production; refresh it sparsely instead.
            const currentTick = context.game.getCurrentTick();
            let location: { rx: number; ry: number } | undefined;
            if (
                this.cachedPlacement &&
                this.cachedPlacement.name === current.name &&
                currentTick < this.cachedPlacement.at + QUEUED_PLACEMENT_REFRESH_TICKS
            ) {
                location = this.cachedPlacement.location;
            } else {
                const fresh = this.getBestLocationForStructure(context.game, playerData, current);
                if (fresh) {
                    location = fresh;
                    this.cachedPlacement = { name: current.name, location: fresh, at: currentTick };
                } else if (this.cachedPlacement?.name === current.name) {
                    // A placement miss is usually TRANSIENT — a unit parked on
                    // the spot, or an adjacency ring that is momentarily full.
                    // Dropping the location here returned noop(), which deleted
                    // the mission request, which made the queue controller
                    // cancel the in-progress structure — and at Ready that
                    // structure is already 100% PAID FOR. The bot then looped
                    // build -> pay -> cancel -> refund -> rebuild and never
                    // landed anything, which is how one ended up with a
                    // construction yard, a power plant and a refinery frozen at
                    // 15%. Keep the last known location so the request survives;
                    // if it is genuinely unplaceable, the engine's own
                    // placement-failure backoff handles it at Ready.
                    location = this.cachedPlacement.location;
                    this.cachedPlacement = { name: current.name, location, at: currentTick };
                } else {
                    this.cachedPlacement = null;
                }
            }
            if (location) {
                const priority = this.getPriorityForBuildingOption(
                    current,
                    context.game,
                    playerData,
                    context.matchAwareness.getThreatCache(),
                );
                // NEGATIVE = hard count cap: stop requesting so the queue
                // controller cancels at Ready (the bio-reactor/power-plant
                // farm fix — the dangling request otherwise re-queues the same
                // structure forever). Priority exactly 0 is TRANSIENT ("not
                // wanted right now": credits momentarily at 0 on an
                // onlyBuildWhenFloatingCredits structure, or the threat that
                // justified a defence receded) — dropping the request there
                // makes the bot build to 100% and refund, forever. Finish it.
                if (priority < 0) {
                    this.cachedPlacement = null;
                    return noop();
                }
                return buildStructureAtLocation(current.name, Math.max(priority, 1), location.rx, location.ry);
            }
            return noop();
        }

        if (options.length === 0) {
            return noop();
        }

        const { game, matchAwareness } = context;
        const threatCache = matchAwareness.getThreatCache();

        const optionWithPriority = options.map((option) => {
            return {
                option,
                priority: this.getPriorityForBuildingOption(option, game, playerData, threatCache),
            };
        });

        // Ask for the best option that has somewhere to stand. Stopping at the
        // top option alone left a whole queue idle while that one building had
        // no place: a Yuri bot's Armory queue held YAGNTC as its best option
        // with no location from tick 17585 to the end of a 30066-tick match,
        // and built neither the Genetic Mutator nor a single defence after it.
        // The sort is stable: of two equal priorities the earlier option wins.
        const ranked = optionWithPriority
            .filter((entry) => entry.priority > 0)
            .sort((a, b) => b.priority - a.priority)
            .slice(0, MAX_PLACEMENT_SEARCHES_PER_PASS);

        for (const { option, priority } of ranked) {
            const location = this.getBestLocationForStructure(game, playerData, option);
            if (location) {
                return buildStructureAtLocation(option.name, priority, location.rx, location.ry);
            }
        }
        return noop();
    }

    getGlobalDebugText(): string | undefined {
        return undefined;
    }

    getPriority(): number {
        return 0;
    }

    private getPriorityForBuildingOption(
        option: TechnoRules,
        game: GameApi,
        playerStatus: PlayerData,
        threatCache: GlobalThreat | null,
    ) {
        if (BUILDING_NAME_TO_RULES.has(option.name)) {
            let logic = BUILDING_NAME_TO_RULES.get(option.name)!;
            let priority = logic.getPriority(game, playerStatus, option, threatCache);
            if (this.config && logic instanceof AntiGroundStaticDefence && canPlanDefences(game, playerStatus)) {
                const difficulty = this.config.difficultyId;
                const buildings = game.getVisibleUnits(playerStatus.name, "self",
                    (r) => r.type === ObjectType.Building && !isStaticDefence(r));
                // Retail inserts defences from slot four of the base plan (0x5054B0).
                const cap = DEFENSE_CAP_BY_DIFFICULTY[difficulty] ?? 20;
                const planned = Math.min(cap - Math.ceil(cap / 4),
                    Math.floor(Math.max(0, buildings.length - 4) * (PLAN_RATIO[difficulty] ?? PLAN_RATIO.normal)));
                if (planned > 0 && game.getVisibleUnits(playerStatus.name, "self", (r) => r === option).length < logic.limit) {
                    const defenses = game.getVisibleUnits(playerStatus.name, "self", isStaticDefence);
                    const ground = defenses.filter((id) => {
                        const unit = game.getUnitData(id);
                        return unit?.primaryWeapon?.projectileRules.isAntiGround ||
                            unit?.secondaryWeapon?.projectileRules.isAntiGround;
                    });
                    if (ground.length < planned) {
                        priority = Math.max(priority, PLANNED_DEFENSE_PRIORITY);
                    }
                }
            }
            // Same-structure spam guard (independent of config/personality).
            // Defenses have the per-difficulty budget below and power plants
            // have a need-scaled cap; nothing else has a legitimate reason to
            // exceed this many copies of the SAME structure.
            if (priority > 0 && !isStaticDefence(option) && !(logic instanceof PowerPlant)) {
                const copies = game.getVisibleUnits(playerStatus.name, "self", (r) => r.name === option.name).length;
                if (copies >= SAME_STRUCTURE_HARD_CAP) {
                    return -1;
                }
            }
            // Personality flavor: turtles fortify and tech, rushers skip both.
            if (this.config && priority > 0) {
                if (logic instanceof AntiGroundStaticDefence || logic instanceof AntiAirStaticDefence) {
                    priority *= this.config.defensePriorityMultiplier * (this.config.matchDoctrine?.doctrine.defensePriorityMultiplier ?? 1);
                    // Retail per-difficulty static-defense budget.
                    const defenseCap = DEFENSE_CAP_BY_DIFFICULTY[this.config.difficultyId] ?? 20;
                    const owned = game.getVisibleUnits(playerStatus.name, "self", isStaticDefence).length;
                    if (owned >= defenseCap) {
                        return -1;
                    }
                } else if (REFINERY_NAMES.has(option.name)) {
                    // Retail AIExtraRefineries: 1 + {2,1,0} by difficulty.
                    const refineryCap = 1 + (EXTRA_REFINERIES_BY_DIFFICULTY[this.config.difficultyId] ?? 1);
                    const owned = game.getVisibleUnits(playerStatus.name, "self", (r) => r.name === option.name).length;
                    if (owned >= refineryCap) {
                        return -1;
                    }
                } else if (option.name === SLAVE_MINER_NAME) {
                    // Retail AISlaveMinerNumber: 4/3/2 by difficulty.
                    const minerCap = SLAVE_MINERS_BY_DIFFICULTY[this.config.difficultyId] ?? 3;
                    const owned = game.getVisibleUnits(playerStatus.name, "self", (r) => r.name === SLAVE_MINER_NAME).length;
                    if (owned >= minerCap) {
                        return -1;
                    }
                } else if (TECH_STRUCTURE_NAMES.has(option.name)) {
                    priority *= this.config.techPriorityMultiplier * (this.config.matchDoctrine?.doctrine.techPriorityMultiplier ?? 1);
                }
                // Parallel production is only worth building when the economy
                // can actually FEED it: a second war factory bought while poor
                // sits idle (the queue starves even one factory) and reads as
                // a pointless duplicate. With money it is a real +25% build
                // speed (retail MultipleFactory=0.8) plus delivery overflow.
                if (PRODUCTION_STRUCTURE_NAMES.has(option.name)) {
                    const owned = game.getVisibleUnits(playerStatus.name, "self", (r) => r.name === option.name).length;
                    if (owned >= 1 && playerStatus.credits < 1500) {
                        // Transient zero — re-evaluated when the bank recovers.
                        return 0;
                    }
                    // Cash-rich: convert the bank into parallel production.
                    if (playerStatus.credits > CASH_RICH_THRESHOLD) {
                        priority *= 2;
                    }
                }
                // Opening book shapes the first minutes of the match.
                const doctrine = this.config.matchDoctrine;
                if (doctrine && game.getCurrentTick() < doctrine.openingUntilTick) {
                    priority *= doctrine.openingMultipliers[option.name] ?? 1;
                }
            }
            return priority;
        } else {
            // Fallback priority when there are no rules.
            return (
                DEFAULT_BUILDING_PRIORITY - game.getVisibleUnits(playerStatus.name, "self", (r) => r == option).length
            );
        }
    }

    private getBestLocationForStructure(
        game: GameApi,
        playerData: PlayerData,
        objectReady: TechnoRules,
    ): { rx: number; ry: number } | undefined {
        if (BUILDING_NAME_TO_RULES.has(objectReady.name)) {
            let logic = BUILDING_NAME_TO_RULES.get(objectReady.name)!;
            return logic.getPlacementLocation(game, playerData, objectReady);
        } else {
            // fallback placement logic
            return getDefaultPlacementLocation(game, playerData, playerData.startLocation, objectReady);
        }
    }

    private handleBuildingReady(context: MissionContext, objectReady: TechnoRules) {
        const { game, player } = context;
        const { actions: actionsApi } = player;
        const playerData = game.getPlayerData(player.name);
        let location: { rx: number; ry: number } | undefined = this.getBestLocationForStructure(
            game,
            playerData,
            objectReady,
        );
        if (location !== undefined) {
            this.logger(
                `Completed (${queueTypeToName(this.queueType)}): ${objectReady.name}, placing at ${location.rx},${
                    location.ry
                }`,
            );
            actionsApi.placeBuilding(objectReady.name, location.rx, location.ry);
        } else {
            this.logger(`Completed (${queueTypeToName(this.queueType)}): ${objectReady.name} but nowhere to place it`);
        }
    }
}
