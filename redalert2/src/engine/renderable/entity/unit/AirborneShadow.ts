import * as THREE from "three";
import { BatchedMesh } from "@/engine/gfx/batch/BatchedMesh";
import { Coords } from "@/game/Coords";
import { ZoneType } from "@/game/gameobject/unit/ZoneType";
import { deckElevationOnTile, type BridgeTileOccupation } from "@/game/map/bridgeLevel";

import { rampHeightAt } from "@/game/theater/rampHeights";
import { TilterTrait } from "@/game/gameobject/trait/TilterTrait";
import { CloakState } from "@/game/gameobject/trait/CloakableTrait";

interface Body {
    getSection(name: string): THREE.Mesh | undefined;
}

function snapshot(body: Body, sections: { name: string }[], index: number) {
    const section = sections[index];
    const source = section && body.getSection(section.name);
    if (!source) return;
    // Capture scale, axis conversion and frame zero before animation.
    const axes = source.parent!;
    const frameZero = axes.parent!.matrix.clone().multiply(axes.matrix).multiply(source.matrix);
    return { source, frameZero };
}

interface Unit {
    tile: { rx: number; ry: number; z: number; rampType: number };
    zone: ZoneType;
    art: { shadowIndex: number };
    rules: { consideredAircraft?: boolean; noShadow?: boolean };
    isSpawned: boolean;
    limboData?: unknown;
    isDestroyed: boolean;
    cloakableTrait?: { getCloakState(): CloakState };
}

// The batch key includes the material UUID. Geometry belongs to the VXL pool.
const material = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
let users = 0;

export class AirborneShadow {
    private readonly half: boolean;
    private readonly normal: ReturnType<typeof snapshot>;
    private deployed?: { root: THREE.Object3D; frame: ReturnType<typeof snapshot> };
    private mesh?: THREE.Mesh;
    private bodyCasts = true;

    constructor(private unit: Unit, aircraft: boolean,
        body: Body,
        sections: { name: string }[], private builders: { setShadow(enabled: boolean): void }[]) {
        this.half = aircraft || !!unit.rules.consideredAircraft;
        if (!unit.rules.noShadow) this.normal = snapshot(body, sections, unit.art.shadowIndex);
    }

    setDeployedBody(root: THREE.Object3D, body: Body, sections: { name: string }[], index: number): void {
        this.deployed = { root, frame: snapshot(body, sections, index) };
    }

    update(parent: THREE.Object3D, position: THREE.Vector3, facing: number, occupation?: BridgeTileOccupation, submerged = false): void {
        const u = this.unit;
        const frame = this.deployed?.root.visible ? this.deployed.frame : this.normal;
        const flyer = this.half || u.zone === ZoneType.Air;
        const hidden = submerged || u.rules.noShadow || (flyer && (u.isDestroyed ||
            (u.cloakableTrait?.getCloakState() ?? CloakState.Uncloaked) !== CloakState.Uncloaked));
        const project = flyer && frame && u.isSpawned && u.limboData == null && !hidden;
        const bodyCasts = !project && !hidden;
        if (bodyCasts !== this.bodyCasts) {
            for (const builder of this.builders) builder.setShadow(bodyCasts);
            this.bodyCasts = bodyCasts;
        }
        if (!project) {
            if (this.mesh) this.mesh.visible = false;
            return;
        }
        if (!this.mesh) {
            const { source } = frame;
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
        const onDeck = deck !== undefined && position.y >= Coords.tileHeightToWorld(deck);
        const ramp = onDeck ? 0 : u.tile.rampType;
        const surface = onDeck ? deck : u.tile.z + (ramp ? rampHeightAt(
            position.x / Coords.LEPTONS_PER_TILE - u.tile.rx,
            position.z / Coords.LEPTONS_PER_TILE - u.tile.ry, ramp) : 0);
        const mesh = this.mesh;
        mesh.visible = true;
        mesh.geometry = frame.source.geometry;
        mesh.position.y = Coords.tileHeightToWorld(surface) - position.y;
        const rad = THREE.MathUtils.degToRad;
        if (ramp) {
            // Match Vehicle's tiltObj followed by its local dirWrapObj.
            const { pitch, yaw } = TilterTrait.computeTilt(ramp);
            mesh.rotation.set(rad(pitch), rad(yaw), 0, "YXZ");
            mesh.rotateY(rad(facing - yaw));
        } else {
            mesh.rotation.set(0, rad(facing), 0);
        }
        mesh.updateMatrix();
        mesh.matrix.multiply(frame.frameZero);
    }

    dispose(): void {
        if (!this.mesh) return;
        this.mesh.removeFromParent();
        this.mesh = undefined;
        if (--users === 0) material.dispose();
    }
}
