import {
    ActionsApi,
    GameApi,
    MovementZone,
    ObjectType,
    PlayerData,
    ProductionApi,
    QueueStatus,
    QueueType,
    TechnoRules,
    Vector2,
} from "../../../game-api";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { GlobalThreat } from "../threat/threat";
import {
    BUILDING_NAME_TO_RULES,
    COLLECTOR_RULES,
    TechnoRulesWithPriority,
    getDefaultPlacementLocation,
} from "./buildingRules";
import { BasicGroundUnit } from "./basicGroundUnit";
import { BasicAirUnit } from "./basicAirUnit";
import { ArtilleryUnit } from "./artilleryUnit";
import { SupabotContext } from "../common/context";
import { UnitRequest } from "../mission/missionController";
import { isBaseUnderAttack } from "../mission/missions/defenceMission";
import { EffectiveBotConfig } from "../../../botProfiles";
import { isRefineryBuilding } from "../common/utils";

export const QUEUES = [
    QueueType.Structures,
    QueueType.Armory,
    QueueType.Infantry,
    QueueType.Vehicles,
    QueueType.Aircrafts,
    QueueType.Ships,
];

function isBuildingQueue(queueType: QueueType): boolean {
    return queueType === QueueType.Structures || queueType === QueueType.Armory;
}

export const queueTypeToName = (queue: QueueType) => {
    switch (queue) {
        case QueueType.Structures:
            return "Structures";
        case QueueType.Armory:
            return "Armory";
        case QueueType.Infantry:
            return "Infantry";
        case QueueType.Vehicles:
            return "Vehicles";
        case QueueType.Aircrafts:
            return "Aircrafts";
        case QueueType.Ships:
            return "Ships";
        default:
            return "Unknown";
    }
};

type QueueState = {
    queue: QueueType;
    /** sorted in ascending order (last item is the topItem) */
    items: TechnoRulesWithPriority[];
    topItem: TechnoRulesWithPriority | undefined;
    /** Raw availability for this queue (cached — the engine query is expensive). */
    options: TechnoRules[];
};

/**
 * The state "too few ore collectors" (SPEC-BOT-14). Every active queue draws
 * about the same credits per tick (ProductionTrait.tickQueue), so a purchase
 * started beside the collector takes part of a bank that cannot pay for
 * both. While this state lasts, a new purchase must leave `reserve` in the bank.
 */
type CollectorHold = {
    /** The collector this bot buys from a factory (CMIN, HARV). */
    collector: TechnoRules;
    /**
     * Credits kept in the bank: the collector's price unless it is already in
     * its queue, plus, unless the base is under attack, the price of each
     * missing factory the bot is buying now (its top structure or queued).
     */
    reserve: number;
    /** Set while the collector can be queued now: its queue and its explicit priority. */
    buildable?: { queue: QueueType; priority: number };
};

/**
 * The state "refinery hold" (SPEC-BOT-20, SPEC-BOT-21): an Allied or Soviet bot
 * owns a construction yard and no refinery, and can queue a refinery. Without
 * a refinery the bot has no ore income (SPEC-BOT-18), and every active queue
 * draws about the same credits per tick (ProductionTrait.tickQueue), so a unit
 * or a lesser structure started now takes part of the refinery's money.
 */
type RefineryHold = {
    /** The refinery the bot can queue (GAREFN, NAREFN). */
    refinery: TechnoRules;
    /**
     * Credits a new unit purchase must leave in the bank: the refinery's
     * full price, also while the refinery is in the Structures queue. A
     * queued refinery draws its price over its build time, so money in the
     * bank is not yet its money. Measured live (bot-refinery-rebuild, first
     * green run): with the reserve at 0 once queued, both bots bought
     * infantry from their sale money and their refineries stalled at 76-77%.
     * ceiling: the full price over-reserves once the refinery is part-built;
     * the queue API exposes no build progress to subtract.
     */
    reserve: number;
    /** The refinery's own priority: a structure below it waits (SPEC-BOT-21). */
    priority: number;
    /** False while hostiles stand at the base: the unit-queue term is dropped (SPEC-BOT-20). */
    holdsUnits: boolean;
};

const PLACEMENT_FAILURE_RETRY_THRESHOLD = 3;
const PLACEMENT_FAILURE_CANCEL_THRESHOLD = 10;

// Unit queues that background production keeps busy.
const BACKGROUND_PRODUCTION_QUEUES = [QueueType.Infantry, QueueType.Vehicles, QueueType.Aircrafts];

