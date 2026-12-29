import { eligibleAllies, hostRecipient, settleDepartures, type PendingDeparture } from './departures';
import { deployGuardMcvs } from './house/mcv';
import { isRetailAiHouse } from './house/isRetailAiHouse';
import { BunkerWallsEvent } from '@/game/event/BunkerWallsEvent';
import { CloakSensorMap } from './player/CloakSensorMap';
import { ConstructionWorker } from "./ConstructionWorker";
import { preplacedHitPoints, sessionHouseFor } from "./PreplacedObjects";
import { findMission } from "./type/Mission";
import { GameOpts, isHumanPlayerInfo } from "./gameopts/GameOpts";
import { ObjectType } from "../engine/type/ObjectType";
import { EventDispatcher } from "../util/event";
import { OreSpread } from "./map/OreSpread";
import { findStartCell, startCellAt } from "./startPlacement";
import type { Player } from "./Player";
import { HouseAngerTrait } from "./trait/HouseAngerTrait";
import { AllianceStatus } from "./Alliances";
import { BoxedVar } from "../util/BoxedVar";
import { StartingUnitsGenerator } from "./StartingUnitsGenerator";
import { Target, TargetBridgeMode } from "./Target";
import { BridgeOverlayTypes } from "./map/BridgeOverlayTypes";
import { fnv32a, isBetween, pushHashString } from "../util/math";
import { traitHashParts, type GameHashParts } from "@/game/HashParts";
import { GameEventBus } from "./GameEventBus";
import { ObjectDestroyEvent } from "./event/ObjectDestroyEvent";
import { PlayerDefeatedEvent } from "./event/PlayerDefeatedEvent";
import { GameModeType } from "./ini/GameModeType";
import { Traits } from "./Traits";
import { RadarTrait } from './trait/RadarTrait';
import { NotifyTick } from "./trait/interface/NotifyTick";
import { NotifyDestroy } from "./trait/interface/NotifyDestroy";
import { NotifySpawn } from "./trait/interface/NotifySpawn";
import { NotifyUnspawn } from "./trait/interface/NotifyUnspawn";
import { NotifyOwnerChange } from "./trait/interface/NotifyOwnerChange";
import { ObjectOwnerChangeEvent } from "./event/ObjectOwnerChangeEvent";
import { ObjectUnspawnEvent } from "./event/ObjectUnspawnEvent";
import { registerKillCredit } from "./gameobject/KillCredit";
import { VeteranLevel } from "./gameobject/unit/VeteranLevel";
import { ObjectSpawnEvent } from "./event/ObjectSpawnEvent";
import { OreOverlayTypes } from "./map/OreOverlayTypes";
import { Weapon } from "./Weapon";
import { firingHouse } from "./WeaponTargeting";
import { GameSpeed } from "./GameSpeed";
import { DeathType } from "./gameobject/common/DeathType";
import { BridgeHeadType } from "./map/Bridges";
import { SuperWeapon } from "./SuperWeapon";
import { AllianceChangeEvent, AllianceEventType } from "./event/AllianceChangeEvent";
import { NotifyAllianceChange } from "./trait/interface/NotifyAllianceChange";
import { OBS_COUNTRY_ID } from "./gameopts/constants";
import { getZoneType } from "./gameobject/unit/ZoneType";
import { Prng } from "./Prng";
import { drawSecretLabProduction, getSecretLabCandidates } from "./SecretLab";
import { TriggerManager } from "./trigger/TriggerManager";
import type { TeamData } from "./team/TeamData";
import { debugTeams, forgetTeamObject, isHumanControlled, pushTeamsHash, updateTeams, type Team } from "./team/Team";
import { isHousePath } from "./trigger/condition/DestroyCounterPath";
import { countsAsShortGameBuilding, countsAsShortGameOffAsset } from "./houseTracking";
export { countsAsShortGameBuilding, countsAsShortGameOffAsset };
import { CountdownTimer } from "./CountdownTimer";
import { WeaponType } from "./WeaponType";
import { Warhead } from "./Warhead";
import { NotifyObjectTraitAdd } from "./trait/interface/NotifyObjectTraitAdd";
import { RadarOnOffEvent } from "./event/RadarOnOffEvent";
// Last: it reaches the move tasks, which must not load before the traits above (AppBootImports.test.ts).
import { updateComputerHouses, type HouseProduction } from "./house/HouseProduction";
import { applyMapMission, queueAllToHunt } from "./gameobject/task/StandingMissionTask";
/**
 * One deferred call of `Game.afterTick`. The hash reads `kind` and `subjectId` only.
 * The action affects later checkpoints through the fields it writes.
 */
