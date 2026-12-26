import { Coords } from "@/game/Coords";
import { FacingUtil } from "@/game/gameobject/unit/FacingUtil";
import { TargetUtil } from "@/game/gameobject/unit/TargetUtil";
import * as geometry from "@/util/geometry";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { ObjectLiftOffEvent } from "@/game/event/ObjectLiftOffEvent";
import { ObjectLandEvent } from "@/game/event/ObjectLandEvent";
import { SpeedType } from "@/game/type/SpeedType";
import { StanceType } from "@/game/gameobject/infantry/StanceType";
import { Vector2 } from "@/game/math/Vector2";
import { Vector3 } from "@/game/math/Vector3";
import { GameMath } from "@/game/math/GameMath";
interface GameObject {
    zone: ZoneType;
    tile: Tile;
    rules: GameObjectRules;
    unitOrderTrait: UnitOrderTrait;
    position: Position;
    tileElevation: number;
    moveTrait: MoveTrait;
    onBridge: boolean;
    direction: number;
    isVehicle(): boolean;
    isBuilding(): boolean;
    isInfantry(): boolean;
    isDestroyed: boolean;
    isOverlay(): boolean;
    spinVelocity?: number;
    stance?: StanceType;
    dockTrait?: DockTrait;
    art: Art;
    deployerTrait?: DeployerTrait;
}
interface DeployerTrait {
    isDescending(): boolean;
    cancelPendingDeploy(): void;
}
interface Tile {
    onBridgeLandType?: boolean;
    z: number;
    rx: number;
    ry: number;
}
interface GameObjectRules {
    balloonHover: boolean;
    hoverAttack: boolean;
    jumpjetTurnRate: number;
    jumpjetSpeed: number;
    jumpjetClimb: number;
    jumpjetCrash: number;
    jumpjetHeight: number;
    jumpjetAccel: number;
    jumpjetWobbles: number;
    jumpjetDeviation: number;
    jumpjetNoWobbles: boolean;
    crate?: boolean;
    isSimpleDeployer?: boolean;
    deployToLand?: boolean;
}
interface UnitOrderTrait {
    getCurrentTask(): Task | undefined;
}
interface Task {
    preventLanding: boolean;
}
interface Position {
    worldPosition: Vector3;
    getMapPosition(): Vector2;
    moveByLeptons3(vector: Vector3): void;
}
interface MoveTrait {
    handleElevationChange(elevation: number, game: Game): void;
    velocity: Vector3;
    jumpjetWobblePhase: number;
}
interface DockTrait {
    isDocked(object: GameObject): boolean;
}
interface Art {
    height: number;
}
interface Bridge {
    tileElevation: number;
}
interface Game {
    map: GameMap;
    events: EventDispatcher;
    crateGeneratorTrait: CrateGeneratorTrait;
    rules: { audioVisual: { deployDir: number } };
}
interface GameMap {
    tileOccupation: TileOccupation;
    terrain: Terrain;
    tiles: TileCollection;
    getGroundObjectsOnTile(tile: Tile): GameObject[];
    getTileZone(tile: Tile): ZoneType;
    isWithinBounds(tile: Tile): boolean;
    clampWithinBounds(tile: Tile): Tile;
}
interface TileOccupation {
    getBridgeOnTile(tile: Tile): Bridge | undefined;
    getGroundObjectsOnTile(tile: Tile): GameObject[];
}
interface Terrain {
    getPassableSpeed(tile: Tile, speedType: SpeedType, param3: boolean, onBridge: boolean): number;
    findObstacles(location: {
        tile: Tile;
        onBridge?: Bridge;
    }, object: GameObject): any[];
}
interface TileCollection {
    getByMapCoords(x: number, y: number): Tile | undefined;
}
interface EventDispatcher {
    dispatch(event: any): void;
}
interface CrateGeneratorTrait {
    pickupCrate(unit: GameObject, crate: GameObject, game: Game): void;
}
interface TickResult {
    distance: Vector3;
    done: boolean;
}
/** The nine fields retail JumpjetLocomotionClass::LinkToObject 0x54AD30 copies from the type. */
export interface JumpjetParams {
    turnRate: number;
    speed: number;
    climb: number;
    crash: number;
    height: number;
    accel: number;
    wobbles: number;
    deviation: number;
    noWobbles: boolean;
}
const paramsByRules = new WeakMap<GameObjectRules, JumpjetParams>();
export class JumpjetLocomotor {
    private game: Game;
    private allowOutOfBounds: boolean = true;
    private currentMoveDir: Vector2;
    private currentHorizSpeed: number = 0;
    private cancelDestLeptons?: Vector2;
    private lastClearZ?: number;
    constructor(game: Game) {
        this.game = game;
        this.currentMoveDir = new Vector2();
    }
    /**
     * Retail LinkToObject 0x54AD30 copies TurnRate, Speed, Climb, Crash, Height,
     * Accel, Wobbles, Deviation and NoWobbles from the type once (type
     * +0xD70..0xD90) and never reads the type again. Height is raised to at
     * least 2 x dword_ABC5E8 (LevelHeight), here two cell levels in this
     * engine's world scale. One copy per rules object stands in for the copy
     * per locomotor: a type's rules do not change during a match.
     */
    static params(rules: GameObjectRules): JumpjetParams {
        let params = paramsByRules.get(rules);
        if (!params) {
            params = {
                turnRate: rules.jumpjetTurnRate,
                speed: rules.jumpjetSpeed,
                climb: rules.jumpjetClimb,
                crash: rules.jumpjetCrash,
                height: Math.max(rules.jumpjetHeight, Coords.tileHeightToWorld(2)),
                accel: rules.jumpjetAccel,
                wobbles: rules.jumpjetWobbles,
                deviation: rules.jumpjetDeviation,
                noWobbles: rules.jumpjetNoWobbles,
            };
            paramsByRules.set(rules, params);
        }
        return params;
    }
    /**
     * The wobble of retail UpdateFacing 0x54D0F0 (asm 587410-587443), for the
     * Hovering (2) and Cruising (3) states only: the phase grows by
     * 2pi / (15 / Wobbles) per frame (dbl_7E3CC0, dbl_7ECE60), NoWobbles holds
     * it at 0, and the target height is RoundToInt(sin(phase) x Deviation +
     * CurrentHeight). Returns the offset to add to the target height. Callers
     * in any other state set the phase to 0, as retail does.
     */
    private static wobble(gameObject: GameObject, params: JumpjetParams): number {
        if (params.noWobbles) {
            gameObject.moveTrait.jumpjetWobblePhase = 0;
            return 0;
        }
        // Wobbles = 0: JS gives 15 / 0 = Infinity and a step of 0. Unverified for
        // retail, whose own rulesmd.ini comment says "Wobbles of zero means div
        // by 0 crash"; this is a guess that keeps a modded 0 harmless.
        const phase = gameObject.moveTrait.jumpjetWobblePhase + (2 * Math.PI) / (15 / params.wobbles);
        gameObject.moveTrait.jumpjetWobblePhase = phase;
        // Math::RoundToInt 0x7C5F00 truncates (kflow/wiki/hypothesis-fpu-chop-mode.md).
        // Retail's CurrentHeight is an integer above Deviation, so the truncated
        // sum is CurrentHeight + floor(sin x Deviation).
        // ceiling: a mod with Deviation above the height can make the sum
        // negative, where retail truncates toward zero and floor goes one
        // lepton lower. The phase also advances during the climb above
        // clearHeight (retail's Ascending state holds it at 0) and steps twice
        // on the tick a move ends (tick, then tickStationary). Each is at most
        // one lepton on stock values; SPEC-LOCO-12 records them.
        return Math.floor(GameMath.sin(phase) * params.deviation);
    }
    static tickStationary(gameObject: GameObject, game: Game): void {
        // ceiling: this only runs for zone === Air, so once an undeploy
        // completes and the object is grounded, it stays in ZoneType.Ground
        // - unlike retail's SetDestination(own cell, true), nothing here
        // lifts it back off on its own; a move order (which routes through
        // JumpjetLocomotor.tick instead) is what sets zone back to Air.
        if (gameObject.zone === ZoneType.Air) {
            const bridge = gameObject.tile.onBridgeLandType
                ? game.map.tileOccupation.getBridgeOnTile(gameObject.tile)
                : undefined;
            const canLand = !gameObject.rules.balloonHover &&
                (!gameObject.unitOrderTrait.getCurrentTask()?.preventLanding ||
                    !gameObject.rules.hoverAttack) &&
                (game.map
                    .getGroundObjectsOnTile(gameObject.tile)
                    .find((obj) => obj.isBuilding() && obj.dockTrait?.isDocked(gameObject)) ||
                    (game.map.getTileZone(gameObject.tile) !== ZoneType.Water &&
                        0 <
                            game.map.terrain.getPassableSpeed(gameObject.tile, SpeedType.Foot, true, !!gameObject.tile.onBridgeLandType) &&
                        0 ===
                            game.map.terrain.findObstacles({ tile: gameObject.tile, onBridge: bridge }, gameObject).length));
            // Retail JumpjetLocomotionClass::Cruising/Hovering: IsSimpleDeployer +
            // DeployToLand hovers on arrival instead of landing, and only descends
            // once a deploy is pending (the InAir latch, mirrored by DeployerTrait).
            const hoversUntilDeploy = !!gameObject.rules.isSimpleDeployer && !!gameObject.rules.deployToLand;
            const deployPending = !!gameObject.deployerTrait?.isDescending();
            const shouldLand = canLand && (!hoversUntilDeploy || deployPending);
            const params = JumpjetLocomotor.params(gameObject.rules);
            let targetHeight: number;
            if (shouldLand) {
                const tileHeight = gameObject.tile.z + (bridge?.tileElevation ?? 0);
                targetHeight = Coords.tileHeightToWorld(tileHeight);
                gameObject.moveTrait.jumpjetWobblePhase = 0;
                // Retail Descending 0x54C550 aims an IsSimpleDeployer vehicle at
                // DeployDir every frame; its DeployingAnim is drawn from that side.
                // Facings count counter-clockwise here, DeployDir clockwise.
                // ceiling: a turn the descent does not finish stops at the ground;
                // [SCHP] needs 32 ticks for a half turn and descends for 50.
                if (gameObject.isVehicle() && gameObject.rules.isSimpleDeployer) {
                    const deployFacing = (360 - 45 * game.rules.audioVisual.deployDir) % 360;
                    gameObject.direction = FacingUtil.tick(gameObject.direction, deployFacing, params.turnRate).facing;
                }
            }
            else {
                const maxObjectHeight = gameObject.tile.z +
                    game.map
                        .getGroundObjectsOnTile(gameObject.tile)
                        .filter((obj) => !(obj.isInfantry() &&
                        obj.stance === StanceType.Paradrop))
                        .reduce((max, obj) => Math.max(max, obj.tileElevation + obj.art.height), 0);
                targetHeight = Coords.tileHeightToWorld(maxObjectHeight) + params.height +
                    JumpjetLocomotor.wobble(gameObject, params);
            }
            const land = () => {
                gameObject.zone = ZoneType.Ground;
                gameObject.onBridge = !!bridge;
                game.events.dispatch(new ObjectLandEvent(gameObject));
                const crate = game.map.tileOccupation
                    .getGroundObjectsOnTile(gameObject.tile)
                    .find((obj) => obj.isOverlay() && obj.rules.crate);
                if (crate) {
                    game.crateGeneratorTrait.pickupCrate(gameObject, crate, game);
                }
            };
            const currentHeight = gameObject.position.worldPosition.y;
            if (targetHeight !== currentHeight) {
                const climbRate = params.climb;
                const heightDiff = Math.abs(targetHeight - currentHeight);
                const climbAmount = Math.sign(targetHeight - currentHeight) * Math.min(climbRate, heightDiff);
                const oldElevation = gameObject.tileElevation;
                gameObject.position.moveByLeptons3(new Vector3(0, climbAmount, 0));
                gameObject.moveTrait.handleElevationChange(oldElevation, game);
                // Retail's Descending(4) grounds the same frame it reaches height 0 -
                // a forced deploy descent does not wait an extra tick to touch down.
                if (shouldLand && deployPending && gameObject.position.worldPosition.y === targetHeight) {
                    land();
                }
            }
            else if (shouldLand) {
                land();
            }
        }
    }
    static tickCrash(gameObject: GameObject, param2: any, param3: any): Vector3 {
        // Retail 0x54CA90 without a locomotor hold (owner +0x6AD clear, asm
        // 586679-586697): Z = RoundToInt(Z - Crash) every frame, and Crash does
        // not change. The accelerating fall (Crash += 1.0, flt_7E2AC8) is the
        // held branch only, and MagnetizedTrait.fall owns it.
        // ceiling: a jumpjet killed while held comes here through CrashableTrait
        // and falls at the constant rate; whether retail clears +0x6AD on death
        // is unread.
        // ceiling: retail turns at TurnRate toward the current facing + 0x2D00
        // through FacingClass__Update every frame; how fast that turns a target
        // reset every frame is unmeasured, so a fixed -6 degrees per tick stands
        // in until a measurement gives the rate.
        gameObject.direction = (gameObject.direction - 6 + 360) % 360;
        return new Vector3(0, -JumpjetLocomotor.params(gameObject.rules).crash, 0);
    }
    onNewWaypoint(gameObject: GameObject, param2: any, param3: any): void {
        this.currentMoveDir = FacingUtil.toMapCoords(gameObject.direction);
        this.cancelDestLeptons = undefined;
        // Retail JumpjetLocomotionClass::MoveTo: a move order during the landing cancels the deploy.
        if (gameObject.deployerTrait?.isDescending()) {
            gameObject.deployerTrait.cancelPendingDeploy();
        }
    }
    tick(gameObject: GameObject, param2: any, destination: Vector2, isCancel: boolean): TickResult {
        if (gameObject.zone !== ZoneType.Air) {
            gameObject.onBridge = false;
            gameObject.zone = ZoneType.Air;
            this.game.events.dispatch(new ObjectLiftOffEvent(gameObject));
        }
        if (isCancel) {
            if (!this.cancelDestLeptons) {
                let tile = gameObject.tile;
                if (!this.game.map.isWithinBounds(tile)) {
                    tile = this.game.map.clampWithinBounds(tile);
                }
                this.cancelDestLeptons = this.computeCancelDest(tile, destination);
            }
            destination = this.cancelDestLeptons;
        }
        const params = JumpjetLocomotor.params(gameObject.rules);
        const currentPos = gameObject.position.getMapPosition();
        const deltaToTarget = destination.clone().sub(currentPos);
        const tilesToCheck = this.findTilesToCheckForBlockers(gameObject.tile, currentPos, this.currentMoveDir, deltaToTarget.length());
        const maxObstacleHeight = tilesToCheck
            .map((tile) => tile.z +
            this.game.map
                .getGroundObjectsOnTile(tile)
                .filter((obj) => !(obj.isDestroyed ||
                (obj.isInfantry() &&
                    obj.stance === StanceType.Paradrop)))
                .reduce((max, obj) => Math.max(max, obj.tileElevation + obj.art.height), 0))
            .reduce((max, height) => Math.max(max, height), 0);
        let extraHeight = 0;
        if (this.lastClearZ === undefined || 2 < maxObstacleHeight - this.lastClearZ) {
            extraHeight = 4;
        }
        const minHeight = Coords.tileHeightToWorld(maxObstacleHeight);
        const clearHeight = Coords.tileHeightToWorld(maxObstacleHeight + extraHeight);
        const currentHeight = gameObject.position.worldPosition.y;
        const targetFacing = FacingUtil.fromMapCoords(deltaToTarget);
        const nearTarget = deltaToTarget.length() < params.speed;
        let turnDelta = 0;
        if (minHeight <= currentHeight && !nearTarget) {
            const { facing: newFacing, delta } = FacingUtil.tick(gameObject.direction, targetFacing, params.turnRate);
            turnDelta = delta;
            gameObject.direction = newFacing;
            this.currentMoveDir.copy(FacingUtil.toMapCoords(gameObject.direction));
        }
        if (gameObject.isVehicle()) {
            gameObject.spinVelocity = turnDelta;
        }
        let atCruiseHeight = false;
        let isDone = false;
        let verticalSpeed = 0;
        let horizontalSpeed = 0;
        const climbRate = params.climb;
        if (currentHeight < clearHeight) {
            verticalSpeed = Math.min(climbRate, clearHeight - currentHeight);
            atCruiseHeight = false;
            this.currentHorizSpeed = 0;
            gameObject.moveTrait.jumpjetWobblePhase = 0;
        }
        else {
            this.lastClearZ = maxObstacleHeight;
            const cruiseHeight = minHeight + params.height + JumpjetLocomotor.wobble(gameObject, params);
            atCruiseHeight = true;
            if (cruiseHeight !== currentHeight) {
                const heightDiff = Math.abs(cruiseHeight - currentHeight);
                verticalSpeed = Math.sign(cruiseHeight - currentHeight) * Math.min(climbRate, heightDiff);
                atCruiseHeight = heightDiff <= climbRate;
            }
            const oldHorizSpeed = this.currentHorizSpeed;
            // Retail UpdateFacing 0x54D0F0 (asm 587356-587373): Accel per frame, capped at Speed.
            this.currentHorizSpeed = Math.min(this.currentHorizSpeed + params.accel, params.speed);
            if (targetFacing === gameObject.direction) {
                horizontalSpeed = Math.min(oldHorizSpeed, deltaToTarget.length());
                isDone = oldHorizSpeed >= deltaToTarget.length();
            }
            else {
                const turnCircle = oldHorizSpeed || turnDelta
                    ? TargetUtil.computeTurnCircle(currentPos, this.currentMoveDir, Math.sign(turnDelta) * params.turnRate, oldHorizSpeed)
                    : undefined;
                if (turnCircle && geometry.circleContainsPoint(turnCircle, destination)) {
                    horizontalSpeed = 0;
                    this.currentHorizSpeed = 0;
                }
                else {
                    horizontalSpeed = oldHorizSpeed;
                }
                isDone = false;
            }
        }
        let moveVector: Vector2;
        if (nearTarget) {
            isDone = true;
            moveVector = deltaToTarget;
        }
        else {
            moveVector = this.currentMoveDir.clone().setLength(horizontalSpeed);
        }
        const movement = new Vector3(moveVector.x, verticalSpeed, moveVector.y);
        const velocity = movement.clone();
        gameObject.moveTrait.velocity.copy(velocity);
        return { distance: movement, done: isDone && atCruiseHeight };
    }
    private findTilesToCheckForBlockers(currentTile: Tile, currentPos: Vector2, moveDir: Vector2, distance: number): Tile[] {
        const nextPos = moveDir
            .clone()
            .setLength(Math.min(distance, Coords.LEPTONS_PER_TILE))
            .add(currentPos)
            .multiplyScalar(1 / Coords.LEPTONS_PER_TILE)
            .floor();
        const nextTile = this.game.map.tiles.getByMapCoords(nextPos.x, nextPos.y);
        if (!nextTile || nextTile === currentTile) {
            return [currentTile];
        }
        const dx = Math.sign(nextTile.rx - currentTile.rx);
        const dy = Math.sign(nextTile.ry - currentTile.ry);
        const tiles = [currentTile];
        if (dx) {
            const tile = this.game.map.tiles.getByMapCoords(currentTile.rx + dx, currentTile.ry);
            if (tile)
                tiles.push(tile);
        }
        if (dy) {
            const tile = this.game.map.tiles.getByMapCoords(currentTile.rx, currentTile.ry + dy);
            if (tile)
                tiles.push(tile);
        }
        if (dx && dy) {
            const tile = this.game.map.tiles.getByMapCoords(currentTile.rx + dx, currentTile.ry + dy);
            if (tile)
                tiles.push(tile);
        }
        return tiles;
    }
    private computeCancelDest(tile: Tile, target: Vector2): Vector2 {
        const tilePos = target
            .clone()
            .multiplyScalar(1 / Coords.LEPTONS_PER_TILE)
            .floor()
            .multiplyScalar(Coords.LEPTONS_PER_TILE);
        const offset = target.clone().sub(tilePos);
        return new Vector2(tile.rx, tile.ry)
            .multiplyScalar(Coords.LEPTONS_PER_TILE)
            .add(offset);
    }
}