// Counter-composition: when the enemy census skews air/armor/infantry, these
// names get a production boost (side-agnostic sets; unavailable names are
// simply never candidates).
const AA_CAPABLE_NAMES = new Set(["GGI", "NASAM", "JUMPJET", "FV", "HTK", "FLAKT", "YTNK"]);
const ANTI_ARMOR_NAMES = new Set(["TNKD", "MGTK", "APOC", "DRON", "TTNK", "SHK", "BRUTE", "TELE", "SREF", "V3"]);
const ANTI_INFANTRY_NAMES = new Set(["DESO", "VIRUS", "SNIPE", "MTNK", "HTNK", "LTNK", "SCHP", "GHOST"]);
// Our own air units: production backs off as the enemy stacks AA (the other
// half of the counter-composition loop — stop feeding Kirovs to a flak wall).
const OWN_AIR_NAMES = new Set(["JUMPJET", "ORCA", "BEAG", "ZEP", "DISK"]);
const CENSUS_INTERVAL_TICKS = 450;

export class QueueController {
    private queueStates: QueueState[] = [];
    private collectorHold: CollectorHold | undefined;
    private refineryHold: RefineryHold | undefined;
    /**
     * SPEC-BOT-17: per building queue, the request its current item had at the
     * last update that saw the item in the queue.
     */
    private inProductionRequests: Map<QueueType, UnitRequest> = new Map();
    private nextRepairAt = 0;
    private previousUpdateAt?: number;
    private placementFailures: Map<string, number> = new Map();
    private config?: EffectiveBotConfig;
    private lastCensusAt = -CENSUS_INTERVAL_TICKS;
    private counterMultipliers: { aa: number; antiArmor: number; antiInfantry: number; ownAir: number } = {
        aa: 1,
        antiArmor: 1,
        antiInfantry: 1,
        ownAir: 1,
    };
    // Retail AIForcePredictionFudge: how badly this difficulty misjudges the
    // enemy army when picking counters (easy bots build the wrong things).
    private static readonly CENSUS_FUDGE_BY_DIFFICULTY: Record<string, number> = {
        brutal: 5,
        normal: 25,
        easy: 80,
    };

    constructor() {}

    public setConfig(config: EffectiveBotConfig): void {
        this.config = config;
    }

    /**
     * Counter-composition: census the visible enemy army and shift background
     * production toward its counters. This is what makes a rematch diverge —
     * the bot answers what YOU are doing.
     */
    private updateEnemyCensus(context: SupabotContext): void {
        const { game, player } = context;
        const currentTick = game.getCurrentTick();
        if (currentTick < this.lastCensusAt + CENSUS_INTERVAL_TICKS) {
            return;
        }
        this.lastCensusAt = currentTick;
        let air = 0;
        let armor = 0;
        let infantry = 0;
        let enemyAa = 0;
        let total = 0;
        // Global inventory like retail's AIForcePrediction — the per-difficulty
        // CENSUS_FUDGE is the misjudgment texture, not the shroud.
        for (const id of (game as any).getEnemyUnitsGlobal(player.name)) {
            const data = game.getGameObjectData(id);
            const rules: any = data?.rules;
            if (!rules?.isSelectableCombatant && !rules?.isBaseDefense) {
                continue;
            }
            total++;
            if (rules.movementZone === MovementZone.Fly) {
                air++;
            } else if ((data!.type as any) === ObjectType.Vehicle) {
                armor++;
            } else if ((data!.type as any) === ObjectType.Infantry) {
                infantry++;
            }
            if (AA_CAPABLE_NAMES.has(rules.name) || rules.name === "NAFLAK" || rules.name === "YAGGUN") {
                enemyAa++;
            }
        }
        if (total < 5) {
            this.counterMultipliers = { aa: 1, antiArmor: 1, antiInfantry: 1, ownAir: 1 };
            return;
        }
        // Fudge the appraisal per difficulty (retail AIForcePredictionFudge):
        // easy bots misjudge your composition by up to +/-80% and answer with
        // the wrong counters; brutal reads you nearly perfectly.
        const fudge = QueueController.CENSUS_FUDGE_BY_DIFFICULTY[this.config?.difficultyId ?? "normal"] ?? 25;
        const misjudge = (fraction: number): number => {
            const jitter = game.generateRandomInt(-fudge, fudge) / 100;
            return Math.max(0, fraction * (1 + jitter));
        };
        const airFrac = misjudge(air / total);
        const armorFrac = misjudge(armor / total);
        const infFrac = misjudge(infantry / total);
        const aaFrac = misjudge(enemyAa / total);
        this.counterMultipliers = {
            aa: Math.min(2.5, 1 + airFrac * 3),
            antiArmor: Math.min(2, 1 + armorFrac * 1.2),
            antiInfantry: Math.min(2, 1 + infFrac * 1.2),
            // Heavy enemy AA discourages building more of our own air.
            ownAir: Math.max(0.35, 1 - aaFrac * 1.5),
        };
    }