export interface AfterTickEntry {
    /** What the call does, a fixed name per call site. */
    kind: string;
    /** The id of the object the call acts on, -1 for none. */
    subjectId: number;
    action: { run(): void };
}
export enum GameStatus {
    NotStarted = 0,
    Started = 1,
    Ended = 2
}
export class Game {
    public updatableObjects = new Set<any>();
    public constructionWorkers = new Map<any, ConstructionWorker>();
    readonly startingBuildings = new Map<Player, { name: string, rx: number, ry: number }[]>();
    public currentTick = 0;
    public currentTime = 0;
    public countdownTimer = new CountdownTimer();
    public _onEnd = new EventDispatcher<Game, void>();
    public _onResultFlagged = new EventDispatcher<Game, void>();
    // The tick the end condition first held, and the tick `end()` is due
    // (SPEC-END-22). Both stay undefined until the flag.
    public resultFlagTick?: number;
    public savourEndTick?: number;
    // Network game (GameMode neither 0 nor 5): the end frame rounds up to a multiple
    // of 10 (Flag_To_Win 0x4FC9E0, c:213662-213696) and local cheats are off.
    // ceiling: a network replay played back does not set this flag, so its end
    // can come up to 9 ticks earlier than in the recorded match. Upgrade path:
    // store the flag in the replay's game options.
    public isNetworkGame: boolean = false;
    /** A single-player campaign game (retail GameMode 0, gameOpts.campaign set). */
    public isCampaign: boolean = false;
    // The result of the local player, set at the flag (SPEC-END-18, -23).
    // Undefined until the flag, and for a local player that is an observer
    // from the lobby.
    public localResult?: 'win' | 'lose';
    public afterTickCallbacks: AfterTickEntry[] = [];
    public events = new GameEventBus();
    public traits = new Traits();
    public debugText = new BoxedVar("");
    public world: any;
    public map: any;
    public rules: any;
    public art: any;
    public ai: any;
    public id: any;
    public startTimestamp: any;
    public prng: any;
    public gameOpts: any;
    public gameModeType: any;
    public playerList: any;
    public unitSelection: any;
    public alliances: any;
    public desiredSpeed: BoxedVar<number>;
    public speed: BoxedVar<number>;
    public nextObjectId: any;
    public objectFactory: any;
    public botManager: any;
    public triggers = new TriggerManager();
    // TeamTypes, ScriptTypes and TaskForces of aimd.ini and the map (GameFactory.create, SPEC-TEAM-1).
    public teamData?: TeamData;
    declare aiTriggers?: import("./team/AiTriggerSelection").AiTriggerSelection;
    declare houseProduction?: HouseProduction;
    // Action 106. Shared and hashed through the houses' production state.
    declare techLevels?: Map<any, number>;
    // The live teams in creation order, retail's TeamClass vector (game/team/Team.ts, SPEC-TEAM-44).
    public teams: Team[] = [];
    public pendingDepartures: PendingDeparture[] = [];
    public localPlayer: any;
    public mapShroudTrait: any;
    public crateGeneratorTrait: any;
    public diskLaserTrait: any;
    public status: GameStatus;
    public sellTrait: any;
    public stalemateDetectTrait: any;
    public animToInfantryTrait: any;
    get onEnd() {
        return this._onEnd.asEvent();
    }
    get onResultFlagged() {
        return this._onResultFlagged.asEvent();
    }
    constructor(world: any, map: any, rules: any, art: any, ai: any, id: any, startTimestamp: any, gameOpts: any, gameModeType: any, playerList: any, unitSelection: any, alliances: any, nextObjectId: any, objectFactory: any, botManager: any) {
        this.world = world;
        this.map = map;
        this.rules = rules;
        this.art = art;
        this.ai = ai;
        this.id = id;
        this.startTimestamp = startTimestamp;
        this.prng = Prng.factory(id, startTimestamp);
        this.gameOpts = gameOpts;
        this.isCampaign = Boolean(gameOpts.campaign);
        this.gameModeType = gameModeType;
        this.playerList = playerList;
        this.unitSelection = unitSelection;
        this.alliances = alliances;
        this.desiredSpeed = new BoxedVar(GameSpeed.computeGameSpeed(gameOpts.gameSpeed));
        this.speed = new BoxedVar(this.desiredSpeed.value);
        this.nextObjectId = nextObjectId;
        this.objectFactory = objectFactory;
        this.botManager = botManager;
    }
    addPlayer(player: any) {
        // Retail HouseClass constructor (gamemd.exe.asm:438379-438543): each
        // existing house gets a zero anger node for the new one, and the new
        // house one per existing house, in array order (SPEC-TGT-37). An
        // observer is not a house that fights, so it holds and gets none.
        if (!player.isObserver) {
            for (const other of this.playerList.getAll()) {
                if (!other.isObserver) {
                    other.addAngerNode(player);
                    player.addAngerNode(other);
                }
            }
        }
        if (!player.isObserver) player.cloakSensors = new CloakSensorMap(this.map.tiles);
        this.playerList.addPlayer(player);
        this.constructionWorkers.set(player, this.createConstructionWorker(player));
    }
    getPlayer(index: number) {
        return this.playerList.getPlayerAt(index);
    }
    getPlayerByName(name: string) {
        return this.playerList.getPlayerByName(name);
    }
    getAiPlayerName(aiPlayer: any) {
        let index: number;
        index = typeof aiPlayer === "number" ? aiPlayer : this.gameOpts.aiPlayers.indexOf(aiPlayer);
        return `@@AI${index + 1}@@`;
    }
    getPlayerNumber(player: any) {
        return this.playerList.getPlayerNumber(player);
    }
    getCombatants() {
        return this.playerList.getCombatants();
    }
    getCivilianPlayer() {
        return this.playerList.getCivilian();
    }
    getAllPlayers() {
        return this.playerList.getAll();
    }
    getNonNeutralPlayers() {
        return this.playerList.getNonNeutral();
    }
    // ceiling: mutual alliances only; a one-way map edge is not seen here
    // (Alliances.areAllied). Retail's direction at these call sites is unread
    // (map-houses-research "Not read"); upgrade path: move a site to
    // isAlliedWithObject once its retail caller is read.
    areFriendly(obj1: any, obj2: any) {
        return obj1.owner === obj2.owner || this.alliances.areAllied(obj1.owner, obj2.owner);
    }
    /**
     * Retail HouseClass::IsAlliedWith(ObjectClass*) 0x4F9A90 (c:211243-211260)
     * called on `source`'s house: does `source`'s owner treat `target`'s owner
     * as an ally? Directed, so a one-way map edge counts from its source only.
     * The targeting sites call it on the attacker's house (EvaluateObject
     * c:628980, GreatestThreat c:629690; map-houses-research Q2).
     */
    isAlliedWithObject(source: any, target: any) {
        return source.owner === target.owner || this.alliances.isAlliedWith(source.owner, target.owner);
    }
    getWorld() {
        return this.world;
    }
    createConstructionWorker(player: any) {
        return new ConstructionWorker(player, this.rules, this.art, this.map, this);
    }
    getConstructionWorker(player: any) {
        const worker = this.constructionWorkers.get(player);
        if (!worker) {
            throw new Error(`No construction worker found for player "${player.name}"`);
        }
        return worker;
    }
    getUnitSelection() {
        return this.unitSelection;
    }
    init(localPlayer: any) {
        this.localPlayer = localPlayer;
        this.createMapObjects();
        this.assignSecretLabProduction();
        // A campaign house gets no MCV and no starting units, and there is no
        // lobby team to ally: the start-position and session-house calls sit
        // in retail's non-campaign branch (c:537208, c:537250-537254,
        // c:539879-539882). SPEC-HSCN-12, SPEC-HSCN-13.
        if (!this.isCampaign) {
            this.createPlayerInitialUnits();
        }
        this.map.terrain.computeAllPassabilityGraphs();
        this.mapShroudTrait.init(this);
        this.crateGeneratorTrait.init(this);
        // A campaign house keeps the `Credits=` x 100 of its map section
        // (GameFactory.createCampaignHouses, 0x500B40 c:217006); only a
        // session game takes the lobby money.
        if (!this.isCampaign) {
            for (const player of this.playerList.getAll()) {
                player.credits = this.gameOpts.credits;
                if (isRetailAiHouse(player, this)) {
                    const bonus = this.rules.general.multiplayerAICM[player.difficultyIndex];
                    player.credits += Math.round(player.credits * bonus * 0.01);
                    player.hateUntil = this.currentTick + this.rules.general.aiHateDelays[player.difficultyIndex];
                }
            }
        }
        if (!this.isCampaign && this.rules.mpDialogSettings.alliesAllowed) {
            this.createInitialTeams();
        }
    }
    start() {
        this.status = GameStatus.Started;
        this.currentTick = 0;
        this.currentTime = 0;
        this.botManager.init(this);
        for (const radar of this.traits.filter(RadarTrait)) radar.startFreeRadar(this);
        this.triggers.init(this);
        if (!this.isCampaign && this.houseProduction) {
            for (const house of this.getAllPlayers()) {
                if (isRetailAiHouse(house, this) && !house.defeated && house.iq >= this.rules.iq.production) {
                    deployGuardMcvs(this, house, false);
                }
            }
        }
    }
    // Retail MPGameModeClass::AllyTeams (0x5D74A0) allies every pair of
    // non-passive houses whose lobby team is the same, whatever the team id:
    // the lobby offers teams A-D on every map, so a 3-player map's team D
    // (id 3 >= maxSlots) must ally like any other. Teams are walked in
    // ascending id and members in seat order, the order the alliance list
    // (and its sync hash) had before.
    createInitialTeams() {
        const seats = [...this.gameOpts.humanPlayers, ...this.gameOpts.aiPlayers]
            .filter((player: any) => player && player.teamId >= 0 && player.countryId !== OBS_COUNTRY_ID);
        const teamIds = [...new Set(seats.map((player: any) => player.teamId as number))].sort((a, b) => a - b);
        for (const teamId of teamIds) {
            const teamMembers = seats
                .filter((player: any) => player.teamId === teamId)
                .map((player: any) => isHumanPlayerInfo(player) ? player.name : this.getAiPlayerName(player));
            if (teamMembers.length > 1) {
                for (let i = 0; i < teamMembers.length - 1; i++) {
                    for (let j = i + 1; j < teamMembers.length; j++) {
                        const player1 = this.getPlayerByName(teamMembers[i]);
                        const player2 = this.getPlayerByName(teamMembers[j]);
                        const alliance = this.alliances.setAlliance(player1, player2, AllianceStatus.Formed);
                        this.onAllianceChange(alliance, player1, true);
                    }
                }
            }
        }
    }
    // Retail deals the Secret Lab bonuses once, from the scenario-start routine
    // (0x686890 -> SecretLab_PickProduction 0x68C050), after the map's
    // buildings exist. The draw runs on the synchronised PRNG, so every client
    // ends up with the same assignment.
    assignSecretLabProduction() {
        const labs = this.world
            .getAllObjects()
            .filter((obj: any) => obj.isBuilding() && obj.rules.secretLab);
        drawSecretLabProduction(labs, getSecretLabCandidates(this.rules), (min: number, max: number) => this.generateRandomInt(min, max));
    }
    createMapObjects() {
        const noHarvesters = this.rules.general.harvesterUnit.every((unitName: string) => !isBetween(this.rules.getObject(unitName, ObjectType.Vehicle).techLevel, 0, this.rules.mpDialogSettings.techLevel));
        const mapObjects = this.map.getInitialMapObjects();
        this.createInitialMapTerrains(mapObjects.terrains, noHarvesters);
        this.createInitialMapOverlays(mapObjects.overlays, noHarvesters);
        this.createInitialMapSmudges(mapObjects.smudges);
        this.createInitialMapTechnos(mapObjects.technos);
    }
    createInitialMapTerrains(terrains: any[], noHarvesters: boolean) {
        for (const terrain of terrains) {
            const name = terrain.name;
            if (!this.validateMapObjectRulesAndArt(name, ObjectType.Terrain)) {
                continue;
            }
            const tile = this.map.tiles.getByMapCoords(terrain.rx, terrain.ry);
            if (!tile) {
                console.warn(`Invalid map object location (${terrain.rx},${terrain.ry})`, terrain);
                continue;
            }
            const terrainRules = this.rules.getObject(name, ObjectType.Terrain);
            if (noHarvesters && terrainRules.spawnsTiberium) {
                continue;
            }
            const terrainObj = this.createObject(ObjectType.Terrain, name);
            this.spawnObject(terrainObj, tile);
        }
    }
    createInitialMapOverlays(overlays: any[], noHarvesters: boolean) {
        const bridgeSegments = new Map<any, number>();
        const bridgeObjects = new Map<any, any>();
        for (const overlay of overlays) {
            const overlayName = this.rules.getOverlayName(overlay.id);
            if (!this.validateMapObjectRulesAndArt(overlayName, ObjectType.Overlay)) {
                continue;
            }
            if (!this.isCampaign && this.rules.getOverlay(overlayName).crate) continue;
            let overlayObj = this.createObject(ObjectType.Overlay, overlayName);
            overlayObj.overlayId = overlay.id;
            overlayObj.value = overlay.value;
            let tileX = overlay.rx;
            let tileY = overlay.ry;
            if (overlayObj.isBridge() && overlayObj.isHighBridge()) {
                overlayObj.position.tileElevation = 4;
                tileX += overlayObj.isXBridge() ? 0 : -1;
                tileY += overlayObj.isXBridge() ? -1 : 0;
            }
            const tile = this.map.tiles.getByMapCoords(tileX, tileY);
            if (!tile) {
                console.warn(`Invalid map object location (${tileX},${tileY})`, overlay);
                overlayObj.dispose();
                continue;
            }
            if (overlayObj.rules.tiberium) {
                const tibType = OreOverlayTypes.getOverlayTibType(overlay.id);
                const newOverlayId = OreSpread.calculateOverlayId(tibType, tile);
                if (newOverlayId !== undefined && newOverlayId !== overlay.id) {
                    overlayObj.dispose();
                    overlayObj = this.createObject(ObjectType.Overlay, this.rules.getOverlayName(newOverlayId));
                    overlayObj.overlayId = newOverlayId;
                    overlayObj.value = overlay.value;
                }
            }
            if (BridgeOverlayTypes.isLowBridge(overlay.id)) {
                if (!BridgeOverlayTypes.isBridgePlaceholder(overlay.id)) {
                    bridgeSegments.set(tile, overlay.value);
                    if (overlay.value === 1) {
                        bridgeObjects.set(tile, overlayObj);
                    }
                    else {
                        overlayObj.dispose();
                    }
                }
            }
            else {
                if (overlayObj.isTiberium()) {
                    if (this.map.getObjectsOnTile(tile).find((obj: any) => obj.isTerrain())) {
                        overlayObj.dispose();
                        continue;
                    }
                }
                if (noHarvesters && overlayObj.isTiberium()) {
                    overlayObj.dispose();
                }
                else {
                    this.spawnObject(overlayObj, tile);
                }
            }
        }
        for (const [tile, bridgeObj] of bridgeObjects) {
            const isXBridge = bridgeObj.isXBridge();
            const prevTile = this.map.tiles.getByMapCoords(tile.rx + (isXBridge ? 0 : -1), tile.ry + (isXBridge ? -1 : 0));
            const nextTile = this.map.tiles.getByMapCoords(tile.rx + (isXBridge ? 0 : 1), tile.ry + (isXBridge ? 1 : 0));
            if (prevTile && nextTile && (bridgeSegments.get(prevTile) === 0 || bridgeSegments.get(nextTile) === 2)) {
                bridgeObj.value = 0;
                this.spawnObject(bridgeObj, prevTile);
            }
            else {
                bridgeObj.dispose();
                console.warn(`Invalid bridge segment @${tile.rx},${tile.ry}. Skipping.`);
            }
        }
        const lowBridgeHeadTiles = [...bridgeObjects.keys()].filter((tile: any) => this.map.bridges.getPieceAtTile(tile)?.headType !== BridgeHeadType.None);
        const highBridgeHeadTiles = this.map.bridges.findMapHighBridgeHeadTiles();
        const bridgeSpecs = this.map.bridges.findBridgeSpecsForHeadTiles([...lowBridgeHeadTiles, ...highBridgeHeadTiles]);
        for (const spec of bridgeSpecs) {
            for (const piece of this.map.bridges.findBridgePieces(spec)) {
                piece.obj.bridgeTrait.bridgeSpec = spec;
            }
        }
        const allBridgeTiles = bridgeSpecs
            .map((spec: any) => this.map.bridges.findAllBridgeTiles(spec))
            .flat();
        const placeholderId = BridgeOverlayTypes.bridgePlaceholderIds[0];
        const placeholderName = this.rules.getOverlayName(placeholderId);
        for (const tile of allBridgeTiles) {
            const placeholder = this.createObject(ObjectType.Overlay, placeholderName);
            placeholder.overlayId = placeholderId;
            this.spawnObject(placeholder, tile);
        }
    }
    createInitialMapSmudges(smudges: any[]) {
        for (const smudge of smudges) {
            const name = smudge.name;
            const tile = this.map.tiles.getByMapCoords(smudge.rx, smudge.ry);
            if (!tile) {
                console.warn(`Invalid map object location (${smudge.rx},${smudge.ry})`, smudge);
                continue;
            }
            const smudgeObj = this.createObject(ObjectType.Smudge, name);
            this.spawnObject(smudgeObj, tile);
        }
    }
    createInitialMapTechnos(technos: any[]) {
        const allPlayers = this.playerList.getAll();
        // A campaign resolves OWNER by exact, case-sensitive house name: the first house of that name.
        const playersByName = new Map<string, any>();
        for (const player of allPlayers) {
            if (!playersByName.has(player.name)) {
                playersByName.set(player.name, player);
            }
        }
        const tags = this.map.getTags();
        for (const techno of technos) {
            const name = techno.name;
            if (!this.validateMapObjectRulesAndArt(name, techno.type)) {
                continue;
            }
            const tile = this.map.tiles.getByMapCoords(techno.rx, techno.ry);
            if (!tile) {
                console.warn(`Invalid map object location (${techno.rx},${techno.ry})`, techno);
                continue;
            }
            // A skirmish or network game names its houses `<human player>`, `Computer` and `Neutral`
            // (SPEC-HSCN-59); a campaign resolves OWNER by the map's own house names.
            const owner = this.isCampaign ? playersByName.get(techno.owner) : sessionHouseFor(techno.owner, allPlayers);
            if (!owner) {
                console.warn(`Invalid owner "${techno.owner}" for map object`, techno);
                continue;
            }
            // Retail skips the structures of the local player's house (c:67738, SPEC-HSCN-21); the port
            // takes the first human so every client skips the same lines (deterministic).
            if (!this.isCampaign && techno.owner === '<human player>' && techno.isStructure()) {
                continue;
            }
            const obj = this.createObject(techno.type, name);
            if (techno.tag) {
                obj.tag = tags.find((tag: any) => tag.id === techno.tag);
            }
            obj.healthTrait.setInitialHitPoints(preplacedHitPoints(obj.healthTrait.getMaxHitPoints(), techno.health, obj.isBuilding()));
            let shouldDestroy = false;
            if (!obj.healthTrait.health) {
                if (!obj.isBuilding() || !obj.rules.leaveRubble) {
                    obj.dispose();
                    continue;
                }
                shouldDestroy = true;
            }
            if (techno.isInfantry() || techno.isVehicle() || techno.isAircraft()) {
                obj.direction = ((-techno.direction / 256) * 360 + 360) % 360;
                if (techno.isInfantry()) {
                    obj.position.subCell = techno.subCell;
                }
                let onBridge = false;
                if (techno.onBridge) {
                    // A low bridge is its cell's own ground (TileOccupation.computeTileLandType):
                    // a unit the map marks as on one simply stands on that ground.
                    if (tile.onBridgeLandType !== undefined) {
                        onBridge = true;
                    }
                    else if (!this.map.tileOccupation.getBridgeOverlayOnTile(tile)) {
                        console.warn(`Cannot place unit "${techno.name}" on a bridge because no bridge was found at ${tile.rx}, ${tile.ry}`);
                    }
                }
                obj.onBridge = onBridge;
                obj.zone = getZoneType(onBridge ? tile.onBridgeLandType : tile.landType);
                if (onBridge) {
                    obj.position.tileElevation += this.map.tileOccupation.getBridgeOnTile(tile)?.tileElevation ?? 0;
                }
                if (techno.veterancy) {
                    // Retail stores the field x 0.01 (SPEC-HSCN-25): 100 is veteran, 200 elite.
                    obj.veteranTrait?.setRelativeXP(techno.veterancy * 0.01);
                }
                // Group and the Recruitable marks of the line (SPEC-TEAM-47).
                obj.teamGroup = techno.group;
                obj.recruitableA = techno.recruitableA;
                obj.recruitableB = techno.recruitableB;
            }
            else {
                obj.poweredTrait?.setTurnedOn(techno.poweredOn);
                obj.placeFinished();
                // Action 130 needs the map line even after destruction or capture.
                const lines = this.startingBuildings.get(owner) ?? [];
                lines.push({ name, rx: techno.rx, ry: techno.ry });
                this.startingBuildings.set(owner, lines);
            }
            this.changeObjectOwner(obj, owner);
            this.spawnObject(obj, tile);
            // The mission of the line (SPEC-TEAM-69, -70), as retail gives it after Unlimbo. It
            // comes after the owner change, which drops the orders of an object that had an owner
            // (UnitOrderTrait). A structure line has no mission field: its empty text finds none.
            applyMapMission(obj, findMission(techno.mission), this);
            if (shouldDestroy) {
                this.destroyObject(obj, undefined, true);
            }
        }
    }
    validateMapObjectRulesAndArt(name: string, type: ObjectType): boolean {
        if (!this.rules.hasObject(name, type)) {
            // Retail defaults types that are declared in the type list but
            // carry no ini section (CALA02/CALOND02 on official co-op maps).
            if (!this.rules.ensureMapObjectDefaults?.(name, type)) {
                console.warn(`Map object '${name}' has no rules section. Skipping.`);
                return false;
            }
        }
        if (!this.art.hasObject(name, type)) {
            this.art.registerDefaultedArt?.(name, type);
            if (!this.art.hasObject(name, type)) {
                console.warn(`Map object '${name}' has no art section. Skipping.`);
                return false;
            }
        }
        return true;
    }
    createPlayerInitialUnits() {
        const countries = this.playerList.getCombatants().map((player: any) => player.country);
        const availableUnits = [...this.rules.infantryRules.values(), ...this.rules.vehicleRules.values()].filter((unit: any) => unit.allowedToStartInMultiplayer &&
            !unit.naval &&
            unit.techLevel !== -1 &&
            unit.techLevel <= this.rules.mpDialogSettings.techLevel &&
            !this.rules.general.baseUnit.includes(unit.name) &&
            countries.some((country: any) => unit.isAvailableTo(country) && unit.hasOwner(country)));
        for (const player of this.playerList.getCombatants()) {
            const startLoc = this.map.startingLocations[player.startLocation];
            const bases = this.rules.general.baseUnit;
            const spawnBase = (name: string, radius: number, offset = false) => {
                const rules = this.rules.getObject(name, ObjectType.Vehicle);
                const preferred = offset ? startCellAt(this, rules, startLoc.x + 3, startLoc.y + 3) : undefined;
                const hit = preferred ?? findStartCell(this, rules, startLoc, radius);
                if (hit)
                    this.spawnObject(this.createUnitForPlayer(rules, player), hit.tile);
            };
            if (this.gameModeType === GameModeType.Unholy) {
                for (let i = bases.length - 1; i >= 0; i--)
                    spawnBase(bases[i], 3, i === 0);
            } else {
                const mcvName = bases.find((name: string) => {
                    const unit = this.rules.getObject(name, ObjectType.Vehicle);
                    return unit.isAvailableTo(player.country) && unit.hasOwner(player.country);
                });
                if (!mcvName)
                    throw new Error("No suitable MCV found for player country " + player.country?.name);
                spawnBase(mcvName, 1);
            }
            const startingUnits = StartingUnitsGenerator.generate(this.gameOpts.unitCount, [...this.rules.vehicleRules.keys()], availableUnits, player.country);
            for (const { name, type, count } of startingUnits) {
                const rules = this.rules.getObject(name, type);
                for (let i = 0; i < count; i++) {
                    const hit = findStartCell(this, rules, startLoc, 4);
                    if (!hit)
                        continue;
                    const unit = this.createUnitForPlayer(rules, player);
                    if (hit.subCell !== undefined)
                        unit.position.subCell = hit.subCell;
                    this.applyInitialVeteran(unit, player);
                    this.spawnObject(unit, hit.tile);
                }
            }
        }
    }
    applyInitialVeteran(unit: any, player: any) {
        if (unit.veteranTrait) {
            if (this.rules.general.veteran.initialVeteran) {
                unit.veteranTrait.setVeteranLevel(VeteranLevel.Elite);
            }
            else if (player.country.hasVeteranUnit(unit.type, unit.name)) {
                unit.veteranTrait.setVeteranLevel(VeteranLevel.Veteran);
            }
        }
    }
    createObject(type: ObjectType, name: string) {
        return this.objectFactory.create(type, name, this.rules, this.art);
    }
    /**
     * `purchaseValue` overrides the price the refund is computed from. Production
     * passes the queue item's `creditsEach`, because retail fixes Object->Value
     * when the item is queued (FactoryClass::DemandProduction @0x4C9C70), not
     * when it leaves the factory; a plant gained or lost meanwhile does not move
     * it. Free units (crates, paradrops, spawns) have no queue price and fall
     * back to the current one.
     */
    createUnitForPlayer(unitRules: any, player: any, purchaseValue?: number) {
        if (![ObjectType.Aircraft, ObjectType.Vehicle, ObjectType.Infantry].includes(unitRules.type)) {
            throw new Error(`Attempted to create an invalid unit type "${unitRules.type}"`);
        }
        const unit = this.createObject(unitRules.type, unitRules.name);
        this.changeObjectOwner(unit, player);
        unit.purchaseValue = purchaseValue ?? this.sellTrait.computePurchaseValue(unit.rules, player);
        return unit;
    }
    createProjectile(projectileName: string, fromObject: any, weapon: any, target: any, isShrapnel: boolean) {
        const projectile = this.createObject(ObjectType.Projectile, projectileName);
        projectile.fromWeapon = weapon;
        projectile.fromObject = fromObject;
        projectile.fromPlayer = firingHouse(fromObject);
        projectile.target = target;
        projectile.isShrapnel = isShrapnel;
        return projectile;
    }
    createLooseProjectile(weaponName: string, fromPlayer: any, target: any) {
        const weaponRules = this.rules.getWeapon(weaponName);
        const projectileName = weaponRules.projectile;
        const projectileRules = this.rules.getProjectile(projectileName);
        const warheadRules = this.rules.getWarhead(weaponRules.warhead);
        const weapon = {
            damage: weaponRules.damage,
            minRange: 0,
            projectileRules: projectileRules,
            range: Number.POSITIVE_INFINITY,
            rules: weaponRules,
            speed: Weapon.computeSpeed(weaponRules, projectileRules),
            type: WeaponType.Primary,
            warhead: new Warhead(warheadRules),
        };
        const projectile = this.createObject(ObjectType.Projectile, projectileName);
        projectile.fromWeapon = weapon;
        projectile.fromObject = undefined;
        projectile.fromPlayer = fromPlayer;
        projectile.target = target;
        return projectile;
    }
    createSuperWeapon(name: string, owner: any, isReady: boolean = false) {
        const rules = this.rules.getSuperWeapon(name);
        return new SuperWeapon(name, rules, owner, isReady);
    }
    createTarget(obj: any, tile: any, bridgeMode: TargetBridgeMode = TargetBridgeMode.Auto) {
        return new Target(obj, tile, this.map.tileOccupation, bridgeMode);
    }
    isValidTarget(obj: any): boolean {
        if (obj) {
            if (!obj.isSpawned || obj.isCrashing) {
                return false;
            }
            if (!(obj.rules.legalTarget || (obj.isBuilding() && obj.rules.hospital))) {
                return false;
            }
            if (obj.isBuilding() && obj.rules.invisibleInGame) {
                return false;
            }
        }
        return true;
    }
    spawnObject(obj: any, tile: any) {
        if (obj.isTechno() && obj.limboData) {
            throw new Error(`Object ${obj.name}#${obj.id} is in limbo. Use unlimboObject instead or clear limboData first`);
        }
        this.doSpawnObject(obj, tile);
    }
    unspawnObject(obj: any) {
        // An object that leaves the world leaves its team (LiberateMember 0x6EA870). Limbo goes
        // through limboObject, not here. Quiet (a4 = 1): retail's object is in limbo by then, so
        // it gets no idle order either (SPEC-TEAM-66; an unverified reading, no decompile citation).
        obj.team?.liberateMember(obj, true);
        if (obj.isTechno() && obj.owner) {
            obj.owner.removeOwnedObject(obj);
        }
        this.doUnspawnObject(obj);
    }
    /**
     * `limboData.keepRendered` takes the object out of every simulation
     * registry but leaves it in the world, so its renderable survives — the
     * dug-in tank of a Tank Bunker stays drawn where retail draws it. Every
     * other limbo (transport, garrison, hospital) drops it from the world.
     */
    limboObject(obj: any, limboData: any) {
        // Retail ObjectClass::Limbo 0x5F4D30 always calls Disappear(1) (c:418541), so every
        // limbo (transport, garrison, hospital, dock, LimboLaunch) expires the bullets in flight.
        // A LimboLaunch shot is created after this call (Weapon.fire), as retail Init writes
        // Owner again after Limbo (c:633851-633867), so it keeps its shooter.
        // ceiling: a Tank Bunker's dug-in tank (`keepRendered`) also lands here; retail's
        // limbo of that tank is unread. Upgrade path: read the bunker entry and skip this call
        // for `keepRendered` if retail keeps the tank's Owner on its bullets.
        this.expireBulletOwners(obj);
        obj.limboData = limboData;
        this.doUnspawnObject(obj, !!limboData.keepRendered);
    }
    unlimboObject(obj: any, tile: any, skipSelection: boolean = false) {
        const limboData = obj.limboData;
        if (!limboData) {
            throw new Error(`Object ${obj.name}#${obj.id} has no limboData attached`);
        }
        obj.limboData = undefined;
        this.doSpawnObject(obj, tile, !!limboData.keepRendered, !!limboData.inTankBunker);
        const selection = this.getUnitSelection();
        if (limboData.selected && !skipSelection) {
            selection.addToSelection(obj);
        }
        if (limboData.controlGroup !== undefined) {
            selection.addUnitsToGroup(limboData.controlGroup, [obj], false);
        }
    }
    private doSpawnObject(obj: any, tile: any, alreadyInWorld: boolean = false, fromBunker = false) {
        obj.position.tile = tile;
        // Every Unlimbo reads the flag from the cell (0x6F6CA0, c:628158; SPEC-HSCN-72). A unit that
        // the map places outside the limits may walk in.
        if (obj.isTechno()) obj.inPlayfield = this.map.isWithinBounds(tile);
        if (obj.isBuilding()) {
            const center = obj.art.foundationCenter;
            const centerX = tile.rx + center.x;
            const centerY = tile.ry + center.y;
            obj.centerTile = this.map.tiles.getByMapCoords(centerX, centerY) ?? this.map.tiles.getPlaceholderTile(centerX, centerY);
        }
        if (!alreadyInWorld) {
            this.world.spawnObject(obj);
        }
        if (obj.cachedTraits.tick.length || obj.isProjectile() || obj.isDebris() || obj.isTechno()) {
            this.updatableObjects.add(obj);
        }
        if (obj.isTechno()) {
            this.map.technosByTile.add(obj);
        }
        if (!obj.isProjectile() && !obj.isDebris()) {
            this.map.tileOccupation.occupyTileRange(tile, obj);
        }
        if (obj.art.canHideThings) {
            this.map.tileOcclusion.addOccluder(obj);
        }
        if (!fromBunker && obj.isTechno()) this.houseProduction?.trackForce(obj.owner, obj.rules, 1);
        obj.onSpawn(this);
        this.traits.filter(NotifySpawn).forEach((trait: NotifySpawn) => {
            trait[NotifySpawn.onSpawn](obj, this);
        });
        if (this.houseProduction && obj.isBuilding() && obj.owner) {
            this.houseProduction.trackBuilding(obj, true);
            this.houseProduction.recalculate(obj.owner);
        }
        this.events.dispatch(new ObjectSpawnEvent(obj));
    }
    private doUnspawnObject(obj: any, keepInWorld: boolean = false) {
        if (obj.isTechno() && !obj.limboData?.inTankBunker) this.houseProduction?.trackForce(obj.owner, obj.rules, -1);
        const tile = obj.tile;
        if (!obj.isProjectile() && !obj.isDebris()) {
            this.map.tileOccupation.unoccupyTileRange(tile, obj);
        }
        if (obj.art.canHideThings) {
            this.map.tileOcclusion.removeOccluder(obj);
        }
        if (obj.isTechno()) {
            this.unitSelection.cleanupUnit(obj);
            this.map.technosByTile.remove(obj);
        }
        if (!keepInWorld) {
            this.world.removeObject(obj);
        }
        this.updatableObjects.delete(obj);
        obj.onUnspawn(this);
        this.traits.filter(NotifyUnspawn).forEach((trait: NotifyUnspawn) => {
            trait[NotifyUnspawn.onUnspawn](obj, this);
        });
        if (this.houseProduction && obj.isBuilding() && obj.owner) {
            this.houseProduction.trackBuilding(obj, false);
            this.houseProduction.recalculate(obj.owner);
        }
        this.events.dispatch(new ObjectUnspawnEvent(obj));
    }
    /**
     * Retail AnnounceExpiredPointer 0x7258D0 walks every object for the one that leaves
     * (c:664103-664116), and BulletClass::PointerExpired 0x4684E0 nulls a bullet's Owner when
     * it is the leaver (c:83357-83359). Only a techno owns bullets, and every spawned
     * projectile is in `updatableObjects` (doSpawnObject); the flag set here only marks, so
     * the walk order does not reach the hash.
     * ceiling: walks every updatable object on each techno death and limbo; a projectile set
     * kept beside `updatableObjects` is the upgrade path if this shows in a profile.
     * ceiling: exits through `unspawnObject` (a sold building, a deploy morph, an aircraft leaving
     * the map) do not walk, so their bullets in flight keep the owner; retail for those exits is unread.
     */
    expireBulletOwners(obj: any): void {
        if (!obj.isTechno()) {
            return;
        }
        for (const other of this.updatableObjects) {
            if (other.isProjectile()) {
                other.expireOwner(obj);
            }
        }
    }
    /** The death of an object in limbo: no crew, no escape of its own passengers, no death weapon from inside. */
    destroySilentlyInLimbo(obj: any, killer?: any): void {
        if (obj.armedTrait) {
            obj.armedTrait.deathWeapon = undefined;
        }
        this.destroyObject(obj, killer, true);
    }
    destroyObject(obj: any, killer?: any, silent: boolean = false, skipEvents: boolean = false, ignoreDefenses = false) {
        if (obj.isDestroyed) {
            throw new Error(`Object with ID "${obj.id}" is already destroyed`);
        }
        // Retail ReceiveDamage 0x5F5390 calls Disappear at Health 0 (c:419003 -> c:418802), and
        // the death weapon goes off after it with the dead techno as a fresh Owner. The port
        // fires the death weapon below (onDestroy), so the walk runs first and that shot keeps
        // its Owner.
        this.expireBulletOwners(obj);
        // Retail ReceiveDamage 0x5F5390 (c:418993-419000) picks RegisterKill(House) 0x703230 over
        // RegisterDestruction(Techno) 0x702D40 for this pair; DestroyCounterPath reads the fork.
        const housePath = isHousePath(killer);
        if (obj.isTechno()) {
            // Retail Record_The_Kill 0x702D40 (c:636133-636225): the killer's house gains the
            // victim type's actual cost for the victim's owner, x2 veteran, x3 elite, and 0 for
            // its own or an allied victim. Points= is not read, and there is no combatant or
            // original-owner test. A DontScore type gives nothing on the techno path (the whole
            // body sits in `if (!DontScore)`), but RegisterKill(House) 0x703230 adds the same
            // value under `if (house)` alone (c:636361-636376).
            if ((housePath || !obj.rules.dontScore) && killer?.player) {
                let value = this.sellTrait.computePurchaseValue(obj.rules, obj.owner);
                if (killer.player === obj.owner || this.alliances.areAllied(killer.player, obj.owner)) {
                    value = 0;
                }
                else if (obj.veteranLevel === VeteranLevel.Veteran) {
                    value *= 2;
                }
                else if (obj.veteranLevel === VeteranLevel.Elite) {
                    value *= 3;
                }
                killer.player.score += value;
            }
            // Retail Record_The_Kill 0x702D40 (c:636170-636290): a DontScore type, and a
            // building of an Insignificant type, change neither counter.
            const countable = !(obj.isBuilding() && obj.rules.insignificant);
            // The kill counter has no alliance or combatant test (c:636262-636268). A
            // bullet whose Owner expired has no house and counts no kill (c:636264).
            // RegisterKill(House) 0x703230 keeps the `!DontScore` test on both kill counters
            // (c:636405-636411, c:636423-636428).
            if (!obj.rules.dontScore && countable) {
                killer?.player?.addUnitsKilled(obj.type, 1);
            }
            // The loss goes to the present owner (c:636262, c:636277-636280). On the house path
            // TotalKilledUnits grows with no DontScore gate (c:636404) and TotalKilledBuildings
            // only by Insignificant and OwnerCountryIndex (c:636419-636422).
            // ceiling: retail counts a building loss only WHEN OwnerCountryIndex
            // (building+0x53C) is not -1; which buildings keep -1 is unread, so the port counts every one.
            if ((housePath || !obj.rules.dontScore) && countable) {
                obj.owner.addUnitsLost(obj.type, 1);
            }
        }
        obj.isDestroyed = true;
        if (obj.healthTrait) {
            obj.healthTrait.health = 0;
        }
        // ClearBunker (0x459470) precedes the occupant's death weapon.
        const bunker = obj.limboData?.bunker;
        if (bunker) {
            bunker.tankBunkerTrait.clearOccupant();
            this.events.dispatch(new BunkerWallsEvent(bunker, false));
        }
        obj.onDestroy(this, killer, silent, ignoreDefenses);
        this.traits.filter(NotifyDestroy).forEach((trait: NotifyDestroy) => {
            trait[NotifyDestroy.onDestroy](obj, this, killer);
        });
        // Retail Record_The_Kill 0x702D40 credits experience from its source techno under
        // `if (v28)` (c:636174), down the else-if chain of c:636188-636223 (open transport,
        // Trainable, SpawnOwner, firing occupant), with no test for a bullet. A shrapnel or
        // airburst sub-bullet's source is the parent's Owner (c:84823-84830): the port names it
        // as `destroyer` and leaves `obj` empty, so the scorer falls back to it. A spawned
        // missile whose launcher died names itself: Trainable=no on stock missiles, no XP.
        // RegisterKill(House) 0x703230 has no AccumulateScore call, so the house path gives none.
        const scorer = killer?.obj ?? killer?.destroyer;
        if (scorer && !housePath) {
            registerKillCredit(scorer, obj, killer.weapon, this);
        }
        this.events.dispatch(new ObjectDestroyEvent(obj, killer, skipEvents));
        if (obj.isBuilding() && obj.rules.leaveRubble && obj.deathType !== DeathType.Temporal) {
            this.houseProduction?.trackBuilding(obj, false);
            obj.owner.removeOwnedObject(obj);
            this.unitSelection.cleanupUnit(obj);
            const tiles = this.map.tileOccupation.calculateTilesForGameObject(obj.tile, obj);
            this.map.terrain.invalidateTiles(tiles);
            if (obj.art.canHideThings) {
                this.map.tileOcclusion.removeOccluder(obj);
            }
            this.updatableObjects.delete(obj);
            obj.onUnspawn(this);
            this.traits.filter(NotifyUnspawn).forEach((trait: NotifyUnspawn) => {
                trait[NotifyUnspawn.onUnspawn](obj, this);
            });
            this.houseProduction?.recalculate(obj.owner);
            this.events.dispatch(new ObjectUnspawnEvent(obj));
        }
        else if (obj.isSpawned) {
            this.unspawnObject(obj);
        }
        else if (obj.isTechno() && obj.owner) {
            if (!obj.limboData) {
                throw new Error(`Object with ID "${obj.id}" should be in limbo but has no limboData`);
            }
            obj.owner.removeOwnedObject(obj);
            if (obj.limboData.inTankBunker) this.houseProduction?.trackForce(obj.owner, obj.rules, -1);
            if (obj.limboData.keepRendered) {
                // Kept in the world by limboObject, so nothing else will drop it.
                this.world.removeObject(obj);
            }
        }
        // A member that dies in limbo (a passenger) leaves its team here; a spawned one left it in
        // unspawnObject. After the destroy events, so a tag the member carries still fires.
        obj.team?.liberateMember(obj);
        // The pointer expiry of the teams (0x6EAE60): no team keeps the object as its zone or
        // its closest member (SPEC-TEAM-58). `?.`: the test doubles that borrow destroyObject
        // (GameEnd, kill-credit and crush tests) carry no team vector.
        if (this.teams?.length) {
            forgetTeamObject(this, obj);
        }
        obj.dispose();
    }
    clearShroudedSelections(): void {
        const hidden = (player: Player, unit: any) => {
            if (!unit.isTechno() || unit.owner === player) return false;
            const shroud = this.mapShroudTrait.getPlayerShroud(player);
            const tiles = this.map.tileOccupation.calculateTilesForGameObject(unit.tile, unit);
            return tiles.every((tile: any) => shroud.isShrouded(tile, unit.tileElevation));
        };
        // Event 33 history is hashed. Every peer must apply the same visibility
        // check even when its local selection has already changed.
        for (const player of this.getCombatants()) {
            if (player.previousSelection.length !== 1) continue;
            const [id] = player.previousSelection;
            if (this.world.hasObjectId(id) && hidden(player, this.getObjectById(id))) {
                player.previousSelection = [];
            }
        }
        if (this.localPlayer && !this.localPlayer.isObserver && !this.localPlayer.defeated) {
            const selected = this.unitSelection.getSelectedUnits();
            if (selected.length === 1 && hidden(this.localPlayer, selected[0])) {
                this.unitSelection.deselectAll();
                this.unitSelection.cleanupUnit(selected[0]);
            }
        }
    }
    getObjectById(id: number) {
        return this.world.getObjectById(id);
    }
    /** The ally who takes over the assets of a lost player, while the hand-over runs. */
    private assetHandOver?: any;
    changeObjectOwner(obj: any, newOwner: any, handOver = this.assetHandOver) {
        const oldOwner = obj.owner;
        // Retail SetOwningHouse 0x7014A0 (c:635191-635192): the new house gains the type's
        // actual cost for the old house, read before RemoveTracking, so a factory plant
        // being captured still discounts its own price. No DontScore or alliance test.
        const isHandOver = handOver && handOver === newOwner;
        const captureValue = !isHandOver && oldOwner && oldOwner !== newOwner && obj.isTechno()
            ? this.sellTrait.computePurchaseValue(obj.rules, oldOwner)
            : 0;
        if (oldOwner) {
            oldOwner.removeOwnedObject(obj);
        }
        newOwner.addOwnedObject(obj);
        if (oldOwner && oldOwner !== newOwner && obj.isTechno() && (obj.isSpawned || obj.limboData?.inTankBunker)) {
            this.houseProduction?.trackForce(oldOwner, obj.rules, -1);
            this.houseProduction?.trackForce(newOwner, obj.rules, 1);
        }
        if (this.houseProduction && oldOwner && oldOwner !== newOwner && obj.isSpawned && obj.isBuilding()) {
            // Capture (asm 135010-135088) changes ownership without either foundation call.
            // Spacer bits stay with the previous house until a foundation update.
            this.houseProduction.recalculate(oldOwner);
            this.houseProduction.recalculate(newOwner);
        }
        if (oldOwner && oldOwner !== newOwner) {
            if (obj.guardArea?.housePost) obj.resetGuardModeToIdle();
            if (obj.awaitingHouseExit) obj.awaitingHouseExit = false;
            if (!isHandOver) {
                newOwner.score += captureValue;
                // Retail SetOwningHouse 0x7014A0 (c:635198-635210): the new owner gains a Kill
                // for a techno whose type is not DontScore.
                if (obj.isTechno() && !obj.rules.dontScore) {
                    newOwner.addUnitsKilled(obj.type, 1, true);
                }
                // Retail BuildingClass SetOwningHouse 0x44D5D0 (c:65946-65952): outside the map load
                // (IKnowWhatImDoing) the new owner's last-built building index (+620) becomes the type index,
                // which event 19 reads (SPEC-TRIG-120). The map load places each object with no old owner, so
                // it never reaches this branch.
                if (obj.isBuilding()) {
                    newOwner.setJustBuilt(ObjectType.Building, obj.rules.index);
                }
            }
            // Docks, factories and spawners transfer dependants synchronously.
            // Every transfer to the same receiver inherits the exemption: a dock can hold a third ally's unit.
            const previous = this.assetHandOver;
            this.assetHandOver = handOver;
            try {
                this.traits.filter(NotifyOwnerChange).forEach((trait: NotifyOwnerChange) => {
                    trait[NotifyOwnerChange.onChange](obj, oldOwner, this);
                });
                obj.onOwnerChange(oldOwner, this);
                const bunker = obj.limboData?.bunker ?? obj;
                if (bunker.tankBunkerTrait?.isOccupied()) {
                    bunker.attackTrait.restartBunkerScan(bunker, this);
                }
            } finally {
                this.assetHandOver = previous;
            }
            this.events.dispatch(new ObjectOwnerChangeEvent(obj, oldOwner));
            // The forced deselect of the old owner, kept for every peer: event 33 reads this history.
            if (oldOwner.previousSelection?.includes(obj.id)) {
                oldOwner.previousSelection = oldOwner.previousSelection.filter((id: number) => id !== obj.id);
            }
            if (oldOwner === this.localPlayer && obj.owner !== this.localPlayer) {
                this.unitSelection.removeFromSelection([obj]);
                this.unitSelection.removeUnitsFromGroup([obj]);
            }
            // FootClass::SetOwningHouse 0x4DBED0 (c:182883-182886): after the base, a member
            // goes to LiberateMember when the new house has the human flag (+0x1EC); a computer
            // or the neutral house keeps it in its team (SPEC-TEAM-57). Retail reads +0x1EC
            // itself, not IsHumanControlled 0x50B730, so `isCampaign` is false here: that drops
            // the campaign's PlayerControl term and leaves `!isAi && !isNeutral`.
            if (obj.team && isHumanControlled(newOwner, false)) {
                obj.team.liberateMember(obj);
            }
        }
    }
    addObjectTrait(obj: any, trait: any) {
        obj.addTrait(trait);
        this.traits.filter(NotifyObjectTraitAdd).forEach((t: NotifyObjectTraitAdd) => {
            t[NotifyObjectTraitAdd.onAdd](obj, trait, this);
        });
    }
    /** One directed call of 0x4F9F90. The mutual notification already runs HouseAngerTrait. */
    makeEnemy(house: Player, other: Player): void {
        // MultiplayPassive on either house blocks both anger and diplomacy (c:211490-211496).
        if (!this.isCampaign && (house.isNeutral || other.isNeutral)) return;
        const { allied, mutual } = this.alliances.makeEnemy(house, other);
        if (mutual) {
            this.onAllianceChange(mutual, house, false);
        } else {
            HouseAngerTrait.makeEnemy(house, other, this, allied, false);
        }
    }
    orderFireSale(house: Player): void {
        if (!this.isCampaign && this.houseProduction) this.houseProduction.state(house).aiMode = 4;
    }

