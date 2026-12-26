import { Coords } from "@/game/Coords";
import { ObjectTeleportEvent } from "@/game/event/ObjectTeleportEvent";
import { ParadropMissionTask } from "@/game/gameobject/task/ParadropMissionTask";
import { edgeCells } from "@/game/gameobject/trait/AirstrikeTrait";
import { TransportTrait } from "@/game/gameobject/trait/TransportTrait";
import { UnlandableTrait } from "@/game/gameobject/trait/UnlandableTrait";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import type { Tile } from "@/game/map/Tile";
import { ObjectType } from "@/engine/type/ObjectType";
import { SpeedType } from "@/game/type/SpeedType";
import { EventType } from "@/game/event/EventType";
import { exitSubCell, findExitBuilding, kickOut } from "@/game/gameobject/unit/buildingExit";
import { nearByLocation } from "@/game/map/nearByLocation";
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

/** Actions 7, 80 and 107, 0x65D8E0. The TeamType owns the script and keeps the guard line for later calls. */
export function reinforce(game: Game, type: TeamType, waypoint?: number, chrono = false): boolean {
    const entries = type.taskForce?.entries;
    if (!entries?.length) return false;
    const force = entries.map(({ count, type, typeName }) => ({ count, rules: game.rules.getObject(typeName, type) }));
    // ceiling: no Storage fill, aircraft cargo or +0x3D4 loaner flag.
    const airTransport = force.some(({ rules }) => rules.type === ObjectType.Aircraft && rules.passengers > 0);
    if (type.full && airTransport) {
        console.warn(`[Reinforcement] Unsupported aircraft transport for ${type.id}`);
        return false;
    }
    const naval = force.some(({ rules }) => rules.naval);
    const groups = force.map(({ count, rules }) => ({
        count, rules, transport: !type.droppod && type.full && rules.type === ObjectType.Vehicle &&
            rules.passengers > 0 && (!naval || rules.naval),
    })).filter(group => group.count > 0);
    const head = groups.filter(group => group.transport).at(-1) ?? groups.at(-1);
    if (!head) return false;
    type.script ??= new ScriptType(type.id);
    if (!type.script.lines.length) type.script.lines.push({ action: 5, argument: 0 });
    const owner = resolveTeamOwner(game, type) as Player | undefined;
    if (!owner) return false;
    // ceiling: reject a missing tile before creation until the unset retail waypoint is known.
    const origin = game.map.getTileAtWaypoint(waypoint ?? type.waypoint);
    if (!origin) {
        console.warn(`[Reinforcement] No tile at waypoint ${waypoint ?? type.waypoint} for ${type.id}`);
        return false;
    }

    const make = () => createMembers(game, type, owner, groups);
    if (chrono) {
        const { team, transports, cargo } = make();
        for (const unit of loadCargo(transports, cargo).reverse()) {
            if (!chronoArrival(game, unit, origin)) {
                for (const lost of [unit, ...(unit.transportTrait?.units.splice(0) ?? [])]) {
                    team.liberateMember(lost, true);
                    owner.removeOwnedObject(lost);
                    lost.dispose();
                }
            }
        }
        if (!team.members.length) return false;
        return announce(game, owner, origin);
    }
    if (type.droppod) {
        const name = game.rules.general.paradrop?.paradropPlane;
        if (!name || !game.rules.hasObject(name, ObjectType.Aircraft)) {
            console.warn(`[Reinforcement] No ParadropPlane for ${type.id}`);
            return false;
        }
        const rules = game.rules.getObject(name, ObjectType.Aircraft);
        const start = transportStart(game, type, owner);
        if (!start) {
            console.warn(`[Reinforcement] No transport start for ${type.id}`);
            return false;
        }
        const { cargo } = make();
        const plane = game.createUnitForPlayer(rules, owner);
        // PDPLANE has no Passengers key. Use normal transport death and hash handling.
        plane.transportTrait = new TransportTrait(plane);
        plane.addTrait(plane.transportTrait);
        for (const man of cargo) {
            man.limboData = { selected: false, inTransport: true };
            plane.transportTrait.units.push(man);
        }
        game.spawnObject(plane, start);
        plane.direction = 0;
        plane.position.tileElevation = Coords.worldToTileHeight(plane.rules.flightLevel ?? game.rules.general.flightLevel);
        plane.zone = ZoneType.Air;
        plane.onBridge = false;
        plane.traits.get(UnlandableTrait).setEnabled(false);
        plane.unitOrderTrait.addTask(new ParadropMissionTask(game, origin));
        return announce(game, owner, origin);
    }

    // 0x65D8E0 checks buildings before the action 80 search.
    const building = groups.every(group => group.rules.type === ObjectType.Infantry)
        ? findExitBuilding(game, origin) : undefined;
    const near = !building && waypoint !== undefined && game.map.isWithinBounds(origin);
    const tile = near ? nearByLocation(game, origin, head.rules.speedType) : origin;
    if (!tile) return false;

    const { team, transports, cargo } = make();
    if (building) {
        let placed = false;
        const exits = new Map<string, number[]>();
        for (const man of cargo.reverse()) {
            if (kickOut(game, building, man, origin, exits)) {
                placed = true;
            } else {
                team.liberateMember(man, true);
                owner.removeOwnedObject(man);
                man.dispose();
            }
        }
        return placed;
    }
    // 0x65E010 uses one cell, newest first. The empty order queue gives Guard.
    // ceiling: spawnObject has no failed-Unlimbo result for the outside-map retry.
    const units = loadCargo(transports, cargo);
    const facing = near ? 0 : reinforcementFacing(owner.edge);
    const deck = near && head.rules.speedType !== SpeedType.Float && tile.onBridgeLandType !== undefined
        ? game.map.tileOccupation.getBridgeOnTile(tile) : undefined;
    for (const unit of units.reverse()) {
        if (unit.type === ObjectType.Infantry) unit.position.subCell = 0;
        unit.direction = unit.type === ObjectType.Aircraft ? (facing + 180) % 360 : facing;
        // ceiling: aircraft start on the ground even outside the usable area (0x414310).
        if (deck) {
            unit.onBridge = true;
            unit.position.tileElevation = deck.tileElevation;
        }
        unit.zone = getZoneType(deck ? tile.onBridgeLandType : tile.landType);
        unit.inPlayfield = game.map.isWithinBounds(tile);
        game.spawnObject(unit, tile);
    }
    return announce(game, owner, origin);
}

