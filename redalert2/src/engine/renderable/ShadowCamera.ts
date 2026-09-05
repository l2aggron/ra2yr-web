import { Coords } from "@/game/Coords";
import { shadowReachDepth } from "@/engine/gfx/material/ReachLimitedShadowMaterial";
import * as THREE from "three";

// Shadow camera parameters shared by WorldScene (which drives the light) and
// the two ShadowMaterial receivers (which need the same numbers for the reach).
// A separate module so the receivers do not import WorldScene.

// Offset from the shadow-casting light to its target. Constant, so the shadow
// camera's orientation never changes and its basis can be computed once.
export const LIGHT_OFFSET = new THREE.Vector3(-87.012, 204.338, 195.409);
export const SHADOW_CAMERA_NEAR = -4000 * Coords.ISO_WORLD_SCALE;
export const SHADOW_CAMERA_FAR = 3000 * Coords.ISO_WORLD_SCALE;
// A receiver only darkens under occluders up to this many tile-heights above
// it: a high bridge deck (4) stays out of reach, a tank on the surface is in.
export const SHADOW_REACH_TILE_HEIGHTS = 3;

export function computeShadowReach(): number {
    return shadowReachDepth(SHADOW_REACH_TILE_HEIGHTS, LIGHT_OFFSET, SHADOW_CAMERA_NEAR, SHADOW_CAMERA_FAR);
}
