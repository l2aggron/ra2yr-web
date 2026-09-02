import { AnimationType } from "./AnimationType";
import { IniSection } from "@/data/IniSection";
import { BuildingAnimData } from "./BuildingAnimData";
import { ObjectType } from "@/engine/type/ObjectType";
import { Coords } from "@/game/Coords";
const ANIM_PROP_NAMES = new Map<AnimationType, string[]>([
    [AnimationType.IDLE, ["IdleAnim"]],
    [AnimationType.PRODUCTION, ["ProductionAnim"]],
    [AnimationType.SUPER, [
            "SuperAnim",
            "SuperAnimTwo",
            "SuperAnimThree",
            "SuperAnimFour"
        ]],
    [AnimationType.ACTIVE, [
            "ActiveAnim",
            "ActiveAnimTwo",
            "ActiveAnimThree",
            "ActiveAnimFour"
        ]],
    [AnimationType.SPECIAL, [
            "SpecialAnim",
            "SpecialAnimTwo",
            "SpecialAnimThree",
            "SpecialAnimFour"
        ]],
    [AnimationType.FACTORY_DEPLOYING, [
            "DeployingAnim",
            "UnderDoorAnim"
        ]],
    [AnimationType.FACTORY_ROOF_DEPLOYING, [
            "RoofDeployingAnim",
            "UnderRoofDoorAnim"
        ]],
    [AnimationType.BUILDUP, ["Buildup"]],
    [AnimationType.UNBUILD, ["Buildup"]]
]);
/**
 * How far towards the camera one building anim slot is drawn, in world units,
 * from `<Prop>ZAdjust` / `<Prop>YSort` (retail sort-Y leptons, positive =
 * nearer the viewer).
 *
 * Retail writes those keys against the building's OCCUPANT — [NATBNK] labels
 * `SpecialAnim` "Anim in front of tank" and `SpecialAnimTwo` "anim behind" —
 * but this renderer anchors a building's anim sprites on the building's own
 * sprite anchor, the near vertex of the foundation diamond, which is half a
 * foundation NEARER the camera than the tile an occupant is drawn on. Measured
 * live on a 2x2 [NATBNK]: sprite anchor at view depth 113384, occupant at
 * 113698. So the reference plane is moved onto the occupant first; without that
 * even a slot with no keys at all draws over the occupant, which is what made
 * the dug-in tank invisible.
 */
export function animDepthOffset(animData: any, foundationCenterOffset?: {
    x: number;
    y: number;
}): number {
    const occupantPlane = foundationCenterOffset
        ? -(foundationCenterOffset.x + foundationCenterOffset.y)
        : 0;
    return (occupantPlane + (animData.ySort ?? 0) + (animData.zAdjust ?? 0)) *
        Coords.COS_ISO_CAMERA_ALPHA;
}
export class BuildingAnimArtProps {
    private animsByType: Map<AnimationType, BuildingAnimData[]>;
    constructor() {
        this.animsByType = new Map();
    }
    read(config: IniSection, objectManager: any): void {
        ANIM_PROP_NAMES.forEach((propNames, type) => {
            const anims: BuildingAnimData[] = [];
            propNames.forEach((propName) => {
                const animName = config.getString(propName);
                if (animName) {
                    const animData = new BuildingAnimData();
                    animData.name = animName;
                    animData.type = type;
                    let art: IniSection | undefined;
                    let animObject: any;
                    if (objectManager.hasObject(animName, ObjectType.Animation)) {
                        animObject = objectManager.getObject(animName, ObjectType.Animation);
                        art = animObject.art;
                    }
                    if (type === AnimationType.BUILDUP || type === AnimationType.UNBUILD) {
                        art = art ? art.clone() : new IniSection(animName);
                        if (!art.has("Shadow")) {
                            art.set("Shadow", "yes");
                        }
                        if (type === AnimationType.UNBUILD) {
                            art.set("Reverse", "yes");
                        }
                    }
                    else if (!art) {
                        console.warn(`[BuildingAnimArtProps] Missing building anim section "${animName}", skipping.`);
                        return;
                    }
                    animData.art = art;
                    animData.pauseWhenUnpowered = config.getBool(propName + "Powered", true);
                    animData.showWhenUnpowered = !config.getBool(propName + "PoweredLight", false);
                    const damagedAnimName = config.getString(propName + "Damaged");
                    if (damagedAnimName && objectManager.hasObject(damagedAnimName, ObjectType.Animation)) {
                        animData.damagedArt = objectManager.getObject(damagedAnimName, ObjectType.Animation).art;
                    }
                    animData.offset = {
                        x: config.getNumber(propName + "X"),
                        y: config.getNumber(propName + "Y")
                    };
                    // Per-prop depth: retail [NATBNK] sandwiches the dug-in tank
                    // between SpecialAnim (ZAdjust 10, YSort 750 — in front) and
                    // SpecialAnimTwo (ZAdjust -10 — behind). Both are sort
                    // offsets towards the camera, in leptons.
                    animData.zAdjust = config.getNumber(propName + "ZAdjust");
                    animData.ySort = config.getNumber(propName + "YSort");
                    let image = art.getString("Image");
                    image = image || animName;
                    animData.image = image;
                    animData.flat = propName === "UnderDoorAnim" ||
                        propName === "UnderRoofDoorAnim" ||
                        art.getBool("Flat");
                    if (animObject) {
                        animData.translucent = animObject.translucent;
                        animData.translucency = animObject.translucency;
                    }
                    anims.push(animData);
                }
            });
            this.animsByType.set(type, anims);
        });
    }
    getByType(type: AnimationType): BuildingAnimData[] {
        if (!this.animsByType.has(type)) {
            throw new Error(`Animation type "${AnimationType[type]}" has no data`);
        }
        return this.animsByType.get(type)!;
    }
    getAll(): Map<AnimationType, BuildingAnimData[]> {
        return this.animsByType;
    }
}
