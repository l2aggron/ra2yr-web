import { MathUtils } from "@/engine/gfx/MathUtils";
import * as THREE from "three";

/**
 * Applies an art `ZAdjust`-derived depth to one of a building's sprite layers,
 * moving the COLOUR geometry only and leaving the layer's baked shadow half
 * where it was.
 *
 * Retail draws the two halves with two different sort keys. `AnimClass::Render`
 * (`0x422CA0`) feeds `AnimClass+0x100` (the anim's `ZAdjust`) to the body blit
 * (`gamemd.exe.c:31424`), while the shadow blit right below it
 * (`gamemd.exe.c:31443-31462`) deliberately ignores that field and takes
 * `zAdjust = -2 - ZCoordToScreenY(GetHeight())`; the building body's own shadow
 * blit (`0x47F510`, `gamemd.exe.c:101752`) takes the same `-2 - 15*level`
 * shape. So every layer's shadow lands on one common plane derived from height,
 * and never on the layer's own `ZAdjust`.
 *
 * Here a layer is a container holding the colour mesh and its sibling shadow
 * mesh, so the container is translated as before and the shadow mesh is
 * translated back by the same amount - its world position is net unchanged.
 * Doing it this way also covers the case where `object3D` IS the colour mesh
 * (`ShpRenderable.create3DObject` only builds a container when there is a
 * shadow or a z-shape mesh), with no special case.
 *
 * This is for art-key depth only. The engine's own z-fighting separations - the
 * flat main sprite's `+ISO_WORLD_SCALE` and the bib's `-1` - move the whole
 * layer, shadow included, as they always have.
 */
export function applyArtDepth(object3D: THREE.Object3D, camera: THREE.Camera, depth: number, shadowMesh?: THREE.Object3D): void {
    MathUtils.translateTowardsCamera(object3D, camera, depth);
    object3D.updateMatrix();
    if (shadowMesh && shadowMesh !== object3D) {
        MathUtils.translateTowardsCamera(shadowMesh, camera, -depth);
        shadowMesh.updateMatrix();
    }
}