    onAllianceChange(alliance: any, initiator: any, formed: boolean) {
        this.events.dispatch(new AllianceChangeEvent(alliance, formed ? AllianceEventType.Formed : AllianceEventType.Broken, initiator));
        this.traits.filter(NotifyAllianceChange).forEach((trait: NotifyAllianceChange) => {
            trait[NotifyAllianceChange.onChange](alliance, formed, this, initiator);
        });
    }
    update() {
        if (this.status === GameStatus.NotStarted) {
            return;
        }
        if (this.pendingDepartures?.length) settleDepartures(this);
        this.botManager.update(this);
        for (const obj of [...this.updatableObjects]) {
            if (obj.isSpawned) {
                if (obj.guardArea?.housePost && !obj.warpedOutTrait.isActive()) {
                    this.houseProduction?.returnToPost(obj);
                }
                obj.update(this);
            }
        }
        this.playerList.getCombatants().forEach((player: any) => {
            player.cheerCooldownTicks = Math.max(0, player.cheerCooldownTicks - 1);
        });
        this.traits.filter(NotifyTick).forEach((trait: NotifyTick) => {
            trait[NotifyTick.onTick](this);
        });
        this.clearShroudedSelections();
        for (const entry of this.afterTickCallbacks) {
            entry.action.run();
        }
        this.afterTickCallbacks.length = 0;
        this.triggers.update(this);
        this.countdownTimer.update(this);
        for (const radar of this.traits.filter(RadarTrait)) radar.updateOutages(this);
        // Retail updates the teams after the logic tags and before the objects (LogicClass::Update
        // 0x55AFB0, asm:613941-614012); the port's tag loop runs at the end of the tick, so the teams
        // follow it here (SPEC-TEAM-44).
        updateTeams(this);
        if (this.houseProduction) {
            this.houseProduction.tickItems();
        }
        // Retail HouseClass::Update checks the savour timer at its start and
        // runs the defeat check later (c:210205-210265), so the end comes
        // before this tick's defeat check. SPEC-END-22.
        if (this.status !== GameStatus.Ended && this.savourEndTick !== undefined &&
            this.currentTick >= this.savourEndTick) {
            this.end();
        }
        // Retail LogicClass::Update 0x55AFB0 updates every house at the end of
        // the frame, after the object, locomotion and team loops
        // (asm:614110-614129). HouseClass::Update 0x4F8440 runs the defeat
        // check at 0x4F8E86 on every frame, with no timer, and skips frame 0
        // (asm:443026-443100). SPEC-END-1. Where GameMode is 0 (a campaign)
        // the defeat check does not run (asm:443027-443037); a mission ends by
        // its triggers (queue row 1.5).
        const checkDefeat = this.status !== GameStatus.Ended && this.currentTick !== 0 && !this.isCampaign;
        const beforeDefeat = checkDefeat && this.houseProduction ? this.getCombatants() : undefined;
        if (this.houseProduction) {
            updateComputerHouses(this, house => this.traits.get(HouseAngerTrait).updateHouse(house, this), checkDefeat);
        }
        if (checkDefeat) this.checkGameEndConditions(beforeDefeat);
        this.currentTick++;
        this.currentTime += 1000 / GameSpeed.BASE_TICKS_PER_SECOND;
    }
    /**
     * Runs the action at the next drain, after objects and game traits and before triggers.
     * `kind` names the call site and `subject` the object it acts on; both go into the hash while
     * the entry waits (SPEC-NET-HASHCOV-8).
     */
    afterTick(action: AfterTickEntry['action'], kind: string, subject?: { id: number }) {
        this.afterTickCallbacks.push({ kind, subjectId: subject?.id ?? -1, action });
    }
    checkGameEndConditions(beforeDefeat?: Player[]) {
        const combatants = beforeDefeat ?? this.playerList.getCombatants();
        if (!beforeDefeat) this.updateDefeatedPlayers(combatants);
        if (this.resultFlagTick === undefined) {
            const decision = this.acceptDefeat();
            if (decision) {
                this.flagResult(decision.result);
            }
            return;
        }
        // Retail HouseClass::Update calls AcceptDefeat only from the defeat
        // path (asm:443098-443100), so the decision is made again only on a
        // tick that defeated a player. An alliance change alone does not
        // change the result. Flag_To_Lose 0x4FCBD0 clears IsWinner (c:213762)
        // and sets the savour timer again (c:213761-213812). Flag_To_Win does
        // nothing for a house that is already a winner or a loser (c:213651),
        // so a result goes from win to lose and never back. SPEC-END-23.
        // getCombatants() holds no defeated player, so a defeated player in
        // the list is one that updateDefeatedPlayers defeated on this tick.
        if (this.status !== GameStatus.Ended && this.localResult === 'win' &&
            combatants.some((p: any) => p.defeated)) {
            const decision = this.acceptDefeat();
            if (decision?.result === 'lose') {
                this.flagResult('lose');
            }
        }
    }
    // Retail HouseClass::AcceptDefeat 0x4FC0B0 (c:213190-213392). It counts
    // the living houses (not Defeated house+501, not MultiplayPassive) and the
    // living human houses among them (house+492, c:213245-213271). The match
    // is decided when no living pair is hostile (c:213272-213326), when one
    // house lives, or when no human lives (c:213327). The return value is
    // undefined while the match is not decided. Else it holds the result of
    // the local player, which is undefined for an observer from the lobby.
    // SPEC-END-9, SPEC-END-18, SPEC-END-23.
    private acceptDefeat(): { result: 'win' | 'lose' | undefined } | undefined {
        const living = this.playerList.getCombatants();
        const hostile = this.alliances.getHostilePlayers().length > 0;
        const lobbySize = this.gameOpts.humanPlayers.length + this.gameOpts.aiPlayers.filter((p: any) => !!p).length;
        // Port guard: a lobby of one player (a sandbox) is never decided by
        // the absence of an enemy.
        let decided = (!hostile || living.length <= 1) && lobbySize > 1;
        if (!decided) {
            // Port fork: retail 1.001 has no skirmish without a human, so the
            // rule "no living human" applies only when the lobby held a human
            // combatant. A match of bots under an observer goes on until no
            // hostile pair is left (SPEC-END-18).
            const lobbyHadHuman = this.gameOpts.humanPlayers.some((p: any) => p.countryId !== OBS_COUNTRY_ID);
            decided = lobbyHadHuman && !living.some((p: any) => !p.isAi);
        }
        if (!decided) {
            return undefined;
        }
        const me = this.localPlayer;
        // An observer from the lobby has no country and no result.
        if (!me || !me.country) {
            return { result: undefined };
        }
        // The local player gets Flag_To_Win when it is not defeated
        // (c:213328-213339), else Flag_To_Lose (c:213385-213387).
        if (!me.defeated) {
            return { result: 'win' };
        }
        // Only in LAN and Internet games (GameMode 3 or 4) can a defeated
        // local player win (c:213341-213384). A skirmish never takes this
        // branch. Retail also needs v27 == 1 (c:213358). v27 is 1 when no
        // living pair is hostile (LABEL_72, c:213281). Else v27 is the count
        // of living houses (c:213326), so v27 == 1 means that one house lives.
        // ceiling: the two session predicates (virtual calls +4 and +8 on the
        // object at 0xA8B23C) were not read. Retail's last test (c:213365-213378)
        // counts each human house that is not defeated, with no ally test and
        // no MultiplayPassive test. The port reads all of this as "a human
        // ally of the local player lives". Upgrade path: identify the
        // predicates and replace the ally test with retail's count.
        if (this.isNetworkGame && (!hostile || living.length === 1) &&
            this.alliances.getAllies(me).some((p: any) => !p.isAi && p.isCombatant())) {
            return { result: 'win' };
        }
        return { result: 'lose' };
    }
    // Retail Flag_To_Win 0x4FC9E0 / Flag_To_Lose (c:213650-213720,
    // c:210267-210320) flags the result and sets a timer to
    // RoundToInt(SavourDelay x 900) frames. The match goes on until the timer
    // runs out (SPEC-END-22). The defeat check keeps running for the other
    // players. A defeat during the savour can flag a winner again as the
    // loser (checkGameEndConditions).
    // With armSavour false (actions 67 and 68, Flag_To_Win/Lose with a2 = 1) retail skips the
    // timer block (c:213654-213708, c:213770-213824): the timer stays as it is, and a house
    // that never armed it holds an expired one (c:207890-207891). So a running savour keeps its
    // end tick and a missing one becomes this tick, with no network rounding. SPEC-HSCN-68.
    private flagResult(localResult: 'win' | 'lose' | undefined, armSavour = true) {
        this.localResult = localResult;
        this.resultFlagTick = this.currentTick;
        if (!armSavour) {
            this.savourEndTick ??= this.currentTick;
            this._onResultFlagged.dispatch(this, undefined);
            return;
        }
        let endTick = this.currentTick + Math.round(this.rules.audioVisual.savourDelay * 900);
        if (this.isNetworkGame) {
            endTick = Math.ceil(endTick / 10) * 10;
        }
        this.savourEndTick = endTick;
        this._onResultFlagged.dispatch(this, undefined);
    }
    // Retail Flag_To_Win 0x4FC9E0 for the local house, as trigger actions 1 and 2 call it
    // (0x6DD8B0, WinnerLoserExecutor). It acts only while IsWinner, IsGameOver and IsLoser
    // (house+503/+502/+504) are clear (c:213651), so a flagged result of either kind stays.
    // A lobby observer is flagged with no result, as in acceptDefeat. SPEC-HSCN-33, SPEC-HSCN-66.
    // ceiling: in a campaign retail ends a win only once house+0x27C > 0 (c:210218,
    // SPEC-HSCN-35 unknown); the port ends it when the savour runs out, so a mission where
    // that field is above 0 ends too early. Upgrade path: read the writer of house+0x27C and
    // gate end() on it in update.
    // The triggers keep running during the savour; whether IsGameOver stops them is row 1.4b.
    // armSavour false is the a2 = 1 branch of action 67 (c:213654).
    flagToWin(armSavour = true) {
        if (this.status === GameStatus.Ended || this.resultFlagTick !== undefined) {
            return;
        }
        this.flagResult(this.localPlayer?.country ? 'win' : undefined, armSavour);
    }
    // Retail Flag_To_Lose 0x4FCBD0 for the local house: it clears IsWinner (c:213762) and acts
    // while IsGameOver and IsLoser are clear, restarting the savour timer (c:213769-213812).
    // So a lose flag replaces a win flag and leaves a lose flag (or an observer's flag) as it
    // is. SPEC-HSCN-34, SPEC-HSCN-66.
    // ceiling: a lobby observer's flag has no result, so a Winner flag and then a Loser flag do
    // not restart its savour, where retail clears IsWinner and restarts the timer (c:213762,
    // c:213769). The flag is client-local and not hashed (SPEC-HSCN-67). Upgrade path: keep the
    // flag kind apart from localResult and let a lose flag replace an observer's win flag.
    // armSavour false is the a2 = 1 branch of action 68 (c:213770).
    flagToLose(armSavour = true) {
        if (this.status === GameStatus.Ended) {
            return;
        }
        if (this.resultFlagTick !== undefined && this.localResult !== 'win') {
            return;
        }
        this.flagResult(this.localPlayer?.country ? 'lose' : undefined, armSavour);
    }
    end() {
        if (this.status !== GameStatus.Ended) {
            this.status = GameStatus.Ended;
            this.finalizeScores();
            this._onEnd.dispatch(this, undefined);
        }
    }
    private scoresFinalized = false;
    /**
     * Retail MPScore 0x5C98A0 (c:381200-381249): for each house on the score screen, in
     * house-array order, S = PointTotal when it is above 0, else 0. A house that is not
     * defeated gets S + S/2 + Random::Range(S/2, S) on the scenario random (integer halves).
     * Random_Range 0x65C7E0 (c:502919) returns its bound without a draw when both bounds
     * are equal, so S = 0 spends no draw. Called by end() and by the quit path of the
     * game screen; only the first call computes.
     */
    finalizeScores() {
        if (this.scoresFinalized) {
            return;
        }
        this.scoresFinalized = true;
        for (const player of this.getNonNeutralPlayers().filter((p: any) => !p.isObserver || p.defeated)) {
            let score = Math.max(player.score, 0);
            if (!player.defeated) {
                const half = Math.floor(score / 2);
                score = score + half + (half !== score ? this.generateRandomInt(half, score) : half);
            }
            player.finalScore = score;
        }
    }
    updateDefeatedPlayers(players: any[]) {
        const isStalemate = this.stalemateDetectTrait?.isStale() && this.stalemateDetectTrait.getCountdownTicks() === 0;
        const shortGame = this.gameOpts.shortGame;
        players.forEach((player: any) => {
            let isDefeated: boolean;
            if (isStalemate) {
                isDefeated = true;
            }
            else {
                let hasAssets: boolean;
                // hasOwnedObject walks the owned sets in place: this runs every tick.
                if (shortGame) {
                    hasAssets = player.hasOwnedObject((obj: any) => countsAsShortGameBuilding(obj, this.rules), true, ObjectType.Building) ||
                        player.hasOwnedObject((obj: any) => isShortGameBaseUnit(obj, this.rules), true);
                }
                else {
                    hasAssets = player.hasOwnedObject((obj: any) => countsAsShortGameOffAsset(obj, this.rules), true);
                }
                isDefeated = !hasAssets;
            }
            if (isDefeated) {
                player.defeated = true;
                const hasHumanConflict = this.alliances.getHostilePlayers().some((pair: any) => !pair.first.isAi || !pair.second.isAi);
                if (hasHumanConflict) {
                    player.isObserver = true;
                }
                this.removeAllPlayerAssets(player);
                this.events.dispatch(new PlayerDefeatedEvent(player));
                if (hasHumanConflict) {
                    this.mapShroudTrait.getPlayerShroud(player)?.revealAll();
                    const wasRadarDisabled = player.radarTrait.isDisabled();
                    player.radarTrait.setDisabled(false);
                    if (wasRadarDisabled) {
                        this.events.dispatch(new RadarOnOffEvent(player, true));
                    }
                }
            }
        });
    }
    /** Action 6, HouseClass 0x501400. */
    allToHunt(house: Player): void {
        const objects = technosMapFirst(this.getAllPlayers()).sort((a, b) => b.id - a.id);
        let warhead: Warhead | null | undefined;
        for (const obj of objects) {
            if (obj.isDestroyed || !obj.isSpawned || obj.limboData || obj.owner !== house) continue;
            if (house.isAi && obj.rules.insignificant && obj.mindControllableTrait?.isPermanent()) {
                if (warhead === undefined) warhead = defeatWarhead(this, house);
                hitPlacedAsset(this, obj, warhead, obj.rules.strength);
            } else if (!obj.isBuilding()) {
                queueAllToHunt(obj, this);
            } else if (obj.garrisonTrait?.units.length) {
                const occupants = obj.garrisonTrait.units.slice().reverse();
                // UnloadUnits(1, 0) kills trapped occupants and hunts with survivors.
                obj.garrisonTrait.evacuate(this, false);
                for (const unit of occupants) {
                    if (!unit.isDestroyed && unit.isSpawned && !unit.limboData) {
                        queueAllToHunt(unit, this);
                    }
                }
            }
        }
        house.allToHunt = true;
    }
    /** Actions 120..122 walk TechnoClass in creation order, including evacuated occupants. */
    destroyHouseAssets(player: Player, matches: (obj: any) => boolean): void {
        let warhead: Warhead | null | undefined;
        let lastId = -1;
        for (;;) {
            // A passenger can leave limbo before its turn. World omits it.
            const objects = technosMapFirst(this.getAllPlayers())
                .filter(obj => obj.id > lastId)
                .sort((a, b) => a.id - b.id);
            if (!objects.length) return;
            for (const obj of objects) {
                lastId = obj.id;
                if (obj.isDestroyed || !obj.isSpawned || obj.limboData || !obj.healthTrait.health) continue;
                const owner = obj.mindControllableTrait?.getOriginalOwner() ?? obj.owner;
                if (owner !== player || !matches(obj)) continue;
                obj.mindControllerTrait?.releaseAll(this);
                if (warhead === undefined) warhead = defeatWarhead(this, player);
                hitPlacedAsset(this, obj, warhead);
            }
        }
    }
    /**
     * Retail HouseClass::DestroyAll 0x4FC6D0 (asm:449234-449319), SPEC-END-19
     * to SPEC-END-21. The walk covers every techno in the game, limbo
     * included, and hits each one whose original owner is `player`:
     * - A captive that the house holds has another original owner. The walk
     *   skips it, and the death of its controller releases it (SPEC-END-20).
     * - A unit of the house that another house's controller holds stays
     *   alive. Its capture record gets the civilian house (SPEC-END-21). With
     *   no civilian house the walk destroys it, as retail does.
     * - A wall goes to the civilian house. Retail keeps a placed wall as an
     *   overlay that DestroyAll does not reach (game-end fork 2).
     * - A man inside a Bio Reactor that lives goes to the civilian house
     *   (bio-reactor SPEC-BIOR-38, game-end fork 7).
     * Retail reads the array length on every step, so it also hits an object
     * that a death releases, such as an occupant that left a
     * garrison. The port repeats the walk until one pass hits nothing.
     * Each pass takes the objects on the map first, in creation order as
     * retail's array has them, then the ones in limbo.
     * So a holder dies before its contents, and its ordinary death decides
     * what happens to them. One holder differs: a Bio Reactor of the house
     * kills its absorbed men of every house before the hit (game-end fork 6).
     */
    removeAllPlayerAssets(player: any) {
        const civilian = this.getCivilianPlayer();
        // Built at the first hit: a house with no objects (an observer) reads
        // no rules. null: the rules have no C4 warhead, see defeatWarhead.
        let c4Warhead: Warhead | null | undefined;
        for (let pass = 0; pass < DESTROY_ALL_MAX_PASSES; pass++) {
            const technos = technosMapFirst(this.playerList.getAll())
                .sort((a, b) => Number(!!a.limboData) - Number(!!b.limboData) || a.id - b.id);
            let hits = 0;
            for (const obj of technos) {
                if (obj.isDestroyed) {
                    continue;
                }
                const originalOwner = obj.mindControllableTrait?.getOriginalOwner() ?? obj.owner;
                if (originalOwner !== player) {
                    continue;
                }
                if (obj.isBuilding() && obj.wallTrait) {
                    if (civilian && obj.owner === player) {
                        this.changeObjectOwner(obj, civilian);
                    }
                    continue;
                }
                if (obj.owner !== player && civilian) {
                    obj.mindControllableTrait.repointOriginalOwner(civilian);
                    continue;
                }
                // Retail ObjectClass::ReceiveDamage 0x5F5390 returns on
                // Health 0 (c:418867): an aircraft that this walk already
                // sent down keeps falling.
                if (!obj.healthTrait.health) {
                    continue;
                }
                hits++;
                if (obj.limboData) {
                    destroyDefeatedInLimbo(this, obj, technos, civilian);
                }
                else {
                    if (c4Warhead === undefined) {
                        c4Warhead = defeatWarhead(this, player);
                    }
                    hitPlacedAsset(this, obj, c4Warhead);
                }
            }
            if (!hits) {
                return;
            }
        }
        console.error(`[Game] removeAllPlayerAssets: objects of "${player.name}" still appear after ${DESTROY_ALL_MAX_PASSES} passes, the walk stops`);
    }
    redistributeAllPlayerAssets(player: Player, chosen?: Player, allies = eligibleAllies(this, player)): boolean {
        const topAlly = chosen ?? hostRecipient(this, allies);
        if (topAlly) {
            for (const obj of player.getOwnedObjects(true)) {
                this.changeObjectOwner(obj, topAlly, topAlly);
            }
            const creditsPerAlly = Math.floor(player.credits / allies.length);
            const remainder = player.credits % allies.length;
            for (const ally of allies) {
                ally.credits += creditsPerAlly;
            }
            allies[0].credits += remainder;
            player.credits = 0;
            return true;
        }
        return false;
    }
    generateRandomInt(min: number, max: number): number {
        return this.prng.generateRandomInt(min, max);
    }
    generateRandom(): number {
        return this.prng.generateRandom();
    }
    /**
     * SPEC-NET-HASHCOV-8, in debugGetFields key order: the countdown (`CountdownTimer.getHash`),
     * then the afterTick queue as its length and, per entry, the kind and the subject id. The
     * queue is empty after `update` drains it, unless something queues an entry later in the tick.
     * Skipped, SPEC-NET-HASHCOV-9: status, localResult, resultFlagTick and savourEndTick. They
     * follow the local player: the result is the local player's, and the repeated flag of
     * `checkGameEndConditions` (a winner flagged again as the loser) runs on one peer only, so
     * folding them would report a desync where the simulation agrees. Skipped as well:
     * countdownTimer.text (the HUD label).
     */
    getHashFields(out: number[]): void {
        out.push(this.countdownTimer.getHash(), this.afterTickCallbacks.length);
        for (const entry of this.afterTickCallbacks) {
            pushHashString(out, entry.kind);
            out.push(entry.subjectId);
        }
        // The teams (SPEC-TEAM-50); nothing while there is none, so a game with no team keeps its hash.
        pushTeamsHash(out, this);
        if (this.pendingDepartures.length) {
            out.push(this.pendingDepartures.length);
            for (const entry of this.pendingDepartures) {
                out.push(entry.player, entry.deadline, entry.votes.length);
                for (const vote of entry.votes) out.push(vote.voter, vote.recipient);
            }
        }
        this.aiTriggers?.pushHash(out);
        this.houseProduction?.pushHash(out);
    }
    /** The fields `getHashFields` folds, as JSON values, in the same key order. */
    debugGetFields(): Record<string, unknown> {
        return {
            countdownTimer: this.countdownTimer.debugGetState(),
            afterTick: this.afterTickCallbacks.map((entry) => ({ kind: entry.kind, subject: entry.subjectId })),
            ...(this.teams.length ? { teams: debugTeams(this) } : {}),
            ...(this.pendingDepartures.length ? { pendingDepartures: this.pendingDepartures } : {}),
            ...(this.aiTriggers ? { aiTriggers: this.aiTriggers.debugState() } : {}),
            ...(this.houseProduction ? { houseProduction: this.houseProduction.debugState() } : {}),
        };
    }
    getFieldsHash(): number {
        const out: number[] = [];
        this.getHashFields(out);
        return fnv32a(out);
    }
    /**
     * The objects of the houses that are in limbo and out of the world, in the order of the
     * player list and each house's owned sets, which every peer shares. An object with
     * `limboData.keepRendered` stays in the world (`limboObject`), so `World.getAllObjects`
     * already holds it and it is left out here. A container trait that folds its contents
     * (a transport, a garrison) folds them a second time; the cost is a few terms per occupant.
     */
    getLimboObjects(): any[] {
        const inLimbo: any[] = [];
        for (const player of this.playerList.getAll()) {
            for (const obj of player.getOwnedObjects(true)) {
                if (obj.limboData && !obj.limboData.keepRendered) {
                    inLimbo.push(obj);
                }
            }
        }
        return inLimbo;
    }
    /**
     * SPEC-NET-HASHCOV-8, in the order `foldGameParts` and `debugGetState` read: the last random
     * number, the next object id, the game fields, the triggers, the objects in the world, the
     * objects in limbo, the players, the alliances, the game traits.
     * ceiling: outside the hash stay the bot manager's own state, the update order of
     * `updatableObjects` (a Set every peer fills in one order) and the generator's state beyond
     * its last value. Upgrade path: a getHash on BotManager and on Prng.
     */
    getHash(): number {
        return fnv32a([
            ...new Uint8Array(new Float64Array([this.prng.getLastRandom()]).buffer),
            this.nextObjectId.value,
            this.getFieldsHash(),
            this.triggers.getHash(),
            ...this.world.getAllObjects().map((obj: any) => obj.getHash()),
            ...this.getLimboObjects().map((obj: any) => obj.getHash()),
            ...this.playerList.getAll().map((player: any) => player.getHash()),
            this.alliances.getHash(),
            ...this.traits.getAll().map((trait: any) => trait.getHash?.() ?? 0),
        ]);
    }
    /** The inputs of `getHash`, apart (SPEC-NET-DESYNC-1); `foldGameParts` of it equals `getHash()`. */
    getHashParts(): GameHashParts {
        return {
            lastRandom: this.prng.getLastRandom(),
            nextObjectId: this.nextObjectId.value,
            game: this.getFieldsHash(),
            triggers: this.triggers.getHash(),
            objects: this.world.getAllObjects().map((obj: any) => obj.getHashParts()),
            limbo: this.getLimboObjects().map((obj: any) => obj.getHashParts()),
            players: this.playerList.getAll().map((player: any) => player.getHashParts()),
            alliances: this.alliances.getHash(),
            traits: traitHashParts(this.traits.getAll()),
        };
    }
    debugGetState() {
        return {
            currentTick: this.currentTick,
            lastRandom: this.prng.getLastRandom(),
            nextObjectId: this.nextObjectId.value,
            game: this.debugGetFields(),
            triggers: this.triggers.debugGetState(),
            objects: this.world.getAllObjects().map((obj: any) => obj.debugGetState()),
            limbo: this.getLimboObjects().map((obj: any) => obj.debugGetState()),
            players: this.playerList.getAll().map((player: any) => player.debugGetState()),
            alliances: this.alliances.debugGetState(),
            traits: this.traits.getAll().reduce((acc: any, trait: any) => {
                const state = trait.debugGetState?.();
                if (state !== undefined) {
                    acc[trait.constructor.name] = state;
                }
                return acc;
            }, {}),
        };
    }
    dispose() {
        this.world.getAllObjects().forEach((obj: any) => obj.dispose());
        this.playerList.getAll().forEach((player: any) => player.dispose());
        this.constructionWorkers.forEach((worker: any) => worker.dispose());
        this.botManager.dispose();
        this.triggers.dispose();
        this.map.dispose();
        this.traits.dispose();
    }
}
/**
 * Short Game BaseUnit rule (SPEC-END-2, SPEC-END-17): an object named in
 * [General] BaseUnit, limbo included. AddTracking 0x4FF700 never counts a
 * DontScore type in OwnedUnitTypes.
 */
