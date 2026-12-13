import { ObjectType } from "@/engine/type/ObjectType";
import { Coords } from "@/game/Coords";
import { TriggerSoundFxEvent } from "@/game/event/TriggerSoundFxEvent";
import { MoveTask } from "@/game/gameobject/task/move/MoveTask";
import { FacingUtil } from "@/game/gameobject/unit/FacingUtil";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { Vector2 } from "@/game/math/Vector2";
import { SideType } from "@/game/SideType";
import { Game } from "@/game/Game";
import { SuperWeaponEffect } from "@/game/superweapon/SuperWeaponEffect";
import { bresenham } from "@/util/bresenham";

// Retail hardcodes the Spy Plane's aircraft type and squad list
// (SuperClass::Launch case 8, @0x6CD66F): one SPYP per [General]
// AllyParaDropInf entry, spawned regardless of the firer's own side.
const SPYP_TYPE = "SPYP";
// AircraftClass_Mission_SpyPlaneApproach_0x4155F0: the approach hands off to
// the overfly leg within 768 leptons (3 cells) of the target.
const OVERFLY_HANDOFF_TILES = 3;
// The corridor the plane's camera uncovers at each checkpoint: retail's
// LastSightRange(0) + 3, a MapShroud.revealAround radius of 3 tiles - not the
// engine's old instant radius-7 circle.
const REVEAL_RADIUS_TILES = 3;
// Retail's overfly reveal cadence, once the plane is past the target.
const OVERFLY_REVEAL_TICKS = 3;

type SpyPlaneLeg = "approach" | "overfly";

interface SpyPlaneState {
    plane: any;
    leg: SpyPlaneLeg;
    ticksUntilReveal: number;
    /**
     * The single `MoveTask` the sortie gives the plane. Retail's approach
     * mission re-points the plane itself at the hand-off (`SetDestination`,
     * `AircraftClass_Mission_SpyPlaneApproach_0x4155F0.c`), so the overfly leg
     * is this same task with a new target - not a second task queued behind a
     * still-running blocking one. It is also the effect's handle on "is this
     * plane still flying our sortie".
     */
    flight: MoveTask;
}

/** Soviet Spy Plane (radar SW in YR): a real SPYP sortie, not an instant disc. */
export class SpyPlaneEffect extends SuperWeaponEffect {
    private planes: SpyPlaneState[] = [];

    onStart(game: Game): void {
        const gameAny = game as any;
        if (!gameAny.rules.hasObject(SPYP_TYPE, ObjectType.Aircraft)) {
            return;
        }
        const planeRules = gameAny.rules.getObject(SPYP_TYPE, ObjectType.Aircraft);
        const squads = gameAny.rules.general.paradrop.getParadropSquads(SideType.GDI);
        const edge = this.chooseEntryEdge(gameAny);
        for (let i = 0; i < squads.length; i++) {
            const entryTile = this.pickEntryTileOnEdge(edge, gameAny);
            const plane = gameAny.createUnitForPlayer(planeRules, this.owner);
            gameAny.spawnObject(plane, entryTile);
            plane.direction = FacingUtil.fromMapCoords(new Vector2(this.tile.rx, this.tile.ry).sub(new Vector2(entryTile.rx, entryTile.ry)));
            plane.position.tileElevation = Coords.worldToTileHeight(plane.rules.flightLevel ?? gameAny.rules.general.flightLevel);
            plane.zone = ZoneType.Air;
            plane.onBridge = false;
            const flight = new MoveTask(game, this.tile, false, { allowOutOfBoundsTarget: true });
            plane.unitOrderTrait.addTask(flight);
            this.planes.push({ plane, leg: "approach", ticksUntilReveal: gameAny.rules.audioVisual.spyPlaneCameraFrames, flight });
        }
    }

