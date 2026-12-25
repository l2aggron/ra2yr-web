import { ObjectType } from "@/engine/type/ObjectType";
import type { Game } from "@/game/Game";
import type { Player } from "@/game/Player";
import { getZoneType } from "@/game/gameobject/unit/ZoneType";
import { resolveTeamOwner, Team } from "./Team";
import { ScriptType, type TeamType } from "./TeamTypes";

export function findTeamType(game: Game, id: string): TeamType | undefined {
    return game.teamData?.findTeamType(id);
}

/** 0x65E010, c:504667-504675. Convert the retail direction byte as for map objects. */
export function reinforcementFacing(edge: number): number {
    const byte = edge >= 0 && edge <= 3 ? edge * 0x40 : 0;
    return ((-byte / 256) * 360 + 360) % 360;
}

/** Action 7, 0x65D8E0. The TeamType owns the script and keeps the guard line for later calls. */
export function reinforce(game: Game, type: TeamType): boolean {
    const entries = type.taskForce?.entries;
    if (!entries?.length) return false;
    const force = entries.map(({ count, type, typeName }) => ({ count, rules: game.rules.getObject(typeName, type) }));
    // ceiling: rows 1.7b and 1.7c own transport loading, storage and paradrops.
    if (type.droppod || (type.full && force.some(({ rules }) => rules.passengers > 0))) {
        console.warn(`[Reinforcement] Unsupported transport or paradrop for ${type.id}`);
        return false;
    }
    type.script ??= new ScriptType(type.id);
    if (!type.script.lines.length) type.script.lines.push({ action: 5, argument: 0 });
    const owner = resolveTeamOwner(game, type) as Player | undefined;
    if (!owner) return false;
    // ceiling: reject a missing tile before creation until the unset retail waypoint is known.
    const tile = game.map.getTileAtWaypoint(type.waypoint);
    if (!tile) {
        console.warn(`[Reinforcement] No tile at waypoint ${type.waypoint} for ${type.id}`);
        return false;
    }

    // 0x65DD30 bypasses Max and joins every member in limbo before placement.
    const team = new Team(game, type, owner);
    team.isForcedActive = true;
    team.isUnderStrength = false;
    const units = [];
    for (const { count, rules } of force) {
        for (let i = 0; i < count; i++) {
            const unit = game.createUnitForPlayer(rules, owner);
            // ceiling: verify country bonuses in the constructor for level 1.
            // ceiling: the rank brings no VeteranAbilities or EliteAbilities (VeteranTrait.handlePromotion does
            // not run), as for the objects of the map (Game.ts). Upgrade path: one call that sets rank and abilities.
            switch (type.veteranLevel) {
                case 0: unit.veteranTrait?.setRelativeXP(-0.25); break;
                case 2: unit.veteranTrait?.setRelativeXP(1); break;
                case 3: unit.veteranTrait?.setRelativeXP(2); break;
            }
            team.addMember(unit, false, true);
            unit.teamInitiated = true;
            units.push(unit);
        }
    }
    if (!units.length) {
        team.destroy();
        return false;
    }

    // ceiling: row 1.7b adds infantry building exits and the allied arrival ring.
    // 0x65E010 uses one cell, newest first. The empty order queue gives Guard.
    const facing = reinforcementFacing(owner.edge);
    for (const unit of units.reverse()) {
        if (unit.type === ObjectType.Infantry) unit.position.subCell = 0;
        unit.direction = unit.type === ObjectType.Aircraft ? (facing + 180) % 360 : facing;
        // ceiling: an aircraft starts on the ground; retail gives it the flight level (0x414310). Row 1.7b.
        unit.zone = getZoneType(tile.landType);
        unit.inPlayfield = game.map.isWithinBounds(tile);
        game.spawnObject(unit, tile);
    }
    return true;
}
