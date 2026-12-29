import { BuildingPackEvent } from "@/game/event/BuildingPackEvent";
import { LandType } from "@/game/type/LandType";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { Task } from "@/game/gameobject/task/system/Task";
import { ObjectType } from "@/engine/type/ObjectType";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
import { ObjectMorphEvent } from "@/game/event/ObjectMorphEvent";
import { BuildingPlaceEvent } from "@/game/event/BuildingPlaceEvent";
import { TurnTask } from "@/game/gameobject/task/TurnTask";
import { PackBuildingTask } from "@/game/gameobject/task/morph/PackBuildingTask";

/**
 * True when mind control forbids this morph: retail refuses the Construction
 * Yard morph in both directions while MindControlledBy (+0x2C0) is set.
 * Deploy: TechnoClass::CanDeploy 0x700D50 reads ConstructionYard (+0x16B9) on
 * the DeploysInto building type. Undeploy: BuildingClass 0x449C30 reads it on
 * the yard's own type. A permanently dominated unit has no controller here,
 * as retail leaves +0x2C0 null for it, so it still morphs. Every other morph
 * goes through for the captor (UnitClass::TryToDeploy 0x7393C0).
 * `morphInto` is read only when `source` is not a building.
 */
export function mindControlBlocksMorph(source: any, morphInto?: any): boolean {
    if (!source.mindControllableTrait?.isActive()) {
        return false;
    }
    const yardRules = source.isBuilding() ? source.rules : morphInto;
    return !!yardRules?.constructionYard;
}
export class MorphIntoTask extends Task {
    protected game: any;
    protected morphInto: any;
    protected toOre = false;
    constructor(game: any) {
        super();
        this.game = game;
    }
    onStart(unit: any): void {
        if (!this.morphInto)
            throw new Error("morphInto not set");
        // Neither fold the yard up nor turn the MCV for a morph that onTick refuses.
        if (mindControlBlocksMorph(unit, this.morphInto)) {
            return;
        }
        if (unit.isBuilding() &&
            unit.buildStatus !== BuildStatus.BuildDown &&
            this.morphInto.type !== ObjectType.Building) {
            this.children.push(new PackBuildingTask(this.game));
            const rules = unit.rules;
            const next = unit.unitOrderTrait.getTasks()[1];
            // 0x459C20 reads the ordered cell before the move starts.
            const harvest = rules.resourceGatherer && rules.resourceDestination &&
                (this.toOre || next instanceof MoveTask && next["targetTile"].landType === LandType.Tiberium);
            this.game.events.dispatch(new BuildingPackEvent(unit, (harvest && rules.voiceHarvest) || rules.voiceDeploy));
        }
        if (unit.isVehicle() &&
            this.morphInto.type === ObjectType.Building) {
            this.children.push(new TurnTask(180));
        }
    }
    onTick(unit: any): boolean {
        if (!this.morphInto)
            throw new Error("morphInto not set");
        // Re-read every tick: the unit may be captured while it turns to deploy.
        if (mindControlBlocksMorph(unit, this.morphInto)) {
            return true;
        }
        const selection = this.game.getUnitSelection();
        const isSelected = selection.isSelected(unit);
        const controlGroup = selection.getOrCreateSelectionModel(unit).getControlGroupNumber();
        const morphTarget = this.morphInto;
        let newObject: any;
        // The tag moves with no gate: 0x7393C0 c:679879-679884, 0x449C30 c:63785-63790. The old object is
        // still in its team then, so it gives the tag up before unspawn, which drops the team tag of an AI member.
        const { tag } = unit;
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
                // 0x7393C0 checks the cell with a null house for every type (gamemd.exe.c:679720).
                ignoreShroud: true
            })) {
                this.game.houseProduction?.clearYardFoundation(unit);
                return true;
            }
            unit.tag = undefined;
            this.game.unspawnObject(unit);
            unit.dispose();
            [newObject] = constructionWorker.placeAt(this.morphInto.name, tile);
            // Vehicle deployment (0x7393C0) takes one tick longer than sidebar placement.
            newObject.startBuildup(this.game, 1);
            newObject.healthTrait.health = unit.healthTrait.health;
            if (!this.game.isCampaign && morphTarget.constructionYard) this.game.houseProduction?.yardDeployed(newObject);
            unit.slaveMinerTrait?.handOver(newObject, this.game);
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
            unit.tag = undefined;
            this.game.unspawnObject(unit);
            unit.dispose();
            newObject = this.game.createUnitForPlayer(this.morphInto, unit.owner);
            newObject.direction = 180;
            newObject.healthTrait.health = unit.healthTrait.health;
            const foundationCenter = unit.art.foundationCenter;
            this.game.spawnObject(newObject, this.game.map.tiles.getByMapCoords(unit.tile.rx + foundationCenter.x, unit.tile.ry + foundationCenter.y));
            unit.slaveMinerTrait?.handOver(newObject, this.game);
            followUpTasks.forEach((task: any) => newObject.unitOrderTrait.addTask(task));
        }
        newObject.purchaseValue = unit.purchaseValue;
        unit.replacedBy = newObject;
        if (tag) {
            newObject.tag = tag;
            this.game.triggers.tagMoved(unit, newObject, tag);
        }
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
