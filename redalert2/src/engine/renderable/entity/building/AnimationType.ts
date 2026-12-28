import { Coords } from "@/game/Coords";
import { BuildStatus } from "@/game/gameobject/BuildStatus";
export enum AnimationType {
    IDLE = 0,
    PRODUCTION = 1,
    ACTIVE = 2,
    SPECIAL = 3,
    SUPER = 4,
    BUILDUP = 5,
    UNBUILD = 6,
    FACTORY_DEPLOYING = 7,
    FACTORY_ROOF_DEPLOYING = 8,
    SUPER_IDLE = 9,
    SUPER_CHARGE_START = 10,
    SUPER_CHARGE_LOOP = 11,
    SUPER_CHARGE_END = 12,
    SPECIAL_DOCKING = 13,
    SPECIAL_REPAIR_START = 14,
    SPECIAL_REPAIR_LOOP = 15,
    SPECIAL_REPAIR_END = 16,
    SPECIAL_SHOOT = 17,
    FACTORY_UNDER_DOOR = 18,
    FACTORY_UNDER_ROOF_DOOR = 19,
    SPECIAL_GRINDING = 20,
    /**
     * Retail's `LowPower` art family (BuildingTypeClass anim slot 0x13), played
     * in place of the `PoweredSpecial` slots while a `PoweredSpecial=yes`
     * building is power-offline. Only [NANRCT] declares one (`LowPower=NANRCT_P`).
     */
    LOW_POWER = 21,
    SUPER_LOW_POWER = 22
}
/**
 * Whether an anim type stands in for the whole building, bib and turret
 * included. Only the buildup pair does: `Buildup` is a full-building sequence
 * and the finished sprite is what it builds up to.
 */
export function animReplacesBuildingSprite(animType: AnimationType): boolean {
    return animType === AnimationType.BUILDUP || animType === AnimationType.UNBUILD;
}
/** The two door looks of a war factory. */
export function isFactoryDoorAnim(animType: AnimationType): boolean {
    return animType === AnimationType.FACTORY_DEPLOYING ||
        animType === AnimationType.FACTORY_ROOF_DEPLOYING;
}
/**
 * Whether the body sprite is hidden while this anim type is up.
 *
 * Besides the buildup pair, the war-factory door: `BuildingClass::DrawIt`
 * (gamemd.exe 0x43D290, block 0x43D692, `cmp eax, 10h` at 0x43D69C) swaps the shape it is
 * about to draw for `DeployingAnim` (type+0x14E4) or `RoofDeployingAnim`
 * (type+0x14FC) while the mission is Unload, so the body is not drawn at all.
 * Each door SHP is the whole factory with the door section cut away; the bib
 * (type+0x1518) is a separate blit and stays.
 */
export function animHidesBuildingBody(animType: AnimationType): boolean {
    return animReplacesBuildingSprite(animType) || isFactoryDoorAnim(animType);
}
/**
 * The frame of a door layer: retail draws `min(GetProductionFrame, frames / 2)`
 * (0x43D290, around 0x43D7C0). For a war factory `GetProductionFrame` is 0, or
 * 1 at or below ConditionYellow. `LoopStart`/`LoopEnd` of the door section are
 * never read: the door is a plain SHP (`BuildingTypeClass::LoadAnimations`),
 * not an AnimType.
 */
export function factoryDoorFrame(shpFrameCount: number, damaged: boolean): number {
    return Math.min(damaged ? 1 : 0, Math.floor(shpFrameCount / 2));
}
/**
 * Which door a delivered unit takes: the roof for `JumpJet` (TechnoType+0xD94)
 * or `BalloonHover` (+0xD6A), the front otherwise (0x43D290, 0x43D348-0x43D386).
 */
export function factoryDoorAnimFor(unitRules?: {
    jumpJet?: boolean;
    balloonHover?: boolean;
}): AnimationType {
    return unitRules?.jumpJet || unitRules?.balloonHover
        ? AnimationType.FACTORY_ROOF_DEPLOYING
        : AnimationType.FACTORY_DEPLOYING;
}
/**
 * How far towards the camera a door layer is drawn, in world units. Retail
 * passes the door shape to the blit with ZAdjust -20 (front) or -40 (roof)
 * (`BuildingClass::Draw` 0x43D290, the `v63` assignments), draws the floor layer
 * at 0, and gives a unit tethered to an unloading building -3 (0x704350). The
 * result is floor < unit < door. gamemd.exe holds no `ZAdjust` key for any of
 * the four door shapes, so the rank built from `[NAWEAP] UnderDoorAnimZAdjust=-45`
 * does not apply here.
 */
export function factoryDoorLayerDepth(animType: AnimationType, isFloorLayer: boolean): number {
    if (isFloorLayer) {
        return 0;
    }
    return (animType === AnimationType.FACTORY_ROOF_DEPLOYING ? 40 : 20) * Coords.COS_ISO_CAMERA_ALPHA;
}

/** The anim a building renderable starts on: the buildup only while the sim still holds the building in `BuildUp`. */
export function initialBuildingAnimType(status: BuildStatus): AnimationType {
    return status === BuildStatus.BuildUp ? AnimationType.BUILDUP : AnimationType.IDLE;
}
