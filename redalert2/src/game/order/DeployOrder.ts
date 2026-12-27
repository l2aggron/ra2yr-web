import { BunkerWallsEvent } from '@/game/event/BunkerWallsEvent';
import { Order } from "./Order";
import { OrderType } from "./OrderType";
import { PointerType } from "@/engine/type/PointerType";
import { DeployIntoTask } from "@/game/gameobject/task/morph/DeployIntoTask";
import { mindControlBlocksMorph } from "@/game/gameobject/task/morph/MorphIntoTask";
import { ObjectType } from "@/engine/type/ObjectType";
import { StanceType } from "@/game/gameobject/infantry/StanceType";
import { CallbackTask } from "@/game/gameobject/task/system/CallbackTask";
import { UnitDeployUndeployEvent } from "@/game/event/UnitDeployUndeployEvent";
import { PrimaryFactoryChangeEvent } from "@/game/event/PrimaryFactoryChangeEvent";
import { EvacuateTransportTask } from "@/game/gameobject/task/EvacuateTransportTask";
import { UnloadFireTask } from "@/game/gameobject/task/UnloadFireTask";
import { SpeedType } from "@/game/type/SpeedType";
import { Task } from "@/game/gameobject/task/system/Task";
import { OrderFeedbackType } from "./OrderFeedbackType";
import { controlsHouse } from "@/game/playerControl";
export class DeployOrder extends Order {
    private game: any;
    private targeted: boolean;
    constructor(game: any, targeted: boolean) {
        super(targeted ? OrderType.Deploy : OrderType.DeploySelected);
        this.game = game;
        this.targeted = targeted;
        this.minimapAllowed = false;
        this.targetOptional = !targeted;
        this.singleSelectionRequired = targeted;
        // Retail ClickedMission 0x6FFBE0 speaks VoiceDeploy (0x708E00) on a deploy order.
        this.feedbackType = OrderFeedbackType.Deploy;
    }
    getPointerType = (): PointerType => {
        return this.isAllowed() ? PointerType.Deploy : PointerType.NoDeploy;
    };
    isValid(): boolean {
        if (this.targeted &&
            (!this.target.obj || this.target.obj !== this.sourceObject)) {
            return false;
        }
        const sourceObject = this.sourceObject;
        return !!((sourceObject.isInfantry() &&
            sourceObject.deployerTrait &&
            ![StanceType.Cheer].includes(sourceObject.stance)) ||
            (sourceObject.isVehicle() && sourceObject.deployerTrait) ||
            (sourceObject.isVehicle() && sourceObject.rules.deploysInto) ||
            (sourceObject.isVehicle() && sourceObject.transportTrait) ||
            (sourceObject.isBuilding() &&
                sourceObject.rules.factory &&
                !sourceObject.owner.production?.isPrimaryFactory(sourceObject)) ||
            (sourceObject.isBuilding() && sourceObject.garrisonTrait?.units.length) ||
            (sourceObject.isBuilding() && sourceObject.tankBunkerTrait?.isOccupied()) ||
            (sourceObject.isBuilding() && sourceObject.absorbTrait?.isOccupied()));
    }
    isAllowed(): boolean {
        const sourceObject = this.sourceObject;
        if (sourceObject.isVehicle() && sourceObject.transportTrait) {
            return !!(sourceObject.transportTrait.units.length &&
                0 <
                    this.game.map.terrain.getPassableSpeed(sourceObject.tile, SpeedType.Foot, false, sourceObject.onBridge));
        }
        if ((sourceObject.isInfantry() || sourceObject.isVehicle()) && sourceObject.deployerTrait) {
            return sourceObject.deployerTrait.canToggle();
        }
        if (sourceObject.isVehicle() && sourceObject.rules.deploysInto) {
            if (sourceObject.parasiteableTrait?.isInfested() &&
                !sourceObject.parasiteableTrait.beingBoarded) {
                return false;
            }
            // Retail TechnoClass::CanDeploy 0x700D50: no Construction Yard deploy
            // while mind controlled. The rules lookup waits for a live capture.
            if (sourceObject.mindControllableTrait?.isActive() &&
                mindControlBlocksMorph(sourceObject, this.game.rules.getObject(sourceObject.rules.deploysInto, ObjectType.Building))) {
                return false;
            }
            const constructionWorker = this.game.getConstructionWorker(sourceObject.owner);
            if (sourceObject.moveTrait.currentWaypoint?.onBridge) {
                return false;
            }
            const tile = sourceObject.moveTrait.currentWaypoint?.tile ?? sourceObject.tile;
            return constructionWorker.canPlaceAt(sourceObject.rules.deploysInto, tile, {
                ignoreObjects: [sourceObject],
                ignoreAdjacent: true,
                ignoreShroud: true,
            });
        }
        if (sourceObject.isBuilding() && sourceObject.rules.factory) {
            return true;
        }
        if (sourceObject.isBuilding() && sourceObject.garrisonTrait?.units.length) {
            return true;
        }
        if (sourceObject.isBuilding() && sourceObject.tankBunkerTrait?.isOccupied()) {
            return true;
        }
        // Retail BuildingClass::GetActionOnObject @0x447210 offers the deploy
        // order whenever an absorber holds passengers - the men are handed back,
        // never consumed.
        if (sourceObject.isBuilding() && sourceObject.absorbTrait?.isOccupied()) {
            return true;
        }
        throw new Error("Shouldn't reach this point. Missed a case.");
    }
    process(): Task[] | undefined {
        const sourceObject = this.sourceObject;
        if (sourceObject.isVehicle() && sourceObject.transportTrait) {
            return [new EvacuateTransportTask(this.game, true)];
        }
        if (sourceObject.isBuilding() && sourceObject.rules.factory) {
            return undefined;
        }
        if (sourceObject.isVehicle() && sourceObject.rules.deploysInto) {
            return [new DeployIntoTask(this.game)];
        }
        // Retail UnitClass::Mission_Unload 0x73D630 (asm:1427153-1427159): a vehicle
        // with DeployFire and without IsSimpleDeployer does not deploy; it fires
        // its Primary at its own cell every 14-16 ticks until another order
        // comes. No Deployed flag, so no deploy event either.
        if (sourceObject.isVehicle() && sourceObject.rules.deployFire && !sourceObject.rules.isSimpleDeployer) {
            return [new UnloadFireTask(this.game)];
        }
        if ((sourceObject.isInfantry() || sourceObject.isVehicle()) && sourceObject.deployerTrait) {
            return [
                CallbackTask.from(new ToggleDeployment(this.game, sourceObject)),
            ];
        }
        if (sourceObject.isBuilding() && sourceObject.garrisonTrait?.units.length) {
            return [
                CallbackTask.from(new EvacuateGarrison(this.game, sourceObject)),
            ];
        }
        if (sourceObject.isBuilding() && sourceObject.tankBunkerTrait?.isOccupied()) {
            return [
                CallbackTask.from(new ReleaseBunker(this.game, sourceObject)),
            ];
        }
        if (sourceObject.isBuilding() && sourceObject.absorbTrait?.isOccupied()) {
            return [
                CallbackTask.from(new ReleaseAbsorbed(this.game, sourceObject)),
            ];
        }
        return undefined;
    }
    onAdd(tasks: Task[], isQueued: boolean): boolean {
        const sourceObject = this.sourceObject;
        if (sourceObject.isBuilding() && sourceObject.rules.factory) {
            sourceObject.owner.production.setPrimaryFactory(sourceObject, this.game.map);
            this.game.events.dispatch(new PrimaryFactoryChangeEvent(sourceObject));
            return false;
        }
        if (sourceObject.isVehicle() &&
            sourceObject.transportTrait &&
            !isQueued &&
            this.isValid() &&
            this.isAllowed()) {
            const existingEvacTask = tasks.find((task: any) => task.constructor === EvacuateTransportTask &&
                !task.isCancelling()) as any;
            if (existingEvacTask) {
                existingEvacTask.forceEvac();
                return false;
            }
        }
        return true;
    }
}

