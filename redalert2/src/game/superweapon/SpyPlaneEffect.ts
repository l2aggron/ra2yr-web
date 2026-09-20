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

// Retail hardcodes the Spy Plane's aircraft type and squad list
// (SuperClass::Launch case 8, @0x6CD66F): one SPYP per [General]
// AllyParaDropInf entry, spawned regardless of the firer's own side.
const SPYP_TYPE = "SPYP";
// AircraftClass_Mission_SpyPlaneApproach_0x4155F0: the approach hands off to
// the overfly leg within 768 leptons (3 cells) of the target.
const OVERFLY_HANDOFF_TILES = 3;
// The corridor the plane's camera uncovers at each checkpoint: a disc 3 tiles
// across (the plane's own tile plus its ring of neighbours, i.e. radius 1 in
// MapShroud.revealAround terms), not the engine's old instant radius-7 circle.
const REVEAL_RADIUS_TILES = 1;
// Retail's overfly reveal cadence, once the plane is past the target.
const OVERFLY_REVEAL_TICKS = 3;

type SpyPlaneLeg = "approach" | "overfly";

interface SpyPlaneState {
    plane: any;
    leg: SpyPlaneLeg;
    ticksUntilReveal: number;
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
        const entryTile = this.chooseEntryTile(gameAny);
        for (let i = 0; i < squads.length; i++) {
            const plane = gameAny.createUnitForPlayer(planeRules, this.owner);
            gameAny.spawnObject(plane, entryTile);
            plane.direction = FacingUtil.fromMapCoords(new Vector2(this.tile.rx, this.tile.ry).sub(new Vector2(entryTile.rx, entryTile.ry)));
            plane.position.tileElevation = Coords.worldToTileHeight(plane.rules.flightLevel ?? gameAny.rules.general.flightLevel);
            plane.zone = ZoneType.Air;
            plane.onBridge = false;
            plane.unitOrderTrait.addTask(new MoveTask(game, this.tile, false, { allowOutOfBoundsTarget: true }));
            this.planes.push({ plane, leg: "approach", ticksUntilReveal: gameAny.rules.audioVisual.spyPlaneCameraFrames });
        }
    }

    onTick(game: Game): boolean {
        const gameAny = game as any;
        const shroud = gameAny.mapShroudTrait.getPlayerShroud(this.owner);
        for (const state of this.planes.slice()) {
            const plane = state.plane;
            if (plane.isDestroyed || !plane.isSpawned) {
                this.planes.splice(this.planes.indexOf(state), 1);
                continue;
            }
            const distanceTiles = this.tileDistance(plane.tile, this.tile);
            if (state.leg === "approach") {
                if (distanceTiles <= OVERFLY_HANDOFF_TILES) {
                    state.leg = "overfly";
                    state.ticksUntilReveal = OVERFLY_REVEAL_TICKS;
                    const exitTile = this.computeOverflyExit(plane.tile, this.tile, gameAny);
                    plane.unitOrderTrait.addTask(new MoveTask(game, exitTile, false, { allowOutOfBoundsTarget: true }));
                } else if (distanceTiles <= (plane.primaryWeapon?.range ?? 0)) {
                    this.tickReveal(state, plane, shroud, gameAny, gameAny.rules.audioVisual.spyPlaneCameraFrames, true);
                }
            } else {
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
        if (isApproach) {
            game.events.dispatch(new TriggerSoundFxEvent(game.rules.audioVisual.spyPlaneCamera, plane.tile));
        }
    }

    private tileDistance(a: { rx: number; ry: number }, b: { rx: number; ry: number }): number {
        return Math.hypot(a.rx - b.rx, a.ry - b.ry);
    }

    /**
     * Retail spawns the team on the owning house's map edge (StartingEdge,
     * derived from the start position). This engine models no house edge, so
     * the edge is the one nearest the owner's starting location - the same
     * approximation AirstrikeTrait uses for the laser-designated airstrike.
     */
    private chooseEntryTile(game: any): any {
        const mapSize = game.map.tiles.getMapSize();
        const targetTile = this.tile;
        const anchor = this.resolveStartLocation(game) ?? { x: targetTile.rx, y: targetTile.ry };
        const candidates = [
            { x: targetTile.rx, y: 0, distanceToOwner: anchor.y },
            { x: targetTile.rx, y: mapSize.height - 1, distanceToOwner: mapSize.height - 1 - anchor.y },
            { x: 0, y: targetTile.ry, distanceToOwner: anchor.x },
            { x: mapSize.width - 1, y: targetTile.ry, distanceToOwner: mapSize.width - 1 - anchor.x },
        ];
        const closest = candidates.reduce((a, b) => (b.distanceToOwner < a.distanceToOwner ? b : a));
        return game.map.tiles.getByMapCoords(closest.x, closest.y) ?? game.map.tiles.getPlaceholderTile(closest.x, closest.y);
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
     * The overfly leg carries the plane on past the target and off the map.
     * Retail sends it to a random edge cell; superweapon effects here have no
     * RNG plumbed in (unlike unit AI, which ticks through `Game`), so the exit
     * point instead continues the plane's own approach heading out to the far
     * edge - deterministic, and visually the same "flies over and off" shape.
     * ceiling: always the cell straight ahead of the approach heading, never a
     * different edge. Upgrade: thread `Game.generateRandomInt` through once
     * `SuperWeaponEffect` exposes it to `onTick`.
     */
    private computeOverflyExit(fromTile: any, targetTile: any, game: any): any {
        const mapSize = game.map.tiles.getMapSize();
        const heading = new Vector2(targetTile.rx, targetTile.ry).sub(new Vector2(fromTile.rx, fromTile.ry));
        if (!heading.length()) {
            heading.set(1, 0);
        }
        const maxX = mapSize.width - 1;
        const maxY = mapSize.height - 1;
        let scale = Number.POSITIVE_INFINITY;
        if (heading.x > 0) {
            scale = Math.min(scale, (maxX - targetTile.rx) / heading.x);
        } else if (heading.x < 0) {
            scale = Math.min(scale, (0 - targetTile.rx) / heading.x);
        }
        if (heading.y > 0) {
            scale = Math.min(scale, (maxY - targetTile.ry) / heading.y);
        } else if (heading.y < 0) {
            scale = Math.min(scale, (0 - targetTile.ry) / heading.y);
        }
        const exit = new Vector2(targetTile.rx, targetTile.ry).add(heading.clone().multiplyScalar(scale)).round();
        exit.x = Math.max(0, Math.min(maxX, exit.x));
        exit.y = Math.max(0, Math.min(maxY, exit.y));
        return game.map.tiles.getByMapCoords(exit.x, exit.y) ?? game.map.tiles.getPlaceholderTile(exit.x, exit.y);
    }
}
