import { unbox, BoxedVar } from "@/util/BoxedVar";
import type { Player } from "@/game/Player";
import { AMMO_IMAGE, pipImage, YR_PIPS_IMAGES, YR_PIPS2_IMAGES, samePips, selectionPips, type Pip, type PipSource } from "@/engine/renderable/entity/occupantPips";
import { PERSON_EMPTY_PIP } from "@/game/type/PipIndex";
import { buildingSelectionBoxSegments } from '@/engine/renderable/entity/buildingSelectionBox';
import { TextureAtlas } from '../../gfx/TextureAtlas';
import { IndexedBitmap } from '../../../data/Bitmap';
import { SpriteUtils } from '../../gfx/SpriteUtils';
import { Coords } from '../../../game/Coords';
import { TextureUtils } from '../../gfx/TextureUtils';
import { SelectionLevel } from '../../../game/gameobject/selection/SelectionLevel';
import { CompositeDisposable } from '../../../util/disposable/CompositeDisposable';
import { OverlayUtils } from '../../gfx/OverlayUtils';
import { RallyPointFx } from '../fx/RallyPointFx';
import { FlyerHelperMode } from './unit/FlyerHelperMode';
import { ZoneType } from '../../../game/gameobject/unit/ZoneType';
import { BufferGeometryUtils } from '../../gfx/BufferGeometryUtils';
import { PaletteBasicMaterial } from '../../gfx/material/PaletteBasicMaterial';
import { BatchedMesh, BatchMode } from '../../gfx/batch/BatchedMesh';
import { HealthLevel } from '../../../game/gameobject/unit/HealthLevel';
import { DebugLabel } from './unit/DebugLabel';
import * as THREE from 'three';
const HEALTH_BAR_OFFSET = -1;
const CONTROL_GROUP_SIZE = { width: 8, height: 11 };
const BORDER_WIDTH = 1;
const SELECTION_LEVEL_MAP: Record<number, SelectionLevel> = {
    [0]: SelectionLevel.Hover,
    2: SelectionLevel.Selected,
    1: SelectionLevel.Hover,
    3: SelectionLevel.Hover,
    4: SelectionLevel.Selected,
    5: SelectionLevel.Selected,
};
export const HEALTH_LEVEL_TO_IMAGE = new Map<HealthLevel, number>()
    .set(HealthLevel.Green, 16)
    .set(HealthLevel.Yellow, 17)
    .set(HealthLevel.Red, 18);