    public onAiUpdate(
        context: SupabotContext,
        threatCache: GlobalThreat | null,
        unitTypeRequests: Map<string, UnitRequest>,
        logger: (message: string) => void,
    ) {
        const { game, player } = context;
        const { production: productionApi, actions: actionsApi } = player;
        const playerData = game.getPlayerData(player.name);
        this.queueStates = QUEUES.map((queueType) => {
            const options = productionApi.getAvailableObjects(queueType);
            const items = QueueController.getPrioritiesForBuildingOptions(options, unitTypeRequests);
            const topItem = items.length > 0 ? items[items.length - 1] : undefined;
            return {
                queue: queueType,
                items,
                // only if the top item has a  priority above zero
                topItem: topItem && topItem.priority > 0 ? topItem : undefined,
                options,
            };
        });
        this.refineryHold = this.findRefineryHold(context, playerData, threatCache);
        // SPEC-BOT-20: the collector needs a refinery (Prerequisite=PROC) and a
        // new refinery brings one (FreeUnit=), so while the refinery hold
        // lasts it stands in place of the collector hold.
        this.collectorHold = this.refineryHold ? undefined : this.findCollectorHold(context, playerData, threatCache);
        // A queue with no top item contributes nothing. `?.` without a
        // fallback yields `undefined` and `0 + undefined` is NaN — with six
        // queues at least one is always requestless (Ships always is), so both
        // totals were NaN every tick, which made the pause-to-save test always
        // false and every OnHold resume condition unreachable.
        const totalWeightAcrossQueues = this.queueStates
            .map((decision) => decision.topItem?.priority ?? 0)
            .reduce((pV, cV) => pV + cV, 0);
        // The price the player would be charged, not the raw Cost: with an
        // Industrial Plant the two differ by a quarter, and this total is
        // compared against credits to pause and resume queues.
        const totalCostAcrossQueues = this.queueStates
            .map((decision) =>
                decision.topItem ? game.getPurchaseValue(playerData.name, decision.topItem.unit) : 0,
            )
            .reduce((pV, cV) => pV + cV, 0);

        this.queueStates.forEach((decision) => {
            this.updateBuildQueue(
                game,
                productionApi,
                actionsApi,
                playerData,
                threatCache,
                unitTypeRequests,
                decision.queue,
                decision.topItem,
                totalWeightAcrossQueues,
                totalCostAcrossQueues,
                logger,
            );
        });

        // Background army production: never let a factory sit idle while we
        // can afford units. Missions still outprioritize (their requests own
        // the topItem slot); this fills the gaps so a standing army is always
        // growing and attack squads can assemble from free units instantly.
        this.updateBackgroundProduction(context, threatCache, logger);

        // SPEC-BOT-29: catch up on elapsed frames, but never bank idle updates.
        const now = game.getCurrentTick();
        const previous = this.previousUpdateAt ?? now;
        this.previousUpdateAt = now;
        const reserve = game.rulesApi.ai.creditReserve;
        if (now < this.nextRepairAt || playerData.credits < reserve) {
            return;
        }
        // One pass in owned order: a queued wrench is not visible until later.
        const buildings = game.getVisibleUnits(playerData.name, "self",
            // Retail CanRepair (asm:143108-143126) refuses ClickRepairable=no, and so
            // does the wrench order: picking one would hold the timer for good.
            (r) => r.type === ObjectType.Building && r.repairable && r.clickRepairable);
        for (const id of buildings) {
            const unit = game.getUnitData(id);
            if (!unit?.hitPoints || !unit.maxHitPoints || unit.hitPoints >= unit.maxHitPoints || unit.hasWrenchRepair ||
                // Retail skips missions 0x12 and 0x13, construction and sale.
                unit.buildStatus !== BuildStatus.Ready) {
                continue;
            }
            if (game.getPlayerData(playerData.name).credits < reserve) {
                break;
            }
            actionsApi.toggleRepairWrench(id);
            const delay = game.getRepairDelay(playerData.name);
            const gap = game.generateRandomInt(Math.trunc(delay * 225), Math.trunc(delay * 1800));
            // The house clears the flag after the buildings have run in the frame
            // the timer ends, so the next start is one frame later.
            this.nextRepairAt = Math.max(this.nextRepairAt, previous) + gap + 1;
            if (this.nextRepairAt > now) {
                break;
            }
        }
    }

