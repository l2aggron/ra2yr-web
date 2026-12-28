import type { Anim } from "./Anim";
import type { DeployerTrait } from "@/game/gameobject/trait/DeployerTrait";
import { magnetronWaves } from "@/engine/renderable/fx/MagnetronWave";
import { AirborneShadow } from "./unit/AirborneShadow";
import { cloakOpacity } from "@/engine/renderable/entity/plugin/ObjectCloakPlugin";
import { isSubmerged } from "@/game/cloakVisibility";
import { CloakState, CloakVisualLevel } from "@/game/gameobject/trait/CloakableTrait";
import * as LiangBarsky from "liang-barsky";
import * as GameVehicle from "@/game/gameobject/Vehicle";
import * as Coords from "@/game/Coords";
import * as WithPosition from "@/engine/renderable/WithPosition";
import * as DebugUtils from "@/engine/gfx/DebugUtils";
import * as ShpRenderable from "@/engine/renderable/ShpRenderable";
import * as ImageFinder from "@/engine/ImageFinder";
import { MissingImageError } from "@/engine/ImageFinder";
import * as MapSpriteTranslation from "@/engine/renderable/MapSpriteTranslation";
import * as Animation from "@/engine/Animation";
import * as AnimProps from "@/engine/AnimProps";
import * as IniSection from "@/data/IniSection";
import * as SimpleRunner from "@/engine/animation/SimpleRunner";
import * as MathUtils from "@/util/math";
import * as SpeedType from "@/game/type/SpeedType";
import * as HighlightAnimRunner from "@/engine/renderable/entity/HighlightAnimRunner";
import * as VeteranLevel from "@/game/gameobject/unit/VeteranLevel";
import * as HarvesterTrait from "@/game/gameobject/trait/HarvesterTrait";
import * as DeathType from "@/game/gameobject/common/DeathType";
import * as FacingUtil from "@/game/gameobject/unit/FacingUtil";
import * as ZoneType from "@/game/gameobject/unit/ZoneType";
import { bridgeBucketIfChanged, BridgeBucketMemo, DeckNeighbourhood, setBucketRenderOrder } from "@/engine/renderable/entity/unit/bridgeRenderOrder";
import * as GameSpeed from "@/game/GameSpeed";
import * as BoxIntersectObject3D from "@/engine/renderable/entity/BoxIntersectObject3D";
import * as RotorHelper from "@/engine/renderable/entity/unit/RotorHelper";
import * as DeployedVoxelClass from "@/engine/renderable/entity/unit/deployedVoxelClass";
import * as ExtraLightHelper from "@/engine/renderable/entity/unit/ExtraLightHelper";
import { computeObjectTint, isNeutralTint, TintedObject } from "@/engine/renderable/entity/unit/ObjectTint";
import * as DebugRenderable from "@/engine/renderable/DebugRenderable";
import * as GfxMathUtils from "@/engine/gfx/MathUtils";
import * as THREE from "three";
import { GattlingTrait } from "@/game/gameobject/trait/GattlingTrait";
const o = LiangBarsky;
const a = GameVehicle;
const S = Coords;
const y = WithPosition;
const n = DebugUtils;
const p = ShpRenderable;
const m = ImageFinder;
const f = MapSpriteTranslation;
const w = Animation;
const C = AnimProps;
const E = IniSection;
const x = SimpleRunner;
const h = MathUtils;
const s = SpeedType;
const T = HighlightAnimRunner;
const O = VeteranLevel;
const r = HarvesterTrait;
const l = DeathType;
const c = FacingUtil;
const M = ZoneType;
const u = GameSpeed;
const d = BoxIntersectObject3D;
const g = RotorHelper;
const A = ExtraLightHelper;
const b = DebugRenderable;
const R = GfxMathUtils;
const k = DeployedVoxelClass;
let I: any;
enum SquidGrabAnimType {
    Grab = 0,
    Shake1 = 1,
    Shake2 = 2
}
I = SquidGrabAnimType;
interface GameObjectInterface extends TintedObject {
    id: string;
    rules: any;
    art: any;
    owner: {
        color: any;
    };
    tile: any;
    tileElevation: number;
    onBridge: boolean;
    direction: number;
    spinVelocity: number;
    zone: any;
    isMoving: boolean;
    isFiring: boolean;
    isDestroyed: boolean;
    isSpawned: boolean;
    position: {
        worldPosition: any;
    };
    moveTrait: {
        velocity: any;
    };
    warpedOutTrait: {
        isActive(): boolean;
    };
    cloakableTrait?: {
        getCloakState(): CloakState;
        getVisualLevel(): CloakVisualLevel;
    };
    rocking?: {
        facing: number;
        angle: number;
        seq: number;
    };
    parasiteableTrait?: {
        isInfested(): boolean;
        getParasite(): {
            rules: {
                organic: boolean;
            };
            owner: {
                color: any;
            };
        } | null;
    };
    tilterTrait?: {
        tilt: {
            yaw: number;
            pitch: number;
        };
    };
    turretTrait?: {
        facing: number;
    };
    turretNo: number;
    veteranLevel: any;
    harvesterTrait?: any;
    deployerTrait?: Pick<DeployerTrait, "isDeployed" | "getDeployTransition">;
    airSpawnTrait?: {
        availableSpawns: number;
    };
    explodes: boolean;
    deathType: any;
    isSinker: boolean;
    isVehicle(): boolean;
    getUiName(): string;
    name: string;
}
/**
 * Poses every voxel builder's multi-frame HVA sections for this frame.
 * Default: the wall clock. A gattling follows retail UnitClass::DrawAsVXL
 * 0x73B4A0 (gamemd.exe.c:681127-681137, :681371, :681403): the turret is drawn
 * at TechnoClass+0x148 mod frames (the trait's barrel counter, ticked in
 * UpdateTechnoFiring 0x736DF0) and the barrel at frame 0. Read-only on the sim.
 * ceiling: a non-gattling turret HVA stays on the wall clock; retail steps it
 * from +0x148 only on fire error OK/REARM (asm:1417329-1417337).
 */
export function driveHvaBuilders(vehicle: any, nowMs: number): void {
    const exclude: Set<string> = (vehicle.rotorSectionNames ??= new Set((vehicle.objectArt?.rotors ?? []).map((rotor: any) => rotor.name)));
    // Looked up once: Traits.find allocates (filter()[0]) and this runs per render frame.
    if (vehicle.gattlingTrait === undefined) vehicle.gattlingTrait = vehicle.gameObject?.traits?.find(GattlingTrait) ?? null;
    const gattling = vehicle.gattlingTrait;
    const turrets: any[] = gattling ? vehicle.turretVxlBuilders ?? [] : [];
    const barrels: any[] = gattling ? vehicle.barrelVxlBuilders ?? [] : [];
    for (const builder of vehicle.vxlBuilders) {
        if (turrets.includes(builder)) {
            builder.applyHvaFrame?.(gattling.getBarrelCounter(), exclude);
        }
        else if (barrels.includes(builder)) {
            builder.applyHvaFrame?.(0, exclude);
        }
        else {
            builder.updateHvaAnimation?.(nowMs, exclude);
        }
    }
}

