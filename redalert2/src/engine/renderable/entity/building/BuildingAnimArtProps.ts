import { AnimationType } from "./AnimationType";
import { IniSection } from "@/data/IniSection";
import { BuildingAnimData } from "./BuildingAnimData";
import { ObjectType } from "@/engine/type/ObjectType";
import { Coords } from "@/game/Coords";
const ANIM_PROP_NAMES = new Map<AnimationType, string[]>([
    // One IdleAnim slot only: retail's slot table has no IdleAnimTwo..Four (SPEC-BAL-14).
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
    [AnimationType.LOW_POWER, ["LowPower"]],
    [AnimationType.BUILDUP, ["Buildup"]],
    [AnimationType.UNBUILD, ["Buildup"]]
]);
/**
 * World-unit depth step between two of one building's own sprite layers,
 * applied towards the camera. Deliberately tiny: this file's job is to order a
 * building's parts against EACH OTHER, and an offset large enough to be read as
 * a world position would sort a rooftop animation ahead of infantry standing in
 * front of the building. The rest of Building.ts uses the same scale — 1 unit
 * for the bib, ISO_WORLD_SCALE for a flat main sprite.
 */
export const ANIM_DEPTH_STEP = 1;
/**
 * Retail sort key of one anim slot, in leptons, positive = nearer the viewer.
 *
 * `ZAdjust` is negative-towards-the-viewer everywhere else in this engine —
 * `Anim.ts` translates a standalone anim by `-zAdjust`, `createTurretObject` by
 * `-turretAnimZAdjust` — and every building `ActiveAnim` in artmd.ini is
 * authored with a negative ZAdjust precisely because it has to draw over the
 * building body ([NAPOWR] -5, [GAPOWR] -32, [NARADR] -50, [NATBNK] -500 for the
 * "always on top" idiom). `YSort` adds to it.
 *
 * The reference renderer forms the same key: ccmaps-net (credited in the
 * README) sorts a building's draw list by `YSort - ZAdjust`
 * (`CNCMaps.Engine/Drawables/BuildingDrawable.cs:71,187-188,330`).
 */
export function animSortKey(animData: {
    ySort?: number;
    zAdjust?: number;
}): number {
    return (animData.ySort ?? 0) - (animData.zAdjust ?? 0);
}
/**
 * Depth of one anim slot in leptons, measured from a world object drawn inside
 * the building's own footprint - positive towards the camera.
 *
 * The sign of `ZAdjust` is NOT the one `animSortKey` uses, and the divergence is
 * in retail's own art, not in this engine. `animSortKey` orders a building's
 * parts against EACH OTHER, where an `ActiveAnim` is authored with a negative
 * `ZAdjust` precisely because it must come out over the body, so the key negates
 * it. Against an occupant the keys are absolute offsets from that object, and
 * `artmd.ini` labels them: `[NATBNK] SpecialAnimZAdjust=10` carries the comment
 * "Anim in front of tank" and `SpecialAnimTwoZAdjust=-10` carries "anim behind".
 * Positive is towards the viewer there, so the two are summed rather than
 * subtracted - `750 + 10` in front, `0 - 10` behind, `750 - 500` and `0` for the
 * closing pair.
 *
 * Keyed on the occupant, not on a rules name: any building that draws a unit
 * inside its footprint gets this reading, and `Bunker=yes` is only how the one
 * such building in stock rules declares itself.
 *
 * Regression it closes: the 2026-09-03 layer-order correction
 * ([[yr-building-anims-missing]]) put every slot on `animSortKey`, which flipped
 * `SpecialAnimTwo` to +10 and drew the bunker's "anim behind" half 8.7 units in
 * FRONT of the dug-in tank.
 */
export function occupantSortKey(animData: {
    ySort?: number;
    zAdjust?: number;
}): number {
    return (animData.ySort ?? 0) + (animData.zAdjust ?? 0);
}
/**
 * How far towards the camera one building anim slot is drawn, in world units.
 *
 * Without an occupant the slot is placed by its RANK among the building's own
 * layers, not by the raw key: retail's ZAdjust/YSort order the parts of one
 * building, so only their relative order carries meaning here.
 *
 * `occupantCenterOffset` is passed only by a building that draws a unit of its
 * own inside its footprint — the tank bunker, whose four SPECIAL slots have to
 * sandwich the dug-in tank. There the keys ARE world depths, because the thing
 * being sorted against is a world object: this renderer anchors a building's
 * anim sprites on the near vertex of the foundation diamond, half a foundation
 * nearer the camera than the tile the occupant is drawn on (measured live on a
 * 2x2 [NATBNK]: sprite anchor at view depth 113384, occupant at 113698), so the
 * reference plane moves onto the occupant before the keys are applied.
 */
