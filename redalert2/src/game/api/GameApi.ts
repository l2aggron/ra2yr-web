import { isFreedSlave } from '@/game/gameobject/unit/isEnslaved';

import { PowerLevel } from "@/game/player/trait/PowerTrait";
import { MapApi } from "@/game/api/MapApi";
import { ObjectType } from "@/engine/type/ObjectType";
import { GameSpeed } from "@/game/GameSpeed";
import { RulesApi } from "@/game/api/RulesApi";
import { PlayerData } from "@/game/api/interface/PlayerData";
import type { GameObjectData } from "@/game/api/interface/GameObjectData";
import type { UnitData } from "@/game/api/interface/UnitData";

// Bot filters and unit data must see the same per-unit role without changing type rules.
function unitRules(obj: any): any {
    return isFreedSlave(obj)
        ? Object.assign(Object.create(obj.rules), { harvester: false, resourceGatherer: false })
        : obj.rules;
}

interface WeaponData {
    type: string;
    rules: any;
    projectileRules: any;
    warheadRules: any;
    minRange: number;
    maxRange: number;
    speed: number;
    cooldownTicks: number;
}
interface SuperWeaponData {
    playerName: string;
    type: string;
    status: string;
    timerSeconds: number;
}
interface BuildingPlacementData {
    foundation: any;
    foundationCenter: any;
}
export class GameApi {
    private game: any;
    private useGameRandom: boolean;
    public mapApi: MapApi;
    public rulesApi: RulesApi;
    constructor(game: any, useGameRandom: boolean) {
        this.game = game;
        this.useGameRandom = useGameRandom;
        this.mapApi = new MapApi(game);
        this.rulesApi = new RulesApi(game.rules);
    }
    /** Alias for mapApi — backward compatibility with builtIn bot. */
    get map(): MapApi {
        return this.mapApi;
    }
    isPlayerDefeated(playerName: string): boolean {
        return this.game.getPlayerByName(playerName).defeated;
    }
    areAlliedPlayers(playerName1: string, playerName2: string): boolean {
        const player1 = this.game.getPlayerByName(playerName1);
        if (!player1)
            throw new Error(`Player "${playerName1}" doesn't exist`);
        const player2 = this.game.getPlayerByName(playerName2);
        if (!player2)
            throw new Error(`Player "${playerName2}" doesn't exist`);
        return this.game.alliances.areAllied(player1, player2);
    }
    canPlaceBuilding(playerName: string, arg2: any, arg3: any): boolean {
        const player = this.game.getPlayerByName(playerName);
        if (!player)
            throw new Error(`Player "${playerName}" doesn't exist`);
        // Backward/forward compatible with both signatures:
        // canPlaceBuilding(playerName, position, buildingType)
        // canPlaceBuilding(playerName, buildingType, position)
        const buildingType = typeof arg2 === 'string' ? arg2 : arg3;
        const position = typeof arg2 === 'string' ? arg3 : arg2;
        return this.game
            .getConstructionWorker(player)
            .canPlaceAt(buildingType, position, { normalizedTile: true });
    }
    getBuildingPlacementData(buildingType: string): BuildingPlacementData {
        const buildingData = this.game.art.getObject(buildingType, ObjectType.Building);
        return {
            foundation: buildingData.foundation,
            foundationCenter: buildingData.foundationCenter,
        };
    }
    getPlayers(): string[] {
        return this.game
            .getNonNeutralPlayers()
            .map((player: any) => player.name);
    }
    getPlayerData(playerName: string): PlayerData {
        const player = this.game.getPlayerByName(playerName);
        if (!player)
            throw new Error(`Player "${playerName}" doesn't exist`);
        return {
            name: player.name,
            country: player.country,
            // A campaign house has no start location (SPEC-HSCN-13).
            startLocation: player.startLocation === undefined
                ? undefined
                : this.mapApi.getStartingLocations()[player.startLocation],
            isObserver: player.isObserver,
            isAi: player.isAi,
            isCombatant: player.isCombatant(),
            credits: player.credits,
            power: {
                total: player.powerTrait?.power ?? 0,
                drain: player.powerTrait?.drain ?? 0,
                isLowPower: player.powerTrait?.level === PowerLevel.Low,
            },
            radarDisabled: !!player.radarTrait?.isDisabled(),
        };
    }
    getAllTerrainObjects(): any[] {
        return this.game
            .getWorld()
            .getAllObjects()
            .filter((obj: any) => obj.isTerrain())
            .map((obj: any) => obj.id);
    }
    getAllUnits(filter: (rules: any) => boolean = () => true): any[] {
        // isSpawned: a bunkered tank stays in the world so its renderable
        // survives (Game.limboObject keepRendered) but is off the board.
        return this.game
            .getWorld()
            .getAllObjects()
            .filter((obj: any) => obj.isTechno() && obj.isSpawned && filter(unitRules(obj)))
            .map((obj: any) => obj.id);
    }
    getNeutralUnits(filter: (rules: any) => boolean = () => true): any[] {
        // A campaign map may hold no house of side Civilian (map-houses 1.2a).
        const civilian = this.game.getCivilianPlayer();
        if (!civilian) {
            return [];
        }
        return civilian
            .getOwnedObjects()
            .filter((obj: any) => filter(unitRules(obj)))
            .map((obj: any) => obj.id);
    }
    getUnitsInArea(area: any): any[] {
        return this.game.map.technosByTile
            .queryRange(area)
            .map((obj: any) => obj.id);
    }
    getVisibleUnits(playerName: string, type: "self" | "allied" | "hostile" | "enemy", filter: (rules: any) => boolean = () => true): any[] {
        const player = this.game.getPlayerByName(playerName);
        if (!player)
            throw new Error(`Player "${playerName}" doesn't exist`);
        if (type === "self") {
            return player
                .getOwnedObjects()
                .filter((obj: any) => filter(unitRules(obj)))
                .map((obj: any) => obj.id);
        }
        let visibilityFilter: (obj: any) => boolean;
        if (type === "allied") {
            visibilityFilter = (obj: any) => obj.owner === player ||
                this.game.alliances.areAllied(obj.owner, player);
        }
        else if (type === "hostile" || type === "enemy") {
            const playerShroud = this.game.mapShroudTrait.getPlayerShroud(player);
            // Cheap owner/alliance checks FIRST — the per-object shroud test
            // walks every foundation tile and dominates the cost of this
            // query (bots call it constantly).
            visibilityFilter = (obj: any) => obj.owner !== player &&
                !this.game.alliances.areAllied(obj.owner, player) &&
                (type !== "enemy" || obj.owner.isCombatant()) &&
                this.game.map.tileOccupation
                    .calculateTilesForGameObject(obj.tile, obj)
                    .some((tile: any) => !playerShroud?.isShrouded(tile, obj.tileElevation));
        }
        else {
            throw new Error("Unexpected type " + type);
        }
        // Rules filter before visibility: name/class predicates are far
        // cheaper than the shroud walk.
        return this.game
            .getWorld()
            .getAllObjects()
            .filter((obj: any) => obj.isTechno() &&
            obj.isSpawned &&
            !obj.isDestroyed &&
            filter(unitRules(obj)) &&
            visibilityFilter(obj))
            .map((obj: any) => obj.id);
    }
    /**
     * GLOBAL enemy census: every non-destroyed techno owned by a hostile
     * combatant, ignoring shroud. Retail AITriggerType conditions and force
     * appraisal (AIForcePredictionFudge) read the target house's REAL
     * inventory, so strategic censuses (trigger eligibility, counter
     * composition) must use this instead of getVisibleUnits, which starves
     * the AI against an unscouted enemy. Tactical targeting must stay on
     * getVisibleUnits — bots may not aim at what they cannot see. Cheaper
     * than the visible query: one pass over enemy-owned objects, no shroud
     * tile walks.
     */
    getEnemyUnitsGlobal(playerName: string, filter: (rules: any) => boolean = () => true): any[] {
        const player = this.game.getPlayerByName(playerName);
        if (!player)
            throw new Error(`Player "${playerName}" doesn't exist`);
        const result: any[] = [];
        for (const enemy of this.game.getCombatants()) {
            if (enemy === player || this.game.alliances.areAllied(enemy, player)) {
                continue;
            }
            for (const obj of enemy.getOwnedObjects()) {
                if (!obj.isDestroyed && filter(unitRules(obj))) {
                    result.push(obj.id);
                }
            }
        }
        return result;
    }
    getGameObjectData(objectId: any): GameObjectData | undefined {
        if (this.game.getWorld().hasObjectId(objectId)) {
            const obj = this.game.getObjectById(objectId);
            return {
                id: obj.id,
                type: obj.type,
                name: obj.name,
                rules: unitRules(obj),
                tile: obj.tile,
                tileElevation: obj.tileElevation,
                worldPosition: obj.position.worldPosition.clone(),
                foundation: obj.getFoundation(),
                hitPoints: obj.healthTrait?.getHitPoints(),
                maxHitPoints: obj.healthTrait?.maxHitPoints,
                owner: obj.isTechno() ? obj.owner.name : undefined,
            };
        }
    }
    getUnitData(objectId: any): UnitData | undefined {
        const gameObjectData = this.getGameObjectData(objectId);
        if (gameObjectData) {
            const unit = this.game.getObjectById(objectId);
            if (!unit.isTechno()) {
                throw new Error(`Game object with id ${objectId} is not a Techno type`);
            }
            return {
                ...gameObjectData,
                owner: unit.owner.name,
                sight: unit.sight,
                veteranLevel: unit.veteranLevel,
                guardMode: unit.guardMode,
                purchaseValue: unit.purchaseValue,
                primaryWeapon: unit.primaryWeapon
                    ? this.getWeaponData(unit.primaryWeapon)
                    : undefined,
                secondaryWeapon: unit.secondaryWeapon
                    ? this.getWeaponData(unit.secondaryWeapon)
                    : undefined,
                deathWeapon: unit.armedTrait?.deathWeapon
                    ? this.getWeaponData(unit.armedTrait.deathWeapon)
                    : undefined,
                attackState: unit.attackTrait?.attackState,
                direction: unit.direction,
                onBridge: unit.isInfantry() || unit.isVehicle() ? unit.onBridge : undefined,
                zone: unit.isUnit() ? unit.zone : undefined,
                buildStatus: unit.isBuilding() ? unit.buildStatus : undefined,
                factory: unit.isBuilding() && unit.factoryTrait
                    ? {
                        deliveringUnit: unit.factoryTrait.deliveringUnit?.id,
                        status: unit.factoryTrait.status,
                    }
                    : undefined,
                rallyPoint: unit.isBuilding() ? unit.rallyTrait?.getRallyPoint() : undefined,
                isPoweredOn: unit.isBuilding() && unit.poweredTrait?.isPoweredOn(),
                hasWrenchRepair: unit.isBuilding() && !unit.autoRepairTrait.isDisabled(),
                turretFacing: unit.isBuilding() || unit.isVehicle() ? unit.turretTrait?.facing : undefined,
                turretNo: unit.isVehicle() ? unit.turretNo : undefined,
                garrisonUnitCount: unit.isBuilding() ? unit.garrisonTrait?.units.length : undefined,
                garrisonUnitsMax: unit.isBuilding() ? unit.garrisonTrait?.maxOccupants : undefined,
                passengerSlotCount: unit.isVehicle() ? unit.transportTrait?.getOccupiedCapacity() : undefined,
                passengerSlotMax: unit.isVehicle() ? unit.transportTrait?.getMaxCapacity() : undefined,
                isIdle: !unit.unitOrderTrait.hasTasks(),
                canMove: unit.isUnit() ? !unit.moveTrait.isDisabled() : undefined,
                velocity: unit.isUnit() ? unit.moveTrait.velocity.clone() : undefined,
                stance: unit.isInfantry() ? unit.stance : undefined,
                harvestedOre: unit.isVehicle() ? unit.harvesterTrait?.ore : undefined,
                harvestedGems: unit.isVehicle() ? unit.harvesterTrait?.gems : undefined,
                ammo: unit.isAircraft() ? unit.ammo : undefined,
                isWarpedOut: unit.warpedOutTrait.isActive(),
                mindControlledBy: unit.mindControllableTrait?.getController()?.id,
                tntTimer: unit.tntChargeTrait?.getTicksLeft(),
            };
        }
    }
    getAllSuperWeaponData(): SuperWeaponData[] {
        return this.game
            .getCombatants()
            .map((player: any) => player.superWeaponsTrait.getAll().map((weapon: any) => ({
            playerName: player.name,
            type: weapon.rules.type,
            status: weapon.status,
            timerSeconds: weapon.getTimerSeconds(),
            chargeProgress: weapon.getChargeProgress?.() ?? 0,
        })))
            .flat();
    }
    /**
     * What `playerName` actually pays for `rules` right now: Cost after that
     * player's FactoryPlant discounts (SellTrait.computePurchaseValue, retail
     * TechnoTypeClass::GetCost(house)). Budget comparisons must go through here
     * rather than `rules.cost`, or a bot holding an Industrial Plant keeps
     * pausing queues it can in fact afford.
     */
    getPurchaseValue(playerName: string, rules: any): number {
        const player = this.game.getPlayerByName(playerName);
        if (!player)
            throw new Error(`Player "${playerName}" doesn't exist`);
        return this.game.sellTrait.computePurchaseValue(rules, player);
    }
    getRepairDelay(playerName: string): number {
        const player = this.game.getPlayerByName(playerName);
        if (!player)
            throw new Error(`Player "${playerName}" doesn't exist`);
        return this.game.rules.difficulty[player.difficultyIndex].repairDelay;
    }
    getGeneralRules(): any {
        return this.game.rules.general;
    }
    getRulesIni(): string {
        return this.game.rules.getIni();
    }
    getArtIni(): string {
        return this.game.art.getIni();
    }
    getAiIni(): string {
        return this.game.ai.getIni();
    }
    generateRandomInt(min: number, max: number): number {
        if (this.useGameRandom) {
            return this.game.generateRandomInt(min, max);
        }
        const random = this.generateRandom();
        return Math.floor(random * (max - min + 1)) + min;
    }
    generateRandom(): number {
        if (this.useGameRandom) {
            return this.game.generateRandom();
        }
        if (this.game.isNetworkGame) {
            throw new Error('GameApi: Math.random in a network game would desync the peers; construct GameApi with useGameRandom = true');
        }
        return Math.random();
    }
    getTickRate(): number {
        return this.game.speed.value * GameSpeed.BASE_TICKS_PER_SECOND;
    }
    getBaseTickRate(): number {
        return GameSpeed.BASE_TICKS_PER_SECOND;
    }
    getCurrentTick(): number {
        return this.game.currentTick;
    }
    getCurrentTime(): number {
        return this.game.currentTime / 1000;
    }
    private getWeaponData(weapon: any): WeaponData {
        return {
            type: weapon.type,
            rules: weapon.rules,
            projectileRules: weapon.projectileRules,
            warheadRules: weapon.warhead.rules,
            minRange: weapon.minRange,
            maxRange: weapon.range,
            speed: weapon.speed,
            cooldownTicks: weapon.getCooldownTicks(),
        };
    }
}
