import { LATE_HULL_ORDER } from '../fx/airDrawSlot';
import { setBucketRenderOrder } from '../entity/unit/bridgeRenderOrder';
import { Coords } from '@/game/Coords';
import * as THREE from 'three';
interface Camera {
    rotation: {
        y: number;
    };
}
export abstract class VxlBuilder {
    protected waveRef = 0;
    private waveBucket = 0;

    setWaveStencil(ref: number, bucket: number): void {
        this.waveBucket = bucket;
        if (this.waveRef !== ref) {
            this.waveRef = ref;
            this.updateWaveMaterial();
        }
        this.updateWaveOrder();
    }

    protected abstract updateWaveMaterial(): void;

    protected updateWaveOrder(): void {
        this.sections?.forEach(mesh => {
            const material = mesh.material as THREE.Material;
            setBucketRenderOrder(mesh, this.waveRef && !material.transparent ? LATE_HULL_ORDER : this.waveBucket);
        });
    }

    protected camera: Camera;
    protected object?: THREE.Object3D;
    protected sections?: Map<string, THREE.Mesh>;
    protected localBoundingBox?: THREE.Box3;
    constructor(camera: Camera) {
        this.camera = camera;
    }
    build(): THREE.Object3D {
        if (this.object) {
            return this.object;
        }
        const rootObject = this.object = new THREE.Object3D();
        const scale = Math.cos(this.camera.rotation.y) * Coords.ISO_WORLD_SCALE;
        rootObject.scale.set(scale, scale, scale);
        const rotationContainer = new THREE.Object3D();
        rotationContainer.rotation.x = -Math.PI / 2;
        rotationContainer.rotation.z = +Math.PI / 2;
        rotationContainer.matrixAutoUpdate = false;
        rotationContainer.updateMatrix();
        rootObject.add(rotationContainer);
        const meshes = this.sections = this.createVxlMeshes();
        meshes.forEach((mesh) => {
            mesh.matrixAutoUpdate = false;
            rotationContainer.add(mesh);
            if (!this.localBoundingBox) {
                if (!mesh.geometry.boundingBox) {
                    mesh.geometry.computeBoundingBox();
                }
                if (mesh.geometry.boundingBox) {
                    this.localBoundingBox = new THREE.Box3(mesh.geometry.boundingBox.min.clone().multiplyScalar(scale), mesh.geometry.boundingBox.max.clone().multiplyScalar(scale));
                    const tempMinX = this.localBoundingBox.min.x;
                    this.localBoundingBox.min.x = this.localBoundingBox.min.y;
                    this.localBoundingBox.min.y = tempMinX;
                    const tempMaxX = this.localBoundingBox.max.x;
                    this.localBoundingBox.max.x = this.localBoundingBox.max.y;
                    this.localBoundingBox.max.y = tempMaxX;
                }
            }
        });
        rootObject.matrixAutoUpdate = false;
        rootObject.updateMatrix();
        return rootObject;
    }
    getSection(sectionName: string): THREE.Mesh | undefined {
        if (!this.sections) {
            throw new Error("Vxl object must be built first");
        }
        return this.sections.get(sectionName);
    }
    getLocalBoundingBox(): THREE.Box3 | undefined {
        return this.localBoundingBox;
    }
    abstract createVxlMeshes(): Map<string, THREE.Mesh>;
}