    /**
     * SPEC-BOT-14: the hold that is in force while the bot owns fewer collectors
     * than its Harvester rule needs. Must run after `this.queueStates` is filled.
     * The reserve has two terms, each all-or-nothing:
     * - The collector's price, until the collector is in its production queue
     *   (queued or being built). From then on its money is already committed.
     * - The price of each building the collector's Prerequisite= names and the
     *   bot does not own (the war factory), but only while that building is the
     *   top item of the Structures queue state or is in the Structures queue.
     *   A missing factory that nothing decides or builds adds nothing: live, the
     *   term froze 3400 credits for 3700 ticks while no factory was on the way.
     *   A prerequisite group (PROC) names no single building and adds nothing.
     * While hostiles stand at the base (the DefenceMission signal), the factory
     * term is dropped: background production is the bot's only source of new
     * defenders.
     */
    private findCollectorHold(
        context: SupabotContext,
        playerData: PlayerData,
        threatCache: GlobalThreat | null,
    ): CollectorHold | undefined {
        const { game, player } = context;
        // Queued or being built: the queue API exposes no build progress.
        const inQueue = (queue: QueueType, unitName: string) =>
            player.production.getQueueData(queue).items.some((item) => item.rules.name === unitName);
        const structures = this.queueStates.find((state) => state.queue === QueueType.Structures);
        for (const [name, rule] of COLLECTOR_RULES) {
            const collector: TechnoRules | undefined = game.rulesApi.vehicleRules.get(name);
            if (!collector || !playerData.country || !collector.hasOwner(playerData.country)) {
                continue;
            }
            const owns = (filter: (r: TechnoRules) => boolean) =>
                game.getVisibleUnits(playerData.name, "self", filter).length;
            if (owns((r) => r.harvester) >= rule.getMinNeeded()) {
                return undefined;
            }
            const queueState = this.queueStates.find((state) => state.options.some((o) => o.name === name));
            const priority = queueState ? rule.getPriority(game, playerData, collector, threatCache) : 0;
            const buildable = queueState && priority > 0 ? { queue: queueState.queue, priority } : undefined;
            // No collector to queue and no yard to build its factory: the bot
            // cannot reach one, so its money is free for a last stand.
            // ceiling: a collector a yard can never unlock (a tech-level cap)
            // keeps the reserve for good; test the tech level here if a game
            // mode needs it.
            if (!buildable && owns((r) => r.constructionYard) === 0) {
                return undefined;
            }
            // A collector in its queue has its money committed already.
            const collectorQueued = !!queueState && inQueue(queueState.queue, name);
            let reserve = collectorQueued ? 0 : game.getPurchaseValue(playerData.name, collector);
            // A missing factory counts only while the bot is buying it.
            const beingBought = (factory: TechnoRules) =>
                structures?.topItem?.unit.name === factory.name || inQueue(QueueType.Structures, factory.name);
            const missingFactories = collector.prerequisite
                .map((prerequisite): TechnoRules | undefined => game.rulesApi.buildingRules.get(prerequisite))
                .filter((factory): factory is TechnoRules => !!factory && owns((r) => r.name === factory.name) === 0)
                .filter(beingBought);
            // A context without match awareness (no hostile map) keeps the factory term.
            if (missingFactories.length > 0 && !(context.matchAwareness && isBaseUnderAttack(context))) {
                for (const factory of missingFactories) {
                    reserve += game.getPurchaseValue(playerData.name, factory);
                }
            }
            return { collector, reserve, buildable };
        }
        return undefined;
    }

    /**
     * SPEC-BOT-14..16: true when the collector hold keeps `unit` from starting now.
     * - The collector itself is never held.
     * - A defence is never held: its priority answers a measured threat.
     * - A structure is held only once the collector can be queued. Before
     *   that, each structure is the collector's factory or stands on the way
     *   to it. A structure whose priority reaches the collector's own (a power
     *   plant on low power) is not held.
     * - On the collector's own queue nothing else starts: the collector goes
     *   first.
     * - Any other purchase must leave the reserve in the bank
     *   (`CollectorHold.reserve`; 0 while the collector is in its queue and no
     *   factory is being bought, so only the price itself must be in the bank).
     */
    private collectorHoldDefers(
        game: GameApi,
        playerData: PlayerData,
        queueType: QueueType,
        unit: TechnoRules,
        priority: number = 0,
    ): boolean {
        const hold = this.collectorHold;
        if (!hold || unit.name === hold.collector.name || queueType === QueueType.Armory) {
            return false;
        }
        if (queueType === QueueType.Structures) {
            if (!hold.buildable || priority >= hold.buildable.priority) {
                return false;
            }
        } else if (hold.buildable?.queue === queueType) {
            return true;
        }
        return playerData.credits - game.getPurchaseValue(playerData.name, unit) < hold.reserve;
    }