export class Vehicle {
    gameObject: GameObjectInterface;
    rules: any;
    art: any;
    imageFinder: any;
    voxels: any;
    voxelAnims: any;
    palette: any;
    camera: any;
    lighting: any;
    debugFrame: any;
    gameSpeed: any;
    selectionModel: any;
    vxlBuilderFactory: any;
    useSpriteBatching: boolean;
    pipOverlay: any;
    worldSound: any;
    rotorSpeeds: number[] = [];
    vxlBuilders: any[] = [];
    highlightAnimRunner: any;
    plugins: any[] = [];
    objectRules: any;
    objectArt: any;
    label: string;
    paletteRemaps: any[];
    lastOwnerColor: any;
    baseVxlExtraLight: any;
    baseShpExtraLight: any;
    vxlExtraLight: any;
    shpExtraLight: any;
    withPosition: any;
    target?: any;
    posObj?: any;
    tiltObj?: any;
    dirWrapObj?: any;
    mainObj?: any;
    rockingTiltObj?: any;
    private airborneShadow?: AirborneShadow;
    private deployAnim?: Anim;
    // undefined before the first update, null between transitions.
    private lastDeployReverse?: boolean | null;
    bodyVxlBuilder?: any;
    turretVxlBuilders: any[] = [];
    barrelVxlBuilders: any[] = [];
    mainVxl?: any;
    noSpawnAltVxl?: any;
    harvesterAltVxl?: any;
    turret?: any;
    allTurrets?: any[];
    barrel?: any;
    deployedTurret?: any;
    deployedBarrel?: any;
    rotors?: any[];
    shpRenderable?: any;
    placeholder?: any;
    shpAnimRunner?: any;
    chargeTurretRunner?: any;
    currentTurretIdx: number = 0;
    lastDirection?: number;
    lastDirectionDelta?: number;
    lastVeteranLevel?: any;
    lastElevation?: number;
    lastLightTile?: any;
    barrelPitch?: number;
    rotorSectionNames?: Set<string>;
    lastTinted?: boolean;
    lastRobotOffline?: boolean;
    lastCloakOpacity?: number;
    lastCloakState?: CloakState;
    lastRockingSeq?: number;
    lastSquidGrabbed?: boolean;
    lastTilt?: {
        yaw: number;
        pitch: number;
    };
    lastTurretFacing?: number;
    lastMoving?: boolean;
    lastFiring?: boolean;
    lastBridgeRenderOrder?: number;
    bridgeOrderMemo: BridgeBucketMemo = {};
    deckNeighbourhood?: DeckNeighbourhood;
    destroyStartTime?: number;
    sinkWakeAnims: any[] = [];
    squidGrabAnim?: any;
    rockingPoint?: any;
    rockingAxis?: any;
    renderableManager?: any;
    ambientSound?: any;
    resolveObjectRemove?: () => void;
    constructor(e, t, i, r, s, a, n, o, l, c, h, u, d, g, p, m, f, deckNeighbourhood?: DeckNeighbourhood) {
        (this.gameObject = e),
            (this.rules = t),
            // The art collection, for art entries other than this object's own
            // (the deployed UnloadingClass entry's TurretOffset).
            (this.art = i),
            (this.imageFinder = r),
            (this.voxels = a),
            (this.voxelAnims = n),
            (this.palette = o),
            (this.camera = l),
            (this.lighting = c),
            (this.debugFrame = h),
            (this.gameSpeed = u),
            (this.selectionModel = d),
            (this.vxlBuilderFactory = g),
            (this.useSpriteBatching = p),
            (this.pipOverlay = m),
            (this.worldSound = f),
            (this.deckNeighbourhood = deckNeighbourhood),
            (this.rotorSpeeds = []),
            (this.vxlBuilders = []),
            (this.turretVxlBuilders = []),
            (this.barrelVxlBuilders = []),
            (this.highlightAnimRunner = new T.HighlightAnimRunner(this.gameSpeed)),
            (this.plugins = []),
            (this.objectRules = e.rules),
            (this.objectArt = e.art),
            (this.label = "vehicle_" + this.objectRules.name),
            (this.paletteRemaps = [...this.rules.colors.values()].map((e) => this.palette.clone().remap(e))),
            this.palette.remap(this.gameObject.owner.color),
            (this.lastOwnerColor = this.gameObject.owner.color),
            this.updateBaseLight(),
            (this.vxlExtraLight = new THREE.Vector3().copy(this.baseVxlExtraLight)),
            (this.shpExtraLight = new THREE.Vector3().copy(this.baseShpExtraLight)),
            (this.withPosition = new y.WithPosition());
    }
    updateBaseLight() {
        (this.baseShpExtraLight = this.lighting
            .compute(this.objectArt.lightingType, this.gameObject.tile, this.gameObject.tileElevation)
            .addScalar(-1)
            .addScalar(this.rules.audioVisual.extraUnitLight)),
            // Voxel cell light: the full per-tile multiplier (ambient + level +
            // lamps, tinted) of the colour that voxels.vpl gives, see
            // paletteFullLightFragment.
            (this.baseVxlExtraLight = this.lighting
                .compute(this.objectArt.lightingType, this.gameObject.tile, this.gameObject.tileElevation)
                .addScalar(this.rules.audioVisual.extraUnitLight));
        if (this.gameObject.robotControlTrait?.isOffline()) {
            // Shut-down robot tanks render at half brightness. SHP extra light
            // is a delta around 0; VXL extra light is the cell multiplier.
            this.baseShpExtraLight.addScalar(1).multiplyScalar(0.5).addScalar(-1);
            this.baseVxlExtraLight.multiplyScalar(0.5);
        }
    }
    registerPlugin(e) {
        this.plugins.push(e);
    }
    updateLighting() {
        this.plugins.forEach((e) => e.updateLighting?.()),
            this.updateBaseLight(),
            this.vxlExtraLight.copy(this.baseVxlExtraLight),
            this.shpExtraLight.copy(this.baseShpExtraLight),
            this.applyObjectTint();
    }
    /**
     * Lays the object tint (ObjectTint.ts: the Iron Curtain's brightness
     * pulse, IronCurtainColor, BerserkColor) over the extra light, which the
     * caller has just written from the base.
     */
    applyObjectTint(tint = computeObjectTint(this.gameObject, this.rules)) {
        if (!isNeutralTint(tint)) {
            A.ExtraLightHelper.applyObjectTintVxl(this.vxlExtraLight, tint);
            A.ExtraLightHelper.applyObjectTintShp(this.shpExtraLight, tint);
        }
    }
    get3DObject() {
        return this.target;
    }
    create3DObject() {
        let e = this.get3DObject();
        e ||
            ((e = new d.BoxIntersectObject3D(new THREE.Vector3(1, 1 / 3, 1).multiplyScalar(S.Coords.LEPTONS_PER_TILE))),
                (e.name = this.label),
                (e.userData.id = this.gameObject.id),
                (this.target = e),
                (e.matrixAutoUpdate = !1),
                (this.withPosition.matrixUpdate = !0),
                this.withPosition.applyTo(this),
                this.createObjects(e),
                this.updateBridgeRenderOrder(),
                this.vxlBuilders.forEach((e) => e.setExtraLight(this.vxlExtraLight)),
                this.shpRenderable?.setExtraLight(this.shpExtraLight),
                this.pipOverlay &&
                    (this.pipOverlay.create3DObject(),
                        this.posObj?.add(this.pipOverlay.get3DObject())));
    }
    updateClippingPlanes(e, t = !1) {
        if (t ||
            (this.objectRules.naval && !this.objectRules.underwater)) {
            var i = S.Coords.tileHeightToWorld(e);
            let t = [new THREE.Plane(new THREE.Vector3(0, 1, 0), -i)];
            this.vxlBuilders.forEach((e) => e.setClippingPlanes(t));
        }
    }
    getIntersectTarget() {
        return this.target;
    }
    getUiName() {
        var e = this.plugins.reduce((e, t) => t.getUiNameOverride?.() ?? e, void 0);
        return void 0 !== e ? e : this.gameObject.getUiName();
    }
    setPosition(e) {
        this.withPosition.setPosition(e.x, e.y, e.z);
    }
    getPosition() {
        return this.withPosition.getPosition();
    }
    highlight() {
        this.plugins.some((e) => e.shouldDisableHighlight?.()) ||
            (this.highlightAnimRunner.animation.getState() !==
                w.AnimationState.RUNNING &&
                this.highlightAnimRunner.animate(2));
    }
    update(i, r = 0) {
        let highlightIntensity = 0;
        this.plugins.forEach((e) => e.update(i)),
            this.pipOverlay?.update(i),
            this.updateBridgeRenderOrder(),
            this.gameObject.veteranLevel !== this.lastVeteranLevel &&
                (this.gameObject.veteranLevel === O.VeteranLevel.Elite &&
                    void 0 !== this.lastVeteranLevel &&
                    this.highlightAnimRunner.animate(30),
                    (this.lastVeteranLevel = this.gameObject.veteranLevel));
        // Refresh cell lighting on any tile change (not just elevation) so
        // lamp pools follow units moving horizontally, as in retail.
        var e = this.gameObject.tile.z + this.gameObject.tileElevation, t = void 0 === this.lastElevation || this.lastElevation !== e || this.lastLightTile !== this.gameObject.tile;
        t &&
            ((this.lastElevation = e),
                (this.lastLightTile = this.gameObject.tile),
                this.updateBaseLight(),
                this.updateClippingPlanes(this.gameObject.tile.z));
        // The tint's pulse moves every simulation tick, so a tinted vehicle
        // rewrites its light every frame; the frame after the tint ends
        // rewrites it once more, back to the base.
        var tint = computeObjectTint(this.gameObject, this.rules), s = !isNeutralTint(tint), a = this.lastTinted;
        this.lastTinted = s;
        var ro = !!this.gameObject.robotControlTrait?.isOffline(), roChanged = ro !== this.lastRobotOffline;
        (this.lastRobotOffline = ro), roChanged && this.updateBaseLight();
        var n = this.highlightAnimRunner.shouldUpdate();
        const cloak = this.gameObject.cloakableTrait;
        const state = cloak?.getCloakState() ?? CloakState.Uncloaked;
        const opacity = Math.min(cloakOpacity(cloak?.getVisualLevel()), this.gameObject.warpedOutTrait.isActive() ? 0.5 : 1);
        if (state !== this.lastCloakState || opacity !== this.lastCloakOpacity) {
            this.lastCloakState = state;
            this.lastCloakOpacity = opacity;
            const casts = state === CloakState.Uncloaked;
            this.shpRenderable?.setOpacity(opacity);
            this.shpRenderable?.setFlat(isSubmerged(this.gameObject));
            this.shpRenderable?.setShadowVisible(casts);
            for (const builder of this.vxlBuilders) {
                builder.setOpacity(opacity);
                if (!this.airborneShadow) builder.setShadow(casts);
            }
            this.placeholder?.setOpacity(opacity);
        }
        if ((t || a || s || n || roChanged) &&
            (n && this.highlightAnimRunner.tick(i),
                (highlightIntensity = n ? this.highlightAnimRunner.getValue() : 0),
                A.ExtraLightHelper.multiplyVxl(this.vxlExtraLight, this.baseVxlExtraLight, this.lighting.getAmbientIntensity(), highlightIntensity as any),
                A.ExtraLightHelper.multiplyShp(this.shpExtraLight, this.baseShpExtraLight, highlightIntensity as any),
                this.applyObjectTint(tint),
            this.gameObject.isDestroyed && this.resolveObjectRemove)) {
            if ((this.squidGrabAnim &&
                (this.posObj?.remove(this.squidGrabAnim.get3DObject()),
                    this.squidGrabAnim.dispose(),
                    (this.squidGrabAnim = void 0)),
                this.destroyStartTime || (this.destroyStartTime = i),
                this.isSinker())) {
                var d: any = (i - this.destroyStartTime) / 3e3, g: any = 1 <= d;
                g
                    ? (this.mainObj.visible = !1)
                    : (this.objectRules.naval &&
                        (this.mainObj.rotation.x = (Math.PI / 4) * d),
                        (this.mainObj.position.y =
                            -16 * S.Coords.ISO_WORLD_SCALE * d),
                        (this.mainObj.position.z =
                            8 * S.Coords.ISO_WORLD_SCALE * d),
                        this.mainObj.updateMatrix());
                let e = !1;
                this.sinkWakeAnims.forEach((e) => e.update(i)),
                    this.sinkWakeAnims.filter((e) => !e.isAnimFinished())
                        .length ||
                        (this.sinkWakeAnims.forEach((e) => this.get3DObject().remove(e.get3DObject())),
                            (this.sinkWakeAnims.length = 0),
                            (e = !0)),
                    g && e && this.resolveObjectRemove();
            }
        }
        else if (!this.gameObject.warpedOutTrait.isActive()) {
            let e = (Math.floor(this.gameObject.direction +
                this.gameObject.spinVelocity * r) +
                360) %
                360;
            var p = e !== this.lastDirection;
            p &&
                void 0 !== this.lastDirection &&
                this.objectArt.isVoxel &&
                this.gameObject.zone === M.ZoneType.Air &&
                ((T = (e - this.lastDirection) as any),
                    void 0 !== this.lastDirectionDelta &&
                        Math.abs(T as any) < 2 &&
                        Math.abs(this.lastDirectionDelta) < 2 &&
                        Math.sign(T as any) !== Math.sign(this.lastDirectionDelta)
                        ? (e = this.lastDirection)
                        : (this.lastDirectionDelta = T as any)),
                (this.lastDirection = e);
            var m = this.gameObject.owner.color;
            this.lastOwnerColor !== m &&
                (this.palette.remap(m),
                    (this.lastOwnerColor = m),
                    this.vxlBuilders.forEach((e) => e.setPalette(this.palette)),
                    this.shpRenderable?.setPalette(this.palette),
                    this.placeholder?.setPalette(this.palette));
            var f, y = this.gameObject.isMoving ||
                (!this.objectArt.isVoxel &&
                    !!this.gameObject.spinVelocity), d = this.gameObject.isFiring as any, g = (void 0 === this.lastMoving || this.lastMoving !== y) as any, T = (void 0 === this.lastFiring || this.lastFiring !== (d as any)) as any;
            if (0 < r && (y || g)) {
                let e = this.gameObject.moveTrait.velocity.clone(), t = e.multiplyScalar(r);
                m = t.add(this.gameObject.position.worldPosition);
                this.setPosition(m);
            }
            (g || T) &&
                ((this.lastMoving = y),
                    (this.lastFiring = d as any),
                    this.objectArt.isVoxel ||
                        this.updateShapeAnimation(y, d));
            let t;
            if (this.gameObject.rules.isChargeTurret) {
                if (T && d) {
                    this.chargeTurretRunner = new x.SimpleRunner();
                    let e = new C.AnimProps(new E.IniSection("dummy"), this.gameObject.rules.turretCount);
                    (e.reverse = !0), (e.rate = 5);
                    var v = new w.Animation(e, this.gameSpeed);
                    this.chargeTurretRunner.animation = v;
                }
                this.chargeTurretRunner?.tick(i);
                var b = this.chargeTurretRunner?.getCurrentFrame() ?? 0;
                (t = b !== this.currentTurretIdx),
                    (this.currentTurretIdx = b),
                    this.chargeTurretRunner?.animation.getState() ===
                        w.AnimationState.STOPPED &&
                        (this.chargeTurretRunner = void 0);
            }
            else
                (t = this.gameObject.turretNo !== this.currentTurretIdx),
                    (this.currentTurretIdx = this.gameObject.turretNo);
            const rockingState = this.gameObject.rocking;
            this.objectArt.isVoxel
                ? (this.updateVxlRotation(e, p),
                    this.updateBodyVxl(),
                    (v = (rockingState?.seq !== this.lastRockingSeq) as any),
                    (this.lastRockingSeq = rockingState?.seq),
                    (T = rockingState?.facing as any),
                    !v || void 0 === T || this.startRocking(T),
                    (f =
                        (b = !(!this.gameObject.parasiteableTrait?.isInfested() ||
                            !this.gameObject.parasiteableTrait.getParasite()
                                ?.rules.organic)) !== this.lastSquidGrabbed),
                    (this.lastSquidGrabbed = b),
                    this.updateRocking(),
                    this.gameObject.turretTrait &&
                        1 < this.objectRules.turretCount &&
                        t &&
                        this.updateActiveTurret(this.currentTurretIdx),
                    this.updateSquidGrab(i, b, f, p, e, T, v))
                : this.shpAnimRunner &&
                    (this.shpAnimRunner.tick(i),
                        this.updateShapeFrame(e, y, d));
        }
        if (this.gameObject.deployerTrait && this.posObj && this.renderableManager) {
            this.updateDeployAnim();
        }
        this.updateAirborneShadow();
    }
    private updateAirborneShadow(): void {
        this.airborneShadow?.update(this.posObj, this.getPosition(), this.lastDirection ?? this.gameObject.direction,
            this.deckNeighbourhood?.tileOccupation, !!this.deployAnim ||
                // Retail skips the shadow call WHILE IsSinking (SPEC-SHDW-27).
                (this.gameObject.isDestroyed && this.isSinker()));
    }
    private updateDeployAnim(): void {
        const transition = this.gameObject.deployerTrait!.getDeployTransition();
        if (!transition || this.gameObject.isDestroyed || !this.gameObject.isSpawned) {
            this.removeDeployAnim();
        } else {
            const { reverse, elapsedTicks } = transition;
            // A new order can arrive between renders of the two transitions.
            if (this.lastDeployReverse !== reverse) this.removeDeployAnim();
            if (!this.deployAnim) {
                const anim: Anim = this.renderableManager.createAnim(this.objectRules.deployingAnim, undefined, true);
                // Retail 0x739AC0 gives the animation the owner's unit palette
                // (anim+0xD4) and leaves it at full light (anim+0xFC = 1000).
                anim.palette = this.palette.clone();
                anim.setBridgeBucket(this.lastBridgeRenderOrder ?? 0);
                anim.create3DObject();
                this.posObj.add(anim.get3DObject()!);
                // MeshBatchManager traverses visible ancestors. The projected
                // shadow is a sibling and is suppressed separately above.
                this.mainObj.visible = false;
                this.deployAnim = anim;
                // ceiling: a first update at tick 0 or 1 is indistinguishable
                // from a fresh order without an explicit restore signal.
                if (this.lastDeployReverse !== undefined || elapsedTicks <= 1) anim.playStartSound();
            }
            this.deployAnim.setTransitionFrame(elapsedTicks, reverse);
        }
        this.lastDeployReverse = transition?.reverse ?? null;
    }
    private removeDeployAnim(): void {
        if (!this.deployAnim) return;
        this.deployAnim.get3DObject()!.removeFromParent();
        this.deployAnim.dispose();
        this.deployAnim = undefined;
        this.mainObj.visible = true;
    }
    updateVxlRotation(e: number, t: boolean) {
        const r_tilt = this.gameObject.tilterTrait?.tilt ?? {
            yaw: 0,
            pitch: 0,
        };
        if (!this.lastTilt ||
            r_tilt.pitch !== this.lastTilt.pitch ||
            r_tilt.yaw !== this.lastTilt.yaw ||
            t) {
            // TilterTrait mutates its own tilt object in place, so this must be
            // a snapshot; aliasing it made the comparison above always false.
            this.lastTilt = { yaw: r_tilt.yaw, pitch: r_tilt.pitch };
            this.tiltObj.rotation.y = THREE.MathUtils.degToRad(r_tilt.yaw);
            this.tiltObj.rotation.x = THREE.MathUtils.degToRad(r_tilt.pitch);
            this.tiltObj.updateMatrix();
            this.dirWrapObj.rotation.y = THREE.MathUtils.degToRad(e - r_tilt.yaw);
            this.dirWrapObj.updateMatrix();
        }
        if (this.turret && this.gameObject.turretTrait) {
            const i = Math.floor(this.gameObject.turretTrait.facing);
            const turretChanged = i !== this.lastTurretFacing;
            this.lastTurretFacing = i;
            if (turretChanged || t) {
                const turretRotation = THREE.MathUtils.degToRad(i - e);
                this.turret.rotation.y = turretRotation;
                this.turret.updateMatrix();
                if (this.deployedTurret) {
                    this.deployedTurret.rotation.y = turretRotation;
                    this.deployedTurret.updateMatrix();
                }
            }
            if (this.barrel) {
                // Retail pitches barrels toward the target's elevation.
                let desiredPitch = 0;
                const pitchTarget = this.gameObject.attackTrait?.currentTarget?.obj;
                const ownPos = this.gameObject.position?.worldPosition;
                const targetPos = pitchTarget?.position?.worldPosition;
                if (ownPos && targetPos) {
                    const dy = targetPos.y - ownPos.y;
                    const dh = Math.hypot(targetPos.x - ownPos.x, targetPos.z - ownPos.z);
                    if (dh > 1) {
                        desiredPitch = h.clamp(Math.atan2(dy, dh), -0.35, 0.35);
                    }
                }
                const currentPitch = this.barrelPitch ?? 0;
                const newPitch = currentPitch + (desiredPitch - currentPitch) * 0.2;
                if (turretChanged || t || Math.abs(newPitch - currentPitch) > 0.0005) {
                    this.barrelPitch = newPitch;
                    this.barrel.rotation.order = "YXZ";
                    this.barrel.rotation.y = THREE.MathUtils.degToRad(i - e);
                    this.barrel.rotation.x = -newPitch;
                    this.barrel.updateMatrix();
                    if (this.deployedBarrel) {
                        this.deployedBarrel.rotation.order = "YXZ";
                        this.deployedBarrel.rotation.y = THREE.MathUtils.degToRad(i - e);
                        this.deployedBarrel.rotation.x = -newPitch;
                        this.deployedBarrel.updateMatrix();
                    }
                }
            }
        }
        driveHvaBuilders(this, performance.now());
        this.rotors?.forEach((rotor, rotorIndex) => {
            (this.rotorSpeeds[rotorIndex] =
                g.RotorHelper.computeRotationStep(this.gameObject, this.rotorSpeeds[rotorIndex] ?? 0, this.objectArt.rotors[rotorIndex])),
                this.rotorSpeeds[rotorIndex] &&
                    (rotor.rotateOnAxis(this.objectArt.rotors[rotorIndex].axis, this.rotorSpeeds[rotorIndex]),
                        rotor.updateMatrix());
        });
    }
    /**
     * Picks the pivot for a rock: the point where a ray cast from the body
     * centre along the rock direction leaves the body's bounding box, and the
     * horizontal axis perpendicular to it. Retail pivots the voxel about its own
     * half-extents instead (VoxelScaleX/Y in the draw matrix at 0x4AFF60); the
     * hull box is the port's equivalent.
     */
    startRocking(i) {
        if (this.bodyVxlBuilder) {
            const aabb = this.bodyVxlBuilder.getLocalBoundingBox();
            if (!aabb) {
                // No hull box yet (the voxel has not been built), so there is
                // nothing to pivot about; the next rock will pick one up.
                this.rockingPoint = this.rockingAxis = undefined;
                return;
            }
            let e = new THREE.Box2(new THREE.Vector2(aabb.min.x, aabb.min.y), new THREE.Vector2(aabb.max.x, aabb.max.y));
            var n = THREE.MathUtils.degToRad(c.FacingUtil.toWorldDeg(i));
            let tmp = new THREE.Vector2();
            let t = new THREE.Vector2(10, 0)
                .rotateAround(new THREE.Vector2(), n)
                .setLength(e.getSize(tmp).length() + 1);
            let arr: any = t.toArray();
            const clip: any = (o as any).default || (o as any);
            try {
                clip([0, 0], arr, [e.min.x, e.min.y, e.max.x, e.max.y]);
            }
            catch { }
            this.rockingPoint = new THREE.Vector3(arr[0], 0, arr[1]);
            const perp = t
                .clone()
                .rotateAround(new THREE.Vector2(), -Math.PI / 2)
                .normalize();
            this.rockingAxis = new THREE.Vector3(perp.x, 0, perp.y);
        }
    }
    /**
     * Draws the tilt the sim integrated this frame (Vehicle.tickRocking, retail
     * 0x70B570). The body is levelled first, so the frame after the rock ends
     * puts it back flat.
     */
    updateRocking() {
        const rocking = this.gameObject.rocking;
        if (!rocking && !this.rockingPoint) {
            return;
        }
        this.rockingTiltObj.position.set(0, 0, 0),
            this.rockingTiltObj.rotation.set(0, 0, 0),
            this.rockingTiltObj.scale.set(1, 1, 1);
        if (rocking && this.rockingPoint && this.rockingAxis) {
            R.MathUtils.rotateObjectAboutPoint(this.rockingTiltObj, this.rockingPoint, this.rockingAxis, rocking.angle);
        }
        else {
            this.rockingPoint = this.rockingAxis = undefined;
        }
        this.rockingTiltObj.updateMatrix();
    }
    updateSquidGrab(e, t, i, r, s, a, n) {
        var o;
        if ((i &&
            (this.squidGrabAnim &&
                (this.posObj?.remove(this.squidGrabAnim.get3DObject()),
                    this.squidGrabAnim.dispose(),
                    (this.squidGrabAnim = void 0)),
                t &&
                    ((this.squidGrabAnim =
                        this.renderableManager.createAnim("SQDG", (e) => {
                            (e.extraOffset = {
                                x: 0,
                                y: -S.Coords.ISO_TILE_SIZE / 4,
                            }),
                                e.setExtraLight(this.shpExtraLight);
                        }, !0)),
                        this.squidGrabAnim.remapColor(this.gameObject.parasiteableTrait.getParasite().owner
                            .color),
                        this.squidGrabAnim.create3DObject(),
                        this.posObj?.add(this.squidGrabAnim.get3DObject()))),
            t &&
                (r || i) &&
                this.updateSquidGrabAnim(this.squidGrabAnim.getAnimProps(), s, I.Grab),
            t &&
                n &&
                a &&
                ((o = 0 < a ? I.Shake1 : I.Shake2),
                    this.updateSquidGrabAnim(this.squidGrabAnim.getAnimProps(), s, o),
                    this.squidGrabAnim.reset()),
            t && n && !a)) {
            var l = this.rules.combatDamage.splashList;
            for (let e = 0; e < 3; e++) {
                var c = l[h.getRandomInt(0, l.length - 1)];
                this.renderableManager.createTransientAnim(c, (e) => {
                    let t = this.withPosition.getPosition().clone();
                    var i = {
                        x: h.getRandomInt(-S.Coords.ISO_TILE_SIZE / 2, S.Coords.ISO_TILE_SIZE / 2) * S.Coords.ISO_WORLD_SCALE,
                        y: h.getRandomInt(-S.Coords.ISO_TILE_SIZE / 2, S.Coords.ISO_TILE_SIZE / 2) * S.Coords.ISO_WORLD_SCALE,
                    };
                    e.setPosition(t.add(new THREE.Vector3(i.x, 0, i.y)));
                });
            }
        }
        this.squidGrabAnim?.update(e);
    }
    updateShapeAnimation(t, i) {
        if (this.shpAnimRunner) {
            let e = this.shpAnimRunner.animation.props;
            var r;
            i
                ? ((e.loopEnd = this.objectArt.firingFrames - 1),
                    (e.rate = C.AnimProps.defaultRate / 2))
                : t || this.objectRules.naval
                    ? ((e.loopEnd = this.objectArt.walkFrames - 1),
                        (r =
                            this.objectRules.naval && !t
                                ? this.objectRules.idleRate
                                : this.objectRules.walkRate),
                        (e.rate = C.AnimProps.defaultRate / r))
                    : (e.loopEnd = this.objectArt.standingFrames - 1),
                this.shpAnimRunner.animation.rewind();
        }
    }
    updateShapeFrame(t, i, r) {
        if (this.shpRenderable && this.shpAnimRunner) {
            let e;
            // Retail 0x73C5F0 counts clockwise from screen up (port direction 45).
            const facings = this.objectArt.facings;
            const a = Math.round(((45 - t + 360) % 360) * facings / 360) % facings;
            const s = this.shpAnimRunner.animation.getCurrentFrame();
            (e = r
                ? this.objectArt.startFiringFrame +
                    this.objectArt.firingFrames * a +
                    s
                : i || this.objectRules.naval
                    ? this.objectArt.startWalkFrame +
                        this.objectArt.walkFrames * a +
                        s
                    : this.objectArt.startStandFrame +
                        this.objectArt.standingFrames * a +
                        s),
                this.shpRenderable.setFrame(e);
        }
    }
    updateSquidGrabAnim(e, t, i) {
        var r = Math.round((((360 - t) % 360) / 360) * 8) % 8;
        (e.start = 10 * r + 80 * i),
            (e.end = 10 * r + 9 + 80 * i),
            (e.loopStart = e.start),
            (e.loopEnd = e.end),
            (e.loopCount = 0),
            (e.rate =
                10 /
                    (a.ROCKING_TICKS /
                        u.GameSpeed.BASE_TICKS_PER_SECOND));
    }
    createObjects(t) {
        if (this.debugFrame.value) {
            let e = n.DebugUtils.createWireframe({ width: 1, height: 1 }, 1);
            e.translateX(-S.Coords.getWorldTileSize() / 2),
                e.translateZ(-S.Coords.getWorldTileSize() / 2),
                t.add(e);
        }
        let e = (this.tiltObj = new THREE.Object3D());
        (e.matrixAutoUpdate = !1), (e.rotation.order = "YXZ");
        let i = (this.dirWrapObj = new THREE.Object3D());
        i.matrixAutoUpdate = !1;
        var r = (this.mainObj = this.createMainObject());
        let s = (this.rockingTiltObj = new THREE.Object3D());
        (s.matrixAutoUpdate = !1),
            (s.rotation.order = "YXZ"),
            s.add(r),
            i.add(s),
            e.add(i);
        let a = (this.posObj = new THREE.Object3D());
        (a.matrixAutoUpdate = !1), a.add(e), t.add(a);
        this.airborneShadow?.update(a, this.getPosition(), this.gameObject.direction,
            this.deckNeighbourhood?.tileOccupation);
    }
    updateBridgeRenderOrder() {
        // Airborne units (aircraft) fly OVER a high bridge and must render above its
        // deck; without the Air check they'd be drawn behind the bridge. A ground
        // unit standing on a bridge seam cell has onBridge false at deck height, so
        // the bucket is decided by height, not by the flag alone.
        const tile = this.gameObject.tile;
        // The deck scan behind this reads nine cells and this runs per unit per
        // frame, on bridgeless maps too, so it is skipped while no input it
        // reads (the map's deck revision included) has changed -- which is every frame of a unit standing still.
        const renderOrder = bridgeBucketIfChanged(this.bridgeOrderMemo, {
            tile,
            onBridge: !!this.gameObject.onBridge,
            zone: this.gameObject.zone,
            drawHeight: tile ? tile.z + this.gameObject.tileElevation : 0,
            deckRevision: this.deckNeighbourhood?.deckRevision?.(),
        }, this.deckNeighbourhood);
        const changed = renderOrder !== undefined && this.lastBridgeRenderOrder !== renderOrder;
        if (changed) {
            this.lastBridgeRenderOrder = renderOrder;
            if (this.mainObj) setBucketRenderOrder(this.mainObj, renderOrder);
        }
        magnetronWaves.updateBodyOrder(this.gameObject, this.deckNeighbourhood?.tileOccupation,
            this.vxlBuilders, this.shpRenderable, this.lastBridgeRenderOrder, changed);
    }
    computeSpriteAnchorOffset(e) {
        var t = this.objectArt.getDrawOffset();
        return { x: e.x + t.x, y: e.y + t.y };
    }
    createMainObject() {
        let n = new THREE.Object3D();
        if (((n.matrixAutoUpdate = !1), this.objectArt.isVoxel)) {
            var o = !this.objectArt.noHva;
            // The object's own body/turret are always built; a deployer additionally
            // gets a hidden UnloadingClass ("deployed") body and turret set next to
            // them, and updateBodyVxl() toggles which is visible every tick - a
            // build-time-only substitution here would never reflect a live deploy.
            const unloadingImageName = k.getUnloadingClassImageName(this.objectRules, this.rules);
            // One predicate for the deployed set, shared with GameLoader's
            // voxel preload: an IsSimpleDeployer with a usable UnloadingClass.
            const deployedVoxelClass = k.getDeployedVoxelClass(this.objectRules, this.rules, this.art);
            // The harvester's "full" body uses the same UnloadingClass key but
            // is not a deploy: it keeps its own gate.
            const altBodyImageName = this.gameObject.harvesterTrait
                ? unloadingImageName
                : deployedVoxelClass?.imageName;
            var e = this.objectArt.imageName.toLowerCase(), t = e + ".vxl", r = this.voxels.get(t);
            if (r) {
                var s = o ? this.voxelAnims.get(e + ".hva") : void 0;
                let i = (this.bodyVxlBuilder =
                    this.vxlBuilderFactory.create(r, s, this.paletteRemaps, this.palette));
                this.vxlBuilders.push(i);
                s = this.mainVxl = i.build();
                if (r.sections) {
                    this.airborneShadow = new AirborneShadow(this.gameObject, false, i, r.sections, this.vxlBuilders);
                }
                n.add(s),
                    this.objectArt.rotors &&
                        (this.rotors = this.objectArt.rotors.map((e) => {
                            var t = i.getSection(e.name);
                            if (!t)
                                throw new Error(`Vehicle "${this.objectRules.name}" VXL section "${e.name}" not found`);
                            return t;
                        }));
            }
            else
                console.warn(`VXL missing for vehicle ${this.objectRules.name}. Vxl file ${t} not found. `),
                    n.add(this.createPlaceholder());
            if (this.objectRules.spawns &&
                this.objectRules.noSpawnAlt) {
                let i = e + "wo.vxl";
                var a = this.voxels.get(i);
                if (a) {
                    var l = o
                        ? this.voxelAnims.get(i.replace(".vxl", ".hva"))
                        : void 0;
                    let e = this.vxlBuilderFactory.create(a, l, this.paletteRemaps, this.palette);
                    this.vxlBuilders.push(e);
                    let t = (this.noSpawnAltVxl = e.build());
                    (t.visible = !1), n.add(t);
                }
                else
                    console.warn(`<${this.gameObject.name}>: Couldn't find noSpawnAlt image "${i}"`);
            }
            if (altBodyImageName) {
                var a = this.voxels.get(altBodyImageName + ".vxl");
                if (a) {
                    var l = o ? this.voxelAnims.get(altBodyImageName + ".hva") : void 0;
                    let e = this.vxlBuilderFactory.create(a, l, this.paletteRemaps, this.palette);
                    this.vxlBuilders.push(e);
                    var g = (this.harvesterAltVxl = e.build());
                    (g.visible = !1), n.add(g);
                    if (deployedVoxelClass && !this.gameObject.harvesterTrait) {
                        this.airborneShadow?.setDeployedBody(g, e, a.sections, deployedVoxelClass.shadowIndex ?? 0);
                    }
                }
                else
                    console.warn(`<${this.gameObject.name}>: Couldn't find UnloadingClass image "${altBodyImageName}.vxl"`);
            }
            if (this.gameObject.turretTrait) {
                let c = this.objectArt.turretOffset;
                let t = n;
                if (c) {
                    let e = new THREE.Object3D();
                    (e.matrixAutoUpdate = !1),
                        (e.position.z = -c),
                        e.updateMatrix(),
                        n.add(e),
                        (t = e);
                }
                let r = [];
                for (let a = 0; a < this.objectRules.turretCount; ++a) {
                    let i = e + `tur${a || ""}.vxl`;
                    var h = this.voxels.get(i);
                    if (h) {
                        var u = o
                            ? this.voxelAnims.get(i.replace(".vxl", ".hva"))
                            : void 0;
                        let e = this.vxlBuilderFactory.create(h, u, this.paletteRemaps, this.palette);
                        this.vxlBuilders.push(e);
                        this.turretVxlBuilders.push(e);
                        let t = e.build();
                        (t.visible = a === this.gameObject.turretNo),
                            r.push(t);
                    }
                    else
                        console.warn(`<${this.gameObject.name}>: Missing turret file "${i}"`),
                            r.push(void 0);
                }
                (this.currentTurretIdx = this.gameObject.turretNo),
                    (this.allTurrets = r);
                let i;
                1 < r.length
                    ? ((i = this.turret = new THREE.Object3D()),
                        (i.matrixAutoUpdate = !1),
                        r.forEach((e) => e && i.add(e)))
                    : (i = this.turret = r[0]),
                    i && t.add(i);
                let s = e + "barl.vxl";
                c = this.voxels.get(s);
                if (c) {
                    var d = o
                        ? this.voxelAnims.get(s.replace(".vxl", ".hva"))
                        : void 0;
                    let e = this.vxlBuilderFactory.create(c, d, this.paletteRemaps, this.palette);
                    this.vxlBuilders.push(e);
                    this.barrelVxlBuilders.push(e);
                    var g = (this.barrel = e.build());
                    t.add(g);
                }
                if (deployedVoxelClass) {
                    // The deployed entry ([SCHD]) carries its own TurretOffset;
                    // hanging its turret off the deployer's ([SCHP]) puts it at
                    // the flying model's height. Retail's draw routine
                    // @0x73B470 reads the deployed art for the turret too.
                    let deployedTurretParent = n;
                    const deployedTurretOffset = deployedVoxelClass.turretOffset;
                    if (deployedTurretOffset) {
                        const deployedTurretContainer = new THREE.Object3D();
                        deployedTurretContainer.matrixAutoUpdate = !1;
                        deployedTurretContainer.position.z = -deployedTurretOffset;
                        deployedTurretContainer.updateMatrix();
                        n.add(deployedTurretContainer);
                        deployedTurretParent = deployedTurretContainer;
                    }
                    // A deployer's own turret is fixed by its class (Siege Chopper is
                    // always TurretCount=1); the deployed variant follows the same
                    // count, matching the harvester body's UnloadingClass image.
                    let deployedTurretParts: any[] = [];
                    for (let a = 0; a < this.objectRules.turretCount; ++a) {
                        let i = deployedVoxelClass.imageName + `tur${a || ""}.vxl`;
                        var h = this.voxels.get(i);
                        if (h) {
                            var u = o ? this.voxelAnims.get(i.replace(".vxl", ".hva")) : void 0;
                            let e = this.vxlBuilderFactory.create(h, u, this.paletteRemaps, this.palette);
                            this.vxlBuilders.push(e);
                            this.turretVxlBuilders.push(e);
                            deployedTurretParts.push(e.build());
                        }
                        else
                            console.warn(`<${this.gameObject.name}>: Missing deployed turret file "${i}"`);
                    }
                    if (deployedTurretParts.length) {
                        let deployedTurret: any;
                        if (deployedTurretParts.length > 1) {
                            deployedTurret = new THREE.Object3D();
                            deployedTurret.matrixAutoUpdate = !1;
                            deployedTurretParts.forEach((part) => deployedTurret.add(part));
                        }
                        else {
                            deployedTurret = deployedTurretParts[0];
                        }
                        this.deployedTurret = deployedTurret;
                        deployedTurret.visible = !1;
                        deployedTurretParent.add(deployedTurret);
                    }
                    let deployedBarrelFile = deployedVoxelClass.imageName + "barl.vxl";
                    let deployedBarrelVxl = this.voxels.get(deployedBarrelFile);
                    if (deployedBarrelVxl) {
                        let deployedBarrelHva = o ? this.voxelAnims.get(deployedBarrelFile.replace(".vxl", ".hva")) : void 0;
                        let builder = this.vxlBuilderFactory.create(deployedBarrelVxl, deployedBarrelHva, this.paletteRemaps, this.palette);
                        this.vxlBuilders.push(builder);
                        this.barrelVxlBuilders.push(builder);
                        this.deployedBarrel = builder.build();
                        this.deployedBarrel.visible = !1;
                        deployedTurretParent.add(this.deployedBarrel);
                    }
                }
            }
        }
        else {
            let e = new f.MapSpriteTranslation(1, 1);
            var { spriteOffset: d, anchorPointWorld: g } = e.compute() as any, d = this.computeSpriteAnchorOffset(d) as any;
            let i;
            try {
                i = this.imageFinder.findByObjectArt(this.objectArt);
            }
            catch (e) {
                if (!(e instanceof MissingImageError))
                    throw e;
                console.warn(`<${this.gameObject.name}>: ` + e.message);
            }
            if (i) {
                let e = (this.shpRenderable = p.ShpRenderable.factory(i, this.palette, this.camera, d, this.objectArt.hasShadow));
                e.setBatched(this.useSpriteBatching),
                    this.useSpriteBatching &&
                        e.setBatchPalettes(this.paletteRemaps),
                    e.create3DObject(),
                    n.add(e.get3DObject()),
                    (n.position.x = g.x),
                    (n.position.z = g.y),
                    n.updateMatrix();
                let t = new C.AnimProps(new E.IniSection("dummy"), i);
                t.loopCount = -1;
                g = new w.Animation(t, this.gameSpeed);
                (this.shpAnimRunner = new x.SimpleRunner()),
                    (this.shpAnimRunner.animation = g);
            }
            else
                n.add(this.createPlaceholder());
        }
        return n;
    }
    createPlaceholder() {
        return ((this.placeholder = new b.DebugRenderable({ width: 0.5, height: 0.5 }, this.objectArt.height, this.palette, { centerFoundation: !0 })),
            this.placeholder.setBatched(this.useSpriteBatching),
            this.useSpriteBatching &&
                this.placeholder.setBatchPalettes(this.paletteRemaps),
            this.placeholder.create3DObject(),
            this.placeholder.get3DObject());
    }
    updateActiveTurret(i) {
        this.allTurrets.forEach((e, t) => {
            e && (e.visible = t === i);
        });
    }
    updateBodyVxl() {
        const deployed = !!this.gameObject.deployerTrait?.isDeployed();
        var e = !!this.noSpawnAltVxl &&
            !this.gameObject.airSpawnTrait.availableSpawns, t = !!this.harvesterAltVxl &&
            ((!!this.gameObject.harvesterTrait &&
                [
                    r.HarvesterStatus.PreparingToUnload,
                    r.HarvesterStatus.Unloading,
                ].includes(this.gameObject.harvesterTrait.status)) ||
                deployed);
        this.noSpawnAltVxl && (this.noSpawnAltVxl.visible = e),
            this.harvesterAltVxl && (this.harvesterAltVxl.visible = t),
            this.mainVxl && (this.mainVxl.visible = !e && !t);
        if (this.deployedTurret || this.deployedBarrel) {
            this.turret && (this.turret.visible = !deployed);
            this.barrel && (this.barrel.visible = !deployed);
            this.deployedTurret && (this.deployedTurret.visible = deployed);
            this.deployedBarrel && (this.deployedBarrel.visible = deployed);
        }
    }
    isSinker() {
        return (this.gameObject.zone === M.ZoneType.Water &&
            this.gameObject.isSinker);
    }
    onCreate(t) {
        (this.renderableManager = t),
            this.plugins.forEach((e) => e.onCreate(t)),
            this.objectRules.ambientSound &&
                (this.ambientSound = this.worldSound?.playEffect(this.objectRules.ambientSound, this.gameObject));
    }
    onRemove(t) {
        this.removeDeployAnim();
        if (((this.renderableManager = void 0),
            this.plugins.forEach((e) => e.onRemove(t)),
            this.ambientSound?.stop(),
            this.gameObject.isDestroyed &&
                this.gameObject.isVehicle() &&
                this.get3DObject())) {
            if (this.gameObject.deathType === l.DeathType.Temporal)
                return;
            if (this.gameObject.deathType === l.DeathType.None)
                return;
            if (this.gameObject.deathType === l.DeathType.Crush) {
                // Retail 0x746D60 -> 0x738680: one random Explosion= entry at the vehicle's
                // position, the last entry when the vehicle explodes: retail tests the type's
                // Explodes (+0xD15) or HasAbility(EXPLODES = 10), so the runtime flag that elite
                // promotion sets counts too. No death weapon fires on a crush.
                // ceiling: retail also reads two unidentified fields (+0x684, +0x2FC) in that
                // condition; taken as true until they are identified.
                const list = this.objectRules.explosion;
                if (!list.length)
                    return;
                const name = this.gameObject.explodes ? list[list.length - 1] : list[h.getRandomInt(0, list.length - 1)];
                return void t.createTransientAnim(name, (e) => e.setPosition(this.withPosition.getPosition()));
            }
            if (!this.isSinker() ||
                this.objectRules.underwater ||
                (this.gameObject.deathType !== l.DeathType.Sink &&
                    this.objectRules.speedType === s.SpeedType.Hover)) {
                if (this.objectRules.underwater &&
                    this.objectRules.organic)
                    return;
                if (!this.objectRules.explosion.length)
                    return;
                if (this.gameObject.explodes &&
                    this.objectRules.deathWeapon)
                    return;
                var e = this.objectRules.explosion, e = e[h.getRandomInt(0, e.length - 1)];
                return void t.createTransientAnim(e, (e) => e.setPosition(this.withPosition.getPosition()));
            }
            if (this.isSinker()) {
                var i = this.rules.audioVisual.wake;
                this.sinkWakeAnims = [];
                for (let e = 0; e < 5; e++) {
                    let e = t.createAnim(i, void 0, !0);
                    var r = {
                        x: h.getRandomInt(-15, 15) * S.Coords.ISO_WORLD_SCALE,
                        y: h.getRandomInt(-15, 15) * S.Coords.ISO_WORLD_SCALE,
                    };
                    e.setPosition(new THREE.Vector3(r.x, 0, r.y)),
                        this.sinkWakeAnims.push(e),
                        e.create3DObject(),
                        this.get3DObject().add(e.get3DObject());
                }
                this.gameObject.rules.naval ||
                    this.updateClippingPlanes(this.gameObject.tile.z, !0);
            }
            return new Promise((e) => (this.resolveObjectRemove = e as any));
        }
    }
    dispose() {
        this.removeDeployAnim();
        this.airborneShadow?.dispose();
        this.plugins.forEach((e) => e.dispose()),
            this.pipOverlay?.dispose(),
            this.shpRenderable?.dispose(),
            this.vxlBuilders.forEach((e) => e.dispose()),
            this.sinkWakeAnims?.forEach((e) => e.dispose()),
            this.squidGrabAnim?.dispose(),
            this.placeholder?.dispose();
    }
}