/**
 * Feedback for the keyboard deploy command: the unit speaks VoiceDeploy only when a
 * DeployOrder for it is valid and allowed, as the mouse path gates it
 * (DefaultActionHandler.execute); otherwise the key stays silent.
 */
export function deployKeyFeedback(game: any, unit: any, player?: any): OrderFeedbackType {
    // The mouse path only orders units of the player's houses (DefaultActionHandler, controlsHouse).
    if (!unit || (player && !controlsHouse(player, unit.owner, !!game.isCampaign))) {
        return OrderFeedbackType.None;
    }
    const order = new DeployOrder(game, false);
    order.sourceObject = unit;
    return order.isValid() && order.isAllowed() ? OrderFeedbackType.Deploy : OrderFeedbackType.None;
}

export class ToggleDeployment {
    constructor(private readonly game: any, private readonly sourceObject: any) {}
    run(): void {
        const { game, sourceObject } = this;
        const deployerTrait = sourceObject.deployerTrait;
        const wasDeployed = deployerTrait.isDeployed();
        deployerTrait.toggleDeployed();
        // A simple deployer may only just have latched a pending
        // landing or a timed transition; it dispatches its own
        // UnitDeployUndeployEvent once the transition actually
        // starts (see DeployerTrait's NotifyTick.onTick). A toggle the
        // UndeployDelay lock refused (a weapon fired during the queued
        // order's wait) changed nothing and must not sound.
        if (!deployerTrait.isTransitioning() && !deployerTrait.isDescending() &&
            deployerTrait.isDeployed() !== wasDeployed) {
            game.events.dispatch(new UnitDeployUndeployEvent(sourceObject, deployerTrait.isDeployed() ? "deploy" : "undeploy"));
        }
    }
}

export class EvacuateGarrison {
    constructor(private readonly game: any, private readonly sourceObject: any) {}
    run(): void {
        const { game, sourceObject } = this;
        sourceObject.garrisonTrait.evacuate(game);
    }
}

export class ReleaseBunker {
    constructor(private readonly game: any, private readonly sourceObject: any) {}
    run(): void {
        const { game, sourceObject } = this;
        if (sourceObject.tankBunkerTrait.isOccupied()) {
            sourceObject.tankBunkerTrait.release(game);
            game.events.dispatch(new BunkerWallsEvent(sourceObject, false));
        }
    }
}

export class ReleaseAbsorbed {
    constructor(private readonly game: any, private readonly sourceObject: any) {}
    run(): void {
        const { game, sourceObject } = this;
        sourceObject.absorbTrait.release(game);
    }
}