    onTick(game: Game): boolean {
        const gameAny = game as any;
        const shroud = gameAny.mapShroudTrait.getPlayerShroud(this.owner);
        for (const state of this.planes.slice()) {
            const plane = state.plane;
            if (plane.isDestroyed || plane.isCrashing || !plane.isSpawned) {
                this.planes.splice(this.planes.indexOf(state), 1);
                continue;
            }
            // The sortie ends the way retail's does: the overfly leg carries the
            // plane off the map, and the plane is gone once it is past the map's
            // hard bounds. Driving the unspawn from here rather than from a
            // CallbackTask queued behind the flight keeps it out of reach of
            // `UnitOrderTrait.addOrder`, which deletes NotStarted tasks
            // (UnitOrderTrait.ts:137) and used to strand the effect for the rest
            // of the match when the player gave the plane an order.
            if (state.leg === "overfly" && !this.isWithinHardBounds(plane.tile, gameAny)) {
                gameAny.unspawnObject(plane);
                this.planes.splice(this.planes.indexOf(state), 1);
                continue;
            }
            // A spy plane is an ordinary selectable aircraft, so the player can
            // take it over: `addOrder` drops our flight if it has not started
            // and cancels it if it has. Either way the plane is no longer flying
            // the sortie - the effect stops revealing through it and releases
            // it, instead of waiting on a mission it no longer commands.
            if (plane.unitOrderTrait.getCurrentTask() !== state.flight || state.flight.isCancelling()) {
                this.planes.splice(this.planes.indexOf(state), 1);
                continue;
            }
            const distanceTiles = this.tileDistance(plane.tile, this.tile);
            if (state.leg === "approach") {
                // AircraftClass_Mission_SpyPlaneApproach_0x4155F0: the range test
                // (and its reveal) runs unconditionally, and only then does the
                // mission test the 768-lepton hand-off distance - so a reveal due
                // on the very tick the plane crosses the hand-off threshold still
                // fires, instead of being swallowed by the leg switch.
                if (distanceTiles <= (plane.primaryWeapon?.range ?? Number.POSITIVE_INFINITY)) {
                    this.tickReveal(state, plane, shroud, gameAny, gameAny.rules.audioVisual.spyPlaneCameraFrames, true);
                }
                if (distanceTiles <= OVERFLY_HANDOFF_TILES) {
                    state.leg = "overfly";
                    state.ticksUntilReveal = OVERFLY_REVEAL_TICKS;
                    // Retail re-points the plane on the same tick it switches
                    // missions (`SetDestination(random edge cell, 1)`), so the
                    // approach move is re-targeted - the idiom ParadropEffect
                    // (ParadropEffect.ts:172-174) uses for its own turn-around.
                    // Queueing a second task instead would leave it NotStarted
                    // behind the still-running blocking approach move, and the
                    // plane would fly the last 3 tiles to the target and stop
                    // there before heading out.
                    state.flight.updateTarget(this.pickOverflyExit(plane.tile, gameAny), false);
                }
            } else if (distanceTiles <= (plane.primaryWeapon?.range ?? Number.POSITIVE_INFINITY)) {
                // AircraftClass_Mission_SpyPlaneOverfly_0x4157C0: the same weapon-Range
                // test as the approach leg (line 77) gates the overfly reveal too, so
                // only the stretch of the flight path inside that radius around the
                // target is uncovered, not the whole path out to the exit edge.
                this.tickReveal(state, plane, shroud, gameAny, OVERFLY_REVEAL_TICKS, false);
            }
        }
        return this.planes.length === 0;
    }

    private tickReveal(state: SpyPlaneState, plane: any, shroud: any, game: any, interval: number, isApproach: boolean): void {
        state.ticksUntilReveal--;
        if (state.ticksUntilReveal > 0) {
            return;
        }
        state.ticksUntilReveal = interval;
        shroud?.revealAround(plane.tile, REVEAL_RADIUS_TILES);
        if (isApproach && game.rules.audioVisual.spyPlaneCamera) {
            game.events.dispatch(new TriggerSoundFxEvent(game.rules.audioVisual.spyPlaneCamera, plane.tile));
        }
    }

    private tileDistance(a: { rx: number; ry: number }, b: { rx: number; ry: number }): number {
        return Math.sqrt((a.rx - b.rx) * (a.rx - b.rx) + (a.ry - b.ry) * (a.ry - b.ry));
    }

