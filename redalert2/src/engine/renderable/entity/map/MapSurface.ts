import * as Coords from "@/game/Coords";
import * as rampHeights from "@/game/theater/rampHeights";
import * as BufferGeometryUtils from "@/engine/gfx/BufferGeometryUtils";
import { CompositeDisposable } from "@/util/disposable/CompositeDisposable";
import { ReachLimitedShadowMaterial } from "@/engine/gfx/material/ReachLimitedShadowMaterial";
import { computeShadowReach } from "@/engine/renderable/ShadowCamera";
import { drawInCasterSlot } from "@/engine/renderable/entity/unit/bridgeRenderOrder";
import * as THREE from "three";
export const MAGIC_OFFSET = 0.05;
export class MapSurface {
    private visible: boolean = true;
    private disposables: CompositeDisposable;
    private map: any;
    private theater: any;
    private target?: THREE.Object3D;
    constructor(map: any, theater: any) {
        this.disposables = new CompositeDisposable();
        this.map = map;
        this.theater = theater;
    }
    get3DObject(): THREE.Object3D | undefined {
        return this.target;
    }
    create3DObject(): void {
        let obj = this.get3DObject();
        if (!obj) {
            obj = this.createObject();
            obj.name = "map_surface_shadow";
            obj.matrixAutoUpdate = false;
            obj.visible = this.visible;
            this.target = obj;
        }
    }
    update(): void { }
    setVisible(visible: boolean): void {
        this.visible = visible;
        if (this.target) {
            this.target.visible = visible;
        }
    }
    private createObject(): THREE.Mesh {
        const geometries: THREE.BufferGeometry[] = [];
        const tiles = this.map.tiles;
        tiles.forEach((tile: any) => {
            const pos = Coords.Coords.tile3dToWorld(tile.rx, tile.ry, tile.z);
            const geometry = this.createRectGeometry(tile.rampType);
            geometry.applyMatrix4(new THREE.Matrix4().makeTranslation(pos.x, pos.y + MAGIC_OFFSET, pos.z));
            geometries.push(geometry);
        });
        const mergedGeometry = BufferGeometryUtils.BufferGeometryUtils.mergeBufferGeometries(geometries);
        // Load-bearing, not cosmetic: three's shadow-receiver vertex path reads
        // the normal attribute unconditionally, even with shadowNormalBias 0 --
        // <shadowmap_vertex> computes normalize(normalMatrix * normal) and adds
        // normal * bias to the world position. Without normals the attribute
        // reads as the zero vector, normalize() yields NaN, and NaN * 0.0 is
        // still NaN, so vDirectionalShadowCoord is NaN, every fragment fails
        // getShadow()'s frustum test and this surface never darkens: vehicles
        // lose their shadow entirely. (Measured on ANGLE/D3D11; drivers that
        // return 0 from normalize(vec3(0)) hide the defect, which is why iOS
        // never showed it.)
        mergedGeometry.computeVertexNormals();
        const material = new ReachLimitedShadowMaterial({ reach: computeShadowReach() });
        material.opacity = 0.5;
        const mesh = new THREE.Mesh(mergedGeometry, material);
        mesh.receiveShadow = true;
        // In bucket 0's slot (bridgeRenderOrder.ts): after the bodies of the
        // units on the ground and before the high-bridge deck, so the deck
        // covers the shadow of a unit standing under it. A unit on the deck
        // shadows the deck's own receiver instead (Overlay.ts).
        drawInCasterSlot(mesh, 0, 5);
        mesh.frustumCulled = false;
        this.disposables.add(mergedGeometry, material);
        return mesh;
    }
    private createRectGeometry(rampType: number): THREE.BufferGeometry {
        const tileSize = Coords.Coords.getWorldTileSize();
        const heights = rampHeights.rampHeights[rampType];
        const geometry = new THREE.BufferGeometry();
        const positions = new Float32Array([
            0, Coords.Coords.tileHeightToWorld(heights[0]), tileSize,
            tileSize, Coords.Coords.tileHeightToWorld(heights[3]), tileSize,
            0, Coords.Coords.tileHeightToWorld(heights[1]), 0,
            tileSize, Coords.Coords.tileHeightToWorld(heights[2]), 0,
        ]);
        const indices = new Uint16Array([0, 1, 2, 3, 2, 1]);
        geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
        geometry.setIndex(new THREE.BufferAttribute(indices, 1));
        return geometry;
    }
    dispose(): void {
        this.disposables.dispose();
    }
}