export function animDepthOffset(animData: any, occupantCenterOffset?: {
    x: number;
    y: number;
}): number {
    if (occupantCenterOffset && !replacesBody(animData)) {
        return (-(occupantCenterOffset.x + occupantCenterOffset.y) +
            occupantSortKey(animData)) * Coords.COS_ISO_CAMERA_ALPHA;
    }
    return (animData.depthRank ?? 0) * ANIM_DEPTH_STEP;
}
/**
 * A slot whose sprite REPLACES the building body instead of layering over it.
 * `setAnimation` hides the body, the bib, the turret and every other slot for
 * as long as one of these runs, so there is nothing for it to be sorted
 * against — which is why not one of the 78 `Buildup=` entries in artmd.ini
 * carries a `BuildupZAdjust`/`BuildupYSort`, and why `assignDepthRanks` leaves
 * these unranked. The occupant plane has to be kept off them for the same
 * reason: a bunker under construction holds no unit, and half a foundation of
 * depth put its buildup behind the terrain it is standing on.
 */
function replacesBody(animData: {
    type?: AnimationType;
}): boolean {
    return animData.type === AnimationType.BUILDUP ||
        animData.type === AnimationType.UNBUILD;
}
/**
 * Which of a refinery's ACTIVE slots is the one to draw.
 *
 * `ActiveAnim..ActiveAnimFour` on a `Refinery=yes` building are not four
 * layers, they are one four-step ore gauge - `[GAREFN]` declares
 * `GAREFNL1..GAREFNL4`, the same lamp panel at four fill levels - and retail
 * draws exactly one of them at a time. `BuildingClass::UpdateAnimations`
 * (@0x4509D0), in the branch gated on `BuildingTypeClass+0x16BB` (`Refinery`),
 * computes `level = 4 * storedOre / Storage` by integer division, clears the
 * slot it was showing and plays `BuildingAnim[Active + min(level, 3)]`; a
 * negative level draws nothing, which cannot happen for a real ore total.
 *
 * `slotCount` clamps in place of retail's fixed four so a refinery that
 * declares fewer lamps than it has levels lands on its last one instead of
 * addressing past the end.
 */
export function refineryOreGaugeSlot(storedOre: number, storage: number, slotCount: number): number {
    if (storage <= 0 || storedOre <= 0) {
        return 0;
    }
    const level = Math.floor((4 * storedOre) / storage);
    return Math.min(level, slotCount - 1);
}
/**
 * Which of an infantry absorber's ACTIVE slots is the one to draw.
 *
 * `ActiveAnim`/`ActiveAnimTwo` on a building that is `InfantryAbsorb=yes` with
 * `ExtraPower` are not two layers, they are the two looks of one occupancy
 * state - `[YAPOWR]` declares `YAPOWR_A` (empty) and `YAPOWR_B` (garrisoned),
 * which the C&C wiki's Bio Reactor gallery captions as "Active animation when
 * empty" / "when garrisoned" - and retail draws exactly one of them.
 * `BuildingClass::UpdateAnimations` (@0x4509D0:59-115): a passenger count below
 * 1 destroys slot 4 (`ActiveTwo`) and plays slot 3 (`Active`), a count of 1 or
 * more does the reverse. There is no per-man gradation - one man reads the same
 * as five.
 *
 * Retail's gate is FOUR conditions; this selector is the arm behind the two
 * that are ported into the caller (`ExtraPower > 0`, `InfantryAbsorb`). The
 * third, `CurrentBState != 0` - the swap does not run while the building is in
 * its construction state - is carried by the occupancy latch in
 * `Building.update` as `currentAnimType === IDLE`; the fourth, the byte at
 * `BuildingClass+0x6E4`, is UNIDENTIFIED - not checked and dismissed, just not
 * resolved yet. Lead, not a finding: the same byte gates `Type+0x1564` /
 * `Type+0x1568` in `BuildingClass_SetOwningHouse_0x448260.c:313,320`, which
 * reads like an active/powered flag. Nobody has confirmed that, and if it does
 * turn out to be one the `powered` term already in the caller covers it and the
 * divergence is nil.
 *
 * `slotCount` clamps in place of retail's fixed pair, so a modded absorber
 * declaring a single ACTIVE slot keeps drawing that one instead of addressing
 * past the end, and an empty family yields 0 rather than a negative index -
 * the same discipline as `refineryOreGaugeSlot`, whose empty-family case is
 * reachable through Yuri's Slave Miner.
 */
