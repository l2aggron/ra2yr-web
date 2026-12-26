import * as THREE from "three";
import { BatchedMesh } from "@/engine/gfx/batch/BatchedMesh";
import { Coords } from "@/game/Coords";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { deckElevationOnTile, type BridgeTileOccupation } from "@/game/map/bridgeLevel";

interface Unit {
    tile: { rx: number; ry: number; z: number };
    zone: ZoneType;
    art: { shadowIndex: number };
    rules: { consideredAircraft?: boolean; noShadow?: boolean };
    isSpawned: boolean;
    limboData?: unknown;
    isCrashing: boolean;
    isDestroyed: boolean;
    cloakableTrait?: { isCloaked(): boolean };
}

// The batch key includes the material UUID. Geometry belongs to the VXL pool.
const material = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
let users = 0;

export class AirborneShadow {
    private readonly half: boolean;
    private readonly source?: THREE.Mesh;
    private readonly frameZero?: THREE.Matrix4;
    private mesh?: THREE.Mesh;
    private bodyCasts = true;

    constructor(private unit: Unit, aircraft: boolean,
        body: { getSection(name: string): THREE.Mesh | undefined },
        sections: { name: string }[], private builders: { setShadow(enabled: boolean): void }[]) {
        this.half = aircraft || !!unit.rules.consideredAircraft;
        const section = sections[unit.art.shadowIndex];
        if (!section || unit.rules.noShadow) return;
        this.source = body.getSection(section.name);
        if (this.source) {
            // Snapshot the builder's scale, axis conversion and initial HVA before animation.
            const axes = this.source.parent!;
            this.frameZero = axes.parent!.matrix.clone().multiply(axes.matrix).multiply(this.source.matrix);
        }
    }

    update(parent: THREE.Object3D, worldY: number, facing: number, occupation?: BridgeTileOccupation, submerged = false): void {
        const u = this.unit;
        const project = (this.half || u.zone === ZoneType.Air) && !!this.source && u.isSpawned && u.limboData == null &&
            !u.isDestroyed && !u.isCrashing && !submerged && !u.cloakableTrait?.isCloaked();
        const bodyCasts = !project && !submerged && !u.rules.noShadow;
        if (bodyCasts !== this.bodyCasts) {
            for (const builder of this.builders) builder.setShadow(bodyCasts);
            this.bodyCasts = bodyCasts;
        }
        if (!project) {
            if (this.mesh) this.mesh.visible = false;
            return;
        }
        if (!this.mesh) {
            const source = this.source!;
            this.mesh = source instanceof BatchedMesh
                ? new BatchedMesh(source.geometry, material)
                : new THREE.Mesh(source.geometry, material);
            users++;
            this.mesh.name = "airborne_shadow";
            this.mesh.castShadow = true;
            this.mesh.matrixAutoUpdate = false;
            this.mesh.scale.setScalar(this.half ? 0.5 : 1);
            parent.add(this.mesh);
        }
        const deck = occupation && deckElevationOnTile(occupation, u.tile);
        const surface = deck !== undefined && worldY >= Coords.tileHeightToWorld(deck) ? deck : u.tile.z;
        // Inherit interpolated X/Z, but only yaw, never terrain slope, rocking or flight pitch.
        const mesh = this.mesh;
        mesh.visible = true;
        mesh.rotation.y = THREE.MathUtils.degToRad(facing);
        mesh.position.y = Coords.tileHeightToWorld(surface) - worldY;
        mesh.updateMatrix();
        mesh.matrix.multiply(this.frameZero!);
    }

    dispose(): void {
        if (!this.mesh) return;
        this.mesh.removeFromParent();
        this.mesh = undefined;
        if (--users === 0) material.dispose();
    }
}
