import { STATIC_BODY_RENDER_ORDER } from "@/engine/renderable/entity/unit/bridgeRenderOrder";
import * as ShpBuilder from "@/engine/renderable/builder/ShpBuilder";
import { buildupTicksPerFrame } from "@/game/art/buildupTicks";
import { recoilOffset } from "@/engine/renderable/entity/building/recoilOffset";
import { gateFrame } from "@/engine/renderable/entity/building/gateFrame";
import * as DamageType from "@/engine/renderable/entity/building/DamageType";
import * as AnimationType from "@/engine/renderable/entity/building/AnimationType";
import * as OverlayUtils from "@/engine/gfx/OverlayUtils";
import * as GameObjectBuilding from "@/game/gameobject/Building";
import * as Animation from "@/engine/Animation";
import * as wallTypes from "@/game/map/wallTypes";
import * as Coords from "@/game/Coords";
import * as math from "@/util/math";
import * as AnimProps from "@/engine/AnimProps";
import * as WithPosition from "@/engine/renderable/WithPosition";
import * as ShpRenderable from "@/engine/renderable/ShpRenderable";
import * as ImageFinder from "@/engine/ImageFinder";
import { MissingImageError } from "@/engine/ImageFinder";
import * as DebugUtils from "@/engine/gfx/DebugUtils";
import * as MapSpriteTranslation from "@/engine/renderable/MapSpriteTranslation";
import * as BuildingAnimArtProps from "@/engine/renderable/entity/building/BuildingAnimArtProps";
import { BunkerAnimPhase, BUNKER_CLOSE_INDICES, bunkerPhaseTransition, bunkerSpecialVisibility } from "@/engine/renderable/entity/building/bunkerAnimState";
import { absorbActiveSlot, animDepthOffset, refineryOreGaugeSlot } from "@/engine/renderable/entity/building/BuildingAnimArtProps";
import { zShapeFixTileOffset } from "@/engine/renderable/entity/building/zShapeFix";
import { applyArtDepth } from "@/engine/renderable/entity/building/artDepth";
import * as typeGuard from "@/util/typeGuard";
import * as HighlightAnimRunner from "@/engine/renderable/entity/HighlightAnimRunner";
import * as TechnoRules from "@/game/rules/TechnoRules";
import * as AttackTrait from "@/game/gameobject/trait/AttackTrait";
import { PrismStage } from "@/game/gameobject/trait/PrismTrait";
import * as FactoryTrait from "@/game/gameobject/trait/FactoryTrait";
import * as UnitRepairTrait from "@/game/gameobject/trait/UnitRepairTrait";
import * as DeathType from "@/game/gameobject/common/DeathType";
import * as BuildingShpHelper from "@/engine/renderable/entity/building/BuildingShpHelper";
import * as ExtraLightHelper from "@/engine/renderable/entity/unit/ExtraLightHelper";
import { computeObjectTint, isNeutralTint } from "@/engine/renderable/entity/unit/ObjectTint";
import * as AlphaRenderable from "@/engine/renderable/AlphaRenderable";
import * as DebugRenderable from "@/engine/renderable/DebugRenderable";
import * as MathUtils from "@/engine/gfx/MathUtils";
import * as THREE from "three";
const d = ShpBuilder;
const p = DamageType;
const A = AnimationType;
const s = OverlayUtils;
const m = GameObjectBuilding;
const f = Animation;
const r = wallTypes;
const g = Coords;
const u = math;
const y = AnimProps;
const R = WithPosition;
const T = ShpRenderable;
const P = ImageFinder;
const v = DebugUtils;
const b = MapSpriteTranslation;
const I = BuildingAnimArtProps;
const i = typeGuard;
const k = HighlightAnimRunner;
const S = TechnoRules;
const w = AttackTrait;
const C = FactoryTrait;
const E = UnitRepairTrait;
const n = DeathType;
const N = BuildingShpHelper;
const x = ExtraLightHelper;
const o = AlphaRenderable;
const O = DebugRenderable;
const M = MathUtils;
const j = new Map()
    .set(A.AnimationType.PRODUCTION, A.AnimationType.IDLE)
    .set(A.AnimationType.BUILDUP, A.AnimationType.IDLE)
    .set(A.AnimationType.SPECIAL_DOCKING, A.AnimationType.IDLE)
    // The Grinder's SpecialAnim runs one pass ([YAGRND_B] LoopCount=1) and the
    // ActiveAnim comes back: retail replays it from BuildingClass's
    // anim-expired hook (@0x44E8F0, `if (Type->Grinding && expired ==
    // Anims[Special]) PlayNthAnim(Active)`), which is what this entry is.
    .set(A.AnimationType.SPECIAL_GRINDING, A.AnimationType.IDLE)
    .set(A.AnimationType.SPECIAL_REPAIR_START, A.AnimationType.SPECIAL_REPAIR_LOOP)
    .set(A.AnimationType.SPECIAL_REPAIR_LOOP, A.AnimationType.SPECIAL_REPAIR_END)
    .set(A.AnimationType.SPECIAL_REPAIR_END, A.AnimationType.IDLE)
    .set(A.AnimationType.SUPER_CHARGE_START, A.AnimationType.SUPER_CHARGE_LOOP)
    .set(A.AnimationType.SUPER_CHARGE_LOOP, A.AnimationType.SUPER_CHARGE_END)
    .set(A.AnimationType.SUPER_CHARGE_END, A.AnimationType.IDLE)
    .set(A.AnimationType.FACTORY_DEPLOYING, A.AnimationType.IDLE)
    .set(A.AnimationType.FACTORY_ROOF_DEPLOYING, A.AnimationType.IDLE);