    /**
     * Retail spawns the team on the owning house's map edge (StartingEdge,
     * derived from the start position). This engine models no house edge, so
     * the edge is the one nearest the owner's starting location - the same
     * approximation AirstrikeTrait uses for the laser-designated airstrike.
     *
     * ceiling: a campaign house has no start location, so its planes come from
     * the edge nearest the target; retail reads the house's `Edge=` from the
     * scenario there, which comes with queue row 1.2 (houses from [Houses]).
     */
    private chooseEntryEdge(game: any): { fixedAxis: "x" | "y"; fixedValue: number; freeMax: number } {
        const mapSize = game.map.tiles.getMapSize();
        const targetTile = this.tile;
        const anchor = this.resolveStartLocation(game) ?? { x: targetTile.rx, y: targetTile.ry };
        const candidates = [
            { fixedAxis: "y" as const, fixedValue: 0, freeMax: mapSize.width - 1, distanceToOwner: anchor.y },
            { fixedAxis: "y" as const, fixedValue: mapSize.height - 1, freeMax: mapSize.width - 1, distanceToOwner: mapSize.height - 1 - anchor.y },
            { fixedAxis: "x" as const, fixedValue: 0, freeMax: mapSize.height - 1, distanceToOwner: anchor.x },
            { fixedAxis: "x" as const, fixedValue: mapSize.width - 1, freeMax: mapSize.height - 1, distanceToOwner: mapSize.width - 1 - anchor.x },
        ];
        return candidates.reduce((a, b) => (b.distanceToOwner < a.distanceToOwner ? b : a));
    }

    /**
     * `PickCellOnEdge` is called once per plane inside retail's spawn loop
     * (`HouseClass_SendSpyPlanes_0x65EAB0.c:28-32`): the edge itself is fixed
     * by `StartingEdge`, but the cell along it is drawn fresh for every plane,
     * so a multi-plane launch spreads across the edge instead of stacking on
     * one cell.
     */
    private pickEntryTileOnEdge(edge: { fixedAxis: "x" | "y"; fixedValue: number; freeMax: number }, game: any): any {
        const free = game.generateRandomInt(0, edge.freeMax);
        const x = edge.fixedAxis === "x" ? edge.fixedValue : free;
        const y = edge.fixedAxis === "y" ? edge.fixedValue : free;
        return game.map.tiles.getByMapCoords(x, y) ?? game.map.tiles.getPlaceholderTile(x, y);
    }

    /** `Player.startLocation` is an index into `map.startingLocations`, not a coordinate pair. */
    private resolveStartLocation(game: any): { x: number; y: number } | undefined {
        const index = this.owner?.startLocation;
        if (typeof index !== "number") {
            return undefined;
        }
        return game.map.startingLocations?.[index];
    }

    /**
     * The overfly leg carries the plane on past the target and off the map, to
     * `PickCellOnEdge`'s random cell on a random edge. `SuperWeaponsTrait`
     * hands `onTick` the real `Game`, so the draw uses its sim RNG the same way
     * `ParadropEffect.onTick` (line 82) draws its own spawn point. The plane is
     * then flown past that cell to the first tile outside the map's hard
     * bounds - `AirstrikeTrait.computeFlightPath`'s exit search - so it really
     * leaves the map (where `onTick` unspawns it) instead of idling forever on
     * the border cell.
     */
    private pickOverflyExit(fromTile: any, game: any): any {
        const mapSize = game.map.tiles.getMapSize();
        const maxX = mapSize.width - 1;
        const maxY = mapSize.height - 1;
        const edge = game.generateRandomInt(0, 3);
        const edgeCell = edge === 0 ? new Vector2(game.generateRandomInt(0, maxX), 0)
            : edge === 1 ? new Vector2(game.generateRandomInt(0, maxX), maxY)
            : edge === 2 ? new Vector2(0, game.generateRandomInt(0, maxY))
            : new Vector2(maxX, game.generateRandomInt(0, maxY));
        const heading = edgeCell.clone().sub(new Vector2(fromTile.rx, fromTile.ry));
        if (!heading.length()) {
            heading.set(1, 0);
        }
        const endPoint = edgeCell.clone().add(heading.clone().setLength(heading.length() + mapSize.width + mapSize.height)).floor();
        const pathTiles = bresenham(edgeCell.x, edgeCell.y, endPoint.x, endPoint.y)
            .map((point: any) => game.map.tiles.getByMapCoords(point.x, point.y) ?? game.map.tiles.getPlaceholderTile(point.x, point.y));
        const exitIndex = pathTiles.findIndex((tile: any) => !this.isWithinHardBounds(tile, game));
        return exitIndex === -1 ? pathTiles[pathTiles.length - 1] : pathTiles[exitIndex];
    }

    private isWithinHardBounds(tile: any, game: any): boolean {
        const worldCoords = Coords.tileToWorld(tile.rx + 0.5, tile.ry + 0.5);
        return game.map.isWithinHardBounds(new Vector2(worldCoords.x, worldCoords.y));
    }
}
