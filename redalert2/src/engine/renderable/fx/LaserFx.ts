import * as THREE from 'three';
import { meshLineColor } from '@/engine/renderable/fx/MeshLineColor';
import { MeshLine, MeshLineMaterial } from 'three.meshline';
import { getMeshLineResolution } from '@/engine/renderable/fx/MeshLineResolution';
import { meshLineWidthFor } from '@/engine/renderable/entity/RetailPixelLine';
interface Container {
    remove(item: LaserFx): void;
}
export class LaserFx {
    private camera: THREE.Camera;
    private sourcePos: THREE.Vector3;
    private targetPos: THREE.Vector3;
    private color: THREE.Color;
    private durationSeconds: number;
    private width: number;
    private zoom?: number;
    private endIntensity: number;
    private container?: Container;
    private lineMesh?: THREE.Mesh;
    private texture?: THREE.DataTexture;
    private firstUpdateMillis?: number;
    private timeLeft: number = 1;
    /**
     * The trailing arguments follow retail LaserDrawClass (YRpp
     * LaserDrawClass.h:19-22: duration, blinks, fades, startIntensity,
     * endIntensity): a beam fades from full strength to `endIntensity` over its
     * duration and is then removed. Every caller here starts at 1.0 and fades.
     * `sheathed` is the draw path of a beam with a LaserOuterColor (0x550260, the line
     * function 0x4BDF00): `rows` replace the pixels under them, and the fade darkens the
     * rows instead of adding less light.
     * ceiling: retail also scales the rows by the light map; the port has no such map for effects.
     */
    constructor(camera: THREE.Camera, sourcePos: THREE.Vector3, targetPos: THREE.Vector3, color: THREE.Color, durationSeconds: number, width: number, endIntensity: number = 0, private readonly rows?: readonly number[], private readonly sheathed = false) {
        this.endIntensity = endIntensity;
        this.camera = camera;
        this.sourcePos = sourcePos;
        this.targetPos = targetPos;
        this.color = color;
        this.durationSeconds = durationSeconds;
        this.width = width;
    }
    setContainer(container: Container): void {
        this.container = container;
    }
    get3DObject(): THREE.Mesh | undefined {
        return this.lineMesh;
    }
    create3DObject(): void {
        if (!this.lineMesh) {
            this.lineMesh = this.createObject();
            this.lineMesh.name = "fx_laser";
        }
    }
    update(timeMillis: number): void {
        if (!this.firstUpdateMillis) {
            this.firstUpdateMillis = timeMillis;
        }
        this.timeLeft = Math.max(0, 1 - (timeMillis - this.firstUpdateMillis) / (1000 * this.durationSeconds));
        const material = this.lineMesh!.material as MeshLineMaterial;
        if (this.rows && this.zoom !== (this.camera as THREE.OrthographicCamera).zoom) {
            material.uniforms.lineWidth.value = this.lineWidth();
        }
        const intensity = this.endIntensity + (1 - this.endIntensity) * this.timeLeft;
        if (this.sheathed) {
            material.uniforms.color.value.setScalar(intensity);
        }
        else {
            material.uniforms.opacity.value = intensity;
        }
        if (this.isFinished()) {
            this.container!.remove(this);
            this.dispose();
        }
    }
    private lineWidth(): number {
        if (!this.rows) return this.width;
        this.zoom = (this.camera as THREE.OrthographicCamera).zoom;
        return this.rows.length * meshLineWidthFor(this.zoom);
    }
    private createGeometry(): THREE.BufferGeometry {
        const meshLine = new MeshLine();
        meshLine.setPoints([
            this.sourcePos.x, this.sourcePos.y, this.sourcePos.z,
            this.targetPos.x, this.targetPos.y, this.targetPos.z,
        ]);
        return meshLine.geometry;
    }
    private createObject(): THREE.Mesh {
        const resolution = getMeshLineResolution(this.camera);
        if (this.rows) {
            // MeshLine runs U along the beam and V across it.
            const data = new Uint8Array(this.rows.length * 4);
            this.rows.forEach((color, i) => data.set([color >> 16, color >> 8, color, 255], i * 4));
            this.texture = new THREE.DataTexture(data, 1, this.rows.length);
            this.texture.minFilter = this.texture.magFilter = THREE.NearestFilter;
            this.texture.needsUpdate = true;
        }
        const material = new MeshLineMaterial({
            ...(this.texture && { map: this.texture, useMap: 1 }),
            color: this.texture ? new THREE.Color(0xffffff) : meshLineColor(this.color),
            lineWidth: this.lineWidth(),
            resolution,
            transparent: true,
            sizeAttenuation: 0,
            blending: this.sheathed ? THREE.NormalBlending : THREE.AdditiveBlending
        });
        return new THREE.Mesh(this.createGeometry(), material);
    }
    private isFinished(): boolean {
        return this.timeLeft === 0;
    }
    dispose(): void {
        if (this.lineMesh) {
            this.texture?.dispose();
            this.lineMesh.geometry.dispose();
            const material = this.lineMesh.material;
            if (Array.isArray(material)) {
                material.forEach((entry) => entry.dispose());
            }
            else {
                material.dispose();
            }
        }
    }
}