    /**
     * SPEC-BOT-20, SPEC-BOT-21: the refinery hold, or undefined. Must run after
     * `this.queueStates` is filled.
     * ceiling: a Yuri bot is left out. Its refinery is the Slave Miner
     * (YAREFN / a deployed SMIN, `Enslaves=`), which its count-based rule
     * already orders (SPEC-BOT-2); give it its own term here if a Yuri bot
     * is seen stuck without one.
     * ceiling: a refinery that the bot can queue but never place keeps the
     * hold for good; test the placement here if that is ever seen.
     */
    private findRefineryHold(
        context: SupabotContext,
        playerData: PlayerData,
        threatCache: GlobalThreat | null,
    ): RefineryHold | undefined {
        const { game } = context;
        const owns = (filter: (r: TechnoRules) => boolean) =>
            game.getVisibleUnits(playerData.name, "self", filter).length;
        if (owns((r) => r.constructionYard) === 0 || owns(isRefineryBuilding) > 0) {
            return undefined;
        }
        const structures = this.queueStates.find((state) => state.queue === QueueType.Structures);
        const refinery = structures?.options.find((option) => isRefineryBuilding(option) && !option.enslaves);
        if (!refinery) {
            return undefined;
        }
        const reserve = game.getPurchaseValue(playerData.name, refinery);
        // The rule's priority, not the mission's request: the Structures
        // mission requests only its best option, so a refinery that is not the
        // best has no request to compare against.
        const priority =
            BUILDING_NAME_TO_RULES.get(refinery.name)?.getPriority(game, playerData, refinery, threatCache) ?? 0;
        // A context without match awareness (no hostile map) keeps the unit term.
        const holdsUnits = !(context.matchAwareness && isBaseUnderAttack(context));
        return { refinery, reserve, priority, holdsUnits };
    }

    /**
     * SPEC-BOT-20, SPEC-BOT-21: true when the refinery hold keeps `unit` from
     * starting now.
     * - A refinery is never held, nor a defence (the Armory queue): its
     *   priority answers a measured threat.
     * - A structure whose priority is below the refinery's does not start,
     *   whatever the credits (SPEC-BOT-21).
     * - A unit on the Infantry, Vehicles or Aircraft queue must leave the
     *   reserve in the bank, unless hostiles stand at the base (SPEC-BOT-20).
     */
    private refineryHoldDefers(
        game: GameApi,
        playerData: PlayerData,
        queueType: QueueType,
        unit: TechnoRules,
        priority: number = 0,
    ): boolean {
        const hold = this.refineryHold;
        if (!hold || queueType === QueueType.Armory || isRefineryBuilding(unit)) {
            return false;
        }
        // ceiling: `priority` is the mission layer's (after personality, doctrine,
        // opening and cash multipliers), `hold.priority` the refinery rule's raw
        // score. No multiplier lowers a refinery today (doctrines.ts: 1.6 at most),
        // so the mission always asks for the refinery first. A book that scaled it
        // below 1 could hold every structure while the refinery is never asked for;
        // compare on the mission's scale then.
        if (queueType === QueueType.Structures) {
            return priority < hold.priority;
        }
        if (!hold.holdsUnits || !BACKGROUND_PRODUCTION_QUEUES.includes(queueType)) {
            return false;
        }
        return playerData.credits - game.getPurchaseValue(playerData.name, unit) < hold.reserve;
    }

    /** True when the refinery hold or the collector hold keeps `unit` from starting now. */
    private purchaseHeld(
        game: GameApi,
        playerData: PlayerData,
        queueType: QueueType,
        unit: TechnoRules,
        priority: number = 0,
    ): boolean {
        return (
            this.refineryHoldDefers(game, playerData, queueType, unit, priority) ||
            this.collectorHoldDefers(game, playerData, queueType, unit, priority)
        );
    }

