import { ObjectType } from '@/engine/type/ObjectType';
import type { Game } from '@/game/Game';
import { isVehicleBuilding } from '@/game/houseTracking';
import { Mission } from '@/game/type/Mission';
import { canBeRecruited, coordsOf, distance3, isHumanControlled, isInLimbo, missionOf } from '@/game/team/Team';
import { cachedMovementRegion } from '@/game/map/movementRegion';
import { isEnslaved } from '@/game/gameobject/unit/isEnslaved';
import { technoThreatValue } from '@/game/gameobject/trait/AttackTrait';
import { replaceMission } from '@/game/gameobject/task/StandingMissionTask';
import { MoveTask } from '@/game/gameobject/task/move/MoveTask';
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
    const target = unit.attackTrait.currentTarget?.obj;
    if (target === attacker) return -value;
    if (!value || (target && armed(target)) || missionOf(unit) === Mission.Harvest) return 0;
    const distance = distance3(coordsOf(unit), coordsOf(attacker));
    const beyond = distance - Math.trunc((unit.primaryWeapon?.range ?? 0) * 256);
    const frames = Math.trunc(beyond / Math.max(1, Math.trunc(unit.moveTrait.maxSpeed)));
    return Math.max(1, Math.trunc((value << 10) / Math.max(1, frames)));
}

/** Techno 0x708080. The two vectors share one six-slot table and one remaining requirement. */
export function respondToAttack(game: Game, victim: any, attacker: any): void {
    if (!game.isCampaign || !attacker || attacker.isDestroyed || isInLimbo(attacker) ||
        (attacker.type !== ObjectType.Infantry && attacker.type !== ObjectType.Vehicle) ||
        game.areFriendly(victim, attacker) || isHumanControlled(victim.owner, true) ||
        victim.rules.insignificant || armed(victim) || (victim.isBuilding() && isVehicleBuilding(victim)) ||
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
                for (let i = 0; i < 6; i++) if (slots[i].weight === minimum) slots[i] = entry;
                minimum = slots[0].weight;
                for (let i = 1; i < 6; i++) if (slots[i].weight < minimum) minimum = slots[i].weight;
            }
        }
    }
    if (needed <= 0) return;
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
            unit.guardArea = { tile, onBridge: game.map.tileOccupation.getBridgeOnTile(tile), housePost: true };
            // Mission_AreaGuard 0x4D6E9D: beyond GuardModeStray of the guarded object the unit drops
            // the attacker and goes to that object. The guard scan finds a target from there.
            const near = distance3(coordsOf(unit), coordsOf(victim)) <= general.guardModeStray;
            unit.unitOrderTrait.addTask(near
                ? unit.attackTrait.createAttackTask(game, attacker, attacker.tile, weapon, {})
                : new MoveTask(game, tile, false, { closeEnoughTiles: general.guardModeStray / 256 }));
        }
        sent += value;
        if (sent > needed) {
            attacker.baseDefenseUntil = game.currentTick + Math.trunc(general.baseDefenseDelay * 900);
            break;
        }
    }
}
