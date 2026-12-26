import * as THREE from "three";
import { MeshLine, MeshLineMaterial } from "three.meshline";
import type { Palette } from "@/data/Palette";
import type { Game } from "@/game/Game";
import type { Player } from "@/game/Player";
import type { Target } from "@/game/Target";
import { EventType } from "@/game/event/EventType";
import { controlsHouse } from "@/game/playerControl";
import { rotateVec2 } from "@/game/math/geometry";
import { Vector2 } from "@/game/math/Vector2";
import { getMeshLineResolution } from "../fx/MeshLineResolution";
import {
    CAP_CAMERA_UNITS, RETAIL_PX_CAMERA_UNITS, TARGET_PALETTE_INDEX,
    capShiftWorld, createHeadMaterial, createLineMaterial, meshLineWidthFor,
} from "./RetailPixelLine";

interface Shooter {
    isDestroyed: boolean;
    isSpawned: boolean;
    position: { worldPosition: THREE.Vector3 };
    direction: number;
    art: { turretOffset: number };
    attackTrait?: { currentTarget?: Target };
}

interface Laser {
    tick: number;
    root: THREE.Group;
    mesh: MeshLine;
    material: MeshLineMaterial;
    from: THREE.Vector3;
    to: THREE.Vector3;
    /** The screen axis the dots step along, and the way they run on it. */
    major: "x" | "y";
    step: number;
}

export class TargetLaserLines {
    private readonly root = new THREE.Group();
    private readonly lasers = new Map<Shooter, Laser>();
    private readonly geometry = new THREE.PlaneGeometry(CAP_CAMERA_UNITS, CAP_CAMERA_UNITS);
    private readonly caps: THREE.MeshBasicMaterial;
    private readonly shift: THREE.Vector3;
    private readonly hex: number;
    private unsubscribe?: () => void;

    constructor(private player: Player | undefined, private camera: THREE.OrthographicCamera,
        private game: Pick<Game, "events" | "currentTick" | "isCampaign">, palette: Palette) {
        this.hex = palette.getColorAsHex(TARGET_PALETTE_INDEX);
        this.caps = createHeadMaterial(this.hex);
        this.shift = capShiftWorld(camera);
    }

    create3DObject(): void {
        if (!this.player || this.unsubscribe) return;
        this.unsubscribe = this.game.events.subscribe(event => {
            if (event.type !== EventType.WeaponFire) return;
            const unit = event.gameObject;
            if (!unit.isVehicle() || !unit.rules.targetLaser ||
                !controlsHouse(this.player, unit.owner, this.game.isCampaign)) return;
            const laser = this.lasers.get(unit);
            if (laser) laser.tick = this.game.currentTick;
            else this.lasers.set(unit, this.createLaser());
        });
    }

    get3DObject(): THREE.Group {
        return this.root;
    }

    private createLaser(): Laser {
        const root = new THREE.Group();
        root.visible = false;
        const mesh = new MeshLine();
        const material = createLineMaterial(this.camera, this.hex);
        const line = new THREE.Mesh(mesh.geometry, material);
        line.frustumCulled = false;
        root.add(line);
        for (let i = 0; i < 2; i++) {
            const cap = new THREE.Mesh(this.geometry, this.caps);
            cap.rotation.copy(this.camera.rotation);
            root.add(cap);
        }
        for (const child of root.children) child.renderOrder = 1000000;
        this.root.add(root);
        return { tick: this.game.currentTick, root, mesh, material,
            from: new THREE.Vector3(), to: new THREE.Vector3(), major: "x", step: 1 };
    }

    update(_now: number): void {
        const tick = this.game.currentTick;
        for (const [unit, laser] of this.lasers) {
            if (tick - laser.tick >= 15 || unit.isDestroyed || !unit.isSpawned) {
                this.remove(unit, laser);
                continue;
            }
            const { root, from, to, material, mesh } = laser;
            const target = unit.attackTrait?.currentTarget;
            if (!target) {
                root.visible = false;
                continue;
            }
            const offset = rotateVec2(new Vector2(0, unit.art.turretOffset), unit.direction);
            const start = new THREE.Vector3(offset.x, 0, -offset.y).add(unit.position.worldPosition);
            const end = target.getWorldCoords();
            if (!root.visible || !from.equals(start) || !to.equals(end)) {
                from.copy(start);
                to.copy(end);
                mesh.setPoints([...from.toArray(), ...to.toArray()]);
                root.children[1].position.copy(from).add(this.shift);
                root.children[2].position.copy(to).add(this.shift);
                const delta = end.clone().sub(start).applyQuaternion(this.camera.quaternion.clone().invert());
                const n = Math.max(1, Math.max(Math.abs(delta.x), Math.abs(delta.y)) / RETAIL_PX_CAMERA_UNITS);
                laser.major = Math.abs(delta.x) >= Math.abs(delta.y) ? "x" : "y";
                laser.step = Math.sign(delta[laser.major]) || 1;
                // Retail steps one pixel along the major axis, so equal counters must run across that
                // axis, not across the line: shift each side by its own offset (the shader puts side 1
                // half a retail pixel along (-dir.y, dir.x)). MeshLine's own end counter is 0.5, not 1.
                const length = Math.hypot(delta.x, delta.y) || 1;
                const skew = 0.5 * laser.step * (laser.major === "x" ? -delta.y : delta.x) / length / n;
                const counters = mesh.geometry.getAttribute("counters");
                [skew, -skew, 1 + skew, 1 - skew].forEach((value, i) => counters.setX(i, value));
                counters.needsUpdate = true;
                material.visibility = 2;
                material.dashArray = 2 / n;
                material.dashRatio = 0.5;
                root.visible = true;
            }
            const resolution = getMeshLineResolution(this.camera);
            // Retail starts on a whole pixel. Without this the pixel centres can fall on the edges of the dots.
            const ndc = from.clone().project(this.camera)[laser.major];
            const column = (ndc + 1) / 2 * resolution[laser.major] / this.camera.zoom * laser.step;
            material.dashOffset = ((tick + 1) % 2 + column - Math.floor(column)) * material.dashArray / 2;
            material.lineWidth = meshLineWidthFor(this.camera.zoom);
            material.uniforms.resolution.value.copy(resolution);
        }
    }

    private remove(unit: Shooter, laser: Laser): void {
        this.root.remove(laser.root);
        laser.mesh.dispose();
        laser.material.dispose();
        this.lasers.delete(unit);
    }

    dispose(): void {
        this.unsubscribe?.();
        this.unsubscribe = undefined;
        for (const [unit, laser] of this.lasers) this.remove(unit, laser);
        this.geometry.dispose();
        this.caps.dispose();
    }
}