    /**
     * Queues a personality-weighted unit on any idle unit queue that has no
     * pending mission request, as long as credits stay above the structure
     * reserve. Harvester shortfalls take precedence (economy first).
     */
    private updateBackgroundProduction(
        context: SupabotContext,
        threatCache: GlobalThreat | null,
        logger: (message: string) => void,
    ): void {
        const { game, player } = context;
        const { production: productionApi, actions: actionsApi } = player;
        const playerData = game.getPlayerData(player.name);
        const reserve = this.config?.unitReserveCredits ?? 600;
        // The reserve gates DISCRETIONARY army production only. Harvesters are
        // produced exclusively by the explicitBest branch below (no mission
        // ever requests one), so returning early here meant a bot that lost
        // miners while under its reserve could never buy them back — a
        // permanent economy death spiral, worst on 'boomer' (reserve 1200).
        const canBuildDiscretionary = playerData.credits > reserve;
        if (canBuildDiscretionary) {
            this.updateEnemyCensus(context);
        }
        // Doctrine-merged weights (personality x doctrine x country x jitter)
        // when rolled; raw personality weights otherwise.
        const nameWeights = this.config?.matchDoctrine?.mergedUnitWeights ?? this.config?.unitNameWeights ?? {};
        const counters = this.counterMultipliers;
        const counterWeight = (name: string): number => {
            let multiplier = 1;
            if (AA_CAPABLE_NAMES.has(name)) multiplier *= counters.aa;
            if (ANTI_ARMOR_NAMES.has(name)) multiplier *= counters.antiArmor;
            if (ANTI_INFANTRY_NAMES.has(name)) multiplier *= counters.antiInfantry;
            if (OWN_AIR_NAMES.has(name)) multiplier *= counters.ownAir;
            return multiplier;
        };

        for (const queueType of BACKGROUND_PRODUCTION_QUEUES) {
            const queueData = productionApi.getQueueData(queueType);
            if (queueData.status !== QueueStatus.Idle) {
                continue;
            }
            const queueState = this.queueStates.find((state) => state.queue === queueType);
            const missionWantsThisQueue = !!queueState?.topItem;
            // Reuse the availability computed at the top of this update — the
            // engine recomputes the whole tech tree on every call.
            const options = queueState?.options ?? productionApi.getAvailableObjects(queueType);
            const candidates: { unit: TechnoRules; weight: number }[] = [];
            let explicitBest: { unit: TechnoRules; weight: number } | null = null;
            for (const option of options) {
                const rules = BUILDING_NAME_TO_RULES.get(option.name);
                if (!rules) {
                    continue;
                }
                // Explicit priorities (harvesters when the eco is short) win
                // outright — economy before army.
                const explicit = rules.getPriority(game, playerData, option, threatCache);
                if (explicit > 0) {
                    if (!explicitBest || explicit > explicitBest.weight) {
                        explicitBest = { unit: option, weight: explicit };
                    }
                    continue;
                }
                if (
                    rules instanceof BasicGroundUnit ||
                    rules instanceof BasicAirUnit ||
                    rules instanceof ArtilleryUnit
                ) {
                    const weight =
                        rules.getBackgroundWeight() * (nameWeights[option.name] ?? 1) * counterWeight(option.name);
                    if (weight > 0) {
                        candidates.push({ unit: option, weight });
                    }
                }
            }
            // Economy first, unconditionally. Harvesters have no background
            // weight and no mission ever requests one, so they exist ONLY on
            // this branch — and this whole block used to be skipped the moment
            // any mission wanted a vehicle. An ExpansionMission asking for an
            // MCV therefore froze miner production for as long as it lived,
            // which is how bots ended up with two refineries and one miner
            // while Yuri (whose slave miners spawn free from the refinery and
            // never touch a queue) looked like the only competent faction.
            if (explicitBest) {
                actionsApi.queueForProduction(queueType, explicitBest.unit.name, explicitBest.unit.type, 1);
                continue;
            }
            if (missionWantsThisQueue) {
                // Nothing economic to buy; let the mission's request have the queue.
                continue;
            }
            if (!canBuildDiscretionary || candidates.length === 0) {
                continue;
            }
            const weights = candidates.map((c) => Math.max(1, Math.round(c.weight * 10)));
            const total = weights.reduce((sum, w) => sum + w, 0);
            let roll = game.generateRandomInt(0, total - 1);
            let picked = candidates[candidates.length - 1].unit;
            for (let i = 0; i < candidates.length; i++) {
                roll -= weights[i];
                if (roll < 0) {
                    picked = candidates[i].unit;
                    break;
                }
            }
            // The personality reserve above sits below a collector's price,
            // so it alone let the army take the second collector's money (and,
            // with no refinery, the refinery's).
            if (this.purchaseHeld(game, playerData, queueType, picked)) {
                continue;
            }
            actionsApi.queueForProduction(queueType, picked.name, picked.type, 1);
        }
    }