export function isShortGameBaseUnit(obj: any, rules: any): boolean {
    return !obj.rules.dontScore && rules.general.baseUnit.includes(obj.name);
}
/**
 * The pass limit of Game.removeAllPlayerAssets. A stock death chain is three
 * passes deep: a building unloads its garrison, the next pass kills the
 * occupants, and the last pass hits nothing.
 */
const DESTROY_ALL_MAX_PASSES = 16;
/**
 * Every owned techno of `players`, limbo included: the objects on the map
 * first, then the ones in limbo. The order inside each group is the order of
 * the player list and of each player's owned sets, which every peer shares.
 */
function technosMapFirst(players: any[]): any[] {
    const onMap: any[] = [];
    const inLimbo: any[] = [];
    for (const player of players) {
        for (const obj of player.getOwnedObjects(true)) {
            (obj.limboData ? inLimbo : onMap).push(obj);
        }
    }
    return [...onMap, ...inLimbo];
}
/**
 * The lethal hit of retail DestroyAll on an object on the map (SPEC-END-19):
 * ReceiveDamage(Health, C4Warhead, no attacker, IgnoreDefenses,
 * PreventPassengerEscape), asm:449287-449299.
 * - The damage is the hit points, taken raw. No Verses and no Iron Curtain
 *   test runs: both sit in Warhead.computeDamage, which this hit skips as
 *   IgnoreDefenses does (c:635449-635485).
 * - No attack notification runs (base under attack, anger, the attacked
 *   trigger event). Retail BuildingClass::ReceiveDamage 0x442230 raises
 *   NotifyUnderAttack only for a hit with an attacker (c:57954-57963).
 * - The death is the one an ordinary lethal hit gives: Warhead.killTarget,
 *   then destroyObject with its death traits. IgnoreDefenses suppresses the crew
 *   (c:57472) but the building still unloads its garrison.
 * - PreventPassengerEscape is read by UnitClass::ReceiveDamage 0x737C90
 *   only (c:678985-678992, c:679022): the passengers die inside and no crew
 *   pilot leaves. Here every non-building takes that branch.
 */
