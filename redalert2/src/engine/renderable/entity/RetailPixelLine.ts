import { MeshLineMaterial } from "three.meshline";
import { getMeshLineResolution } from "@/engine/renderable/fx/MeshLineResolution";
import * as THREE from "three";
import { Coords } from "@/game/Coords";

/**
 * One retail pixel is one logical pixel at zoom 1, and the ortho camera
 * (WorldScene.getCameraParams) spans a logical pixel as
 * ISO_WORLD_SCALE * cos(beta) camera-plane units. On screen it is
 * zoom * pixelRatio device pixels (SPEC-PX-22).
 */
export const RETAIL_PX_CAMERA_UNITS = Coords.ISO_WORLD_SCALE * Coords.COS_ISO_CAMERA_BETA;

/** FootClass::DrawActionLines 0x4DC060: the end marker is a 3x3 px filled square. */
export const CAP_RETAIL_PX = 3;

/** DrawTacticalMapLine (gamemd.exe.c:637309-637431) fills the cap from (x - 2, y - 2), so its centre is 1 px left and up. */
export const CAP_OFFSET_RETAIL_PX = 1;

export const CAP_CAMERA_UNITS = CAP_RETAIL_PX * RETAIL_PX_CAMERA_UNITS;

/**
 * three.meshline with sizeAttenuation 0 draws `lineWidth * pixelRatio / 2`
 * device pixels, whatever the zoom (THREE.MeshLine.js vertex shader: the NDC
 * half-offset is 0.5 * lineWidth / resolution, resolution being the logical
 * viewport). One retail pixel is `zoom * pixelRatio` device pixels, so the
 * width that draws one retail pixel is 2 * zoom.
 */
export function meshLineWidthFor(zoom: number): number {
    return 2 * zoom;
}

/** World-space shift that puts a cap centre 1 retail px left of and 1 retail px above its line endpoint on screen. */
export function capShiftWorld(camera: THREE.Camera): THREE.Vector3 {
    const rotation = new THREE.Quaternion().setFromEuler(camera.rotation);
    const right = new THREE.Vector3(1, 0, 0).applyQuaternion(rotation);
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(rotation);
    return up.sub(right).multiplyScalar(CAP_OFFSET_RETAIL_PX * RETAIL_PX_CAMERA_UNITS);
}

export const TARGET_PALETTE_INDEX = 8;
// The meshline fragment shader writes its colour with no <colorspace_fragment>
// (three.meshline meshline_frag: `gl_FragColor = c`), so the uniform's raw
// components reach the sRGB canvas unencoded. Store the palette bytes as-is
// (no sRGB -> linear conversion) so the line's on-screen bytes are the
// palette bytes; the caps go through MeshBasicMaterial, which encodes.
export function createLineMaterial(camera: THREE.OrthographicCamera, hex: number): MeshLineMaterial {
    return new MeshLineMaterial({
        color: new THREE.Color().setHex(hex, THREE.LinearSRGBColorSpace),
        lineWidth: meshLineWidthFor(camera.zoom),
        resolution: getMeshLineResolution(camera),
        sizeAttenuation: 0,
        transparent: true,
        depthTest: false,
        depthWrite: false,
    });
}
export function createHeadMaterial(hex: number): THREE.MeshBasicMaterial {
    return new THREE.MeshBasicMaterial({
        color: new THREE.Color(hex),
        transparent: true,
        depthTest: false,
        depthWrite: false,
    });
}