    private updateBuildQueue(
        game: GameApi,
        productionApi: ProductionApi,
        actionsApi: ActionsApi,
        playerData: PlayerData,
        threatCache: GlobalThreat | null,
        unitTypeRequests: Map<string, UnitRequest>,
        queueType: QueueType,
        decision: TechnoRulesWithPriority | undefined,
        totalWeightAcrossQueues: number,
        totalCostAcrossQueues: number,
        logger: (message: string) => void,
    ): void {
        const myCredits = playerData.credits;

        const queueData = productionApi.getQueueData(queueType);
        if (isBuildingQueue(queueType) && queueData.status != QueueStatus.Idle && queueData.items.length > 0) {
            const request = unitTypeRequests.get(queueData.items[0].rules.name);
            if (request) {
                this.inProductionRequests.set(queueType, request);
            } else {
                this.inProductionRequests.delete(queueType);
            }
        }
        if (queueData.status == QueueStatus.Idle) {
            // SPEC-BOT-17: a request that the mission layer issued while its
            // building was still in the queue only keeps that building alive
            // until it is placed. The missions run every third bot update and
            // this controller every update (bot.ts), so after the placement
            // the same request object is still here for up to two updates. It
            // must not start a second copy: measured, each bot built every
            // opening structure twice (the copy placed or refunded at Ready)
            // and its first refinery stood at tick 2822-3030, about 950 late.
            // MissionController makes a new object for every request on each
            // pass, so the same object means "no pass since the placement".
            const leftover = this.inProductionRequests.get(queueType);
            if (
                decision !== undefined &&
                leftover !== undefined &&
                unitTypeRequests.get(decision.unit.name) === leftover
            ) {
                return;
            }
            // Start building the decided item, unless the bot is short of a
            // refinery or of ore collectors and this purchase would take that
            // money (SPEC-BOT-14..16, SPEC-BOT-20..21).
            if (
                decision !== undefined &&
                !this.purchaseHeld(game, playerData, queueType, decision.unit, decision.priority)
            ) {
                logger(`Decision (${queueTypeToName(queueType)}): ${decision.unit.name}`);
                actionsApi.queueForProduction(queueType, decision.unit.name, decision.unit.type, 1);
            }
        } else if (queueData.status == QueueStatus.Ready && queueData.items.length > 0) {
            if (isBuildingQueue(queueType)) {
                const readyUnit = queueData.items[0].rules;
                const currentRequest = unitTypeRequests.get(readyUnit.name);
                if (!currentRequest) {
                    // No one is requesting this anymore, cancel
                    // ceiling: this also cancels a structure that the adapter's
                    // fail-safe queued past the bot (BuiltInBotAdapter
                    // runFailSafeTick: a refinery for a bot with no income after
                    // tick 900). This controller runs on every bot update (every
                    // 3rd tick at Brutal) and the fail-safe on every 15th tick,
                    // so the cancel comes before the fail-safe's own placement,
                    // and the two loop on a full refund. Measured on mojosprt
                    // start 1 with the placement
                    // code from before task 5.6e: credits 9400, 7400, 9400 every
                    // 1260 ticks until the bot's defeat (task
                    // bot-opening-stall-mojosprt). The loop needs a mission that
                    // finds no place for the refinery; the 1-cell fallback
                    // (SPEC-BOT-24) gives it one there. Upgrade path: leave the
                    // fail-safe's item to its Ready branch, or let the mission
                    // adopt it.
                    logger(`Cancelling ready ${readyUnit.name} because no one is requesting anymore`);
                    actionsApi.unqueueFromProduction(queueType, readyUnit.name, readyUnit.type, 1);
                    this.placementFailures.delete(readyUnit.name);
                    return;
                }
                if (!currentRequest.specificLocation) {
                    // No one is requesting this anymore, cancel
                    logger(`Cancelling ready ${readyUnit.name} because location is unspecified`);
                    actionsApi.unqueueFromProduction(queueType, readyUnit.name, readyUnit.type, 1);
                    this.placementFailures.delete(readyUnit.name);
                    return;
                }

                const failures = this.placementFailures.get(readyUnit.name) ?? 0;

                // If too many failures, cancel the building to unblock the queue
                if (failures >= PLACEMENT_FAILURE_CANCEL_THRESHOLD) {
                    logger(`Cancelling ready ${readyUnit.name} after ${failures} placement failures`);
                    actionsApi.unqueueFromProduction(queueType, readyUnit.name, readyUnit.type, 1);
                    this.placementFailures.delete(readyUnit.name);
                    return;
                }

                let placeX = currentRequest.specificLocation.x;
                let placeY = currentRequest.specificLocation.y;

                // Check if the suggested location is valid
                const canPlace = game.canPlaceBuilding(playerData.name, readyUnit.name, { rx: placeX, ry: placeY });

                if (!canPlace) {
                    this.placementFailures.set(readyUnit.name, failures + 1);

                    // After threshold, try to find an alternative placement location
                    if (failures >= PLACEMENT_FAILURE_RETRY_THRESHOLD) {
                        const conYards = game.getVisibleUnits(playerData.name, "self", (r: TechnoRules) => r.constructionYard);
                        if (conYards.length > 0) {
                            const conYardData = game.getUnitData(conYards[0]);
                            if (conYardData?.tile) {
                                const altLocation = getDefaultPlacementLocation(
                                    game,
                                    playerData,
                                    new Vector2(conYardData.tile.rx, conYardData.tile.ry),
                                    readyUnit,
                                );
                                if (altLocation) {
                                    logger(`Retrying ${readyUnit.name} at alternative location (${altLocation.rx},${altLocation.ry}) after ${failures} failures`);
                                    actionsApi.placeBuilding(readyUnit.name, altLocation.rx, altLocation.ry);
                                    this.placementFailures.delete(readyUnit.name);
                                    return;
                                }
                            }
                        }
                        logger(`Cannot find alternative location for ${readyUnit.name} (failure #${failures + 1})`);
                    }
                    return;
                }

                // Location is valid, place the building
                actionsApi.placeBuilding(readyUnit.name, placeX, placeY);
                this.placementFailures.delete(readyUnit.name);
            }
        } else if (queueData.status == QueueStatus.Active && queueData.items.length > 0 && decision != null) {
            // Consider cancelling if something else is significantly higher priority than what is currently being produced.

            const currentProduction = queueData.items[0].rules;
            if (decision.unit != currentProduction) {
                // Changing our mind. Only preempt an item that is still actively
                // requested; a missing request means the requesting mission moved
                // on for this tick, and treating that as priority 0 causes an
                // endless queue/dequeue oscillation that stalls all production.
                const currentRequest = unitTypeRequests.get(currentProduction.name);
                if (!currentRequest) {
                    return;
                }
                const currentItemPriority = currentRequest.priority;
                const newItemPriority = decision.priority;
                if (newItemPriority > currentItemPriority * 2) {
                    logger(
                        `Dequeueing queue ${queueTypeToName(queueData.type)} unit ${currentProduction.name} because ${
                            decision.unit.name
                        } has 2x higher priority.`,
                    );
                    actionsApi.unqueueFromProduction(queueData.type, currentProduction.name, currentProduction.type, 1);
                }
            } else {
                // Not changing our mind, but maybe other queues are more important for now.
                // Only building queues participate in the pause-to-save-money
                // dance: pausing a unit queue also blocks background army
                // production (it skips non-Idle queues), and low-priority
                // reinforcement requests would stall it for minutes.
                if (
                    isBuildingQueue(queueType) &&
                    totalCostAcrossQueues > myCredits &&
                    decision.priority < totalWeightAcrossQueues * 0.25
                ) {
                    logger(
                        `Pausing queue ${queueTypeToName(queueData.type)} because weight is low (${
                            decision.priority
                        }/${totalWeightAcrossQueues})`,
                    );
                    actionsApi.pauseProduction(queueData.type);
                }
            }
        } else if (queueData.status == QueueStatus.OnHold) {
            // Unit queues never stay paused (see above); building queues
            // resume when priority or credits justify it.
            if (!isBuildingQueue(queueType)) {
                logger(`Resuming unit queue ${queueTypeToName(queueData.type)}`);
                actionsApi.resumeProduction(queueData.type);
            } else if (!decision) {
                // Nothing requests this queue any more, so the weight test
                // below can never pass. Resume it so the Active/Ready handlers
                // can clear the item instead of leaving it frozen forever
                // (ProductionTrait.tickQueue skips non-Active queues).
                logger(`Resuming queue ${queueTypeToName(queueData.type)} because nothing is requested`);
                actionsApi.resumeProduction(queueData.type);
            } else if (myCredits >= totalCostAcrossQueues) {
                logger(`Resuming queue ${queueTypeToName(queueData.type)} because credits are high`);
                actionsApi.resumeProduction(queueData.type);
            } else if (decision && decision.priority >= totalWeightAcrossQueues * 0.25) {
                logger(
                    `Resuming queue ${queueTypeToName(queueData.type)} because weight is high (${
                        decision.priority
                    }/${totalWeightAcrossQueues})`,
                );
                actionsApi.resumeProduction(queueData.type);
            }
        }
    }

