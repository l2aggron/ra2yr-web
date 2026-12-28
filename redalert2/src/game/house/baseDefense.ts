import { isRetailAiHouse } from './isRetailAiHouse';
import { ObjectType } from '@/engine/type/ObjectType';
import type { Game } from '@/game/Game';
import { isVehicleBuilding } from '@/game/houseTracking';
import { Mission } from '@/game/type/Mission';
import { canBeRecruited, coordsOf, distance3, distanceTo, isInLimbo, missionOf } from '@/game/team/Team';
import { cachedMovementRegion } from '@/game/map/movementRegion';
import { isEnslaved } from '@/game/gameobject/unit/isEnslaved';
import { technoThreatValue } from '@/game/gameobject/trait/AttackTrait';
import { replaceMission } from '@/game/gameobject/task/StandingMissionTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
import { AttackTask } from '@/game/gameobject/task/AttackTask';
import { TaskStatus } from '@/game/gameobject/task/system/TaskStatus';
import { RescueTask } from '@/game/gameobject/task/RescueTask';

interface Candidate {
    unit: any;
    weapon: any;
    weight: number;
    value: number;
}

function armed(obj: any): boolean {
    return !!(obj.primaryWeapon || obj.secondaryWeapon);
}

/** Foot 0x4D97A0. MoveTrait.maxSpeed already includes the INI conversion to leptons/frame. */
function weightOf(unit: any, attacker: any, value: number): number {
    // SetTarget takes effect before the queued order's first tick.
    // A walk that is still cancelling can stand before that order.
    const live = unit.unitOrderTrait.getTasks()
        .find((task: any) => task.status === TaskStatus.NotStarted || task.status === TaskStatus.Running);
    const queued = live instanceof RescueTask || live instanceof AttackTask ? live : undefined;
    const target = (queued instanceof AttackTask ? (queued as any).target.obj : queued?.target)
        ?? unit.attackTrait.currentTarget?.obj;
    if (target === attacker) return -value;
    if (!value || (target && armed(target)) || missionOf(unit) === Mission.Harvest) return 0;
    const distance = distance3(coordsOf(unit), coordsOf(attacker));
    const beyond = distance - Math.trunc((unit.primaryWeapon?.range ?? 0) * 256);
    const frames = Math.trunc(beyond / Math.max(1, Math.trunc(unit.moveTrait.maxSpeed)));
    return Math.max(1, Math.trunc((value << 10) / Math.max(1, frames)));
}

/** Techno 0x708080. The two vectors share one six-slot table and one remaining requirement. */
export function respondToAttack(game: Game, victim: any, attacker: any): void {
    if (!isRetailAiHouse(victim.owner, game) || !attacker || attacker.isDestroyed || isInLimbo(attacker) ||
        (attacker.type !== ObjectType.Infantry && attacker.type !== ObjectType.Vehicle) ||
        game.isAlliedWithObject(victim, attacker) ||
        // Retail walls are overlays, outside BuildingClass.
        victim.rules.insignificant || victim.rules.wall || armed(victim) || (victim.isBuilding() && isVehicleBuilding(victim)) ||
        (attacker.baseDefenseUntil !== undefined && game.currentTick < attacker.baseDefenseUntil)) return;

    const house = victim.owner;
    const general = game.rules.general;
    let needed = game.rules.ai.computerBaseDefenseResponse * technoThreatValue(attacker, game);
    for (const team of game.teams) {
        if (team.owner === house && team.type.priority < general.suspendPriority) {
            team.suspend(Math.trunc(general.suspendDelay * 900));
        }
    }

    const slots: Candidate[] = [];
    let minimum = 0;
    for (const kind of [ObjectType.Infantry, ObjectType.Vehicle]) {
        if (needed <= 0 || (kind === ObjectType.Vehicle && isEnslaved(victim))) break;
        const units: any[] = [...house.getOwnedObjectsByType(kind)];
        for (const unit of units.sort((a, b) => a.id - b.id)) {
            if (needed <= 0) break;
            // A tank stored by TankBunkerTrait is in limbo.
            if (unit.isDestroyed || !unit.recruitableB || !unit.attackTrait || !armed(unit) ||
                (kind === ObjectType.Vehicle && unit.rules.harvester) ||
                !canBeRecruited(unit, house, game, true)) continue;
            if (unit.attackTrait.isFireIllegal(unit, game.createTarget(attacker, attacker.tile), game)) continue;
            const weapon = unit.attackTrait.selectWeaponVersus(unit, attacker, game, false, false, true);
            if (!weapon || !cachedMovementRegion(game, unit.rules.movementZone, unit.tile)(victim.tile, !!victim.onBridge)) continue;
            const value = technoThreatValue(unit, game);
            const weight = weightOf(unit, attacker, value);
            if (weight < 0) needed += weight;
            if (weight <= minimum) continue;

            const entry = { unit, weapon, weight, value };
            if (slots.length < 6) slots.push(entry);
            else {
                // The first overflow finds no zero. Later overflows replace ALL tied minima.
                let next = weight;
                for (let i = 0; i < 6; i++) {
                    if (slots[i].weight === minimum) slots[i] = entry;
                    else if (slots[i].weight < next) next = slots[i].weight;
                }
                minimum = next;
            }
        }
    }
    // 0x70875C: units already on the attacker can outweigh the need. Nobody goes, the timer still starts.
    if (needed <= 0) slots.length = 0;
    for (let i = 0; i < slots.length; i++) {
        for (let j = i + 1; j < slots.length; j++) {
            if (slots[j].weight > slots[i].weight) [slots[i], slots[j]] = [slots[j], slots[i]];
        }
    }
    let sent = 0;
    for (const { unit, weapon, value } of slots) {
        const rescue = game.generateRandomInt(0, 99) < 66 && !unit.team?.type.isBaseDefense;
        replaceMission(unit, rescue ? Mission.Rescue : Mission.AreaGuard, game);
        if (rescue) {
            unit.guardArea = undefined;
            unit.unitOrderTrait.addTask(new RescueTask(game, attacker, victim));
        } else {
            const tile = victim.tile;
            unit.guardArea = { tile, onBridge: victim.onBridge ? game.map.tileOccupation.getBridgeOnTile(tile) : undefined, housePost: true };
            const radius = victim.type === ObjectType.Infantry || victim.type === ObjectType.Vehicle
                ? general.guardModeStray : Math.trunc(1.1 * unit.armedTrait.computeGuardScanRange() * 256);
            // ceiling: a far walk drops the target immediately. Retaining it for same-tick hits
            // would require storing the attacker until the first Area Guard mission step.
            const near = distanceTo(unit, victim) <= radius;
            unit.unitOrderTrait.addTask(near
                ? unit.attackTrait.createAttackTask(game, attacker, attacker.tile, weapon, {})
                : new MoveTask(game, tile, !!victim.onBridge, { closeEnoughTiles: radius / 256 }));
        }
        sent += value;
        if (sent > needed) break;
    }
    if (sent > needed) attacker.baseDefenseUntil = game.currentTick + Math.trunc(general.baseDefenseDelay * 900);
}
