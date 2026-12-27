import { Coords } from "@/game/Coords";
import type { Game } from "@/game/Game";
import { StanceType } from "@/game/gameobject/infantry/StanceType";
import { UnlandableTrait } from "@/game/gameobject/trait/UnlandableTrait";
import { exitSubCell } from "@/game/gameobject/unit/buildingExit";
import { FacingUtil } from "@/game/gameobject/unit/FacingUtil";
import type { Tile } from "@/game/map/Tile";
import { Vector2 } from "@/game/math/Vector2";
import { bresenham } from "@/util/bresenham";
import { Mission } from "@/game/type/Mission";
import { MoveTask } from "./move/MoveTask";
import { ParadropTask } from "./ParadropTask";
import { Task } from "./system/Task";

/** 0x4158E0 and 0x415960. The flight runs every tick between mission checks. */
export class ParadropMissionTask extends Task {
    private mission = Mission.ParadropApproach;
    private delay = 0;
    private passes = 5;
    /** +0x2FC (dword 191) of the plane: [PDPLANE] Ammo, one less after each drop. Its parity picks the side. */
    private ammo?: number;
    private destination?: Tile;

    constructor(private game: Game, private target: Tile) {
        super();
        this.setCancellable(false);
    }

    getMission(): Mission {
        return this.mission;
    }

    getSimulationFields(): number[] {
        return [this.mission, this.target.rx, this.target.ry, this.passes, this.delay, this.ammo ?? -1,
            this.destination?.rx ?? -1, this.destination?.ry ?? -1, this.children[0]?.status ?? -1];
    }

    // ceiling: use the superweapon's straight leg beyond the target and turn back.
    // Retail's Fly locomotor steers toward the mission destination.
    private fly(plane: any): void {
        const from = new Vector2(plane.tile.rx, plane.tile.ry);
        const to = new Vector2(this.target.rx, this.target.ry);
        if (from.equals(to)) from.y++;
        const destination = paradropFlightPath(to, from, this.game).toTile;
        this.destination = destination;
        const flight = this.children[0] as MoveTask | undefined;
        if (flight) flight.updateTarget(destination, false);
        else this.children.push(new MoveTask(this.game, destination, false,
            { allowOutOfBoundsTarget: true }).setBlocking(false));
    }

    onStart(plane: any): void {
        this.fly(plane);
    }

    onTick(plane: any): boolean {
        this.ammo ??= plane.rules.ammo as number;
        if (!this.children.length) this.fly(plane);
        if (--this.delay > 0) return false;
        const { x, y } = plane.position.getMapPosition();
        const size = Coords.LEPTONS_PER_TILE;
        const dx = x - (this.target.rx + 0.5) * size;
        const dy = y - (this.target.ry + 0.5) * size;
        const looked = this.mission;
        const inside = dx * dx + dy * dy <= this.game.rules.general.paradrop.paradropRadius ** 2;
        if (this.mission === Mission.ParadropApproach) {
            if (inside) {
                this.mission = Mission.ParadropOverfly;
                this.passes--;
            }
        } else if (!plane.transportTrait.units.length || (!inside && !this.passes)) {
            // UnlandableTrait draws the exit cell on the house edge once idle.
            (this.children[0] as MoveTask).forceCancel(plane);
            plane.traits.get(UnlandableTrait).setEnabled(true);
            return true;
        } else if (!inside) {
            this.mission = Mission.ParadropApproach;
            this.fly(plane);
        } else if (this.game.map.isWithinBounds(plane.tile) && this.drop(plane, x, y)) {
            this.passes = 5;
        }
        // A new mission is looked at on the next frame: NextMission zeroes the mission timer (c:20253, c:362239).
        this.delay = this.mission !== looked ? 1 : this.mission === Mission.ParadropApproach ? 3 : 5;
        return false;
    }

    private drop(plane: any, x: number, y: number): boolean {
        const units = plane.transportTrait.units;
        const man = units.at(-1);
        // 0x415C60 takes one off Ammo first (c:20842) and gives it back on a refusal (c:20878). An odd rest
        // selects -0x3FFF (left), an even one +0x3FFF (right). Port angles increase to the left.
        const side = FacingUtil.toMapCoords(plane.direction + ((this.ammo! - 1) & 1 ? 90 : -90));
        const size = Coords.LEPTONS_PER_TILE;
        const tile = this.game.map.tiles.getByMapCoords(
            Math.floor((x + Math.round(side.x * 128)) / size),
            Math.floor((y + Math.round(side.y * 128)) / size));
        if (!tile) return false;
        const deck = tile.onBridgeLandType !== undefined;
        const place = exitSubCell(this.game, tile, man, [], deck);
        if (place === undefined) return false;
        units.pop();
        this.ammo!--;
        man.limboData = undefined;
        man.stance = StanceType.Paradrop;
        man.position.tileElevation = plane.tileElevation;
        man.position.subCell = place;
        man.onBridge = deck;
        this.game.spawnObject(man, tile);
        man.unitOrderTrait.addTask(new ParadropTask(this.game).setCancellable(false));
        return true;
    }
}

export function paradropFlightPath(e: Vector2, t: Vector2, i: any): {
    fromTile: any;
    toTile: any;
} {
    if (t.equals(e))
        throw new Error("Source and destination must be different");
    let r = e.clone().sub(t);
    const radiusInTiles = i.rules.general.paradrop.paradropRadius / Coords.LEPTONS_PER_TILE;
    const endPoint = t
        .clone()
        .add(r.clone().setLength(r.length() + 2 * radiusInTiles))
        .floor();
    let pathTiles = bresenham(t.x, t.y, endPoint.x, endPoint.y)
        .map((e: any) => i.map.tiles.getByMapCoords(e.x, e.y) ??
        i.map.tiles.getPlaceholderTile(e.x, e.y));
    while (pathTiles.length) {
        const firstTile = pathTiles[0];
        const worldCoords = Coords.tileToWorld(firstTile.rx + 0.5, firstTile.ry + 0.5);
        if (i.map.isWithinHardBounds(new Vector2(worldCoords.x, worldCoords.y)))
            break;
        pathTiles.shift();
    }
    if (!pathTiles.length)
        throw new Error("No valid paradrop path found");
    return { fromTile: pathTiles[0], toTile: pathTiles[pathTiles.length - 1] };
}
