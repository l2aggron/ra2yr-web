import * as THREE from "three";
import { MeshLine, MeshLineMaterial } from "three.meshline";
import { Coords } from "@/game/Coords";
import type { Palette } from "@/data/Palette";
import { getMeshLineResolution } from "@/engine/renderable/fx/MeshLineResolution";
import { CAP_CAMERA_UNITS, capShiftWorld, meshLineWidthFor } from "@/engine/renderable/entity/RetailPixelLine";
import { cloneConfig, configsAreEqual, configHasTarget } from "@/game/gameobject/task/system/TargetLinesConfig";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
// Retail FootClass::DrawActionLines 0x4DC060: a solid line, colour THEATER_PAL
// index 8 toward a Target and index 3 toward a destination, shown while a
// global 25-frame timer (FrameTimer::Init25 0x70D150) runs.
const TARGET_PALETTE_INDEX = 8;
const DESTINATION_PALETTE_INDEX = 3;
const SHOW_TICKS = 25;
interface LineObjects {
    root: THREE.Object3D;
    line: THREE.Mesh;
    meshLine: MeshLine;
    points: number[];
    srcEnd: THREE.Vector3;
    destEnd: THREE.Vector3;
    srcLineHead: THREE.Mesh;
    destLineHead: THREE.Mesh;
}
export class TargetLines {
    private obj?: THREE.Object3D;
    private unitPaths = new Map<any, any>();
    private unitLines = new Map<any, LineObjects>();
    private lineHeadGeometry: THREE.PlaneGeometry;
    private attackLineMaterial?: MeshLineMaterial;
    private moveLineMaterial?: MeshLineMaterial;
    private attackLineHeadMaterial?: THREE.MeshBasicMaterial;
    private moveLineHeadMaterial?: THREE.MeshBasicMaterial;
    private selectionHash?: string;
    private showStartTick?: number;
    private cameraHash?: string;
    private capShift: THREE.Vector3;
    constructor(private currentPlayer: any, private unitSelection: any, private camera: any, private debugPaths: any, private enabled: any, private game: { currentTick: number }, private palette: Palette) {
        this.lineHeadGeometry = new THREE.PlaneGeometry(CAP_CAMERA_UNITS, CAP_CAMERA_UNITS);
        this.capShift = capShiftWorld(camera);
    }
    // The meshline fragment shader writes its colour with no <colorspace_fragment>
    // (three.meshline meshline_frag: `gl_FragColor = c`), so the uniform's raw
    // components reach the sRGB canvas unencoded. Store the palette bytes as-is
    // (no sRGB -> linear conversion) so the line's on-screen bytes are the
    // palette bytes; the caps go through MeshBasicMaterial, which encodes.
    private createLineMaterial(paletteIndex: number): MeshLineMaterial {
        return new MeshLineMaterial({
            color: new THREE.Color().setHex(this.palette.getColorAsHex(paletteIndex), THREE.LinearSRGBColorSpace),
            lineWidth: meshLineWidthFor(this.camera.zoom),
            resolution: getMeshLineResolution(this.camera),
            sizeAttenuation: 0,
            transparent: true,
            depthTest: false,
            depthWrite: false,
        });
    }
    private createHeadMaterial(paletteIndex: number): THREE.MeshBasicMaterial {
        return new THREE.MeshBasicMaterial({
            color: new THREE.Color(this.palette.getColorAsHex(paletteIndex)),
            transparent: true,
            depthTest: false,
            depthWrite: false,
        });
    }
    create3DObject(): void {
        if (this.obj) {
            return;
        }
        this.obj = new THREE.Object3D();
        this.obj.name = "target_lines";
        this.obj.matrixAutoUpdate = false;
        this.attackLineMaterial = this.createLineMaterial(TARGET_PALETTE_INDEX);
        this.moveLineMaterial = this.createLineMaterial(DESTINATION_PALETTE_INDEX);
        this.attackLineHeadMaterial = this.createHeadMaterial(TARGET_PALETTE_INDEX);
        this.moveLineHeadMaterial = this.createHeadMaterial(DESTINATION_PALETTE_INDEX);
        this.cameraHash = this.computeCameraHash();
    }
    private computeCameraHash(): string {
        return this.camera.zoom + "_" + this.camera.top + "_" + this.camera.right;
    }
    // The meshline width is zoom-dependent (SPEC-PX-22), so re-set it when the camera changes.
    private syncCamera(): void {
        const hash = this.computeCameraHash();
        if (hash === this.cameraHash) {
            return;
        }
        this.cameraHash = hash;
        for (const material of [this.attackLineMaterial, this.moveLineMaterial]) {
            if (material) {
                material.lineWidth = meshLineWidthFor(this.camera.zoom);
                material.uniforms.resolution.value.copy(getMeshLineResolution(this.camera));
            }
        }
    }
    get3DObject(): THREE.Object3D | undefined {
        return this.obj;
    }
    forceShow(): void {
        this.selectionHash = undefined;
    }
    update(_now: number): void {
        if (this.obj) {
            this.obj.visible = this.enabled.value;
        }
        this.syncCamera();
        if (!this.enabled.value) {
            return;
        }
        const selectionHash = this.unitSelection.getHash();
        if (this.selectionHash === undefined || this.selectionHash !== selectionHash) {
            this.selectionHash = selectionHash;
            this.hideAllLines();
            this.unitPaths.clear();
            this.disposeUnitLines();
            this.unitSelection.getSelectedUnits().forEach((unit: any) => {
                if (!unit.isUnit() || (this.currentPlayer && unit.owner !== this.currentPlayer)) {
                    return;
                }
                this.unitPaths.set(unit, cloneConfig(unit.unitOrderTrait.targetLinesConfig));
                this.updateLines(unit);
                if (unit.zone === ZoneType.Air ||
                    configHasTarget(unit.unitOrderTrait.targetLinesConfig)) {
                    this.showLines(unit);
                }
            });
            return;
        }
        let pathsChanged = false;
        this.unitSelection.getSelectedUnits().forEach((unit: any) => {
            if (!unit.isUnit() || (this.currentPlayer && unit.owner !== this.currentPlayer)) {
                return;
            }
            const targetLinesConfig = unit.unitOrderTrait.targetLinesConfig;
            const previousConfig = this.unitPaths.get(unit);
            const configChanged = !this.unitPaths.has(unit) ||
                !configsAreEqual(previousConfig, targetLinesConfig) ||
                !!targetLinesConfig?.isRecalc;
            if (configChanged) {
                this.unitPaths.set(unit, cloneConfig(targetLinesConfig));
                pathsChanged = true;
                this.updateLines(unit);
                if (configHasTarget(targetLinesConfig)) {
                    this.showLines(unit);
                }
            }
            this.updateLineEndpoints(unit);
        });
        if (pathsChanged) {
            return;
        }
        if (this.showStartTick !== undefined && this.game.currentTick - this.showStartTick >= SHOW_TICKS) {
            this.hideAllLines();
        }
    }
    showLines(unit: any): void {
        const lineObjects = this.unitLines.get(unit);
        if (!lineObjects) {
            return;
        }
        this.showStartTick = this.game.currentTick;
        lineObjects.root.visible = true;
    }
    hideAllLines(): void {
        this.showStartTick = undefined;
        this.unitLines.forEach((objects) => {
            objects.root.visible = false;
        });
    }
    updateLines(unit: any): void {
        let config = unit.unitOrderTrait.targetLinesConfig;
        if (!config || !configHasTarget(config)) {
            if (unit.zone !== ZoneType.Air) {
                const existing = this.unitLines.get(unit);
                if (existing) {
                    this.obj?.remove(existing.root);
                    this.disposeLineObjects(existing);
                    this.unitLines.delete(unit);
                }
                return;
            }
            config = {
                pathNodes: [
                    { tile: unit.tile, onBridge: undefined },
                    { tile: unit.tile, onBridge: undefined },
                ],
            };
        }
        const positions: number[] = [];
        let pathNodes = config.pathNodes;
        if (pathNodes.length) {
            if (!this.debugPaths.value) {
                pathNodes = [pathNodes[0], pathNodes[pathNodes.length - 1]];
            }
            pathNodes.forEach((node: any) => {
                const position = Coords.tile3dToWorld(node.tile.rx + 0.5, node.tile.ry + 0.5, node.tile.z + (node.onBridge?.tileElevation ?? 0));
                positions.push(position.x, position.y, position.z);
            });
            positions.splice(positions.length - 3, 3, unit.position.worldPosition.x, unit.position.worldPosition.y, unit.position.worldPosition.z);
        }
        else {
            const target = config.target;
            positions.push(target.position.worldPosition.x, target.position.worldPosition.y, target.position.worldPosition.z, unit.position.worldPosition.x, unit.position.worldPosition.y, unit.position.worldPosition.z);
        }
        const isAttack = !!config.isAttack;
        const meshLine = new MeshLine();
        meshLine.setPoints(positions);
        const line = new THREE.Mesh(meshLine.geometry, isAttack ? this.attackLineMaterial! : this.moveLineMaterial!);
        line.matrixAutoUpdate = false;
        line.frustumCulled = false;
        const srcLineHead = this.createLineHead(isAttack);
        const destLineHead = this.createLineHead(isAttack);
        const srcEnd = new THREE.Vector3(positions[positions.length - 3], positions[positions.length - 2], positions[positions.length - 1]);
        const destEnd = new THREE.Vector3(positions[0], positions[1], positions[2]);
        this.placeLineHead(srcLineHead, srcEnd);
        this.placeLineHead(destLineHead, destEnd);
        line.renderOrder = 1000000;
        srcLineHead.renderOrder = 1000000;
        destLineHead.renderOrder = 1000000;
        const root = new THREE.Object3D();
        root.matrixAutoUpdate = false;
        root.visible = false;
        root.add(line);
        root.add(srcLineHead);
        root.add(destLineHead);
        const existing = this.unitLines.get(unit);
        if (existing) {
            this.obj?.remove(existing.root);
            this.disposeLineObjects(existing);
        }
        this.unitLines.set(unit, {
            root,
            line,
            meshLine,
            points: positions,
            srcEnd,
            destEnd,
            srcLineHead,
            destLineHead,
        });
        this.obj?.add(root);
    }
    private placeLineHead(head: THREE.Mesh, endpoint: THREE.Vector3): void {
        head.position.copy(endpoint).add(this.capShift);
        head.updateMatrix();
    }
    createLineHead(isAttack: boolean): THREE.Mesh {
        const lineHead = new THREE.Mesh(this.lineHeadGeometry, isAttack ? this.attackLineHeadMaterial! : this.moveLineHeadMaterial!);
        const rotation = new THREE.Quaternion().setFromEuler(this.camera.rotation);
        lineHead.setRotationFromQuaternion(rotation);
        lineHead.matrixAutoUpdate = false;
        return lineHead;
    }
    disposeUnitLines(): void {
        this.unitLines.forEach((lineObjects) => {
            this.disposeLineObjects(lineObjects);
        });
        this.unitLines.clear();
    }
    disposeLineObjects(lineObjects: LineObjects): void {
        lineObjects.meshLine.dispose();
    }
    dispose(): void {
        this.disposeUnitLines();
        this.attackLineMaterial?.dispose();
        this.attackLineHeadMaterial?.dispose();
        this.moveLineMaterial?.dispose();
        this.moveLineHeadMaterial?.dispose();
        this.lineHeadGeometry.dispose();
    }
    private updateLineEndpoints(unit: any): void {
        const lineObjects = this.unitLines.get(unit);
        // A hidden line is not dragged: meshline reallocates every attribute per
        // setPoints, and showLines always follows a fresh updateLines.
        if (!lineObjects || !lineObjects.root.visible || lineObjects.points.length < 6) {
            return;
        }
        const worldPosition = unit.position.worldPosition;
        const srcChanged = !worldPosition.equals(lineObjects.srcEnd);
        const target = unit.unitOrderTrait.targetLinesConfig?.target;
        const targetPosition = target?.position.worldPosition;
        const destChanged = !!targetPosition && !targetPosition.equals(lineObjects.destEnd);
        if (!srcChanged && !destChanged) {
            return;
        }
        const points = lineObjects.points;
        if (srcChanged) {
            points.splice(points.length - 3, 3, worldPosition.x, worldPosition.y, worldPosition.z);
            lineObjects.srcEnd.copy(worldPosition);
            this.placeLineHead(lineObjects.srcLineHead, lineObjects.srcEnd);
        }
        if (targetPosition && destChanged) {
            points.splice(0, 3, targetPosition.x, targetPosition.y, targetPosition.z);
            lineObjects.destEnd.copy(targetPosition);
            this.placeLineHead(lineObjects.destLineHead, lineObjects.destEnd);
        }
        lineObjects.meshLine.setPoints(points);
    }
}
