import { GameApi, GameObjectData, ObjectType, UnitData, Vector2 } from "../../../../game-api";
import { MissionController } from "../missionController";
import { Mission, MissionAction, disbandMission, grabCombatants, noop, releaseUnits } from "../mission";
import { CombatSquad } from "./squads/combatSquad";
import { DebugLogger, isOwnedByNeutral, toVector2 } from "../../common/utils";
import { MissionContext, SupabotContext } from "../../common/context";

export const MAX_PRIORITY = 100;
export const PRIORITY_INCREASE_PER_TICK_RATIO = 1.025;

// How far from the defended point free combatants get pulled in from.
// (Previously the mission's priority (100) was accidentally passed as this
// radius, conscripting units from across the whole map.)
const DEFENCE_GRAB_RADIUS = 35;

/**
 * A mission that tries to defend a certain area.
 */
export class DefenceMission extends Mission<CombatSquad> {
    private squad: CombatSquad;

    constructor(
        uniqueName: string,
        private priority: number,
        rallyArea: Vector2,
        private defenceArea: Vector2,
        private radius: number,
        logger: DebugLogger,
    ) {
        super(uniqueName, logger);
        this.squad = new CombatSquad(rallyArea, defenceArea, radius);
    }

    _onAiUpdate(context: MissionContext): MissionAction {
        {
            const { game } = context;
            // The defended point is a snapshot of a base anchor's tile at
            // creation time and this mission has NO other exit, so it outlives
            // the thing it defends. Left alone it answers hostiles near the
            // crater at MAX_PRIORITY and conscripts everything within
            // DEFENCE_GRAB_RADIUS to defend rubble, outbidding the squads and
            // the live base that still need those units.
            const anchorAlive = game
                .getVisibleUnits(
                    context.player.name,
                    "self",
                    (r) => r.constructionYard || r.name === "AMCV" || r.name === "SMCV" || r.name === "PCV",
                )
                .map((unitId) => game.getGameObjectData(unitId))
                .some((unit) => !!unit && new Vector2(unit.tile.rx, unit.tile.ry).distanceTo(this.defenceArea) <= 5);
            if (!anchorAlive) {
                this.priority = 0;
                if (this.getUnitIds().length > 0) {
                    this.logger(`(Defence Mission ${this.getUniqueName()}): defended base is gone, releasing units.`);
                    return releaseUnits(this.getUnitIds());
                }
                return disbandMission(undefined);
            }
        }
        // Dispatch missions.
        const foundTargets = getHostilesAtBase(context, this.defenceArea, this.radius);

        const update = this.squad.onAiUpdate(context, this, this.logger);

        if (update.type !== "noop") {
            return update;
        }

        if (foundTargets.length === 0) {
            this.priority = 0;
            if (this.getUnitIds().length > 0) {
                this.logger(`(Defence Mission ${this.getUniqueName()}): No targets found, releasing units.`);
                return releaseUnits(this.getUnitIds());
            } else {
                return noop();
            }
        }
        const targetUnit = foundTargets[0];
        this.logger(
            `(Defence Mission ${this.getUniqueName()}): Focused on target ${targetUnit?.name} (${
                foundTargets.length
            } found in area ${this.radius})`,
        );
        this.squad.setAttackArea(new Vector2(foundTargets[0].tile.rx, foundTargets[0].tile.ry));
        this.priority = MAX_PRIORITY;
        return grabCombatants(this.defenceArea, DEFENCE_GRAB_RADIUS);
    }

    public getGlobalDebugText(): string | undefined {
        return this.squad.getGlobalDebugText() ?? "<none>";
    }

    public getPriority() {
        return this.priority;
    }

    public getDefendedPoint(): Vector2 {
        return this.defenceArea;
    }
}

const DEFENCE_CHECK_TICKS = 30;

// Starting radius around the player's base to trigger defense.
const DEFENCE_STARTING_RADIUS = 6;
// Every game tick, we increase the defendable area by this amount.
const DEFENCE_RADIUS_INCREASE_PER_GAME_TICK = 0.0001;

// A hostile this close to a building of the base is an attack on the base.
const BUILDING_DEFENCE_RADIUS = 8;
// A building farther from the yard than this is an outpost, not a part of the base.
const BASE_EXTENT = 25;

