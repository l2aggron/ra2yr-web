import * as THREE from "three";
import { Coords } from "@/game/Coords";

// One zoom-1 pixel in WorldScene.getCameraParams. Projection applies zoom
// and the renderer applies pixel ratio, both also to the screen offsets.
const pixel = Coords.COS_ISO_CAMERA_BETA * Coords.ISO_WORLD_SCALE;

// Building.createObjects anchors the sprite at the foundation's front corner.
// SpriteUtils.applyDepth recedes from that anchor across the two faces.
// Along the ground, distance d projects to d sin(30°) on screen and
// d cos(30°) in depth. Retail -32 rows thus advances 32 pixels * cot(30°).
const depthBias = 32 * pixel / Math.tan(Coords.ISO_CAMERA_ALPHA);

export function beamColor(roll: number): number[] {
    return roll <= 255 ? [roll, 0, 0] : [255, Math.floor(110 * (roll - 256) / 14), Math.floor(30 * (roll - 256) / 14)];
}

export function jitterTarget(target: THREE.Vector3, millis: number): THREE.Vector3 {
    const t = Math.floor(millis / 128);
    const end = target.clone();
    end.x += 15 * Math.cos(0.37 * t);
    end.y += 15 * Math.sin(t);
    return end;
}

// TacticalMap::Render -> TechnoClass::DrawAirstrikeFlare @0x705860.
export class DesignatorBeamFx {
    private container?: { remove(item: DesignatorBeamFx): void };
    private readonly start = new THREE.Vector3();
    private readonly target = new THREE.Vector3();
    private readonly positions = new THREE.BufferAttribute(new Float32Array(60 * 3), 3);
    private readonly colors = new THREE.BufferAttribute(new Float32Array(60 * 4), 4);
    private readonly mesh = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
        vertexColors: true,
        transparent: true,
        depthWrite: false,
        // NormalBlending uses ONE for source alpha, preserving opaque scene alpha.
        blending: THREE.NormalBlending,
        side: THREE.DoubleSide,
        // Retail channels are already display bytes. Do not encode them again.
        vertexShader: `varying vec4 rgba;
            void main() {
                rgba = color;
                gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
            }`,
        fragmentShader: `varying vec4 rgba;
            void main() { gl_FragColor = rgba; }`,
    }));

    private readonly flare = new THREE.Mesh(new THREE.BufferGeometry(), this.mesh.material.clone());

    constructor(private camera: THREE.Camera) {}

    setContainer(container: { remove(item: DesignatorBeamFx): void }): void {
        this.container = container;
    }

    create3DObject(): void {
        this.mesh.name = "fx_designator";
        // Buildings finish at 999995, shroud starts at 999999.
        this.flare.renderOrder = 999997;
        this.mesh.renderOrder = 999998;
        this.mesh.add(this.flare);
        this.flare.material.depthTest = false;
        this.flare.material.forceSinglePass = true;
        this.mesh.frustumCulled = this.flare.frustumCulled = false;
        this.mesh.material.forceSinglePass = true;
        const geometry = this.mesh.geometry;
        geometry.setAttribute("position", this.positions);
        geometry.setAttribute("color", this.colors);
        const indices: number[] = [];
        for (let i = 0; i < 60; i += 4) indices.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
        geometry.setIndex(indices.slice(0, 72));
        this.flare.geometry.setAttribute("position", this.positions);
        this.flare.geometry.setAttribute("color", this.colors);
        this.flare.geometry.setIndex(indices.slice(72));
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
        const bias = new THREE.Vector3(0, 0, depthBias).applyQuaternion(this.camera.quaternion);
        const delta = end.clone().sub(this.start);
        const dy = delta.dot(up);
        const axis = Math.abs(dy) >= Math.abs(delta.dot(right)) ? right : up;
        const rgb = beamColor(roll);
        let index = 0;
        const point = new THREE.Vector3();
        const vertex = (origin: THREE.Vector3, offset: THREE.Vector3, distance: number, intensity: number) => {
            point.copy(origin).add(bias).addScaledVector(offset, distance);
            this.positions.setXYZ(index, point.x, point.y, point.z);
            // ceiling: retail also modulates by its light buffer. Apply it here if available.
            this.colors.setXYZW(index++, rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, intensity / 256);
        };
        const from = this.start.clone();
        const to = new THREE.Vector3();
        for (let i = 0; i < 4; i++) {
            to.lerpVectors(this.start, end, (i + 1) / 4);
            for (let lane = -1; lane <= 1; lane++) {
                const intensity = lane === 0 ? [255, 192, 128, 64][i] : 100 - 25 * i;
                for (const origin of [from, to]) {
                    vertex(origin, axis, lane - 0.5, intensity);
                    vertex(origin, axis, lane + 0.5, intensity);
                }
            }
            from.copy(to);
        }
        this.flare.visible = dy > 0;
        if (this.flare.visible) {
            for (const [bottom, top, halfWidth] of [[-2, -1, 1], [-1, 1, 2], [1, 2, 1]]) {
                for (const y of [bottom, top]) {
                    for (const x of [-halfWidth, halfWidth]) {
                        point.copy(end).addScaledVector(up, y).addScaledVector(right, x);
                        this.positions.setXYZ(index, point.x, point.y, point.z);
                        this.colors.setXYZW(index++, 1, 0, 0, 1);
                    }
                }
            }
        }
        this.positions.needsUpdate = this.colors.needsUpdate = true;
    }

    removeAndDispose(): void {
        this.container?.remove(this);
        this.mesh.geometry.dispose();
        this.mesh.material.dispose();
        this.flare.geometry.dispose();
        this.flare.material.dispose();
    }
}
