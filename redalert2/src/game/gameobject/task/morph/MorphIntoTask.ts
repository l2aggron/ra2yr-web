import { Task } from "@/game/gameobject/task/system/Task";
import { ObjectType } from "@/engine/type/ObjectType";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { ObjectMorphEvent } from "@/game/event/ObjectMorphEvent";
import { BuildingPlaceEvent } from "@/game/event/BuildingPlaceEvent";
import { TurnTask } from "@/game/gameobject/task/TurnTask";
import { PackBuildingTask } from "@/game/gameobject/task/morph/PackBuildingTask";
export class MorphIntoTask extends Task {
    protected game: any;
    protected morphInto: any;
    constructor(game: any) {
        super();
        this.game = game;
    }
    onStart(unit: any): void {
        if (!this.morphInto)
            throw new Error("morphInto not set");
        if (unit.isBuilding() &&
            unit.buildStatus !== BuildStatus.BuildDown &&
            this.morphInto.type !== ObjectType.Building) {
            this.children.push(new PackBuildingTask(this.game));
        }
        if (unit.isVehicle() &&
            this.morphInto.type === ObjectType.Building) {
            this.children.push(new TurnTask(180));
        }
    }
    onTick(unit: any): boolean {
        if (!this.morphInto)
            throw new Error("morphInto not set");
        const selection = this.game.getUnitSelection();
        const isSelected = selection.isSelected(unit);
        const controlGroup = selection.getOrCreateSelectionModel(unit).getControlGroupNumber();
        const morphTarget = this.morphInto;
        let newObject: any;
        if (morphTarget.type === ObjectType.Building) {
            if (unit.isVehicle() &&
                unit.parasiteableTrait?.isInfested() &&
                !unit.parasiteableTrait.beingBoarded) {
                return true;
            }
            const tile = unit.tile;
            const constructionWorker = this.game.getConstructionWorker(unit.owner);
            if (!constructionWorker.canPlaceAt(this.morphInto.name, tile, {
                ignoreAdjacent: true,
                ignoreObjects: [unit],
                ignoreShroud: !!unit.rules.enslaves
            })) {
                return true;
            }
            this.game.unspawnObject(unit);
            unit.dispose();
            [newObject] = constructionWorker.placeAt(this.morphInto.name, tile);
            newObject.healthTrait.health = unit.healthTrait.health;
            // Retail TechnoClass::Deploy 0x7393C0 (asm:1421102-1421115) plays the vehicle's
            // own DeploySound here; BuildingSlam belongs to sidebar placement only.
            this.game.events.dispatch(new BuildingPlaceEvent(newObject, unit));
        }
        else {
            // Everything queued behind this morph belongs to the object that
            // comes out of it — a slave miner relocating queues undeploy, move
            // and deploy, and dropping all but the move would strand it as a
            // vehicle on the ore.
            const followUpTasks = unit.unitOrderTrait.getTasks()
                .filter((task: any) => task !== this);
            this.game.unspawnObject(unit);
            unit.dispose();
            newObject = this.game.createUnitForPlayer(this.morphInto, unit.owner);
            newObject.direction = 180;
            newObject.healthTrait.health = unit.healthTrait.health;
            const foundationCenter = unit.art.foundationCenter;
            this.game.spawnObject(newObject, this.game.map.tiles.getByMapCoords(unit.tile.rx + foundationCenter.x, unit.tile.ry + foundationCenter.y));
            followUpTasks.forEach((task: any) => newObject.unitOrderTrait.addTask(task));
        }
        newObject.purchaseValue = unit.purchaseValue;
        unit.replacedBy = newObject;
        if (isSelected) {
            selection.addToSelection(newObject);
        }
        if (controlGroup !== undefined) {
            selection.addUnitsToGroup(controlGroup, [newObject], false);
        }
        this.game.events.dispatch(new ObjectMorphEvent(unit, newObject));
        return true;
    }
}