function hitPlacedAsset(game: Game, obj: any, c4Warhead: Warhead | null, damage?: number): void {
    if (obj.absorbTrait) obj.absorbTrait.destroyAbsorbedContents(game);
    if (!c4Warhead) {
        game.destroyObject(obj, undefined, true);
        return;
    }
    const health = obj.healthTrait;
    health.inflictDamage(damage ?? health.getHitPoints(), undefined, game);
    // A damage trait can end the object before the death half runs.
    if (!obj.isDestroyed) {
        c4Warhead.killTarget(obj, undefined, game as any, false, !obj.isBuilding(), true);
    }
}
/**
 * The [CombatDamage] C4Warhead of the defeat hit, or null when the rules have
 * none. Rules.getWarhead throws on an unknown section. A mod without the key
 * must still end the defeat and send PlayerDefeatedEvent, so the walk logs
 * and destroys each object silently, as it did before row 5.5ci.
 * ceiling: for such a mod the defeat fires no death weapon. Upgrade path: a default warhead in CombatDamageRules.
 */
function defeatWarhead(game: Game, player: any): Warhead | null {
    try {
        return new Warhead(game.rules.getWarhead(game.rules.combatDamage.c4Warhead));
    }
    catch (e) {
        console.error(`[Game] removeAllPlayerAssets: C4Warhead unavailable, the objects of "${player.name}" are destroyed without the hit`, e);
        return null;
    }
}
/**
 * The defeat kill of an object in limbo whose holder lives: a passenger of
 * another house's transport, a parasite inside its victim, a stored spawn.
 * Retail hits it with the same ReceiveDamage (the DestroyAll walk has no
 * limbo test), but the per-class death of a limboed object is not traced.
 * The port destroys it the way it destroys a passenger with its transport:
 * no crew, no escape of its own passengers, no death weapon from inside.
 * One exception keeps the rule from before this walk: a man inside a Bio
 * Reactor that lives goes to the civilian house (bio-reactor SPEC-BIOR-38,
 * from the C&C wiki's trivia). game-end fork 7 gives the open question.
 * ceiling: a transport and a Tank Bunker drop the dead unit. A garrison,
 * a Hospital and a parasite victim of another house keep the
 * reference, as before this walk. So does a Bio Reactor in a game with no
 * civilian house. Upgrade path: a drop method on each of those traits,
 * called here.
 */
function destroyDefeatedInLimbo(game: Game, obj: any, technos: any[], civilian: any): void {
    for (const holder of technos) {
        if (holder.isDestroyed) {
            continue;
        }
        if (civilian && holder.absorbTrait?.units.includes(obj)) {
            game.changeObjectOwner(obj, civilian);
            return;
        }
        if (holder.transportTrait?.drop(obj)) {
            // The place of the death, as TransportTrait gives it to a passenger that dies with its transport.
            obj.position.tileElevation = holder.position.tileElevation;
            obj.zone = holder.zone;
            obj.onBridge = holder.onBridge;
            obj.position.tile = holder.tile;
            break;
        }
    }
    game.destroySilentlyInLimbo(obj);
}