export function absorbActiveSlot(passengerCount: number, slotCount: number): number {
    return Math.max(0, Math.min(passengerCount < 1 ? 0 : 1, slotCount - 1));
}
/**
 * Frames per second for a buildup/unbuild sequence: the whole strip has to run
 * in `[General] BuildupTime` minutes, because that is exactly how long the sim
 * holds the building in `BuildStatus.BuildUp` (`WaitForBuildUpTask` ->
 * `WaitMinutesTask`). Both sides are then scaled by the same game-speed
 * multiplier — `Animation.update` multiplies this rate by it, and the sim's
 * ticks run at it — so the sequence ends on the tick the building goes Ready
 * at every speed setting.
 */
export function buildupAnimRate(frameCount: number, buildupTimeMinutes: number): number {
    return frameCount / (60 * buildupTimeMinutes);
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
                    // Retail `<Prop>PoweredSpecial` (anim record +0x43). A slot
                    // that declares it is ClearAnims'd while the building is
                    // offline for the PoweredSpecial reason -- a drain or a
                    // blackout -- and replayed when it comes back
                    // (BuildingClass::UpdatePowerAnims @0x4549B0, both branches).
                    // Stock art declares it on exactly three slots:
                    // [GAPOWR]/[NAPOWR]/[NANRCT] ActiveAnim.
                    animData.hideOnSpecialPowerLoss = config.getBool(propName + "PoweredSpecial", false);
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
        this.assignDepthRanks();
    }
    /**
     * Rank this building's layers by their retail sort key. The reference
     * renderer (ccmaps-net, credited in the README) builds one draw list per
     * building - body first, then the anims - and stable-sorts it by
     * `YSort - ZAdjust` (`BuildingDrawable.cs:71,187,330`), so only the ORDER
     * of the keys carries meaning, never their magnitude. The body's own key is
     * `NormalYSort - NormalZAdjust`, which no building declaring an anim sets,
     * hence rank 0: a layer at or above key 0 draws over the body (the stable
     * sort keeps the body first on a tie), one below it draws behind.
     *
     * BUILDUP/UNBUILD are excluded - they replace the body rather than layering
     * over it, and never share the screen with the other slots.
     */
    private assignDepthRanks(): void {
        const layered: BuildingAnimData[] = [];
        this.animsByType.forEach((anims, type) => {
            if (type !== AnimationType.BUILDUP && type !== AnimationType.UNBUILD) {
                layered.push(...anims);
            }
        });
        const keys = [...new Set(layered.map(animSortKey))].sort((a, b) => a - b);
        const behind = keys.filter((key) => key < 0);
        const inFront = keys.filter((key) => key >= 0);
        for (const anim of layered) {
            const key = animSortKey(anim);
            anim.depthRank = key < 0
                ? behind.indexOf(key) - behind.length
                : inFront.indexOf(key) + 1;
        }
    }
    /**
     * Drop every slot whose image did not resolve (`collectAnimShpFiles` skips
     * it with a warning). The renderable builds one object per surviving slot,
     * so the art props and the object lists stay index-for-index the same; a
     * slot kept here with no object behind it made `animObjects[type][i]`
     * undefined ([GAGAP] ActiveAnim=GAGAP_A has no shape in any retail archive).
     */
    retainResolved(shpFiles: Map<BuildingAnimData, unknown>): void {
        this.animsByType.forEach((anims, type) => {
            this.animsByType.set(type, anims.filter((anim) => shpFiles.has(anim)));
        });
        this.assignDepthRanks();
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