function announce(game: Game, owner: Player, origin: Tile): boolean {
    // 0x660B80. Snapshot allies at arrival. The view owns the eight entries.
    const recipients = game.getAllPlayers().filter((p: Player) => p === owner || game.alliances.isAlliedWith(owner, p));
    game.events.dispatch({ type: EventType.ReinforcementArrival, recipients, tile: origin });
    return true;
}

function createMembers(game: Game, type: TeamType, owner: Player,
    groups: { count: number; rules: ReturnType<Game["rules"]["getObject"]>; transport: boolean }[]) {
    // 0x65DD30 bypasses Max and joins every member in limbo before placement.
    const team = new Team(game, type, owner);
    team.isForcedActive = true;
    team.isUnderStrength = false;
    const transports = [], cargo = [];
    for (const { count, rules, transport } of groups) {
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
            (transport ? transports : cargo).push(unit);
        }
    }
    return { team, transports, cargo };
}

/** 0x65DD30 puts the whole cargo into the newest transport. Returns the objects to place, oldest first. */
function loadCargo(transports: any[], cargo: any[]): any[] {
    // 0x4733A0 splices the whole chain without capacity checks.
    // EvacuateTransportTask pops from the end, so append in creation order.
    const carrier = transports.at(-1);
    if (!carrier) return cargo;
    for (const passenger of cargo) {
        passenger.limboData = { selected: false, inTransport: true };
        carrier.transportTrait.units.push(passenger);
    }
    return transports;
}

function transportStart(game: Game, type: TeamType, owner: Player): Tile | undefined {
    if (type.useTransportOrigin) return game.map.getTileAtWaypoint(type.transportWaypoint);
    // ceiling: north for an unset edge. One draw even on the south edge (0x4AA440).
    const cells = edgeCells(owner.edge >= 0 && owner.edge < 4 ? owner.edge : 0, game);
    if (!cells.length) return;
    const cell = cells[game.generateRandomInt(0, cells.length - 1)];
    return game.map.tiles.getByMapCoords(cell.x, cell.y) ?? game.map.tiles.getPlaceholderTile(cell.x, cell.y);
}

/** 0x65EC30 installs Teleport over the unit's locomotor with a zero-length move. */
function chronoArrival(game: Game, unit: any, origin: Tile): boolean {
    const infantry = unit.type === ObjectType.Infantry;
    // +0x2FC is Ammo, -1 for a type that declares none (c:236099-236102, c:505320-505321).
    // ceiling: retail also takes one off the Ammo of the new unit.
    const ammo = unit.rules.ammo as number;
    const from = infantry ? { rx: origin.rx + (ammo & 3) - 2, ry: origin.ry + ((ammo & 12) >> 2) - 1 } : origin;
    const speed = unit.type === ObjectType.Aircraft ? SpeedType.Track : unit.rules.speedType;
    // ceiling: no failed-Unlimbo retry. A repeated search this tick picks the same cell.
    const tile = nearByLocation(game, from, speed);
    if (!tile) return false;
    const deck = speed !== SpeedType.Float && tile.onBridgeLandType !== undefined
        ? game.map.tileOccupation.getBridgeOnTile(tile) : undefined;
    if (infantry) {
        const place = exitSubCell(game, tile, unit, [], !!deck);
        if (place === undefined) return false;
        unit.position.subCell = place;
    }
    if (deck) {
        unit.onBridge = true;
        unit.position.tileElevation = deck.tileElevation;
    }
    unit.zone = getZoneType(deck ? tile.onBridgeLandType : tile.landType);
    unit.direction = 0;
    unit.inPlayfield = true;
    game.spawnObject(unit, tile);
    unit.warpedOutTrait.setTimed(game.rules.general.chronoMinimumDelay, false, game);
    game.events.dispatch(new ObjectTeleportEvent(unit, true, tile));
    return true;
}