    private static getPrioritiesForBuildingOptions(
        options: TechnoRules[],
        unitTypeRequests: Map<string, UnitRequest>,
    ): TechnoRulesWithPriority[] {
        let priorityQueue: TechnoRulesWithPriority[] = [];
        options.forEach((option) => {
            const priority = unitTypeRequests.get(option.name)?.priority ?? 0;
            if (priority > 0) {
                priorityQueue.push({ unit: option, priority });
            }
        });

        priorityQueue = priorityQueue.sort((a, b) => a.priority - b.priority);
        return priorityQueue;
    }

    public getGlobalDebugText(gameApi: GameApi, productionApi: ProductionApi) {
        const productionState = QUEUES.reduce((prev, queueType) => {
            if (productionApi.getQueueData(queueType).size === 0) {
                return prev;
            }
            const paused = productionApi.getQueueData(queueType).status === QueueStatus.OnHold;
            return (
                prev +
                " [" +
                queueTypeToName(queueType) +
                (paused ? " PAUSED" : "") +
                ": " +
                productionApi
                    .getQueueData(queueType)
                    .items.map((item) => item.rules.name + (item.quantity > 1 ? "x" + item.quantity : "")) +
                "]"
            );
        }, "");

        const queueStates = this.queueStates
            .filter((queueState) => queueState.items.length > 0)
            .map((queueState) => {
                const queueString = queueState.items
                    .map((item) => item.unit.name + "(" + Math.round(item.priority * 10) / 10 + ")")
                    .join(", ");
                return `${queueTypeToName(queueState.queue)} Prios: ${queueString}\n`;
            })
            .join("");

        const hold = this.collectorHold
            ? `Collector hold: ${this.collectorHold.collector.name}, reserve ${this.collectorHold.reserve}\n`
            : "";
        const refineryHold = this.refineryHold
            ? `Refinery hold: ${this.refineryHold.refinery.name}, reserve ${this.refineryHold.reserve}, priority ${
                  Math.round(this.refineryHold.priority * 10) / 10
              }${this.refineryHold.holdsUnits ? "" : ", units free (base under attack)"}\n`
            : "";

        return `Production: ${productionState}\n${queueStates}${refineryHold}${hold}`;
    }
}