function getDefenceRadius(game: GameApi): number {
    return DEFENCE_STARTING_RADIUS + DEFENCE_RADIUS_INCREASE_PER_GAME_TICK * game.getCurrentTick();
}

function getDefendablePoints(context: SupabotContext): Vector2[] {
    const { game, player } = context;
    return game
        .getVisibleUnits(
            player.name,
            "self",
            // "PCV" is Yuri's MCV — omitting it left a Yuri bot holding
            // only an undeployed MCV with no defendable point at all.
            (r) => r.constructionYard || r.name === "AMCV" || r.name === "SMCV" || r.name === "PCV",
        )
        .map((unitId) => game.getGameObjectData(unitId))
        .filter((unit): unit is GameObjectData => unit != null)
        .map((unit) => toVector2(unit.tile));
}

/** The buildings of the base around `point`; one beyond BASE_EXTENT is an outpost. */
function getBaseBuildings(game: GameApi, playerName: string, point: Vector2): Vector2[] {
    return game
        .getVisibleUnits(playerName, "self", (r) => r.type === ObjectType.Building)
        .map((unitId) => game.getGameObjectData(unitId))
        .filter((building): building is GameObjectData => building != null)
        .map((building) => toVector2(building.tile))
        .filter((tile) => tile.distanceTo(point) <= BASE_EXTENT);
}

/**
 * The hostiles at the base around `point`: within `radius` of the point itself, or
 * within BUILDING_DEFENCE_RADIUS of a building of that base. The nearest comes first.
 */
function getHostilesAtBase(context: SupabotContext, point: Vector2, radius: number): UnitData[] {
    const { game, player, matchAwareness } = context;
    const buildings = getBaseBuildings(game, player.name, point);
    return matchAwareness
        .getHostilesNearPoint2d(point, BASE_EXTENT + BUILDING_DEFENCE_RADIUS)
        .map((unit) => game.getUnitData(unit.unitId))
        .filter((unit): unit is UnitData => !!unit && !isOwnedByNeutral(unit))
        .filter((unit) => {
            const tile = toVector2(unit.tile);
            return (
                tile.distanceTo(point) <= radius ||
                buildings.some((building) => building.distanceTo(tile) <= BUILDING_DEFENCE_RADIUS)
            );
        })
        .sort((a, b) => toVector2(a.tile).distanceTo(point) - toVector2(b.tile).distanceTo(point) || a.id - b.id);
}

// Spending and rally decisions ignore harmless intruders. Defence missions still respond.
export function isBaseUnderAttack(context: SupabotContext): boolean {
    const radius = getDefenceRadius(context.game);
    return getDefendablePoints(context).some((point) => getHostilesAtBase(context, point, radius).some(
        (unit) => unit.rules.engineer || (!unit.rules.harvester && !unit.rules.enslaves && !!(unit.primaryWeapon || unit.secondaryWeapon)),
    ));
}

export class DefenceMissionFactory {
    private lastDefenceCheckAt = 0;

    constructor() {}

    getName(): string {
        return "DefenceMissionFactory";
    }

    maybeCreateMissions(context: SupabotContext, missionController: MissionController, logger: DebugLogger): void {
        const { game, matchAwareness } = context;
        if (game.getCurrentTick() < this.lastDefenceCheckAt + DEFENCE_CHECK_TICKS) {
            return;
        }
        this.lastDefenceCheckAt = game.getCurrentTick();

        const defendableRadius = getDefenceRadius(game);
        for (const defendablePoint of getDefendablePoints(context)) {
            const enemiesNearPoint = getHostilesAtBase(context, defendablePoint, defendableRadius);

            if (enemiesNearPoint.length > 0) {
                logger(
                    `Starting defence mission, ${
                        enemiesNearPoint.length
                    } found in radius ${defendableRadius} (tick ${game.getCurrentTick()})`,
                );
                missionController.addMission(
                    new DefenceMission(
                        `globalDefence.${defendablePoint.x}.${defendablePoint.y}`,
                        10,
                        matchAwareness.getMainRallyPoint(),
                        defendablePoint,
                        defendableRadius,
                        logger,
                    ),
                );
            }
        }
    }
}
