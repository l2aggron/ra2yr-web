import * as THREE from "three";
import { Coords } from "@/game/Coords";

// One zoom-1 pixel in WorldScene.getCameraParams. Projection applies zoom
// and the renderer applies pixel ratio, both also to the screen offsets.
const pixel = Coords.COS_ISO_CAMERA_BETA * Coords.ISO_WORLD_SCALE;

export function beamColor(roll: number): number[] {
    return roll <= 255 ? [roll, 0, 0] : [255, (110 * roll / 14) & 255, (30 * roll / 14) & 255];
}

export function jitterTarget(target: THREE.Vector3, millis: number): THREE.Vector3 {
    const t = Math.floor(millis / 128);
    const end = target.clone();
    end.x += 15 * Math.sin(0.37 * t);
    end.y += 15 * Math.cos(t);
    return end;
}

// TacticalMap::Render -> TechnoClass::DrawAirstrikeFlare @0x705860.
export class DesignatorBeamFx {
    private container?: { remove(item: DesignatorBeamFx): void };
    private readonly start = new THREE.Vector3();
    private readonly target = new THREE.Vector3();
    private readonly positions = new THREE.BufferAttribute(new Float32Array(60 * 3), 3);
    private readonly colors = new THREE.BufferAttribute(new Float32Array(60 * 3), 3);
    private readonly mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
        vertexColors: true,
        transparent: true,
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide,
        // Retail channels are already display bytes. Do not encode them again.
        vertexShader: `varying vec3 rgb;
            void main() {
                rgb = color;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
        fragmentShader: `varying vec3 rgb;
            void main() { gl_FragColor = vec4(rgb, 1.0); }`,
    }));

    constructor(private camera: THREE.Camera) {}

    setContainer(container: { remove(item: DesignatorBeamFx): void }): void {
        this.container = container;
    }

    create3DObject(): void {
        this.mesh.name = "fx_designator";
        this.mesh.frustumCulled = false;
        this.mesh.material.forceSinglePass = true;
        const geometry = this.mesh.geometry;
        geometry.setAttribute("position", this.positions);
        geometry.setAttribute("color", this.colors);
        const indices: number[] = [];
        for (let i = 0; i < 60; i += 4) indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
        geometry.setIndex(indices);
    }

    get3DObject() {
        return this.mesh;
    }

    updateEndpoints(start: THREE.Vector3, target: THREE.Vector3): void {
        this.start.copy(start);
        this.target.copy(target);
    }

    update(millis: number, roll = 190 + Math.floor(Math.random() * 81)): void {
        const end = jitterTarget(this.target, millis);
        const right = new THREE.Vector3(pixel, 0, 0).applyQuaternion(this.camera.quaternion);
        const up = new THREE.Vector3(0, pixel, 0).applyQuaternion(this.camera.quaternion);
        const delta = end.clone().sub(this.start);
        const dy = delta.dot(up);
        const axis = Math.abs(dy) >= Math.abs(delta.dot(right)) ? right : up;
        const rgb = beamColor(roll);
        let index = 0;
        const point = new THREE.Vector3();
        const vertex = (origin: THREE.Vector3, offset: THREE.Vector3, distance: number, intensity: number) => {
            point.copy(origin).addScaledVector(offset, distance);
            this.positions.setXYZ(index, point.x, point.y, point.z);
            this.colors.setXYZ(index++, (rgb[0] * intensity >> 8) / 255,
                (rgb[1] * intensity >> 8) / 255, (rgb[2] * intensity >> 8) / 255);
        };
        const from = this.start.clone();
        const to = new THREE.Vector3();
        for (let i = 0; i < 4; i++) {
            to.lerpVectors(this.start, end, (i + 1) / 4);
            for (let lane = -1; lane <= 1; lane++) {
                const intensity = lane === 0 ? [255, 191, 127, 64][i] : 100 - 25 * i;
                for (const origin of [from, to]) {
                    vertex(origin, axis, lane - 0.5, intensity);
                    vertex(origin, axis, lane + 0.5, intensity);
                }
            }
            from.copy(to);
        }
        if (dy > 0) {
            for (const [bottom, top, halfWidth] of [[-2, -1, 1], [-1, 1, 2], [1, 2, 1]]) {
                for (const y of [bottom, top]) {
                    for (const x of [-halfWidth, halfWidth]) {
                        point.copy(end).addScaledVector(up, y).addScaledVector(right, x);
                        this.positions.setXYZ(index, point.x, point.y, point.z);
                        this.colors.setXYZ(index++, 1, 0, 0);
                    }
                }
            }
        }
        this.mesh.geometry.setDrawRange(0, index / 4 * 6);
        this.positions.needsUpdate = this.colors.needsUpdate = true;
    }

    removeAndDispose(): void {
        this.container?.remove(this);
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
    }
}