const l = new Map()
    .set(A.AnimationType.SUPER_CHARGE_START, [
    A.AnimationType.SUPER,
    1,
])
    .set(A.AnimationType.SUPER_CHARGE_LOOP, [
    A.AnimationType.SUPER,
    2,
])
    .set(A.AnimationType.SUPER_CHARGE_END, [A.AnimationType.SUPER, 3])
    .set(A.AnimationType.SPECIAL_REPAIR_START, [
    A.AnimationType.SPECIAL,
    0,
])
    .set(A.AnimationType.SPECIAL_REPAIR_LOOP, [
    A.AnimationType.SPECIAL,
    1,
])
    .set(A.AnimationType.SPECIAL_REPAIR_END, [
    A.AnimationType.SPECIAL,
    2,
])
    .set(A.AnimationType.SPECIAL_DOCKING, [
    A.AnimationType.SPECIAL,
    0,
])
    .set(A.AnimationType.SPECIAL_SHOOT, [A.AnimationType.SPECIAL, 0])
    .set(A.AnimationType.SPECIAL_GRINDING, [
    A.AnimationType.SPECIAL,
    0,
])
    .set(A.AnimationType.FACTORY_DEPLOYING, [
    A.AnimationType.FACTORY_DEPLOYING,
    0,
])
    .set(A.AnimationType.FACTORY_UNDER_DOOR, [
    A.AnimationType.FACTORY_DEPLOYING,
    1,
])
    .set(A.AnimationType.FACTORY_ROOF_DEPLOYING, [
    A.AnimationType.FACTORY_ROOF_DEPLOYING,
    0,
])
    .set(A.AnimationType.FACTORY_UNDER_ROOF_DOOR, [
    A.AnimationType.FACTORY_ROOF_DEPLOYING,
    1,
]);
const warnedMissingSlots = new Set<string>();
const warnedGateFrames = new Set<string>();
export class Building {
    static lampTextures = new Map();
    gameObject: any;
    selectionModel: any;
    rules: any;
    art: any;
    imageFinder: any;
    voxels: any;
    voxelAnims: any;
    palette: any;
    animPalette: any;
    isoPalette: any;
    camera: any;
    lighting: any;
    debugFrame: any;
    gameSpeed: any;
    vxlBuilderFactory: any;
    useSpriteBatching: any;
    buildingImageDataCache: any;
    pipOverlay: any;
    worldSound: any;
    initialAnimType: any;
    animObjects: Map<any, any>;
    animations: Map<any, any>;
    animSounds: Map<any, any>;
    powered: boolean;
    specialPowerOnline: boolean;
    repairStopRequested: boolean;
    repairStartRequested: boolean;
    highlightAnimRunner: any;
    plugins: any[];
    objectArt: any;
    objectRules: any;
    type: any;
    paletteRemaps: any;
    lastOwnerColor: any;
    vxlExtraLight: any;
    shpExtraLight: any;
    baseVxlExtraLight: any;
    baseShpExtraLight: any;
    animArtProps: any;
    mainShpFile: any;
    bibShpFile: any;
    animShpFiles: any;
    shpFrameInfos: any;
    aggregatedImageData: any;
    withPosition: any;
    target: any;
    intersectTarget: any;
    placeholderObj: any;
    mainObj: any;
    bib: any;
    fireObjects: any;
    turretBuilders: any;
    turret: any;
    turretRot: any;
    private turretBody?: THREE.Object3D;
    private barrel?: THREE.Object3D;
    rubbleObj: any;
    rangeCircle: any;
    rangeCircleWrapper: any;
    spriteOffset: any;
    spriteWrap: any;
    muzzleAnims: any;
    currentAnimType: any;
    lastHasC4Charge: any;
    lastTinted: any;
    lastWarpedOut: any;
    lastAttackState: any;
    lastFactoryStatus: any;
    lastRepairStatus: any;
    lastSuperWeaponAlmostCharged: any;
    lastTurretFacing: any;
    lastTurretRotating: any;
    lastPowered: any;
    lastOccupiedState: any;
    bunkerAnimPhase?: BunkerAnimPhase;
    lastUnitsGround: number = 0;
    lastHealth: any;
    layersReplayed = false;
    lastWallType: any;
    lastOverpowered: any;
    renderableManager: any;
    ambientSound: any;
    turretRotateSound: any;
    poweredSound: any;
    constructor(e: any, t: any, i: any, r: any, s: any, a: any, n: any, o: any, l: any, c: any, h: any, u: any, d: any, g: any, p: any, m: any, f: any, y: any, T: any, v: any, b: any, S = A.AnimationType.IDLE, private readonly currentTick?: () => number) {
        this.gameObject = e;
        this.selectionModel = t;
        this.rules = i;
        this.art = r;
        this.imageFinder = s;
        this.voxels = n;
        this.voxelAnims = o;
        this.palette = l;
        this.animPalette = c;
        this.isoPalette = h;
        this.camera = u;
        this.lighting = d;
        this.debugFrame = g;
        this.gameSpeed = p;
        this.vxlBuilderFactory = m;
        this.useSpriteBatching = f;
        this.buildingImageDataCache = T;
        this.pipOverlay = v;
        this.worldSound = b;
        this.initialAnimType = S;
        this.animObjects = new Map();
        this.animations = new Map();
        this.animSounds = new Map();
        this.powered = true;
        // Retail's PoweredSpecial power-online state (BuildingClass::IsPoweredActive
        // @0x4555D0): true unless the owner is blacked out or one of the owner's
        // power producers is being drained. Only PoweredSpecial=yes buildings read it.
        this.specialPowerOnline = true;
        this.repairStopRequested = false;
        this.repairStartRequested = false;
        this.highlightAnimRunner = new k.HighlightAnimRunner(this.gameSpeed);
        this.plugins = [];
        this.objectArt = e.art;
        this.objectRules = e.rules;
        this.type = this.objectRules.name;
        this.paletteRemaps = [...this.rules.colors.values()].map((e) => this.palette.clone().remap(e));
        this.palette.remap(this.gameObject.owner.color);
        this.lastOwnerColor = this.gameObject.owner.color;
        this.updateBaseLight();
        this.vxlExtraLight = new THREE.Vector3().copy(this.baseVxlExtraLight);
        this.shpExtraLight = new THREE.Vector3().copy(this.baseShpExtraLight);
        var w = (this.animArtProps = new I.BuildingAnimArtProps());
        this.animArtProps.read(this.objectArt.art, this.art);
        let C;
        try {
            C = this.imageFinder.findByObjectArt(this.objectArt);
        }
        catch (e) {
            if (!(e instanceof MissingImageError))
                throw e;
            console.warn(e.message);
        }
        this.mainShpFile = C;
        let E;
        try {
            E = this.objectArt.bibShape
                ? this.imageFinder.find(this.objectArt.bibShape, this.objectArt.useTheaterExtension)
                : void 0;
        }
        catch (e) {
            if (!(e instanceof MissingImageError))
                throw e;
            console.warn(e.message);
        }
        this.bibShpFile = E;
        let x = new N.BuildingShpHelper(this.imageFinder);
        w = this.animShpFiles = x.collectAnimShpFiles(w as any, this.objectArt) as any;
        this.animArtProps.retainResolved(w);
        let O = (this.shpFrameInfos = x.getShpFrameInfos(this.objectArt, C, E, w as any)), M = this.buildingImageDataCache.get(this.gameObject.name);
        M ||
            ((M = y.aggregate(O.values(), `agg_${this.objectRules.name}.shp`)),
                this.buildingImageDataCache.set(this.gameObject.name, M)),
            (this.aggregatedImageData = M),
            (this.withPosition = new R.WithPosition());
    }
    /**
     * Lays the frame's object tint (ObjectTint.ts) over the extra light: the
     * brightness of the Iron Curtain / Force Shield pulse and of the airstrike
     * mark's pulse, and the [ColorAdd] colours of the mark and of the Force
     * Shield. The pulses move every simulation tick, so a tinted building is
     * recomputed every frame. `lightWritten` says the highlight block already
     * rewrote the extra light from the base this frame; otherwise the light
     * still holds the previous frame's tint and is taken back to the base
     * first. The frame after the tint ends restores the base the same way.
     */
    updateObjectTint(lightWritten: boolean) {
        const tint = computeObjectTint(this.gameObject, this.rules);
        const tinted = !isNeutralTint(tint);
        if (tinted || this.lastTinted) {
            if (!lightWritten) {
                this.vxlExtraLight.copy(this.baseVxlExtraLight);
                this.shpExtraLight.copy(this.baseShpExtraLight);
            }
            if (tinted) {
                x.ExtraLightHelper.applyObjectTintVxl(this.vxlExtraLight, tint);
                x.ExtraLightHelper.applyObjectTintShp(this.shpExtraLight, tint);
            }
        }
        this.lastTinted = tinted;
    }
    updateBaseLight() {
        (this.baseShpExtraLight = this.lighting
            .compute(this.objectArt.lightingType, this.gameObject.tile)
            .addScalar(-1)),
            // Voxel cell light (turrets): full per-tile multiplier
            // of the colour that voxels.vpl gives.
            (this.baseVxlExtraLight = this.lighting
                .compute(this.objectArt.lightingType, this.gameObject.tile));
    }
    updateLighting() {
        this.updateBaseLight(),
            this.vxlExtraLight.copy(this.baseVxlExtraLight),
            this.shpExtraLight.copy(this.baseShpExtraLight),
            this.plugins.forEach((e) => e.updateLighting?.());
    }
    get3DObject() {
        return this.target;
    }
    getIntersectTarget() {
        return this.intersectTarget;
    }
    updateIntersectTarget() {
        this.intersectTarget = [
            this.placeholderObj?.get3DObject(),
            this.mainObj?.getShapeMesh(),
            this.bib?.getShapeMesh(),
            ...[...this.animObjects.values()]
                .flat()
                .map((e) => e.getShapeMesh()),
        ].filter(i.isNotNullOrUndefined);
    }
    getUiName() {
        var e = this.plugins.reduce((e, t) => t.getUiNameOverride?.() ?? e, void 0);
        return void 0 !== e ? e : this.gameObject.getUiName();
    }
    create3DObject() {
        let t = this.get3DObject();
        if (!t) {
            (t = new THREE.Object3D()),
                (t.name = "building_" + this.type),
                (t.userData.id = this.gameObject.id),
                (this.target = t),
                (t.matrixAutoUpdate = false),
                (this.withPosition.matrixUpdate = true),
                this.withPosition.applyTo(this);
            var e = this.gameObject.rules.alphaImage;
            if (e) {
                var i = this.imageFinder.tryFind(e, false);
                if (i) {
                    let e = new o.AlphaRenderable(i, this.camera, new THREE.Vector2(0, (g.Coords.ISO_TILE_SIZE + 1) / 2));
                    e.create3DObject(), t.add(e.get3DObject());
                }
                else
                    console.warn(`<${this.objectRules.name}>: Alpha image "${e}" not found`);
            }
            // Invisible light posts render nothing at all — their light is cast
            // into the per-tile lighting (see WorldView lamp seeding), exactly
            // like the original engine. The old additive glow-sprite approach
            // (createLamp) washed out whole map areas to near-white.
            this.objectRules.isLightpost ||
                (this.createObjects(t),
                    this.updateIntersectTarget(),
                    this.pipOverlay &&
                        (this.pipOverlay.create3DObject(),
                            t.add(this.pipOverlay.get3DObject())),
                    this.updateImage(this.computeDamageType(this.gameObject.healthTrait.health)),
                    this.mainObj?.setExtraLight(this.shpExtraLight),
                    [...this.animObjects.values()].forEach((e) => {
                        e.forEach((e) => {
                            let t = this.animations.get(e);
                            t.props.getArt().has("UseNormalLight") ||
                                e.setExtraLight(this.shpExtraLight);
                        });
                    }),
                    this.bib?.setExtraLight(this.shpExtraLight),
                    this.turretBuilders?.forEach((e) => {
                        e instanceof d.ShpBuilder
                            ? e.setExtraLight(this.shpExtraLight)
                            : e.setExtraLight(this.vxlExtraLight);
                    }));
        }
    }
    createLamp(e) {
        var t = this.objectRules;
        let i = (1 + t.lightRedTint) * (1 + Math.abs(t.lightIntensity)) -
            1, r = (1 + t.lightGreenTint) *
            (1 + Math.abs(t.lightIntensity)) -
            1, s = (1 + t.lightBlueTint) * (1 + Math.abs(t.lightIntensity)) -
            1;
        var a = Math.max(i, r, s);
        1 < a && ((i /= a), (r /= a), (s /= a));
        let n = new THREE.Color(i, r, s).multiplyScalar(0.9);
        a = n.getHexString() as any;
        let o = Building.lampTextures.get(a);
        if (!o) {
            o = this.createLampTexture(a);
            Building.lampTextures.set(a, o);
        }
        (a = new THREE.MeshBasicMaterial({
            map: o,
            depthTest: false,
            depthWrite: false,
            transparent: true,
            blending: THREE.CustomBlending,
            blendEquation: 0 < t.lightIntensity
                ? THREE.AddEquation
                : THREE.ReverseSubtractEquation,
            blendSrc: THREE.DstColorFactor,
            blendDst: THREE.OneFactor,
        }) as any),
            (t = t.lightVisibility),
            (t = new THREE.PlaneGeometry(2 * t, 2 * t));
        let l = new THREE.Mesh(t, a as any);
        (l.rotation.x = -Math.PI / 2),
            (l.renderOrder = 999995),
            (l.matrixAutoUpdate = false),
            l.updateMatrix(),
            e.add(l);
    }
    createLampTexture(e) {
        let t = document.createElement("canvas");
        t.width = t.height = 32;
        let i = t.getContext("2d");
        (i.fillStyle = "black"), i.fillRect(0, 0, 32, 32);
        let r = i.createRadialGradient(16, 16, 0, 16, 16, 16);
        r.addColorStop(0, "#" + e),
            r.addColorStop(1, "black"),
            i.arc(16, 16, 16, 0, 2 * Math.PI),
            (i.fillStyle = r),
            i.fill();
        let s = new THREE.Texture(t);
        return (s.needsUpdate = true), s;
    }
    setPosition(e) {
        var t = this.gameObject.getFoundationCenterOffset();
        this.withPosition.setPosition(e.x - t.x, e.y, e.z - t.y);
    }
    getPosition() {
        return this.withPosition.getPosition();
    }
    registerPlugin(e) {
        this.plugins.push(e);
    }
    highlight() {
        this.plugins.some((e) => e.shouldDisableHighlight?.()) ||
            this.highlightAnimRunner.animate(2);
    }
    update(i) {
        if (!this.objectRules.isLightpost) {
            this.gameObject.isDestroyed ||
                void 0 !== this.currentAnimType ||
                this.setAnimation(this.initialAnimType, i),
                this.plugins.forEach((e) => e.update(i)),
                this.pipOverlay?.update(i);
            // Tank bunker: the wall state drives the SPECIAL pairs. Retail
            // changes no main-building frame for it, so this stays off the
            // garrison occupied-frame path below.
            this.objectRules.bunker &&
                !this.gameObject.isDestroyed &&
                this.updateBunkerAnimation(i);
            // Grinder: one pass of the grinding SpecialAnim per unit ground.
            // The trait counts rather than flags, so the edge is the count
            // moving; the IDLE transition in the j-map brings the ActiveAnim
            // back when the pass ends.
            const unitsGround = this.gameObject.grinderTrait?.getUnitsGround();
            if (unitsGround !== undefined &&
                unitsGround !== this.lastUnitsGround) {
                this.lastUnitsGround = unitsGround;
                !this.gameObject.isDestroyed &&
                    this.hasAnimation(A.AnimationType.SPECIAL_GRINDING) &&
                    this.setAnimation(A.AnimationType.SPECIAL_GRINDING, i);
            }
            var t = this.gameObject.c4ChargeTrait?.hasCharge();
            !this.gameObject.isDestroyed &&
                this.lastHasC4Charge !== t &&
                t &&
                ((this.lastHasC4Charge = t), this.highlight());
            var r = this.highlightAnimRunner.shouldUpdate();
            if (r) {
                this.highlightAnimRunner.tick(i);
                const highlight = this.highlightAnimRunner.getValue();
                x.ExtraLightHelper.multiplyVxl(this.vxlExtraLight, this.baseVxlExtraLight, this.lighting.getAmbientIntensity(), highlight);
                x.ExtraLightHelper.multiplyShp(this.shpExtraLight, this.baseShpExtraLight, highlight);
            }
            this.updateObjectTint(r);
            var a, n = this.gameObject.warpedOutTrait.isActive();
            if (n !== this.lastWarpedOut) {
                let t = (this.lastWarpedOut = n) ? 0.5 : 1;
                for (a of [
                    this.mainObj,
                    this.bib,
                    ...[...this.animObjects.values()].flat(),
                ])
                    a?.setOpacity(t);
                this.turretBuilders?.forEach((e) => e.setOpacity(t)),
                    this.placeholderObj?.setOpacity(t);
            }
            this.gameObject.isDestroyed ||
                ((o = this.gameObject.owner.color),
                    this.lastOwnerColor !== o &&
                        (this.palette.remap(o),
                            this.mainObj?.setPalette(this.palette),
                            [...this.animObjects.values()].forEach((e) => {
                                e.forEach((e) => e.setPalette(this.palette));
                            }),
                            this.bib?.setPalette(this.palette),
                            this.turretBuilders?.forEach((e) => e.setPalette(this.palette)),
                            this.placeholderObj?.setPalette(this.palette),
                            (this.lastOwnerColor = o))),
                this.updateFinishedAnimTransition(i),
                this.gameObject.isDestroyed ||
                    this.gameObject.buildStatus !==
                        m.BuildStatus.BuildDown ||
                    this.currentAnimType === A.AnimationType.UNBUILD ||
                    this.setAnimation(A.AnimationType.UNBUILD, i);
            // A charging prism supporter plays its firing anim like a FireUp:
            // retail BuildingClass::Mission_Attack 0x44ACF0 calls ClearAnims and
            // PlayAnim on the tower it recruits (gamemd.exe.asm:131996-132040).
            var o = this.gameObject.prismTrait?.stage === PrismStage.Slave
                ? w.AttackState.FireUp
                : this.gameObject.attackTrait?.attackState;
            if ((void 0 === this.lastAttackState ||
                (this.lastAttackState !== o &&
                    !this.gameObject.isDestroyed)) &&
                ((this.lastAttackState = o),
                    !this.gameObject.isDestroyed &&
                        this.hasAnimation(A.AnimationType.SPECIAL_SHOOT) &&
                        (o === w.AttackState.FireUp
                            ? this.setAnimation(A.AnimationType.SPECIAL_SHOOT, i)
                            : this.currentAnimType ===
                                A.AnimationType.SPECIAL_SHOOT &&
                                this.setAnimation(A.AnimationType.IDLE, i)),
                    o === w.AttackState.JustFired &&
                        this.objectArt.muzzleFlash)) {
                let e = this.createMuzzleFlashAnim(this.spriteOffset, this.renderableManager);
                e &&
                    (e.create3DObject(),
                        this.spriteWrap.add(e.get3DObject()),
                        (this.muzzleAnims = this.muzzleAnims || []),
                        this.muzzleAnims.push(e));
            }
            var l = this.gameObject.factoryTrait;
            if (l) {
                if (l.type === S.FactoryType.UnitType) {
                    this.gameObject.isDestroyed || this.updateFactoryDoorAnim(l, i);
                }
                else {
                    var c = l.status;
                    if (this.lastFactoryStatus !== c &&
                        !this.gameObject.isDestroyed) {
                        o = this.lastFactoryStatus;
                        this.lastFactoryStatus = c;
                        void 0 !== o &&
                            [
                                S.FactoryType.BuildingType,
                                S.FactoryType.NavalUnitType,
                            ].includes(l.type) &&
                            c === C.FactoryStatus.Delivering &&
                            this.hasAnimation(A.AnimationType.PRODUCTION) &&
                            this.setAnimation(A.AnimationType.PRODUCTION, i);
                    }
                }
            }
            c = this.gameObject.unitRepairTrait?.status;
            this.lastRepairStatus === c ||
                this.gameObject.isDestroyed ||
                ((d = this.lastRepairStatus),
                    (this.lastRepairStatus = c),
                    this.hasAnimation(A.AnimationType.SPECIAL_REPAIR_START) &&
                        (c === E.RepairStatus.Repairing
                            ? ((this.currentAnimType !==
                                A.AnimationType.SPECIAL_REPAIR_LOOP &&
                                this.currentAnimType !==
                                    A.AnimationType.SPECIAL_REPAIR_END) ||
                                (d as any) !== E.RepairStatus.Idle
                                ? this.setAnimation(A.AnimationType.SPECIAL_REPAIR_START, i)
                                : (this.repairStartRequested = true),
                                (this.repairStopRequested = false))
                            : (this.currentAnimType ===
                                A.AnimationType.SPECIAL_REPAIR_START
                                ? (this.repairStopRequested = true)
                                : this.endCurrentAnimation(),
                                (this.repairStartRequested = false))));
            this.updateSuperWeaponChargeAnim(i),
                this.repairStopRequested &&
                    this.currentAnimType ===
                        A.AnimationType.SPECIAL_REPAIR_LOOP &&
                    (this.endCurrentAnimation(),
                        (this.repairStopRequested = false)),
                this.repairStartRequested &&
                    this.currentAnimType === A.AnimationType.IDLE &&
                    (this.setAnimation(A.AnimationType.SPECIAL_REPAIR_START, i),
                        (this.repairStartRequested = false)),
                this.muzzleAnims && this.updateMuzzleAnims(i),
                // Outside the warp guard: the build-up ticks stand still by themselves.
                this.updateBuildupStrip(),
                n ||
                    (this.animations.forEach((e, t) => {
                        if (this.isSimulatedBuildup(t)) return;
                        switch (e.getState()) {
                            case f.AnimationState.STOPPED:
                                return;
                            case f.AnimationState.DELAYED:
                                e.update(i),
                                    (t.get3DObject().visible =
                                        e.getState() !== f.AnimationState.DELAYED);
                                break;
                            case f.AnimationState.NOT_STARTED:
                                e.start(i);
                            // falls through
                            case f.AnimationState.RUNNING:
                            default:
                                e.update(i);
                        }
                        t.setFrame(e.getCurrentFrame());
                    }),
                        this.animObjects.forEach((e, t) => {
                            let a = this.animArtProps.getByType(t);
                            e.forEach((t, e) => {
                                var i = a[e];
                                let r = this.animations.get(t);
                                var s = i.translucent, i = i.translucency;
                                if (s || 0 < i) {
                                    let e;
                                    (e = s
                                        ? ((s = r.props),
                                            1 - r.getCurrentFrame() / (s.end - s.start))
                                        : 1 - i),
                                        t.setOpacity(e);
                                }
                            });
                        })),
                this.toggleRangeCircleVisibility((this.gameObject.showWeaponRange ||
                    (this.selectionModel.isSelected() &&
                        -1 !== this.gameObject.rules.techLevel)) &&
                    !n);
            var h, u, c = (this.gameObject.wallTrait?.wallType !==
                this.lastWallType) as any, d = void 0 === this.lastOccupiedState ||
                this.lastOccupiedState !==
                    !!(this.gameObject.garrisonTrait ??
                        this.gameObject.absorbTrait)?.isOccupied(), g = void 0 === this.lastHealth ||
                this.lastHealth !== this.gameObject.healthTrait.health;
            (c || d || g) &&
                ((h = this.computeDamageType(this.gameObject.healthTrait.health)),
                    (g = g && h !== this.computeDamageType(this.lastHealth)),
                    g && this.lastHealth !== undefined && h !== p.DamageType.DESTROYED &&
                        this.setLayersReplayed(true),
                    (this.lastOccupiedState =
                        !!(this.gameObject.garrisonTrait ??
                            this.gameObject.absorbTrait)?.isOccupied()),
                    (this.lastHealth = this.gameObject.healthTrait.health),
                    (this.lastWallType = this.gameObject.wallTrait?.wallType),
                    (c || d || g) && this.updateImage(h),
                    // An absorber swaps its ACTIVE slot on the same latch: the
                    // body frame is not what changes when the Bio Reactor's men
                    // walk out, the ActiveAnim is.
                    //
                    // The IDLE test is retail's fourth gate condition
                    // (`CurrentBState != 0`, @0x4509D0:59-60 -- the swap does
                    // not run in the construction state) expressed in this
                    // engine's animation state, and it is the same guard
                    // setPowered and updateSpecialPowerAnims use: while a
                    // buildup or an unbuild owns the slots they must stay
                    // hidden, and setAnimation's own recompute picks the state
                    // up when the sequence hands them back. Without it the
                    // first tick of EVERY building (lastOccupiedState starts
                    // undefined) would redraw the ACTIVE family over its
                    // buildup strip.
                    //
                    // The destroyed term is part of the same condition, not a
                    // second guard: a destroyed building never LEAVES IDLE --
                    // setAnimation throws on zero health and
                    // updateFinishedAnimTransition early-returns on
                    // isDestroyed -- so the animation-state test alone does not
                    // exclude it, and NotifyDestroy empties the holder
                    // (AbsorbTrait's onDestroy, GarrisonTrait's) on the very
                    // tick updateImage(DESTROYED) hides the family. Without it
                    // the reactor's YAPOWR_A is drawn over its own rubble.
                    d &&
                        !this.gameObject.isDestroyed &&
                        this.currentAnimType === A.AnimationType.IDLE &&
                        (this.setActiveAnimationVisible(),
                            // 0x4509D0 makes the other Active slot on the swap, so it is the newest.
                            this.absorbSwapsActive() && this.setLayersReplayed(false)),
                    g &&
                        h === p.DamageType.DESTROYED &&
                        this.objectRules.explosion?.length &&
                        this.createExplosionAnims(this.renderableManager)),
                this.objectRules.turretRecoil && this.updateTurretRecoil(),
                this.gameObject.turretTrait &&
                    ((h = this.gameObject.turretTrait.facing) !==
                        this.lastTurretFacing &&
                        ((this.lastTurretFacing = h),
                            (this.turretRot.rotation.y = THREE.MathUtils.degToRad(h)),
                            this.turretRot.updateMatrix()),
                        (h = this.gameObject.turretTrait.isRotating() && !n),
                        this.lastTurretRotating !== h &&
                            ((this.lastTurretRotating = h),
                                (u = this.objectRules.turretRotateSound) &&
                                    (h && !this.gameObject.isDestroyed
                                        ? (this.turretRotateSound =
                                            this.worldSound?.playEffect(u, this.gameObject, this.gameObject.owner))
                                        : this.turretRotateSound?.stop()))),
                this.gameObject.poweredTrait &&
                    (this.gameObject.isDestroyed
                        ? this.poweredSound &&
                            (this.poweredSound.stop(),
                                (this.poweredSound = void 0))
                        : (u =
                            this.gameObject.poweredTrait.isPoweredOn() &&
                                !n) !== this.lastPowered &&
                            (this.setPowered(u, i),
                                (this.lastPowered = u),
                                this.poweredSound?.stop(),
                                (u = u
                                    ? this.gameObject.rules.workingSound
                                    : this.gameObject.rules.notWorkingSound) &&
                                    !n &&
                                    (this.poweredSound = this.worldSound?.playEffect(u, this.gameObject, this.gameObject.owner, 0.25))));
            // A door can move or stop without triggering updateImage above.
            if (this.gameObject.gateTrait && !this.gameObject.isDestroyed && !c && !d && !g) {
                this.updateMainObjFrame(false, this.computeDamageType(this.lastHealth));
            }
            this.updateSpecialPowerAnims();
        }
    }
    /**
     * Retail BuildingClass::UpdatePowerAnims @0x4549B0 branches on
     * IsPoweredActive @0x4555D0, whose PoweredSpecial arm is
     * `!(Owner->PowerBlackoutTimer.HasTimeLeft() || Owner->IsBeingDrained)`.
     *
     * `PowerTrait.isDrained()` is this engine's `HouseClass::IsBeingDrained`
     * (@0x508C30 sets it for a house with a drained building whose power output
     * is positive), and it is house-wide: draining ONE plant takes the working
     * animation off every `PoweredSpecial=yes` building the house owns, which is
     * what retail draws. A power plant is untouched by the ordinary brownout,
     * because its `Drain` is 0 and retail's low-power arm is gated on
     * `Powered && Drain > 0`.
     */
    updateSpecialPowerAnims() {
        if (!this.objectRules.poweredSpecial) {
            return;
        }
        const powerTrait = this.gameObject.owner.powerTrait;
        const online = !powerTrait ||
            (!powerTrait.isDrained() && !powerTrait.getBlackoutDuration());
        if (online !== this.specialPowerOnline) {
            this.specialPowerOnline = online;
            // Same guard as setPowered: while a buildup or a special sequence
            // owns the slots, setAnimation's own recompute picks the state up.
            if (this.currentAnimType === A.AnimationType.IDLE) {
                this.setActiveAnimationVisible();
            }
        }
    }
    createExplosionAnims(e) {
        var i = this.objectArt.foundation, r = this.objectRules.explosion;
        for (let a = 0; a < i.width; a++)
            for (let t = 0; t < i.height; t++) {
                var s = r[u.getRandomInt(0, r.length - 1)];
                e.createTransientAnim(s, (e) => {
                    e.setPosition(g.Coords.tile3dToWorld(a, t, 0).add(this.withPosition.getPosition()));
                });
            }
    }
    updateMuzzleAnims(t) {
        let i = this.muzzleAnims, r = [];
        i.forEach((e) => {
            e.update(t),
                e.isAnimFinished() &&
                    (this.spriteWrap.remove(e.get3DObject()),
                        e.dispose(),
                        r.push(e));
        }),
            r.forEach((e) => i.splice(i.indexOf(e), 1));
    }
    getNormalizedAnimType(e) {
        let t = 0, i = e;
        return l.has(e) && ([i, t] = l.get(e)), [i, t];
    }
    /**
     * The finished-animation hand-over: a slot whose `Animation` has reached
     * STOPPED moves the building on to that anim type's successor in the
     * transition table `j` (BUILDUP -> IDLE, SUPER_CHARGE_LOOP ->
     * SUPER_CHARGE_END -> IDLE, ...). An anim that loops forever
     * (`LoopCount=-1`) never reaches STOPPED, so its phase is persistent.
     *
     * Split out of `update` so the table can be driven with real `Animation`s
     * in a test instead of only through a full render frame.
     */
    updateFinishedAnimTransition(deltaTime) {
        if (this.gameObject.isDestroyed || !j.has(this.currentAnimType)) {
            return;
        }
        // The cleared ready slot has not finished the charge phase.
        if (this.currentAnimType === A.AnimationType.SUPER_CHARGE_LOOP &&
            !this.powered && this.usesSuperLowPower()) {
            return;
        }
        // Retail ends the build-up look with the mission, on the first tick of the last frame (c:63494).
        // The building viewer runs no simulation: there the strip ends by itself.
        if (this.currentTick && this.currentAnimType === A.AnimationType.BUILDUP
            ? this.gameObject.buildStatus !== m.BuildStatus.BuildUp
            : this.hasObjectWithStoppedAnimation(this.currentAnimType)) {
            this.setAnimation(j.get(this.currentAnimType), deltaTime);
        }
    }
    private isSimulatedBuildup(object): boolean {
        return !!this.currentTick && this.currentAnimType === A.AnimationType.BUILDUP &&
            this.animObjects.get(A.AnimationType.BUILDUP).includes(object);
    }
    /** The build-up strip shows the frame of the simulation's tick, whenever its first picture came. */
    private updateBuildupStrip(): void {
        if (!this.currentTick || this.currentAnimType !== A.AnimationType.BUILDUP) return;
        const { buildupTime } = this.rules.general;
        const elapsed = this.gameObject.getBuildupElapsed(buildupTime);
        for (const object of this.animObjects.get(A.AnimationType.BUILDUP)) {
            const animation = this.animations.get(object);
            animation.seek(Math.floor(elapsed / buildupTicksPerFrame(animation.props.frameCount, buildupTime)));
            object.setFrame(animation.getCurrentFrame());
        }
    }
    hasObjectWithStoppedAnimation(t) {
        var [i, r] = this.getNormalizedAnimType(t), list = this.animObjects.get(i);
        if (list && list.length > 0) {
            const clampedIndex = Math.min(r, list.length - 1);
            const animObj = list[clampedIndex];
            const anim = this.animations.get(animObj);
            if (anim && anim.getState() === f.AnimationState.STOPPED)
                return true;
        }
        return false;
    }
    computeDamageType(e) {
        if (!e)
            return p.DamageType.DESTROYED;
        let t;
        return ((t =
            e > 100 * this.rules.audioVisual.conditionYellow
                ? p.DamageType.NORMAL
                : e > 100 * this.rules.audioVisual.conditionRed
                    ? p.DamageType.CONDITION_YELLOW
                    : p.DamageType.CONDITION_RED),
            // Buildings carry one damaged frame: red shares it with yellow.
            // Occupiables switch to it at yellow too (retail behavior); the
            // occupied frame is handled separately in updateMainObjFrame.
            t === p.DamageType.CONDITION_RED &&
                (t -= 1),
            t);
    }
    updateImage(o) {
        let l = o === p.DamageType.DESTROYED;
        if (l) this.hideSuperLowPower();
        const occupied = this.gameObject.garrisonTrait?.isOccupied();
        l
            ? (this.objectRules.leaveRubble &&
                this.rubbleObj &&
                (this.rubbleObj.get3DObject().visible = true),
                this.mainObj && (this.mainObj.get3DObject().visible = false))
            : this.gameObject.wallTrait
                ? this.updateWallImage(this.gameObject.wallTrait.wallType, o)
                : this.updateMainObjFrame(!!occupied, o),
            this.bib &&
                (l && (this.bib.get3DObject().visible = false),
                    this.bib.setFrame(o !== p.DamageType.NORMAL ? 1 : 0)),
            this.turret && l && (this.turret.visible = false),
            this.animObjects.forEach((a, n) => {
                a.forEach((t, i) => {
                    if (n !== A.AnimationType.BUILDUP &&
                        n !== A.AnimationType.UNBUILD) {
                        l && a.forEach((e) => (e.get3DObject().visible = false));
                        let e = this.animations.get(t);
                        var r = o !== p.DamageType.NORMAL, s = this.animArtProps.getByType(n)[i];
                        if (A.isFactoryDoorAnim(n)) {
                            // No `<Door>Damaged` key exists in gamemd.exe: the
                            // damaged door is frame 1 of the same SHP.
                            this.pinFactoryDoorFrame(e.props, this.animShpFiles.get(s), r);
                            e.rewind();
                            return;
                        }
                        const healthyArt = n === A.AnimationType.ACTIVE && occupied && s.garrisonedArt
                            ? s.garrisonedArt : s.art;
                        !r || s.damagedArt
                            ? (e.props.setArt(r ? s.damagedArt : healthyArt),
                                e.rewind())
                            : console.warn(`<${this.gameObject.name}>: Missing damaged anim ${A.AnimationType[n]},` +
                                i);
                    }
                });
            });
        let r = o !== p.DamageType.NORMAL && !l;
        this.fireObjects.forEach((e) => {
            e.get3DObject().visible = r;
            let t = this.animations.get(e);
            t.rewind();
            var i = t.props.getArt().getString("StartSound");
            i && this.handleSoundChange(i, e, r, 0.15);
        });
    }
    /**
     * The war-factory door look, re-read on every draw as `BuildingClass::Draw`
     * does (gamemd.exe 0x43D348): the roof door while link 0 holds a JumpJet or
     * BalloonHover unit, the front door otherwise. Radio command 3 clears link 0
     * (0x65A8A0) when the tether drops, so a roof delivery closes through the
     * front pair. A factory without the chosen shape draws its body, which is
     * what `setAnimation` falls back to.
     *
     * Only the door look is ever closed here: an Unbuild that took over while
     * the door was open keeps running.
     */
    updateFactoryDoorAnim(factory, time) {
        const current = this.currentAnimType;
        const onDoor = A.isFactoryDoorAnim(current);
        if (!factory.isDoorOpen()) {
            onDoor && this.setAnimation(A.AnimationType.IDLE, time);
            return;
        }
        if (this.gameObject.buildStatus === m.BuildStatus.BuildDown) {
            return;
        }
        const door = A.factoryDoorAnimFor(factory.deliveringUnit?.rules);
        if (door !== current &&
            (onDoor || (current === A.AnimationType.IDLE && this.hasAnimation(door)))) {
            this.setAnimation(door, time);
        }
    }
    /** Holds a door layer on the one frame retail draws (see factoryDoorFrame). */
    pinFactoryDoorFrame(props, shpFile, damaged) {
        const frame = A.factoryDoorFrame(shpFile.numImages, damaged);
        props.start = props.end = props.loopStart = props.loopEnd = frame;
    }
    updateMainObjFrame(e, t) {
        const door = this.gameObject.gateTrait;
        let i = door
            ? gateFrame(door, door.getDoorProgress(this.currentTick?.() ?? 0), this.objectArt.gateStages, t !== p.DamageType.NORMAL)
            : e ? 2 : t;
        if (!this.mainShpFile || !this.mainObj)
            return;
        if (i >= this.shpFrameInfos.get(this.mainShpFile).frameCount) {
            const name = this.objectRules.name;
            if (!door || !warnedGateFrames.has(name)) {
                if (door)
                    warnedGateFrames.add(name);
                console.warn(`Building ${name} has damage frame ${i} (occupied=${e}, damageType=${p.DamageType[t]}) out of bounds`);
            }
            i = p.DamageType.NORMAL;
        }
        this.mainObj.setFrame(i);
    }
    updateWallImage(e, t) {
        var i;
        this.mainObj &&
            this.mainShpFile &&
            ((i =
                this.shpFrameInfos.get(this.mainShpFile).frameCount <
                    r.wallTypes.length
                    ? 1
                    : r.wallTypes.length),
                this.mainObj.setFrame(e + t * i));
    }
    createObjects(t) {
        var e = this.objectArt.foundation;
        this.debugFrame.value &&
            ((a = v.DebugUtils.createWireframe(e, this.objectArt.height) as any),
                t.add(a));
        let i = new b.MapSpriteTranslation(e.width, e.height);
        var { spriteOffset: r, anchorPointWorld: s } = i.compute() as any, a = (this.spriteOffset = this.computeSpriteAnchorOffset(r));
        let n = (this.spriteWrap = new THREE.Object3D());
        n.matrixAutoUpdate = false;
        let o = n, l = { ...a }, c = false;
        r = zShapeFixTileOffset(this.objectArt.zShapePointMove);
        if (r) {
            (o = new THREE.Object3D()),
                (o.matrixAutoUpdate = false),
                n.add(o),
                (c = true);
            let e = new b.MapSpriteTranslation(r.x, r.y);
            var { spriteOffset: h, anchorPointWorld: r } = e.compute() as any;
            (o.position.x = r.x),
                (o.position.z = r.y),
                o.updateMatrix(),
                (l.x += h.x),
                (l.y += h.y);
        }
        this.mainShpFile
            ? ((this.mainObj = this.createMainObject(this.mainShpFile, l, c)),
                this.mainObj.create3DObject(),
                this.mainObj.setBodyRenderOrder(STATIC_BODY_RENDER_ORDER),
                o.add(this.mainObj.get3DObject()),
                this.mainObj.getFlat() &&
                    (M.MathUtils.translateTowardsCamera(this.mainObj.get3DObject(), this.camera, +g.Coords.ISO_WORLD_SCALE),
                        this.mainObj.get3DObject().updateMatrix()))
            : ((this.placeholderObj = new O.DebugRenderable(e, this.objectArt.height, this.palette)),
                this.placeholderObj.setBatched(this.useSpriteBatching),
                this.useSpriteBatching &&
                    this.placeholderObj.setBatchPalettes(this.paletteRemaps),
                this.placeholderObj.create3DObject(),
                t.add(this.placeholderObj.get3DObject())),
            this.objectRules.leaveRubble &&
                ((this.rubbleObj = this.createRubbleObject(a)),
                    this.rubbleObj &&
                        (this.rubbleObj.setExtraLight(this.shpExtraLight),
                            this.rubbleObj.create3DObject(),
                            this.rubbleObj.setBodyRenderOrder(STATIC_BODY_RENDER_ORDER),
                            (this.rubbleObj.get3DObject().visible = false),
                            n.add(this.rubbleObj.get3DObject())));
        let u = this.createAnimObjects(l, c);
        if ((u.forEach((e) => {
            o.add(e);
        }),
            (this.fireObjects = this.createFireObjects(a)),
            this.fireObjects.forEach((e) => {
                n.add(e.get3DObject());
            }),
            this.objectRules.turret &&
                (({ turret: h, turretRot: e } = this.createTurretObject(a, s) as any),
                    (this.turret = h),
                    (this.turretRot = e),
                    n.add(this.turret)),
            this.bibShpFile)) {
            (this.bib = this.createBibObject(this.bibShpFile, a)),
                this.bib.create3DObject();
            this.bib.setBodyRenderOrder(STATIC_BODY_RENDER_ORDER);
            let e = this.bib.get3DObject();
            M.MathUtils.translateTowardsCamera(e, this.camera, -1),
                e.updateMatrix(),
                n.add(this.bib.get3DObject());
        }
        if (this.gameObject.primaryWeapon ||
            this.gameObject.rules.hasRadialIndicator) {
            a =
                this.gameObject.psychicDetectorTrait?.radiusTiles ??
                    this.gameObject.gapGeneratorTrait?.radiusTiles ??
                    this.gameObject.primaryWeapon?.range;
            if (a) {
                a = this.rangeCircle = this.createRangeCircle(a) as any;
                let e = (this.rangeCircleWrapper = new THREE.Object3D());
                (e.matrixAutoUpdate = false),
                    (e.position.x = s.x / 2),
                    (e.position.z = s.y / 2),
                    e.updateMatrix(),
                    (e.visible = false),
                    e.add(a as any),
                    t.add(e);
            }
        }
        (n.position.x = s.x),
            (n.position.z = s.y),
            n.updateMatrix(),
            t.add(n);
    }
    computeSpriteAnchorOffset(e) {
        var t = this.objectArt.getDrawOffset();
        return { x: e.x + t.x, y: e.y + t.y };
    }
    createMainObject(e, t, i = false) {
        let r = false;
        this.objectRules.turret &&
            "CAOUTP" !== this.objectRules.name &&
            (r = true);
        let s = T.ShpRenderable.factory(this.aggregatedImageData.file, this.palette, this.camera, t, this.objectArt.hasShadow, 0, !r, 0, i);
        return (s.setSize(e),
            s.setFrameOffset(this.aggregatedImageData.imageIndexes.get(e)),
            s.setBatched(this.useSpriteBatching),
            this.useSpriteBatching &&
                s.setBatchPalettes(this.paletteRemaps),
            s.setFlat(r),
            s);
    }
    createRubbleObject(t) {
        var i = this.mainShpFile;
        if (i) {
            let e = T.ShpRenderable.factory(this.aggregatedImageData.file, this.isoPalette, this.camera, t, this.objectArt.hasShadow);
            if ((e.setSize(i),
                !(this.shpFrameInfos.get(i).frameCount < 4)))
                return (e.setFrameOffset(this.aggregatedImageData.imageIndexes.get(i)),
                    e.setBatched(this.useSpriteBatching),
                    this.useSpriteBatching &&
                        e.setBatchPalettes([this.isoPalette]),
                    e.setFlat(true),
                    e.setFrame(3),
                    e);
            console.warn(`Building image ${this.objectArt.imageName} has no rubble frame (missing 4th frame)`);
        }
    }
    createAnimObjects(n, o) {
        let l = [];
        return (this.animArtProps.getAll().forEach((e, t) => {
            let i = [], r = 1;
            for (var s of e) {
                var a = this.animShpFiles.get(s);
                if (a) {
                    // SpriteUtils bakes this offset into the geometry. A slot
                    // index here would compete with the rank in applyAnimDepth.
                    const depth = this.objectRules.bunker || A.isFactoryDoorAnim(t) ? r++ : 1;
                    let e = this.createAnimObject(s, a, n, depth, o);
                    e && (l.push(e.get3DObject()), i.push(e));
                }
            }
            this.animObjects.set(t, i);
        }),
            l);
    }
    createFireObjects(n) {
        let o = [], l = 0;
        for (;;) {
            let e = this.objectArt.art.getString("DamageFireOffset" + l++);
            if (!e)
                break;
            var c = this.rules.audioVisual.fireNames, h = c[u.getRandomInt(0, c.length - 1)];
            let t;
            try {
                t = this.imageFinder.find(h, this.objectArt.useTheaterExtension);
            }
            catch (e) {
                if (e instanceof MissingImageError) {
                    console.warn(e.message);
                    continue;
                }
                throw e;
            }
            c = e.split(/\.|,/).filter((e) => "" !== e);
            let i = parseInt(c[0], 10), r = parseInt(c[1], 10);
            c = this.animPalette;
            // FIRE01..03 name no Layer, so retail draws them in the type's default layer 3, above
            // the building anims' Layer=ground.
            let s = new d.ShpBuilder(t, c, this.camera, g.Coords.ISO_WORLD_SCALE, true, this.animArtProps.getFireDepth());
            s.setOffset({ x: n.x + i, y: n.y + r });
            let a = new T.ShpRenderable(s);
            a.setBatched(this.useSpriteBatching),
                this.useSpriteBatching && a.setBatchPalettes([c]),
                a.create3DObject(),
                (a.get3DObject().visible = false);
            (h = this.art.getAnimation(h)),
                (h = new y.AnimProps(h.art, t));
            this.animations.set(a, new f.Animation(h, this.gameSpeed)),
                o.push(a);
        }
        return o;
    }
    createMuzzleFlashAnim(e, i) {
        if (this.objectArt.muzzleFlash?.length) {
            // The flash is the Anim= of the weapon that fired (retail
            // TechnoClass::Fire spawns the weapon's anim at the muzzle), never
            // a slot picked by the owner's side.
            var r: any = u.getRandomInt(0, this.objectArt.muzzleFlash.length - 1), s = this.objectArt.muzzleFlash[r], r = this.gameObject.attackTrait?.lastFiredWeapon;
            if (r) {
                r = r.rules.anim;
                if (r.length) {
                    r = r[u.getRandomInt(0, r.length - 1)];
                    let t = { x: e.x + s.x, y: e.y + s.y };
                    return i.createAnim(r, (e) => {
                        e.extraOffset = t;
                    }, true);
                }
            }
        }
    }
    createAnimObject(e, t, i, r, s) {
        var a = e.art;
        let n = new y.AnimProps(a, t);
        // AnimProps.frameCount is already the colour half of a shadowed strip,
        // which is what SPEC-BUILDUP-1 divides BuildupTime by.
        if (e.type === A.AnimationType.BUILDUP || e.type === A.AnimationType.UNBUILD) {
            if (this.gameObject.gateTrait) {
                // Gates share the body SHP. Only the first strip builds and sells.
                const count = this.objectArt.gateStages + 1;
                if (count > n.frameCount) {
                    console.warn(`Building ${this.objectRules.name} needs ${count} gate buildup frames, found ${n.frameCount}`);
                }
                n.frameCount = Math.min(count, n.frameCount);
                n.start = n.loopStart = 0;
                n.end = n.loopEnd = n.frameCount - 1;
                n.reverse = e.type === A.AnimationType.BUILDUP;
            }
            n.rate = y.AnimProps.defaultRate / buildupTicksPerFrame(n.frameCount, this.rules.general.buildupTime);
        }
        // A door is drawn by TechnoClass::DrawObject (0x705E00), which blits the
        // shadow half of whatever shape it gets; no art key gates it.
        const isDoor = A.isFactoryDoorAnim(e.type);
        isDoor && this.pinFactoryDoorFrame(n, t, false);
        var o = { x: i.x + e.offset.x, y: i.y + e.offset.y };
        let l = T.ShpRenderable.factory(this.aggregatedImageData.file, this.palette, this.camera, o, n.shadow || isDoor, 0, !e.flat, r, s && !e.flat);
        return (l.setSize(t),
            l.setFrameOffset(this.aggregatedImageData.imageIndexes.get(t)),
            l.setBatched(this.useSpriteBatching),
            this.useSpriteBatching &&
                l.setBatchPalettes(this.paletteRemaps),
            l.setFlat(e.flat),
            (e.translucent || 0 < e.translucency) &&
                l.setForceTransparent(true),
            l.create3DObject(),
            this.applyAnimDepth(l, e),
            this.animations.set(l, new f.Animation(n, this.gameSpeed)),
            l);
    }
    createBibObject(e, t) {
        let i = T.ShpRenderable.factory(this.aggregatedImageData.file, this.palette, this.camera, t, this.objectArt.hasShadow);
        return (i.setSize(e),
            i.setFrameOffset(this.aggregatedImageData.imageIndexes.get(e)),
            i.setBatched(this.useSpriteBatching),
            this.useSpriteBatching &&
                i.setBatchPalettes(this.paletteRemaps),
            i.setFlat(true),
            i);
    }
    private updateTurretRecoil() {
        if (!this.currentTick || this.gameObject.lastFireTick < 0) return;
        // ceiling: a new shot restarts at zero. Retail continues from the current
        // offset during recovery. No stock weapon reloads that fast.
        // currentTick already counts the tick just run. Retail updates the recoil before the mission that
        // fires (asm:1315789-1315792), so the frame of the shot shows no travel.
        const age = this.currentTick() - 1 - this.gameObject.lastFireTick;
        const r = this.objectRules;
        if (this.barrel) {
            this.setRecoil(this.barrel, recoilOffset(age, r.barrelTravel, r.barrelCompressFrames, r.barrelHoldFrames, r.barrelRecoverFrames));
        }
        if (this.turretBody) {
            this.setRecoil(this.turretBody, recoilOffset(age, r.turretTravel, r.turretCompressFrames, r.turretHoldFrames, r.turretRecoverFrames));
        }
    }
    private setRecoil(mesh: THREE.Object3D, offset: number) {
        const z = offset * mesh.scale.z; // one voxel model unit in leptons (VxlBuilder)
        if (mesh.position.z === z) return;
        mesh.position.z = z;
        mesh.updateMatrix();
    }
    createTurretObject(i, e) {
        this.turretBuilders = [];
        let r = new THREE.Object3D();
        r.matrixAutoUpdate = false;
        let s = new THREE.Object3D();
        s.matrixAutoUpdate = false;
        let a = this.objectRules.turretAnim;
        var n = {
            x: this.objectRules.turretAnimX,
            y: this.objectRules.turretAnimY,
        };
        let o;
        if (this.objectRules.turretAnimIsVoxel) {
            var l = !this.objectArt.noHva;
            let t = a.toLowerCase() + ".vxl";
            var c = this.voxels.get(t);
            if (c) {
                var h = l
                    ? this.voxelAnims.get(t.replace(".vxl", ".hva"))
                    : void 0;
                let e = this.vxlBuilderFactory.create(c, h, this.paletteRemaps, this.palette);
                this.turretBuilders.push(e),
                    (o = this.turretBody = e.build()),
                    // traverse, not children: VxlBuilder.build() puts the section
                    // meshes under a rotation container, so the direct children
                    // are that container and clearing castShadow on it does
                    // nothing -- the turret kept casting.
                    o.traverse((e) => (e.castShadow = false));
            }
            else
                console.warn(`Turret missing for building ${this.type}. Vxl file ${t} not found. `);
            if (a.toLowerCase().includes("tur")) {
                let i = t.replace("tur", "barl");
                h = this.voxels.get(i);
                if (h) {
                    var u = l
                        ? this.voxelAnims.get(i.replace(".vxl", ".hva"))
                        : void 0;
                    let e = this.vxlBuilderFactory.create(h, u, this.paletteRemaps, this.palette);
                    this.turretBuilders.push(e);
                    let t = this.barrel = e.build();
                    t.traverse((e) => (e.castShadow = false)),
                        s.add(t);
                }
            }
            u = g.Coords.screenDistanceToWorld(n.x, n.y);
            (r.position.x = -e.x + u.x), (r.position.z = -e.y + u.y);
        }
        else {
            let t;
            try {
                t = this.imageFinder.find(a, this.objectArt.useTheaterExtension);
            }
            catch (e) {
                if (!(e instanceof MissingImageError))
                    throw e;
                console.warn(e.message);
            }
            if (t) {
                let e = new d.ShpBuilder(t, this.palette, this.camera, g.Coords.ISO_WORLD_SCALE, true, 2);
                e.setBatched(this.useSpriteBatching),
                    this.useSpriteBatching &&
                        e.setBatchPalettes(this.paletteRemaps),
                    this.turretBuilders.push(e),
                    e.setOffset({ x: i.x + n.x, y: i.y + n.y }),
                    (o = e.build());
            }
        }
        // TurretAnimZAdjust is an art key like a slot's ZAdjust, so it goes
        // through the same rule as applyAnimDepth: colour geometry only, never
        // a shadow (the shadow blit at 0x422CA0 ignores the anim's ZAdjust and
        // takes -2 - ZCoordToScreenY(GetHeight())). No shadow mesh is passed
        // because the turret has none to pass: the SHP branch is a bare
        // ShpBuilder, which draws no shadow half at all, and the voxel branch
        // clears castShadow. Whoever gives the turret a shadow passes that mesh
        // as the fourth argument here.
        return (o && s.add(o),
            r.add(s),
            applyArtDepth(r, this.camera, -(this.objectRules.turretAnimZAdjust +
                this.objectRules.turretAnimY /
                    Math.cos(this.camera.rotation.y)) * g.Coords.ISO_WORLD_SCALE),
            { turret: r, turretRot: s });
    }
    createRangeCircle(e) {
        var t = e * g.Coords.getWorldTileSize();
        let i = this.gameObject.owner.color, r = s.OverlayUtils.createGroundCircle(t, i.asHex());
        return (r.matrixAutoUpdate = false), r.updateMatrix(), r;
    }
    toggleRangeCircleVisibility(e) {
        var t;
        this.rangeCircleWrapper &&
            ((this.rangeCircleWrapper.visible = e),
                (t = this.gameObject.overpoweredTrait?.isOverpowered()) !==
                    this.lastOverpowered &&
                    ((this.lastOverpowered = t),
                        this.rangeCircle &&
                            (this.rangeCircleWrapper.remove(this.rangeCircle),
                                this.rangeCircle.material.dispose(),
                                this.rangeCircle.geometry.dispose()),
                        (t =
                            this.gameObject.overpoweredTrait?.getWeapon()?.range) &&
                            ((this.rangeCircle = this.createRangeCircle(t)),
                                this.rangeCircleWrapper.add(this.rangeCircle))));
    }
    /**
     * Per-prop <Prop>ZAdjust / <Prop>YSort; see animDepthOffset for the units.
     * Only a building that draws a unit of its own inside its footprint — the
     * tank bunker — sorts its layers against that occupant's plane. For every
     * other building the keys order the building's own layers and nothing else,
     * so handing them the occupant plane pushed the layer half a foundation
     * BEHIND the body, which is what made the power plants look dead.
     */
    applyAnimDepth(renderable, animData) {
        const depth = A.isFactoryDoorAnim(animData.type)
            ? A.factoryDoorLayerDepth(animData.type, animData.flat)
            : animDepthOffset(animData, this.objectRules.bunker
                ? this.gameObject.getFoundationCenterOffset?.()
                : undefined, this.layersReplayed);
        if (!depth) {
            return;
        }
        // Colour half only - see applyArtDepth for the retail shadow rule.
        applyArtDepth(renderable.get3DObject(), this.camera, depth, renderable.getShadowMesh?.());
    }
    private setLayersReplayed(replayed: boolean) {
        if (this.objectRules.bunker || !!this.layersReplayed === replayed) return;
        this.layersReplayed = replayed;
        for (const [type, objects] of this.animObjects) {
            if (A.isFactoryDoorAnim(type) || A.animReplacesBuildingSprite(type)) continue;
            const slots = this.animArtProps.getByType(type);
            for (const [index, object] of objects.entries()) {
                const slot = slots[index];
                const delta = animDepthOffset(slot, undefined, replayed) -
                    animDepthOffset(slot, undefined, !replayed);
                if (delta) applyArtDepth(object.get3DObject(), this.camera, delta, object.getShadowMesh?.());
            }
        }
    }
    /**
     * Tank bunker wall state → which of the four SPECIAL slots are shown. The
     * open pair holds its LoopCount=-1 tail while manned; the closing pair runs
     * once on release and is then hidden.
     */
    updateBunkerAnimation(time) {
        const specials = this.animObjects.get(A.AnimationType.SPECIAL);
        if (!specials?.length) {
            return;
        }
        const closeObj = specials[BUNKER_CLOSE_INDICES[0]];
        const closeFinished = !!closeObj &&
            this.animations.get(closeObj).getState() === f.AnimationState.STOPPED;
        const { phase, changed } = bunkerPhaseTransition(this.bunkerAnimPhase, !!this.gameObject.tankBunkerTrait?.areWallsUp(), closeFinished);
        if (!changed) {
            return;
        }
        this.bunkerAnimPhase = phase;
        bunkerSpecialVisibility(phase).forEach((visible, index) => {
            if (index >= specials.length) {
                return;
            }
            this.setAnimationVisibility(A.AnimationType.SPECIAL, visible, index);
            if (visible) {
                this.animations.get(specials[index]).start(time);
            }
        });
    }
    setAnimationVisibility(e, i, t = -1) {
        let r = this.animObjects.get(e);
        if (void 0 === r)
            throw new Error(`Missing animObjects for animType "${A.AnimationType[e]}"`);
        if (-1 !== t) {
            if (t >= r.length) {
                // The art declares no such slot (or its image never resolved).
                // Skip it, and say so once per building type and anim type.
                const key = `${this.objectRules?.name}:${A.AnimationType[e]}`;
                if (!warnedMissingSlots.has(key)) {
                    warnedMissingSlots.add(key);
                    console.warn(`[Building] ${this.objectRules?.name} has no ${A.AnimationType[e]} anim slot ${t} (${r.length} declared); skipping it.`);
                }
                return;
            }
            r = [r[t]];
        }
        for (var s of r) {
            s.get3DObject().visible = i;
            let e = this.animations.get(s).props.getArt(), t = e.getString("Report");
            (t = t || e.getString("StartSound")),
                t && this.handleSoundChange(t, s, i);
        }
    }
    private absorbSwapsActive(): boolean {
        return !!this.objectRules.infantryAbsorb && this.objectRules.extraPower > 0 &&
            this.animArtProps.getByType(A.AnimationType.ACTIVE).length > 1;
    }
    setActiveAnimationVisible() {
        const anims = this.animArtProps.getByType(A.AnimationType.ACTIVE);
        // A refinery's ACTIVE family is one ore gauge, not a stack of layers:
        // exactly one lamp is drawn, the one refineryOreGaugeSlot picks. Every
        // other building shows its whole ACTIVE family at once (the war
        // factories, the shipyards and GAAIRC all declare more than one).
        //
        // Ore this refinery is holding: retail buffers a harvester's load in
        // the building ([GAREFN] Storage=200) and converts it to credits over
        // the following seconds, and that buffer is what the gauge reads. This
        // engine pays the load straight into the house the moment a harvester
        // finishes unloading (ReturnOreTask.onTick), so a refinery holds
        // nothing and the gauge sits on the empty lamp — which is the one
        // retail draws for an empty refinery. Feed the buffer in here when the
        // sim grows one.
        const storedOre = 0;
        // An infantry absorber's ACTIVE family is the same single-visible-slot
        // mechanism with a different source for the index: [YAPOWR] holds
        // ActiveAnim=YAPOWR_A for the empty reactor and ActiveAnimTwo=YAPOWR_B
        // for the garrisoned one, and retail swaps between them on the
        // passenger count (BuildingClass::UpdateAnimations @0x4509D0:59-115).
        // Retail's gate is four conditions; the two ported here are
        // ExtraPower > 0 && InfantryAbsorb, the third (CurrentBState != 0) is
        // the IDLE test on the latch in `update`, the fourth is on the spec
        // page. Keyed on the rules flags,
        // not on the section name, though [YAPOWR] is the only stock building
        // that qualifies with more than one ACTIVE slot; a one-slot absorber
        // has nothing to swap to and keeps the whole-family path.
        const gaugeSlot = this.absorbSwapsActive()
            ? absorbActiveSlot(this.gameObject.absorbTrait?.getPassengerCount() ?? 0, anims.length)
            // Yuri's Slave Miner is refinery-flagged with an empty ACTIVE
            // family, so the gauge is skipped on an empty list rather than the
            // whole branch being gated on the flag.
            : this.objectRules.refinery && anims.length
                ? refineryOreGaugeSlot(storedOre, this.objectRules.storage, anims.length)
                : undefined;
        // Retail's SECOND power test, unrelated to the house's brownout: a
        // `PoweredSpecial=yes` building (the four power plants and nothing else
        // in stock rules) goes power-offline while its owner is blacked out or
        // a Floating Disc is draining one of the owner's power producers. Its
        // `<Prop>PoweredSpecial` slots are then ClearAnims'd and the `LowPower`
        // family is played in their place -- BuildingClass::UpdatePowerAnims
        // @0x4549B0, both branches. This is exactly why the plants carry
        // `ActiveAnimPowered=false`: the brownout must not stop them, a drain must.
        const specialPowerLost = !!this.objectRules.poweredSpecial && !this.specialPowerOnline;
        anims.forEach(({ showWhenUnpowered, hideOnSpecialPowerLoss }, index) => {
            this.setAnimationVisibility(A.AnimationType.ACTIVE, (this.powered || showWhenUnpowered) &&
                !(specialPowerLost && hideOnSpecialPowerLoss) &&
                (gaugeSlot === undefined || index === gaugeSlot), index);
        });
        // Retail removes the anim object rather than hiding it, so it must not
        // keep advancing out of sight either.
        this.animObjects.get(A.AnimationType.ACTIVE).forEach((animObject, index) => {
            if (!anims[index]?.hideOnSpecialPowerLoss) {
                return;
            }
            const animation = this.animations.get(animObject);
            if (!animation) {
                return;
            }
            if (specialPowerLost) {
                animation.pause();
            }
            else if (!(anims[index].pauseWhenUnpowered && !this.powered)) {
                // The two power rules are independent in retail (the Powered
                // arm runs in UpdateAnimationSlots, the PoweredSpecial arm in
                // UpdatePowerAnims) and either can hold the anim down, so
                // coming back from a drain must not override a live brownout.
                // No stock slot carries both keys; [GAPOWR]/[NAPOWR]/[NANRCT]
                // pair ActiveAnimPoweredSpecial=true with ActiveAnimPowered=false.
                animation.unpause();
            }
        });
        // [NANRCT] is the only stock building with a LowPower family; every
        // other PoweredSpecial plant simply loses its ActiveAnim.
        if (this.animObjects.get(A.AnimationType.LOW_POWER)?.length) {
            this.setAnimationVisibility(A.AnimationType.LOW_POWER, specialPowerLost);
        }
    }
    /**
     * Retail's ChargedAnimTime arm: the dish rises in the last
     * `60 * ChargedAnimTime` seconds of the super weapon's timer, and lowers
     * again once the shot has reset it.
     *
     * A building holding NO super weapon does not sit on the shut dish: ModEnc,
     * ChargedAnimTime -- "this timer does not actually check whether the super
     * weapon exists ... if there is no super weapon from the start, the building
     * will directly enter the SuperAnimThree phase immediately after finishing
     * buildup". That state is reached by a captured superweapon building and by
     * every one of them in a superweapons-off lobby (SuperWeaponTrait
     * .addSuperWeaponToPlayerIfNeeded grants nothing there), so reading it the
     * other way freezes a Psychic Dominator's dish shut for the whole match.
     *
     * `lastSuperWeaponAlmostCharged` carries both edges: entering the weaponless
     * loop records `true`, so a weapon appearing later (a recapture, a gift)
     * reads as leaving the charge window and ends the loop -- the dish lowers
     * and shuts, which is where a charging building belongs.
     */
    updateSuperWeaponChargeAnim(deltaTime) {
        if (this.gameObject.isDestroyed ||
            !this.hasAnimation(A.AnimationType.SUPER_CHARGE_START)) {
            return;
        }
        const superWeapon = this.gameObject.superWeaponTrait?.getSuperWeapon(this.gameObject);
        if (!superWeapon) {
            // From IDLE only: the building must finish its Buildup first, and
            // the loop is entered once rather than restarted every frame.
            //
            // ceiling: entered once, so the phase is only persistent while the
            // SuperAnimThree slot loops forever. Every stock superweapon
            // building's does -- artmd.ini LoopCount=-1 in [GACSPH_G],
            // [GAWETH_G] ([GAWEAT] Image=GAWETH), [NAIRON_G], [NAMISL_G],
            // [YAGNTC_G] and [YAPPET_G], read from retail's artmd.ini
            // 2026-09-05 -- so `Animation` never reaches STOPPED and the
            // finished-anim table (SUPER_CHARGE_LOOP -> SUPER_CHARGE_END ->
            // IDLE, `j` above, driven by updateFinishedAnimTransition) never
            // fires. A mod whose SuperAnimThree carries a finite LoopCount
            // would open the dish once, play SuperAnimFour and shut for good,
            // because this latch blocks the re-entry. Upgrade path if that ever
            // matters: re-enter from IDLE whenever the building is weaponless
            // (drop the latch on this arm) -- harmless under stock art, since
            // IDLE is never reached again. Pinned by BuildingSuperAnim.test.ts,
            // "the weaponless dish never leaves the loop".
            if (this.currentAnimType === A.AnimationType.IDLE &&
                true !== this.lastSuperWeaponAlmostCharged &&
                this.hasAnimation(A.AnimationType.SUPER_CHARGE_LOOP)) {
                this.lastSuperWeaponAlmostCharged = true;
                this.setAnimation(A.AnimationType.SUPER_CHARGE_LOOP, deltaTime);
            }
            return;
        }
        const almostCharged = superWeapon.getTimerSeconds() <=
            60 * this.objectRules.chargedAnimTime;
        if (almostCharged !== this.lastSuperWeaponAlmostCharged) {
            this.lastSuperWeaponAlmostCharged = almostCharged;
            if (almostCharged) {
                this.setAnimation(A.AnimationType.SUPER_CHARGE_START, deltaTime);
            }
            else {
                this.endCurrentAnimation();
            }
        }
    }
    // UpdateAnimationSlots (0x4547C0) checks Powered before PoweredEffect.
    private usesSuperLowPower(): boolean {
        const slot = this.animArtProps.getByType(A.AnimationType.SUPER)[2];
        return !!slot?.poweredEffect && !slot.pauseWhenUnpowered &&
            this.objectRules.powered && this.objectRules.power < 0;
    }
    private hideSuperLowPower() {
        const low = this.animObjects.get(A.AnimationType.SUPER_LOW_POWER)?.[0];
        if (low) {
            this.setAnimationVisibility(A.AnimationType.SUPER_LOW_POWER, false);
            this.animations.get(low).stop();
        }
    }
    private playSuperLoop(time: number) {
        const loop = this.animObjects.get(A.AnimationType.SUPER)[2];
        this.setAnimationVisibility(A.AnimationType.SUPER, this.powered, 2);
        if (this.powered) {
            this.hideSuperLowPower();
            this.animations.get(loop).start(time);
        }
        else {
            this.animations.get(loop).stop();
            const low = this.animObjects.get(A.AnimationType.SUPER_LOW_POWER)?.[0];
            if (low) {
                this.setAnimationVisibility(A.AnimationType.SUPER_LOW_POWER, true);
                this.animations.get(low).start(time);
            }
        }
    }
    setPowered(r, time = 0) {
        this.powered = r;
        if (this.currentAnimType === A.AnimationType.IDLE) {
            this.setActiveAnimationVisible();
        }
        if (this.objectRules.superWeapon && this.hasAnimation(A.AnimationType.SUPER)) {
            if (this.usesSuperLowPower()) {
                if (this.currentAnimType === A.AnimationType.SUPER_CHARGE_LOOP &&
                    !this.gameObject.isDestroyed && this.gameObject.healthTrait.health) {
                    this.playSuperLoop(time);
                }
            }
            else if (this.animArtProps.getByType(A.AnimationType.SUPER)[2]?.pauseWhenUnpowered !== false) {
                const loop = this.animations.get(this.animObjects.get(A.AnimationType.SUPER)[2]);
                r ? loop?.unpause() : loop?.pause();
            }
        }
        // The ActiveAnim family runs on its own power rule and is NOT part of
        // the SUPER family the branch above pauses: retail's Powered arm
        // (BuildingClass::UpdateAnimationSlots) stops every slot whose art
        // leaves `<Prop>Powered` at its default of yes, and [YAPPET] and the
        // five other superweapon buildings all do. Letting the SUPER branch
        // stand in for it left their lights blinking through a brownout.
        this.animObjects
            .get(A.AnimationType.ACTIVE)
            .forEach((e, t) => {
            let i = this.animations.get(e);
            i &&
                (!r &&
                    this.animArtProps.getByType(A.AnimationType.ACTIVE)[t]
                        .pauseWhenUnpowered
                    ? i.pause()
                    : i.unpause());
        });
    }
    hasAnimation(e) {
        return (e === A.AnimationType.IDLE ||
            (([e] = this.getNormalizedAnimType(e)),
                this.animObjects.has(e) && !!this.animObjects.get(e).length));
    }
    setAnimation(e, t) {
        if (!this.gameObject.healthTrait.health)
            throw new Error("We can't switch building animation for a destroyed building");
        const ended = this.currentAnimType;
        this.hideSuperLowPower();
        switch ((this.hasAnimation(e) || (e = A.AnimationType.IDLE),
            (this.currentAnimType = e),
            this.setAnimationVisibility(A.AnimationType.IDLE, false),
            // A bunker's SPECIAL pairs are owned by updateBunkerAnimation:
            // SPECIAL_SHOOT falls through to IDLE here every time the dug-in
            // tank fires, which would otherwise slam the open bunker shut.
            this.objectRules.bunker ||
                this.setAnimationVisibility(A.AnimationType.SPECIAL, false),
            this.setAnimationVisibility(A.AnimationType.PRODUCTION, false),
            this.setAnimationVisibility(A.AnimationType.SUPER, false),
            this.setAnimationVisibility(A.AnimationType.BUILDUP, false),
            this.setAnimationVisibility(A.AnimationType.UNBUILD, false),
            this.setAnimationVisibility(A.AnimationType.FACTORY_DEPLOYING, false),
            this.setAnimationVisibility(A.AnimationType.FACTORY_ROOF_DEPLOYING, false),
            this.setActiveAnimationVisible(),
            this.mainObj &&
                (this.mainObj.get3DObject().visible = !A.animHidesBuildingBody(e)),
            this.bib &&
                (this.bib.get3DObject().visible = !A.animReplacesBuildingSprite(e)),
            this.turret &&
                (this.turret.visible = !A.animReplacesBuildingSprite(e)),
            e)) {
            case A.AnimationType.PRODUCTION:
                this.setLayersReplayed(false);
                this.setAnimationVisibility(A.AnimationType.PRODUCTION, true),
                    this.animObjects
                        .get(A.AnimationType.PRODUCTION)
                        .forEach((e) => {
                        this.animations.get(e).start(t);
                    });
                break;
            case A.AnimationType.BUILDUP:
                this.setAnimationVisibility(A.AnimationType.ACTIVE, false),
                    this.setAnimationVisibility(A.AnimationType.BUILDUP, true),
                    this.animObjects
                        .get(A.AnimationType.BUILDUP)
                        .forEach((e) => {
                        this.animations.get(e).start(t);
                    });
                break;
            case A.AnimationType.UNBUILD:
                this.setAnimationVisibility(A.AnimationType.ACTIVE, false),
                    this.setAnimationVisibility(A.AnimationType.UNBUILD, true),
                    this.animObjects
                        .get(A.AnimationType.UNBUILD)
                        .forEach((e) => {
                        this.animations.get(e).start(t);
                    });
                break;
            case A.AnimationType.FACTORY_DEPLOYING:
                if (this.hasAnimation(A.AnimationType.FACTORY_DEPLOYING) &&
                    this.objectRules.factory) {
                    this.setAnimationVisibility(A.AnimationType.FACTORY_DEPLOYING, true),
                        this.animObjects
                            .get(A.AnimationType.FACTORY_DEPLOYING)
                            .forEach((e) => {
                            this.animations.get(e).start(t);
                        });
                    break;
                }
            // falls through
            case A.AnimationType.FACTORY_ROOF_DEPLOYING:
                if (this.hasAnimation(A.AnimationType.FACTORY_ROOF_DEPLOYING) &&
                    this.objectRules.factory) {
                    this.setAnimationVisibility(A.AnimationType.FACTORY_ROOF_DEPLOYING, true),
                        this.animObjects
                            .get(A.AnimationType.FACTORY_ROOF_DEPLOYING)
                            .forEach((e) => {
                            this.animations.get(e).start(t);
                        });
                    break;
                }
            // falls through
            case A.AnimationType.SPECIAL_REPAIR_START:
            case A.AnimationType.SPECIAL_REPAIR_LOOP:
            case A.AnimationType.SPECIAL_REPAIR_END:
            case A.AnimationType.SPECIAL_DOCKING:
                if (this.hasAnimation(A.AnimationType.SPECIAL) &&
                    ((e === A.AnimationType.SPECIAL_DOCKING &&
                        this.objectRules.refinery) ||
                        (e !== A.AnimationType.SPECIAL_DOCKING &&
                            this.objectRules.unitRepair))) {
                    var [i, r] = this.getNormalizedAnimType(e);
                    this.setAnimationVisibility(i, true, r);
                    {
                        const list = this.animObjects.get(i);
                        r = list[Math.min(r, list.length - 1)];
                    }
                    this.setLayersReplayed(false);
                    this.animations.get(r).start(t);
                    break;
                }
            // falls through
            case A.AnimationType.SPECIAL_SHOOT:
                if (this.objectRules.isBaseDefense) {
                    this.setAnimationVisibility(A.AnimationType.ACTIVE, false);
                    var [r, s] = this.getNormalizedAnimType(e);
                    this.setAnimationVisibility(r, true, s);
                    {
                        const list = this.animObjects.get(r);
                        s = list[Math.min(s, list.length - 1)];
                    }
                    this.setLayersReplayed(false);
                    this.animations.get(s).start(t);
                    break;
                }
            case A.AnimationType.SPECIAL_GRINDING:
                if (this.objectRules.grinding &&
                    this.hasAnimation(A.AnimationType.SPECIAL)) {
                    // Retail's grind pass, @0x519630 (infantry) and @0x739EC0
                    // (vehicle), both gated on BuildingTypeClass Grinding:
                    // ClearAnims(Active) then PlayNthAnim(Special). The
                    // ActiveAnim comes back with the IDLE transition above,
                    // when the one pass has run out.
                    this.setAnimationVisibility(A.AnimationType.ACTIVE, false);
                    this.setLayersReplayed(false);
                    const [grindType, grindSlot] = this.getNormalizedAnimType(e);
                    this.setAnimationVisibility(grindType, true, grindSlot);
                    const grindObjects = this.animObjects.get(grindType);
                    this.animations
                        .get(grindObjects[Math.min(grindSlot, grindObjects.length - 1)])
                        .start(t);
                    break;
                }
            // falls through
            case A.AnimationType.SUPER_CHARGE_START:
            case A.AnimationType.SUPER_CHARGE_LOOP:
            case A.AnimationType.SUPER_CHARGE_END:
                if (this.objectRules.superWeapon &&
                    this.hasAnimation(A.AnimationType.SUPER)) {
                    if (e === A.AnimationType.SUPER_CHARGE_LOOP && this.usesSuperLowPower()) {
                        this.setLayersReplayed(false);
                        this.playSuperLoop(t);
                        break;
                    }
                    var [s, a] = this.getNormalizedAnimType(e);
                    this.setAnimationVisibility(s, true, a);
                    {
                        const list = this.animObjects.get(s);
                        a = list[Math.min(a, list.length - 1)];
                    }
                    this.setLayersReplayed(false);
                    const animation = this.animations.get(a);
                    animation.start(t);
                    if (e === A.AnimationType.SUPER_CHARGE_LOOP && !this.powered &&
                        this.animArtProps.getByType(s)[2]?.pauseWhenUnpowered) {
                        animation.pause();
                    }
                    break;
                }
            // falls through
            case A.AnimationType.IDLE:
            default:
                // Which slot retail creates last when a pass ends. Buildup: 0x445F80 places
                // Idle, then Active. Grinding: 0x44E8F0 makes Active again. Production:
                // the same function makes Idle again, so Idle comes out on top. Repair: 0x451B40
                // makes Idle when the last pass has run out.
                if (ended === A.AnimationType.BUILDUP || ended === A.AnimationType.SPECIAL_GRINDING) {
                    this.setLayersReplayed(false);
                }
                else if (ended === A.AnimationType.PRODUCTION ||
                    ended === A.AnimationType.SPECIAL_REPAIR_START ||
                    ended === A.AnimationType.SPECIAL_REPAIR_LOOP ||
                    ended === A.AnimationType.SPECIAL_REPAIR_END) {
                    this.setLayersReplayed(true);
                }
                (this.currentAnimType = A.AnimationType.IDLE),
                    this.objectRules.superWeapon &&
                        this.hasAnimation(A.AnimationType.SUPER)
                        ? (this.setAnimationVisibility(A.AnimationType.SUPER, true, 0),
                            (a = this.animObjects.get(A.AnimationType.SUPER)[0]),
                            this.setLayersReplayed(false),
                            this.animations.get(a).start(t))
                        : (this.setAnimationVisibility(A.AnimationType.IDLE, true),
                            this.animObjects
                                .get(A.AnimationType.IDLE)
                                .forEach((e) => {
                                this.animations.get(e).start(t);
                            }));
        }
    }
    doWithAnimation(e, i) {
        var [t, r] = this.getNormalizedAnimType(e);
        let s = this.animObjects.get(t);
        if (void 0 === s)
            throw new Error(`Missing animObjects for anim type "${A.AnimationType[t]}"`);
        t !== e && (s = [s[r]]),
            s.forEach((e, t) => {
                i(this.animations.get(e), e);
            });
    }
    doWithCurrentAnimation(e) {
        this.doWithAnimation(this.currentAnimType, e);
    }
    endCurrentAnimation() {
        this.doWithCurrentAnimation((e) => e.endLoop());
    }
    handleSoundChange(e, t, i, r = 1) {
        if (i) {
            var s;
            (this.animSounds.has(t) &&
                this.animSounds.get(t).isPlaying()) ||
                ((s = this.worldSound?.playEffect(e, this.gameObject, this.gameObject.owner, r)) &&
                    this.animSounds.set(t, s));
        }
        else {
            let e = this.animSounds.get(t);
            e && e.isLoop && (e.stop(), this.animSounds.delete(t));
        }
    }
    onCreate(t) {
        (this.renderableManager = t),
            this.plugins.forEach((e) => e.onCreate(t)),
            this.objectRules.ambientSound &&
                (this.ambientSound = this.worldSound?.playEffect(this.objectRules.ambientSound, this.gameObject, void 0, 0.25)),
            this.pipOverlay?.onCreate(t);
    }
    onRemove(t) {
        if (((this.renderableManager = void 0),
            this.plugins.forEach((e) => e.onRemove(t)),
            this.animSounds.forEach((e) => e.stop()),
            this.ambientSound?.stop(),
            this.turretRotateSound?.stop(),
            this.poweredSound?.stop(),
            this.gameObject.isDestroyed))
            // A crushed wall is a cell overlay in retail and goes without an animation (0x480CB0).
            return this.gameObject.deathType === n.DeathType.Temporal ||
                this.gameObject.deathType === n.DeathType.None ||
                (this.objectRules.wall && this.gameObject.deathType === n.DeathType.Crush)
                ? void 0
                : void (this.objectRules.explosion?.length &&
                    this.createExplosionAnims(t));
    }
    dispose() {
        this.plugins.forEach((e) => e.dispose()),
            this.pipOverlay?.dispose(),
            this.placeholderObj?.dispose(),
            this.mainObj?.dispose(),
            this.rubbleObj?.dispose(),
            this.bib?.dispose(),
            this.fireObjects?.forEach((e) => e.dispose()),
            this.turretBuilders?.forEach((e) => e.dispose()),
            [...(this.animObjects?.values() ?? [])].forEach((e) => e.forEach((e) => e.dispose()));
    }
}
