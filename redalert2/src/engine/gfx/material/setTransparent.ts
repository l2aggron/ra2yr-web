import type { Material } from 'three';

// Three bakes OPAQUE into the program.
export function setTransparent(material: Material, transparent: boolean): void {
    if (material.transparent !== transparent) {
        material.transparent = transparent;
        material.needsUpdate = true;
    }
}
