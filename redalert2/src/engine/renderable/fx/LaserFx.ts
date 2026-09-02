import * as THREE from 'three';
import { MeshLine, MeshLineMaterial } from 'three.meshline';
import { getMeshLineResolution } from '@/engine/renderable/fx/MeshLineResolution';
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
    private container?: Container;
    private lineMesh?: THREE.Mesh;
    private firstUpdateMillis?: number;
    private timeLeft: number = 1;
    /**
     * `durationSeconds` of 0 makes the beam persistent: it neither fades nor
     * removes itself, and whoever created it drives its endpoints and its
     * removal (the Magnetron's hold beam).
     */
    constructor(camera: THREE.Camera, sourcePos: THREE.Vector3, targetPos: THREE.Vector3, color: THREE.Color, durationSeconds: number, width: number) {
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
    updateEndpoints(sourcePos: THREE.Vector3, targetPos: THREE.Vector3): void {
        if (sourcePos.equals(this.sourcePos) && targetPos.equals(this.targetPos)) {
            return;
        }
        this.sourcePos = sourcePos;
        this.targetPos = targetPos;
        if (this.lineMesh) {
            this.lineMesh.geometry.dispose();
            this.lineMesh.geometry = this.createGeometry();
        }
    }
    removeAndDispose(): void {
        this.container?.remove(this);
        this.dispose();
    }
    update(timeMillis: number): void {
        if (!this.durationSeconds) {
            return;
        }
        if (!this.firstUpdateMillis) {
            this.firstUpdateMillis = timeMillis;
        }
        this.timeLeft = Math.max(0, 1 - (timeMillis - this.firstUpdateMillis) / (1000 * this.durationSeconds));
        const material = this.lineMesh!.material as MeshLineMaterial;
        material.uniforms.opacity.value = +this.timeLeft;
        if (this.isFinished()) {
            this.container!.remove(this);
            this.dispose();
        }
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
        const material = new MeshLineMaterial({
            color: this.color.clone(),
            lineWidth: this.width,
            resolution: getMeshLineResolution(this.camera),
            transparent: true,
            sizeAttenuation: 0,
            blending: THREE.AdditiveBlending
        });
        return new THREE.Mesh(this.createGeometry(), material);
    }
    private isFinished(): boolean {
        return this.timeLeft === 0;
    }
    dispose(): void {
        if (this.lineMesh) {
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
