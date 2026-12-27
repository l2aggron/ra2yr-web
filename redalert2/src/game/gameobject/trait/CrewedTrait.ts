import { NotifySell } from "@/game/gameobject/trait/interface/NotifySell";
import { isCrushKill } from "@/game/gameobject/unit/crush";
import { NotifyDestroy } from "@/game/gameobject/trait/interface/NotifyDestroy";
import { SideType } from "@/game/SideType";
import { ObjectType } from "@/engine/type/ObjectType";
import { ScatterTask } from "@/game/gameobject/task/ScatterTask";
import { Infantry } from "@/game/gameobject/Infantry";
import { VeteranLevel } from "@/game/gameobject/unit/VeteranLevel";
import { FactoryType } from "@/game/rules/TechnoRules";
import { crewShouldHunt, queueAllToHunt } from "@/game/gameobject/task/StandingMissionTask";

export class CrewedTrait {
    [NotifySell.onSell](target: any, context: any): void {
        this.spawnSurvivors(target, context, true);
    }
    [NotifyDestroy.onDestroy](target: any, context: any, damageInfo: any, immediate: boolean, ignoreDefenses = false): void {
        // Retail spawns the crew in UnitClass::ReceiveDamage (Crewed +0xCCD,
        // UnitClass_ReceiveDamage_0x737C90.c:263), which a crush never calls.
        if (!immediate && !(ignoreDefenses && target.isBuilding()) &&
            !isCrushKill(damageInfo) &&
            !(damageInfo?.obj === target && damageInfo.weapon?.rules.suicide) &&
            !target.crashableTrait) {
            this.spawnSurvivors(target, context);
        }
    }
    private spawnSurvivors(target: any, game: any, sold = false): void {
        const { owner, rules } = target;
        const { crew, engineer, technician } = game.rules.general;
        const side = owner.country.side;
        const vehicle = target.isVehicle();
        const changed = target.hasChangedOwner;
        const rollType = () => {
            if (!vehicle && !changed && rules.factory === FactoryType.BuildingType && game.generateRandomInt(0, 99) < 25) {
                return engineer;
            }
            if (rules.primary && game.generateRandomInt(0, 99) < 15) return technician;
            switch (side) {
                case SideType.GDI: return crew.alliedCrew;
                case SideType.Nod: return crew.sovietCrew;
                case SideType.Yuri: return crew.thirdCrew;
                default: return technician;
            }
        };

        if (vehicle && !sold) {
            if (rules.passengers > 0 || game.generateRandomInt(0, 99) >= crew.crewEscape * 100) return;
            this.place(target, game, rollType(), target.tile, false);
            return;
        }
        // EjectCrew tests the defeat (0x442D90); the vehicle path does not (c:679020).
        if (owner.defeated) return;
        const divisor = side === SideType.GDI ? crew.alliedSurvivorDivisor :
            side === SideType.Nod ? crew.sovietSurvivorDivisor :
            side === SideType.Yuri ? crew.thirdSurvivorDivisor : 0;
        if (!divisor) return;
        const refund = game.sellTrait.computeRefundValue(target);
        let count = vehicle ? Number(refund > 0) :
            Math.max(1, Math.min(5, Math.floor(refund / (changed ? divisor * 2 : divisor))));
        const cells = game.map.tiles.getInRectangle(target.tile, target.getFoundation())
            .filter((tile: any) => game.map.isWithinBounds(tile));
        if (!cells.length) return;
        if (sold) {
            const types: string[] = [];
            // Retail tests the type's own Engineer= flag (+0xEC3, c:63965), not the [General] name:
            // sov06lmd names LUNR, which has no such flag, as the engineer and as every crew type.
            // ceiling: never ends when the side's own crew type has Engineer=yes, as in retail.
            // Upgrade path: accept the second engineer when no other type can come.
            let hasEngineer = false;
            while (types.length < count) {
                const type = rollType();
                const isEngineer = game.rules.getObject(type, ObjectType.Infantry).engineer;
                if (isEngineer && hasEngineer) continue;
                hasEngineer ||= isEngineer;
                types.push(type);
            }
            const available = [...cells];
            for (const type of types) {
                const tile = available.length ? available.splice(game.generateRandomInt(0, available.length - 1), 1)[0]
                    : cells[game.generateRandomInt(0, cells.length - 1)];
                this.place(target, game, type, tile, true);
            }
            return;
        }

        const charge = target.c4ChargeTrait;
        const n = (charge?.getPlanter() ? 1 : 2) + (changed ? 6 : 0);
        for (const tile of cells) {
            if (!count) break;
            if (game.generateRandomInt(0, n) === 1 && this.place(target, game, rollType(), tile, false)) count--;
        }
    }

    private place(target: any, game: any, type: string, tile: any, sold: boolean): boolean {
        const rules = game.rules.getObject(type, ObjectType.Infantry);
        const building = target.isBuilding();
        const unit = game.createUnitForPlayer(rules, target.owner);
        const terrain = game.map.terrain;
        const bridge = !building && target.onBridge ? game.map.tileOccupation.getBridgeOnTile(tile) : undefined;
        const onBridge = !!bridge;
        unit.onBridge = onBridge;
        unit.position.tileElevation = bridge?.tileElevation ?? 0;
        unit.position.subCell = Infantry.SUB_CELLS[0];
        if (!terrain.getPassableSpeed(tile, rules.speedType, onBridge, onBridge, undefined, true) ||
            (!sold && !Infantry.SUB_CELLS.some(cell => {
                unit.position.subCell = cell;
                return !terrain.findObstacles({ tile, onBridge }, unit).some(({ obj }: any) => obj !== target);
            }))) {
            target.owner.removeOwnedObject(unit);
            return false;
        }
        if (unit.veteranTrait && target.owner.canProduceVeteran(rules)) {
            unit.veteranTrait.setVeteranLevel(VeteranLevel.Veteran);
        }
        if (!sold) {
            const max = building ? rules.strength : Math.floor(rules.strength / 2);
            unit.healthTrait.setInitialHitPoints(game.generateRandomInt(5, max));
        }
        game.spawnObject(unit, tile);
        const planter = !sold && target.c4ChargeTrait?.getPlanter();
        if (planter?.isSpawned && !planter.limboData && !game.isAlliedWithObject(unit, planter)) {
            const weapon = unit.attackTrait?.selectWeaponVersus(unit, planter, game);
            if (weapon) {
                unit.unitOrderTrait.addTask(unit.attackTrait.createAttackTask(game, planter, planter.tile, weapon, {}));
                return true;
            }
        }
        if (!sold && crewShouldHunt(target.owner, game)) queueAllToHunt(unit, game);
        else if (building) {
            unit.unitOrderTrait.addTask(new ScatterTask(game, undefined, {
                ignoredBlockers: target.isDestroyed ? undefined : [target]
            }));
        }
        return true;
    }
}
