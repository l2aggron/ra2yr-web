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
// it: a high bridge deck (4) stays out of reach, every ground caster is in.
//
// The window is (tallest ground caster, high bridge deck) = (3.16, 4.00), and
// 3.5 sits in it with +0.34 above the caster and -0.50 below the deck. The
// tallest caster on the roster is CARRIER at 3.16 tile-heights, then SCHD 2.87,
// VLAD 2.76, DRED 2.64, BFRT 2.29, AMCV 1.88, HTNK 1.15 (census:
// `e2e/scenarios/mcv-shadow-reach.mjs`, act 3) -- so a value of 3, which is
// what round 1 of yr-bridge-shadows wrote, would clip the CARRIER even once
// `shadowReachDepth` converts correctly. A unit taller than 3.5 added later
// trips the census assertion in that scenario rather than losing its shadow
// silently.
export const SHADOW_REACH_TILE_HEIGHTS = 3.5;

export function computeShadowReach(): number {
    return shadowReachDepth(SHADOW_REACH_TILE_HEIGHTS, LIGHT_OFFSET, SHADOW_CAMERA_NEAR, SHADOW_CAMERA_FAR);
}