/** Retail frame of the chevrons: 14 for a veteran, 15 for an elite (0x70A990). */
export const chevronFrame = (veteranLevel: number): number => 13 + veteranLevel;
interface SpriteGeometryConfig {
    texture: THREE.Texture;
    textureArea: {
        x: number;
        y: number;
        width: number;
        height: number;
    };
    align: {
        x: number;
        y: number;
    };
    offset?: {
        x: number;
        y: number;
    };
    camera: THREE.Camera;
    scale: number;
}
interface ImageHandle {
    bitmap: IndexedBitmap;
    shpFile: any;
}
interface UnitHealthBarResult {
    healthBarWrapper: THREE.Object3D;
    selectionBox: THREE.Mesh;
}
interface GameObject extends PipSource {
    isBuilding(): boolean;
    isUnit(): boolean;
    isVehicle(): boolean;
    isAircraft(): boolean;
    isInfantry(): boolean;
    isDestroyed: boolean;
    isCrashing: boolean;
    isSpawned: boolean;
    name: string;
    ammo?: number;
    veteranLevel?: number;
    debugLabel?: string;
    tileElevation: number;
    zone: ZoneType;
    owner: any;
    position: {
        worldPosition: THREE.Vector3;
    };
    tile: {
        occluded: boolean;
    };
    art: {
        height: number;
        isVoxel: boolean;
        canBeHidden: boolean;
        foundation: {
            width: number;
            height: number;
        };
    };
    rules: PipSource["rules"] & {
        consideredAircraft: boolean;
        missileSpawn: boolean;
        factory?: string;
    };
    healthTrait: {
        health: number;
        level: HealthLevel;
    };
    rallyTrait?: {
        getRallyPoint(): {
            rx: number;
            ry: number;
            z: number;
        } | null;
    };
    autoRepairTrait?: {
        isDisabled(): boolean;
    };
}
interface SelectionModel {
    getSelectionLevel(): SelectionLevel;
    getControlGroupNumber(): number | undefined;
}
interface AnimFactory {
    (name: string): any;
}
export class PipOverlay {
    private static atlasCache?: TextureAtlas;
    private static atlasImageHandles = new Map<any, ImageHandle>();
    private static geometries = new Map<any, THREE.BufferGeometry>();
    private static buildingHealthGeoCache = new Map<string, THREE.BufferGeometry>();
    private static unitHealthGeoCache = new Map<string, THREE.BufferGeometry>();
    private static unitHealthTextures = new Map<boolean, THREE.Texture>();
    private static unitHealthMaterials = new Map<boolean, THREE.Material>();
    private static controlGroupTextures = new Map<number, THREE.Texture>();
    private static controlGroupMaterials = new Map<THREE.Texture, THREE.Material>();
    private static primaryFactoryTextures = new Map<number, THREE.Texture>();
    private static primaryFactoryMaterials = new Map<THREE.Texture, THREE.Material>();
    private static material?: THREE.Material;
    private static pipBrdFile: any;
    private static pipsFile: any;
    private static pips2File: any;
    /** The picture of a retail pips.shp frame. */
    private static pipsImage(frame: number): any {
        return PipOverlay.pipsFile.getImage(pipImage(PipOverlay.pipsFile, frame, YR_PIPS_IMAGES));
    }
    private audioVisualRules: any;
    private gameObject: GameObject;
    private viewer: Player | BoxedVar<Player> | undefined;
    private alliances: any;
    private selectionModel: SelectionModel;
    private imageFinder: any;
    private palette: any;
    private camera: THREE.Camera;
    private strings: Map<string, string>;
    private flyerHelperOpt: {
        value: FlyerHelperMode;
    };
    private hiddenObjectsOpt: {
        value: boolean;
    };
    private debugTextEnabled: {
        value: boolean;
    };
    private animFactory: AnimFactory;
    private useSpriteBatching: boolean;
    private useMeshInstancing: boolean;
    private lastPrimaryFactory = false;
    private lastHealth?: number;
    private lastOwner?: any;
    private lastOwnerColorHex?: number;
    private lastPipsDataKey: Pip[] = [];
    private lastControlGroup?: number;
    private lastRallyPoint?: any;
    private lastRepairState?: boolean;
    private lastVeteranLevel?: number;
    private lastSelectionLevel?: SelectionLevel;
    private lastDebugLabel?: string;
    private lastDebugTextEnabled?: boolean;
    private invalidatedElements: (boolean | undefined)[] = [];
    private rootObj?: THREE.Object3D;
    private healthBar?: THREE.Object3D;
    private selectionBox?: THREE.Mesh;
    private pipsSprite?: THREE.Mesh;
    private controlGroupSprite?: THREE.Mesh;
    private primaryFactorySprite?: THREE.Mesh;
    private veteranIndicator?: THREE.Mesh;
    private rallyLine?: RallyPointFx;
    private repairWrench?: any;
    private flyHelper?: any;
    private behindAnim?: any;
    private debugLabel?: DebugLabel;
    private lastDebugLabelOwnerColorHex?: number;
    private disposables = new CompositeDisposable();
    static clearCaches(): void {
        PipOverlay.atlasCache?.dispose();
        PipOverlay.atlasCache = undefined;
        PipOverlay.atlasImageHandles.clear();
        [...PipOverlay.unitHealthTextures.values()].forEach(texture => texture.dispose());
        PipOverlay.unitHealthTextures.clear();
        PipOverlay.unitHealthMaterials.forEach(material => material.dispose());
        PipOverlay.unitHealthMaterials.clear();
        [...PipOverlay.controlGroupTextures.values()].forEach(texture => texture.dispose());
        PipOverlay.controlGroupTextures.clear();
        PipOverlay.controlGroupMaterials.forEach(material => material.dispose());
        PipOverlay.controlGroupMaterials.clear();
        [...PipOverlay.primaryFactoryTextures.values()].forEach(texture => texture.dispose());
        PipOverlay.primaryFactoryTextures.clear();
        PipOverlay.primaryFactoryMaterials.forEach(material => material.dispose());
        PipOverlay.primaryFactoryMaterials.clear();
    }
    constructor(paradropRules: any, audioVisualRules: any, gameObject: GameObject, viewer: Player | BoxedVar<Player> | undefined, alliances: any, selectionModel: SelectionModel, imageFinder: any, palette: any, camera: THREE.Camera, strings: Map<string, string>, flyerHelperOpt: {
        value: FlyerHelperMode;
    }, hiddenObjectsOpt: {
        value: boolean;
    }, debugTextEnabled: {
        value: boolean;
    }, animFactory: AnimFactory, useSpriteBatching: boolean, useMeshInstancing: boolean) {
        this.audioVisualRules = audioVisualRules;
        this.gameObject = gameObject;
        this.viewer = viewer;
        this.alliances = alliances;
        this.selectionModel = selectionModel;
        this.imageFinder = imageFinder;
        this.palette = palette;
        this.camera = camera;
        this.strings = strings;
        this.flyerHelperOpt = flyerHelperOpt;
        this.hiddenObjectsOpt = hiddenObjectsOpt;
        this.debugTextEnabled = debugTextEnabled;
        this.animFactory = animFactory;
        this.useSpriteBatching = useSpriteBatching;
        this.useMeshInstancing = useMeshInstancing;
    }
    create3DObject(): void {
        let rootObj = this.rootObj;
        if (!rootObj) {
            rootObj = new THREE.Object3D();
            rootObj.name = "pip_overlay";
            rootObj.matrixAutoUpdate = false;
            if (!PipOverlay.atlasCache) {
                const atlas = this.initTexture();
                PipOverlay.atlasCache = atlas;
                [...PipOverlay.atlasImageHandles.keys()].forEach(imageHandle => {
                    const geometry = SpriteUtils.createSpriteGeometry(this.buildSpriteGeometry(imageHandle));
                    PipOverlay.geometries.set(imageHandle, geometry);
                });
                PipOverlay.material = new PaletteBasicMaterial({
                    map: PipOverlay.atlasCache.getTexture(),
                    palette: TextureUtils.textureFromPalette(this.palette),
                    alphaTest: 0.5,
                    transparent: true,
                    depthTest: false,
                });
            }
            if (this.gameObject.isBuilding()) {
                this.healthBar = this.createBuildingHealthBar(this.gameObject);
                rootObj.add(this.healthBar);
                this.selectionBox = this.createBuildingSelectionBox(this.gameObject) as any;
                rootObj.add(this.selectionBox);
            }
            else {
                const { healthBarWrapper, selectionBox } = this.createUnitHealthBar(this.gameObject);
                this.healthBar = healthBarWrapper;
                this.selectionBox = selectionBox;
                rootObj.add(this.healthBar);
                // Both anim names come from [AudioVisual] and may be absent in
                // YR rules (the original binary hardcodes them) — never pass an
                // empty name to the anim factory.
                if (this.gameObject.art.isVoxel &&
                    (this.gameObject.rules.consideredAircraft || this.gameObject.isAircraft()) &&
                    !this.gameObject.rules.missileSpawn &&
                    this.audioVisualRules.flyerHelper) {
                    const flyHelper = this.animFactory(this.audioVisualRules.flyerHelper);
                    this.flyHelper = flyHelper;
                    flyHelper.create3DObject();
                    rootObj.add(flyHelper.get3DObject());
                }
                if (this.gameObject.isUnit() && this.audioVisualRules.behind) {
                    const behindAnim = this.animFactory(this.audioVisualRules.behind);
                    behindAnim.setRenderOrder(999995);
                    this.behindAnim = behindAnim;
                }
            }
            if (this.gameObject.debugLabel && this.debugTextEnabled.value) {
                const debugLabel = new DebugLabel(this.gameObject.debugLabel, this.gameObject.owner.color.asHex(), this.camera);
                this.debugLabel = debugLabel;
                debugLabel.create3DObject();
                debugLabel.get3DObject().renderOrder = 999999;
                rootObj.add(debugLabel.get3DObject());
            }
            this.lastHealth = this.gameObject.healthTrait.health;
            this.lastOwner = this.gameObject.owner;
            this.lastOwnerColorHex = this.gameObject.owner.color.asHex();
            this.rootObj = rootObj;
        }
    }
    onCreate(effectManager: any): void {
        if (this.gameObject.isBuilding() && this.gameObject.rallyTrait) {
            this.rallyLine = new RallyPointFx(this.camera as any, new THREE.Vector3(), new THREE.Vector3(), new THREE.Color(), 999999);
            this.rallyLine.visible = false;
            effectManager.addEffect(this.rallyLine);
            this.disposables.add(() => this.rallyLine!.remove(), this.rallyLine);
        }
    }
    private initTexture(): TextureAtlas {
        PipOverlay.pipBrdFile = this.imageFinder.find("pipbrd", false);
        PipOverlay.pipsFile = this.imageFinder.find("pips", false);
        PipOverlay.pips2File = this.imageFinder.find("pips2", false);
        const files = [PipOverlay.pipBrdFile, PipOverlay.pipsFile, PipOverlay.pips2File];
        const bitmaps: IndexedBitmap[] = [];
        files.forEach(file => {
            for (let i = 0; i < file.numImages; i++) {
                const image = file.getImage(i);
                const bitmap = new IndexedBitmap(image.width, image.height, image.imageData);
                bitmaps.push(bitmap);
                PipOverlay.atlasImageHandles.set(image, { bitmap, shpFile: file });
            }
        });
        const atlas = new TextureAtlas();
        atlas.pack(bitmaps);
        return atlas;
    }
    private buildSpriteGeometry(imageHandle: any): SpriteGeometryConfig {
        if (!PipOverlay.atlasCache) {
            throw new Error("Must build texture atlas before geometry");
        }
        const atlas = PipOverlay.atlasCache;
        const { bitmap, shpFile } = PipOverlay.atlasImageHandles.get(imageHandle)!;
        return {
            texture: atlas.getTexture(),
            textureArea: atlas.getImageRect(bitmap),
            align: { x: 1, y: -1 },
            offset: {
                x: imageHandle.x - Math.floor(shpFile.width / 2),
                y: imageHandle.y - Math.floor(shpFile.height / 2),
            },
            camera: this.camera,
            scale: Coords.ISO_WORLD_SCALE,
        };
    }
    private createBuildingHealthBar(gameObject: GameObject): THREE.Mesh {
        const foundationHeight = gameObject.art.foundation.height;
        const health = gameObject.healthTrait.health;
        const spacing = 4 * Coords.ISO_WORLD_SCALE;
        const maxPips = Math.floor((foundationHeight * Coords.getWorldTileSize()) / spacing);
        const healthPips = Math.max(1, Math.floor((health / 100) * maxPips));
        let pipImageIndex: number;
        if (health > 100 * this.audioVisualRules.conditionYellow) {
            pipImageIndex = 1;
        }
        else if (health > 100 * this.audioVisualRules.conditionRed) {
            pipImageIndex = 2;
        }
        else {
            pipImageIndex = 4;
        }
        const cacheKey = `${pipImageIndex}_${foundationHeight}_${healthPips}`;
        let geometry = PipOverlay.buildingHealthGeoCache.get(cacheKey);
        if (!geometry) {
            const geometries: THREE.BufferGeometry[] = [];
            const emptyPipImage = PipOverlay.pipsFile.getImage(0);
            const healthPipImage = PipOverlay.pipsFile.getImage(pipImageIndex);
            for (let i = 0; i < maxPips; i++) {
                const image = i < healthPips ? healthPipImage : emptyPipImage;
                const pipGeometry = PipOverlay.geometries.get(image)!.clone();
                const yOffset = spacing * i + spacing / 2;
                pipGeometry.applyMatrix4(new THREE.Matrix4().makeTranslation(spacing, 0, yOffset));
                geometries.push(pipGeometry);
            }
            geometry = BufferGeometryUtils.mergeBufferGeometries(geometries);
            PipOverlay.buildingHealthGeoCache.set(cacheKey, geometry);
        }
        const mesh = this.useMeshInstancing
            ? new BatchedMesh(geometry, PipOverlay.material!, BatchMode.Instancing)
            : new THREE.Mesh(geometry, PipOverlay.material!);
        mesh.matrixAutoUpdate = false;
        mesh.renderOrder = 999999;
        const height = gameObject.art.height || 0.5;
        mesh.position.y = Coords.tileHeightToWorld(height);
        mesh.updateMatrix();
        return mesh;
    }
    private createUnitHealthBar(gameObject: GameObject): UnitHealthBarResult {
        const isVehicle = !gameObject.isInfantry();
        const health = gameObject.healthTrait.health;
        const healthLevel = gameObject.healthTrait.level;
        let healthTexture = PipOverlay.unitHealthTextures.get(isVehicle);
        if (!healthTexture) {
            healthTexture = this.createUnitHealthTexture(isVehicle);
            PipOverlay.unitHealthTextures.set(isVehicle, healthTexture);
        }
        const borderImage = PipOverlay.pipBrdFile.getImage(isVehicle ? 0 : 1);
        const healthImageIndex = HEALTH_LEVEL_TO_IMAGE.get(healthLevel);
        if (healthImageIndex === undefined) {
            throw new Error(`Unhandled health level "${healthLevel}"`);
        }
        const healthPipImage = PipOverlay.pipsImage(healthImageIndex);
        const maxPips = Math.floor((borderImage.width - 2 * BORDER_WIDTH) / healthPipImage.width);
        const currentPips = Math.max(1, Math.floor((health / 100) * maxPips));
        const healthGeoCacheKey = `${isVehicle ? 1 : 0}_${currentPips}`;
        let healthGeometry = PipOverlay.unitHealthGeoCache.get(healthGeoCacheKey);
        if (!healthGeometry) {
            healthGeometry = SpriteUtils.createSpriteGeometry({
                texture: healthTexture,
                textureArea: {
                    x: 0,
                    y: (currentPips - 1) * borderImage.height,
                    width: borderImage.width,
                    height: borderImage.height,
                },
                camera: this.camera,
                align: { x: 0, y: 0 },
                scale: Coords.ISO_WORLD_SCALE,
            });
            PipOverlay.unitHealthGeoCache.set(healthGeoCacheKey, healthGeometry);
        }
        let healthMaterial = PipOverlay.unitHealthMaterials.get(isVehicle);
        if (!healthMaterial) {
            healthMaterial = new PaletteBasicMaterial({
                map: healthTexture,
                palette: TextureUtils.textureFromPalette(this.palette),
                alphaTest: 0.5,
                transparent: true,
                depthTest: false,
            });
            PipOverlay.unitHealthMaterials.set(isVehicle, healthMaterial);
        }
        const healthMesh = this.useSpriteBatching
            ? new BatchedMesh(healthGeometry, healthMaterial, BatchMode.Merging)
            : new THREE.Mesh(healthGeometry, healthMaterial);
        healthMesh.matrixAutoUpdate = false;
        healthMesh.renderOrder = 999998;
        const healthOffset = Coords.screenDistanceToWorld(Math.floor(borderImage.width / 2) + HEALTH_BAR_OFFSET, 0);
        healthMesh.applyMatrix4(new THREE.Matrix4().makeTranslation(healthOffset.x, 0, healthOffset.y));
        healthMesh.updateMatrix();
        const borderGeometry = PipOverlay.geometries.get(borderImage)!;
        const borderMesh = this.useSpriteBatching
            ? new BatchedMesh(borderGeometry, PipOverlay.material!, BatchMode.Merging)
            : new THREE.Mesh(borderGeometry, PipOverlay.material!);
        borderMesh.matrixAutoUpdate = false;
        const borderOffset = Coords.screenDistanceToWorld(Math.floor(PipOverlay.pipBrdFile.getImage(0).width / 2) + HEALTH_BAR_OFFSET, 0);
        borderMesh.applyMatrix4(new THREE.Matrix4().makeTranslation(borderOffset.x, 0, borderOffset.y));
        borderMesh.updateMatrix();
        borderMesh.renderOrder = 999997;
        const wrapper = new THREE.Object3D();
        wrapper.matrixAutoUpdate = false;
        wrapper.add(borderMesh);
        wrapper.add(healthMesh);
        const wrapperOffset = Coords.screenDistanceToWorld(-Math.floor(borderImage.width / 2), 0);
        wrapper.applyMatrix4(new THREE.Matrix4().makeTranslation(wrapperOffset.x, Coords.tileHeightToWorld(2), wrapperOffset.y));
        wrapper.updateMatrix();
        return { healthBarWrapper: wrapper, selectionBox: borderMesh };
    }
    private createUnitHealthTexture(isVehicle: boolean): THREE.Texture {
        const borderImage = PipOverlay.pipBrdFile.getImage(isVehicle ? 0 : 1);
        const pipWidth = PipOverlay.pipsImage(HEALTH_LEVEL_TO_IMAGE.get(HealthLevel.Green)!).width;
        const maxPips = Math.floor((borderImage.width - 2 * BORDER_WIDTH) / pipWidth);
        const bitmap = new IndexedBitmap(borderImage.width, borderImage.height * maxPips);
        for (let pips = 1; pips <= maxPips; ++pips) {
            const healthPercent = (pips / maxPips) * 100;
            let healthLevel: HealthLevel;
            if (healthPercent > 100 * this.audioVisualRules.conditionYellow) {
                healthLevel = HealthLevel.Green;
            }
            else if (healthPercent > 100 * this.audioVisualRules.conditionRed) {
                healthLevel = HealthLevel.Yellow;
            }
            else {
                healthLevel = HealthLevel.Red;
            }
            const imageIndex = HEALTH_LEVEL_TO_IMAGE.get(healthLevel);
            if (imageIndex === undefined) {
                throw new Error(`Unhandled health level "${healthLevel}"`);
            }
            const pipImage = PipOverlay.pipsImage(imageIndex);
            const pipBitmap = new IndexedBitmap(pipImage.width, pipImage.height, pipImage.imageData);
            const yOffset = (pips - 1) * borderImage.height;
            for (let i = 0; i < pips; i++) {
                const xOffset = pipImage.width * i;
                bitmap.drawIndexedImage(pipBitmap, xOffset + BORDER_WIDTH, yOffset + BORDER_WIDTH);
            }
        }
        // R8: the palette shader reads the index from .r, same as every atlas.
        const texture = new THREE.DataTexture(bitmap.data, bitmap.width, bitmap.height, THREE.RedFormat);
        texture.unpackAlignment = 1;
        texture.minFilter = THREE.NearestFilter;
        texture.magFilter = THREE.NearestFilter;
        texture.flipY = true;
        texture.needsUpdate = true;
        texture.colorSpace = THREE.NoColorSpace;
        return texture;
    }
    private createBuildingSelectionBox(gameObject: GameObject): THREE.Object3D {
        const { foundation, height } = gameObject.art;
        const tileSize = Coords.getWorldTileSize();
        const positions: number[] = [];
        for (const [from, to] of buildingSelectionBoxSegments(foundation.width, foundation.height, height)) {
            for (const [x, y, z] of [from, to]) {
                positions.push(x * tileSize, Coords.tileHeightToWorld(y), z * tileSize);
            }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3));
        geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(positions.length).fill(1), 3));
        const material = new THREE.LineBasicMaterial({ vertexColors: true, depthTest: false });
        this.disposables.add(geometry, material);
        const lines = new THREE.LineSegments(geometry, material);
        lines.name = 'building_selection_box';
        lines.matrixAutoUpdate = false;
        // Retail draws the bracket in the 2D overlay pass, over the sprite: same as every other pip element.
        lines.renderOrder = 999999;
        return lines;
    }
    /**
     * One mesh for every pip of `selectionPips`.
     * ceiling: retail takes the ammo pip of a building from pips2.shp too (asm:1341044-1341051).
     * No stock building has PipScale=Ammo.
     */
    private createPipsSprite(row: Pip[]): THREE.Mesh {
        const object = this.gameObject;
        const building = object.isBuilding();
        const file = building ? PipOverlay.pipsFile : PipOverlay.pips2File;
        const geometries: THREE.BufferGeometry[] = [];
        const frames: number[] = [];
        const spacing = 4 * Coords.ISO_WORLD_SCALE;
        const left = building ? 0 : -Math.floor(PipOverlay.pipBrdFile.getImage(object.isInfantry() ? 1 : 0).width / 2);
        for (const pip of row) {
            let { frame, slot } = pip;
            if (building && frame >= file.numImages) {
                console.warn(`[PipOverlay] pips.shp has no frame ${frame} (${object.name}); drawing the empty slot`);
                frame = PERSON_EMPTY_PIP;
            }
            frames.push(frame);
            const image = file.getImage(pipImage(file, frame, building ? YR_PIPS_IMAGES : YR_PIPS2_IMAGES));
            const geometry = PipOverlay.geometries.get(image)!.clone();
            if (building) {
                geometry.translate(spacing * (slot + 1.5), 0, object.art.foundation.height * Coords.getWorldTileSize());
            } else {
                const ammo = frame === AMMO_IMAGE;
                const width = (ammo ? image : file.getImage(0)).width;
                const offset = Coords.screenDistanceToWorld(left + width * (slot + 0.5),
                    Math.floor(file.getImage(0).height / 2) + (ammo ? 0 : 3));
                geometry.translate(offset.x, 0, offset.y);
            }
            geometries.push(geometry);
        }
        const merged = BufferGeometryUtils.mergeBufferGeometries(geometries);
        const mesh = this.useSpriteBatching
            ? new BatchedMesh(merged, PipOverlay.material!, BatchMode.Merging)
            : new THREE.Mesh(merged, PipOverlay.material!);
        mesh.matrixAutoUpdate = false;
        mesh.renderOrder = building ? 999999 : 999996;
        mesh.userData.pipFrames = frames;
        return mesh;
    }
    private createControlGroupTexture(color: any): THREE.Texture {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d', { alpha: false })!;
        const borderWidth = BORDER_WIDTH;
        const size = CONTROL_GROUP_SIZE;
        canvas.width = 10 * (size.width + 2 * borderWidth);
        canvas.height = size.height + 2 * borderWidth;
        ctx.fillStyle = '#000';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.strokeStyle = color.asHexString();
        ctx.fillStyle = color.asHexString();
        ctx.font = 'bold 12px Arial, sans-serif';
        for (let i = 0; i < 10; i++) {
            const x = (size.width + 2 * borderWidth) * i;
            ctx.strokeRect(0.5 + x, 0.5, size.width + 2 * borderWidth - 1, canvas.height - 1);
            ctx.fillText(String(i), x + borderWidth + 0.5, size.height);
        }
        const texture = new THREE.Texture(canvas);
        texture.minFilter = THREE.NearestFilter;
        texture.magFilter = THREE.NearestFilter;
        texture.needsUpdate = true;
        return texture;
    }
    private createControlGroupSprite(groupNumber: number): THREE.Mesh {
        const color = this.gameObject.owner.color;
        if (!PipOverlay.controlGroupTextures.has(color.asHex())) {
            const texture = this.createControlGroupTexture(color);
            PipOverlay.controlGroupTextures.set(color.asHex(), texture);
        }
        const texture = PipOverlay.controlGroupTextures.get(color.asHex())!;
        const geometry = SpriteUtils.createSpriteGeometry({
            texture,
            textureArea: {
                x: groupNumber * (CONTROL_GROUP_SIZE.width + 2 * BORDER_WIDTH),
                y: 0,
                width: CONTROL_GROUP_SIZE.width + 2 * BORDER_WIDTH,
                height: CONTROL_GROUP_SIZE.height + 2 * BORDER_WIDTH,
            },
            camera: this.camera,
            align: { x: 1, y: -1 },
            scale: Coords.ISO_WORLD_SCALE,
        });
        let material = PipOverlay.controlGroupMaterials.get(texture);
        if (!material) {
            material = new THREE.MeshBasicMaterial({
                map: texture,
                alphaTest: 0.5,
                transparent: true,
                depthTest: false,
            });
            PipOverlay.controlGroupMaterials.set(texture, material);
        }
        const mesh = this.useSpriteBatching
            ? new BatchedMesh(geometry, material, BatchMode.Merging)
            : new THREE.Mesh(geometry, material);
        mesh.matrixAutoUpdate = false;
        mesh.renderOrder = 999996;
        return mesh;
    }
    private createPrimaryFactoryTexture(color: any): THREE.Texture {
        const canvas = OverlayUtils.createTextBox(this.strings.get('TXT_PRIMARY')!, {
            color: color.asHexString(),
            borderColor: color.asHexString(),
            backgroundColor: '#000',
            fontFamily: "'Fira Sans Condensed', Arial, sans-serif",
            fontSize: 12,
            fontWeight: '500',
            paddingTop: 5,
            paddingBottom: 5,
            paddingLeft: 2,
            paddingRight: 4,
        });
        const texture = new THREE.Texture(canvas);
        texture.minFilter = THREE.NearestFilter;
        texture.magFilter = THREE.NearestFilter;
        texture.needsUpdate = true;
        return texture;
    }
    private createPrimaryFactorySprite(): THREE.Mesh | undefined {
        if (!this.objectIsOpaqueToViewer()) {
            const color = this.gameObject.owner.color;
            if (!PipOverlay.primaryFactoryTextures.has(color.asHex())) {
                const texture = this.createPrimaryFactoryTexture(color);
                PipOverlay.primaryFactoryTextures.set(color.asHex(), texture);
            }
            const texture = PipOverlay.primaryFactoryTextures.get(color.asHex())!;
            const geometry = SpriteUtils.createSpriteGeometry({
                texture,
                camera: this.camera,
                align: { x: 1, y: -1 },
                offset: {
                    x: -Math.floor((texture.image as any).width / 2),
                    y: -Math.floor((texture.image as any).height / 2),
                },
                scale: Coords.ISO_WORLD_SCALE,
            });
            let material = PipOverlay.primaryFactoryMaterials.get(texture);
            if (!material) {
                material = new THREE.MeshBasicMaterial({
                    map: texture,
                    alphaTest: 0.5,
                    transparent: true,
                    depthTest: false,
                });
                PipOverlay.primaryFactoryMaterials.set(texture, material);
            }
            const mesh = this.useSpriteBatching
                ? new BatchedMesh(geometry, material, BatchMode.Merging)
                : new THREE.Mesh(geometry, material);
            mesh.renderOrder = 999999;
            return mesh;
        }
    }
    private createVeteranIndicator(gameObject: GameObject): THREE.Mesh | undefined {
        if (gameObject.veteranLevel) {
            const image = PipOverlay.pipsImage(chevronFrame(gameObject.veteranLevel));
            const geometry = PipOverlay.geometries.get(image)!;
            const mesh = this.useSpriteBatching
                ? new BatchedMesh(geometry, PipOverlay.material!, BatchMode.Merging)
                : new THREE.Mesh(geometry, PipOverlay.material!);
            mesh.matrixAutoUpdate = false;
            mesh.renderOrder = 999996;
            mesh.receiveShadow = false;
            return mesh;
        }
    }
    private createRepairWrench(): any {
        const wrench = this.animFactory('WRENCH');
        wrench.setRenderOrder(999998);
        return wrench;
    }
    private objectIsOpaqueToViewer(): boolean {
        const viewer = unbox<Player>(this.viewer);
        return !(!viewer || viewer.isObserver) &&
            !(this.gameObject.owner === viewer ||
                this.alliances.areAllied(this.gameObject.owner, viewer));
    }
    update(deltaTime: number): void {
        const gameObject = this.gameObject;
        if (gameObject.isDestroyed || gameObject.isCrashing) {
            this.rootObj!.visible = false;
            return;
        }
        const ownerColorHex = gameObject.owner.color.asHex();
        const ownerColorChanged = this.lastOwnerColorHex !== ownerColorHex;
        if (ownerColorChanged) {
            this.lastOwnerColorHex = ownerColorHex;
            this.invalidatedElements[3] = true;
            this.invalidatedElements[4] = true;
            this.invalidatedElements[5] = true;
        }
        if (gameObject.healthTrait.health !== this.lastHealth) {
            this.lastHealth = gameObject.healthTrait.health;
            this.invalidatedElements[0] = true;
        }
        const selectionLevel = this.selectionModel.getSelectionLevel();
        if (this.invalidatedElements[0] &&
            (selectionLevel >= SELECTION_LEVEL_MAP[0] || selectionLevel >= SELECTION_LEVEL_MAP[3])) {
            this.invalidatedElements[0] = undefined;
            this.updateHealthBarSprite(selectionLevel);
        }
        if (selectionLevel >= SELECTION_LEVEL_MAP[1]) {
            const key = this.computePipsDataKey(gameObject);
            if (this.lastPipsDataKey !== key) {
                this.lastPipsDataKey = key;
                this.updatePipsSprite(key);
            }
        }
        const controlGroup = this.selectionModel.getControlGroupNumber();
        if (this.lastControlGroup !== controlGroup) {
            this.lastControlGroup = controlGroup;
            this.invalidatedElements[3] = true;
        }
        if (this.invalidatedElements[3] && selectionLevel >= SELECTION_LEVEL_MAP[3]) {
            this.invalidatedElements[3] = undefined;
            this.updateControlGroupSprite(controlGroup);
        }
        const isPrimaryFactory = gameObject.isBuilding() &&
            !!gameObject.rules.factory &&
            gameObject.owner.production?.getPrimaryFactory(gameObject.rules.factory) === gameObject;
        if (this.lastPrimaryFactory !== isPrimaryFactory || this.lastOwner !== gameObject.owner) {
            this.lastPrimaryFactory = isPrimaryFactory;
            this.invalidatedElements[4] = true;
        }
        if (this.invalidatedElements[4] && selectionLevel >= SELECTION_LEVEL_MAP[4]) {
            this.invalidatedElements[4] = undefined;
            this.updatePrimaryFactorySprite(isPrimaryFactory);
        }
        const rallyPoint = (gameObject.isBuilding() && gameObject.rallyTrait?.getRallyPoint()) || undefined;
        if (this.lastRallyPoint !== rallyPoint || this.lastOwner !== gameObject.owner) {
            this.lastRallyPoint = rallyPoint;
            this.invalidatedElements[5] = true;
        }
        if (this.invalidatedElements[5] && selectionLevel >= SELECTION_LEVEL_MAP[5] && this.rallyLine) {
            this.invalidatedElements[5] = undefined;
            this.updateRallyPointLine(rallyPoint, this.rallyLine);
        }
        if (gameObject.isBuilding()) {
            const repairState = !gameObject.autoRepairTrait?.isDisabled();
            if (this.lastRepairState !== repairState) {
                this.lastRepairState = repairState;
                this.updateRepairWrenchSprite(repairState);
            }
        }
        else {
            if (this.lastVeteranLevel !== gameObject.veteranLevel) {
                this.lastVeteranLevel = gameObject.veteranLevel;
                this.updateVeteranIndicatorSprite(gameObject);
            }
        }
        this.updateFlyerHelper(selectionLevel, deltaTime);
        this.updateBehindAnim(deltaTime);
        this.updateDebugLabel();
        if (this.lastSelectionLevel === undefined || this.lastSelectionLevel !== selectionLevel) {
            this.lastSelectionLevel = selectionLevel;
            const elementMap = new Map<number, any>([
                [0, this.healthBar],
                [2, this.selectionBox],
                [1, this.pipsSprite],
                [3, this.controlGroupSprite],
                [4, this.primaryFactorySprite],
                [5, this.rallyLine],
            ]);
            elementMap.forEach((element, index) => {
                if (element) {
                    element.visible = selectionLevel >= SELECTION_LEVEL_MAP[index];
                }
            });
        }
        this.lastOwner = gameObject.owner;
        this.lastDebugTextEnabled = this.debugTextEnabled.value;
        this.repairWrench?.update(deltaTime);
    }
    private updateFlyerHelper(selectionLevel: SelectionLevel, deltaTime: number): void {
        if (this.flyHelper && this.gameObject.isUnit()) {
            let shouldShow: boolean;
            switch (this.flyerHelperOpt.value) {
                case FlyerHelperMode.Never:
                    shouldShow = false;
                    break;
                case FlyerHelperMode.Always:
                    shouldShow = true;
                    break;
                case FlyerHelperMode.Selected:
                    shouldShow = selectionLevel >= SelectionLevel.Selected;
                    break;
                default:
                    shouldShow = false;
            }
            shouldShow = shouldShow && this.gameObject.zone === ZoneType.Air;
            const flyHelperObj = this.flyHelper.get3DObject();
            flyHelperObj.visible = shouldShow;
            if (shouldShow) {
                this.flyHelper.update(deltaTime);
                const newY = -Coords.tileHeightToWorld(this.gameObject.tileElevation);
                if (newY !== flyHelperObj.position.y) {
                    flyHelperObj.position.y = newY;
                    flyHelperObj.updateMatrix();
                }
            }
        }
    }
    private updateBehindAnim(deltaTime: number): void {
        if (this.behindAnim) {
            const shouldShow = this.hiddenObjectsOpt.value &&
                this.gameObject.isSpawned &&
                this.gameObject.tile.occluded &&
                this.gameObject.art.canBeHidden &&
                this.gameObject.zone !== ZoneType.Air;
            if (shouldShow) {
                // Build before the first update: an Anim has no animation to
                // start until its 3D object exists, so the other order showed
                // SHP frame 0 for one rendered frame instead of Start=1.
                if (!this.behindAnim.get3DObject()?.parent) {
                    this.behindAnim.create3DObject();
                    this.rootObj!.add(this.behindAnim.get3DObject());
                    this.behindAnim.get3DObject().updateMatrix();
                }
                this.behindAnim.update(deltaTime);
            }
            else if (this.behindAnim.get3DObject()?.parent) {
                this.rootObj!.remove(this.behindAnim.get3DObject());
            }
        }
    }
    private updateDebugLabel(): void {
        const ownerColorHex = this.gameObject.owner.color.asHex();
        if (this.gameObject.debugLabel !== this.lastDebugLabel ||
            this.gameObject.owner !== this.lastOwner ||
            ownerColorHex !== this.lastDebugLabelOwnerColorHex ||
            this.debugTextEnabled.value !== this.lastDebugTextEnabled) {
            this.lastDebugLabel = this.gameObject.debugLabel;
            this.lastDebugLabelOwnerColorHex = ownerColorHex;
            if (this.debugLabel) {
                this.rootObj!.remove(this.debugLabel.get3DObject());
                this.debugLabel.dispose();
                this.debugLabel = undefined;
            }
            if (this.gameObject.debugLabel && this.debugTextEnabled.value) {
                const debugLabel = new DebugLabel(this.gameObject.debugLabel, this.gameObject.owner.color.asHex(), this.camera);
                this.debugLabel = debugLabel;
                debugLabel.create3DObject();
                debugLabel.get3DObject().renderOrder = 999999;
                this.rootObj!.add(debugLabel.get3DObject());
            }
        }
    }
    private updateRepairWrenchSprite(enabled: boolean): void {
        if (this.repairWrench) {
            this.rootObj!.remove(this.repairWrench.get3DObject());
        }
        if (enabled) {
            this.repairWrench = this.createRepairWrench();
            if (this.repairWrench) {
                this.repairWrench.create3DObject();
                this.rootObj!.add(this.repairWrench.get3DObject());
            }
        }
    }
    private updateVeteranIndicatorSprite(gameObject: GameObject): void {
        if (this.veteranIndicator) {
            this.rootObj!.remove(this.veteranIndicator);
        }
        this.veteranIndicator = this.createVeteranIndicator(gameObject);
        if (this.veteranIndicator) {
            this.rootObj!.add(this.veteranIndicator);
            const offset = Coords.screenDistanceToWorld(Math.floor(PipOverlay.pipBrdFile.getImage(gameObject.isInfantry() ? 1 : 0).width / 2) - Math.floor(PipOverlay.pipsImage(chevronFrame(1)).width / 2), 0);
            this.veteranIndicator.position.x = offset.x;
            this.veteranIndicator.position.y = 0;
            this.veteranIndicator.position.z = offset.y;
            this.veteranIndicator.updateMatrix();
        }
    }
    private updateRallyPointLine(rallyPoint: any, rallyLine: RallyPointFx): void {
        rallyLine.visible = false;
        if (rallyPoint && !this.objectIsOpaqueToViewer()) {
            rallyLine.sourcePos = this.gameObject.position.worldPosition;
            rallyLine.targetPos = Coords.tile3dToWorld(rallyPoint.rx + 0.5, rallyPoint.ry + 0.5, rallyPoint.z);
            rallyLine.color = new THREE.Color(this.gameObject.owner.color.asHex());
            rallyLine.needsUpdate = true;
            rallyLine.visible = true;
        }
    }
    private updatePrimaryFactorySprite(enabled: boolean): void {
        if (this.primaryFactorySprite) {
            this.rootObj!.remove(this.primaryFactorySprite);
        }
        if (enabled) {
            const sprite = this.createPrimaryFactorySprite();
            if (sprite) {
                this.primaryFactorySprite = sprite;
                this.rootObj!.add(sprite);
            }
        }
    }
    private updateControlGroupSprite(groupNumber: number | undefined): void {
        if (this.controlGroupSprite) {
            this.rootObj!.remove(this.controlGroupSprite);
        }
        if (groupNumber !== undefined) {
            const sprite = this.createControlGroupSprite(groupNumber);
            this.controlGroupSprite = sprite;
            const gameObject = this.gameObject;
            if (gameObject.isBuilding()) {
                sprite.position.x = 1;
                sprite.position.y = Coords.tileHeightToWorld(gameObject.art.height - 0.5);
                sprite.position.z = Coords.getWorldTileSize() * gameObject.art.foundation.height;
            }
            else if (gameObject.isInfantry()) {
                const offset = Coords.screenDistanceToWorld(-(CONTROL_GROUP_SIZE.width + 2 * BORDER_WIDTH +
                    PipOverlay.pipBrdFile.getImage(1).width / 2 + 1), -PipOverlay.pipBrdFile.height / 2);
                sprite.position.x = offset.x;
                sprite.position.y = this.healthBar!.position.y;
                sprite.position.z = offset.y;
            }
            else {
                const offset = Coords.screenDistanceToWorld(-PipOverlay.pipBrdFile.getImage(0).width / 2, PipOverlay.pipBrdFile.height / 2);
                sprite.position.x = offset.x;
                sprite.position.y = this.healthBar!.position.y;
                sprite.position.z = offset.y;
            }
            sprite.updateMatrix();
            this.rootObj!.add(sprite);
        }
    }
    private updatePipsSprite(row: Pip[]): void {
        if (this.pipsSprite) {
            this.rootObj!.remove(this.pipsSprite);
            this.pipsSprite.geometry.dispose();
            this.pipsSprite = undefined;
        }
        if (row.length) {
            this.pipsSprite = this.createPipsSprite(row);
            this.rootObj!.add(this.pipsSprite);
        }
    }
    private computePipsDataKey(gameObject: GameObject): Pip[] {
        const row = selectionPips(gameObject, this.objectIsOpaqueToViewer());
        return samePips(row, this.lastPipsDataKey) ? this.lastPipsDataKey : row;
    }
    private updateHealthBarSprite(selectionLevel: SelectionLevel): void {
        if (this.healthBar) {
            this.rootObj!.remove(this.healthBar);
            if (this.gameObject.isBuilding()) {
                this.healthBar = this.createBuildingHealthBar(this.gameObject);
            }
            else {
                const { healthBarWrapper, selectionBox } = this.createUnitHealthBar(this.gameObject);
                this.healthBar = healthBarWrapper;
                this.selectionBox = selectionBox;
                selectionBox.visible = selectionLevel >= SELECTION_LEVEL_MAP[2];
            }
            this.rootObj!.add(this.healthBar);
        }
    }
    get3DObject(): THREE.Object3D | undefined {
        return this.rootObj;
    }
    dispose(): void {
        this.pipsSprite?.geometry.dispose();
        this.disposables.dispose();
        this.repairWrench?.dispose();
        this.flyHelper?.dispose();
        this.behindAnim?.dispose();
        this.debugLabel?.dispose();
        this.animFactory = undefined as any;
    }
}
