import * as THREE from 'three';

export const VOXEL_COLOUR_OFFSET = 0.125;

// Leave room before the first shadow slot at +0.25. Bridge bucket changes
// preserve casterSlotOffset. All sections write depth before any blend.
// ceiling: the nearest translucent unit hides farther ones. Retail blends
// both, which would require a separate depth layer per overlapping unit.
export function addVoxelDepthPass(mesh: THREE.Mesh, material: THREE.Material): THREE.Mesh {
    const depth = new THREE.Mesh(mesh.geometry, material);
    depth.frustumCulled = mesh.frustumCulled;
    material.transparent = true;
    material.colorWrite = false;
    material.depthWrite = true;
    depth.userData.casterSlotOffset = 0.0625;
    depth.renderOrder = mesh.renderOrder + depth.userData.casterSlotOffset;
    mesh.userData.casterSlotOffset = VOXEL_COLOUR_OFFSET;
    mesh.renderOrder += mesh.userData.casterSlotOffset;
    mesh.add(depth);
    return depth;
}
