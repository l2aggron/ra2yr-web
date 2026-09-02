import { MovementZone } from "@/game/type/MovementZone";
import { StanceType } from "@/game/gameobject/infantry/StanceType";
import { Coords } from "@/game/Coords";

/**
 * Retail UnitClass::TryCrushCell (gamemd.exe 0x7416A0) skips a victim whose
 * DistSq2D from the crusher is >= 0x4000, i.e. 128 leptons - half a cell.
 */
export const CRUSH_RANGE_LEPTONS_SQ = 0x4000;

interface CrushRules {
    crushable?: boolean;
    omniCrusher?: boolean;
    omniCrushResistant?: boolean;
    deployedCrushable?: boolean;
    movementZone?: MovementZone;
    wall?: boolean;
}

interface CrushObject {
    rules: CrushRules;
    isTechno?(): boolean;
    isBuilding?(): boolean;
    isInfantry?(): boolean;
    stance?: StanceType;
    invulnerableTrait?: { isActive(): boolean };
}

/**
 * Retail InfantryClass::SequenceAI (0x520AE0) raises TechnoClass+0x2A4 on the
 * deploy sequence and clears it on undeploy, but only for a type that states
 * `DeployedCrushable=no`. The engine already flips the stance on exactly those
 * two transitions (DeployerTrait.setDeployed), so the flag is derived from it
 * rather than stored a second time.
 */
export function isDeployedUncrushable(target: CrushObject): boolean {
    return (!!target.isInfantry?.() &&
        target.stance === StanceType.Deployed &&
        target.rules.deployedCrushable === false);
}

/**
 * Retail ObjectClass::IsCrushable (gamemd.exe 0x5F6CD0): two branches sharing
 * the alliance and iron-curtain tests. The first ignores `Crushable` and the
 * deployed flag for an `OmniCrusher`, but never reaches a building and is
 * vetoed by `OmniCrushResistant`; the second is the ordinary `Crushable` test
 * and does not look at the crusher's type at all - `Crusher=yes` is the
 * caller's gate, not the predicate's.
 *
 * `ignoreAlliance` carries this engine's Chronosphere carve-out: a teleporting
 * unit crushes whatever it lands on, which retail has no analogue for.
 */
export function isCrushableBy(target: CrushObject, crusher: CrushObject, game: {
    areFriendly(a: any, b: any): boolean;
}, ignoreAlliance: boolean = false): boolean {
    if (!target.isTechno?.()) {
        return false;
    }
    if (!ignoreAlliance && game.areFriendly(target, crusher)) {
        return false;
    }
    if (target.invulnerableTrait?.isActive()) {
        return false;
    }
    if (crusher.rules.omniCrusher &&
        !target.rules.omniCrushResistant &&
        !target.isBuilding?.()) {
        return true;
    }
    return !!target.rules.crushable && !isDeployedUncrushable(target);
}

/** The centre of a tile, in leptons, on the ground plane. */
export function tileCenterLeptons(tile: {
    rx: number;
    ry: number;
}): {
    x: number;
    y: number;
} {
    const half = Coords.LEPTONS_PER_TILE / 2;
    return {
        x: tile.rx * Coords.LEPTONS_PER_TILE + half,
        y: tile.ry * Coords.LEPTONS_PER_TILE + half
    };
}

/**
 * The distance gate of UnitClass::TryCrushCell. Retail runs the crush at the
 * end of the cell step, with the crusher standing on the cell centre
 * (UpdatePosition is TS's Per_Cell_Process, entered with PCP_END), and skips a
 * victim 128 leptons or more away from it. This engine fires the same pass the
 * moment the mover crosses the tile boundary, so the gate is measured from the
 * centre of the cell being entered - where retail's crusher stands when it asks
 * - rather than from the mover's own coordinates, which are still at the edge.
 * The five infantry sub-cells sit 0 or ~90 leptons from that centre, so they all
 * pass; an object registered on the cell but already on its way off it does not.
 */
export function withinCrushRange(tileCenter: {
    x: number;
    y: number;
}, target: {
    position: {
        worldPosition: {
            x: number;
            z: number;
        };
    };
}): boolean {
    const dx = target.position.worldPosition.x - tileCenter.x;
    const dy = target.position.worldPosition.z - tileCenter.y;
    return dx * dx + dy * dy < CRUSH_RANGE_LEPTONS_SQ;
}

/**
 * Retail's wall crush, inside UnitClass::UpdatePosition (0x739EC0): an overlay
 * goes down when it is `Crushable=yes`, or when it is a wall and the crusher's
 * MovementZone is CrusherAll. Overlays are cell data, never objects, so they
 * never reach IsCrushable and carry no alliance or iron-curtain test.
 */
export function isCrushableOverlay(overlay: CrushObject, crusher: CrushObject): boolean {
    return (!!overlay.rules.crushable ||
        (!!overlay.rules.wall && crusher.rules.movementZone === MovementZone.CrusherAll));
}

/**
 * Retail CellClass::IsClearToMove (0x4834A0) decides a `Wall=yes` overlay by
 * the mover's MovementZone, not by `Crusher=`: CrusherAll walks through any
 * wall, Crusher and AmphibiousCrusher only through a `Crushable=yes` one.
 * This is the one bit of that rule the engine's SpeedType-keyed passability
 * graph cannot already express - a Rhino and a Battle Fortress are both
 * `SpeedType=Track`, and only the second flattens a Kremlin wall - so it is
 * what enters the graph key beside the speed type.
 *
 * The Destroyer zones, which retail also lets past any wall, stay out: retail
 * routes such a unit through and then has it shoot the wall down, and this
 * engine has no wall-attack leg, so a free pass would send every Rhino at a
 * Kremlin wall it cannot remove.
 */
export function crushesAllWalls(movementZone: MovementZone | undefined): boolean {
    return movementZone === MovementZone.CrusherAll;
}
