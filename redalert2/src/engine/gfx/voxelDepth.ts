import * as THREE from 'three';

export const VOXEL_COLOUR_OFFSET = -0.0625;

// Both passes come just before the other transparent objects of their bucket, so that smoke,
// waves and beams in front of a hull blend over it. Bridge bucket changes preserve
// casterSlotOffset. All sections write depth before any blend.
// ceiling: a transparent effect behind a translucent hull is cut out where the hull covers it.
// ceiling: the nearest translucent unit hides farther ones. Retail blends
// both, which would require a separate depth layer per overlapping unit.
export function addVoxelDepthPass(mesh: THREE.Mesh, material: THREE.Material): THREE.Mesh {
    const depth = new THREE.Mesh(mesh.geometry, material);
    depth.frustumCulled = mesh.frustumCulled;
    material.transparent = true;
    // The depth clone inherits the hull stencil. Only the colour pass
    // should mark pixels after nearest depth across sections is known.
    material.stencilWrite = false;
    material.stencilRef = 0;
    material.colorWrite = false;
    material.depthWrite = true;
    depth.userData.casterSlotOffset = -0.125;
    depth.renderOrder = mesh.renderOrder + depth.userData.casterSlotOffset;
    mesh.userData.casterSlotOffset = VOXEL_COLOUR_OFFSET;
    mesh.renderOrder += mesh.userData.casterSlotOffset;
    mesh.add(depth);
    return depth;
}
