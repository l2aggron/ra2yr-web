import { Vector3 } from "three";

const direction = [-0.5, -0.7071, 0.5];
export const voxelLight = new Vector3(...direction).normalize();
const scale = 16;
const exponent = 3;
const maxShade = 31;

export function voxelShadeValue(normal: Vector3, light: Vector3, up: Vector3): number {
    if (!normal.lengthSq()) return scale;
    const n = normal.clone().normalize();
    const l = light.clone().normalize();
    const h = up.clone().normalize().add(l).normalize();
    const nh = n.dot(h);
    const s = nh / (exponent - exponent * nh + nh);
    return scale * (Math.max(n.dot(l), 0) + Math.max(s, 0));
}

export function voxelShade(normal: Vector3, light: Vector3, up: Vector3): number {
    return Math.min(maxShade, Math.floor(voxelShadeValue(normal, light, up)));
}

export const voxelShadeVertex = `
  if (dot(objectNormal, objectNormal) == 0.0) {
    vVoxelShade = ${scale}.0;
    // Three normalizes this again in normal_vertex.
    transformedNormal = vec3(0.0, 0.0, 1.0);
  } else {
    vec3 up = vec3(0.0, 0.0, 1.0);
    #ifdef INSTANCE_TRANSFORM
      up = mat3(getInstanceTransform()) * up;
    #endif
    vec3 U = normalize(mat3(modelViewMatrix) * up);
    vec3 L = normalize(vec3(${direction.join(", ")}));
    vec3 N = normalize(transformedNormal);
    vec3 halfSum = L + U;
    float nh = dot(halfSum, halfSum) > 0.0 ? dot(N, normalize(halfSum)) : 0.0;
    float s = nh / (${exponent}.0 - ${exponent}.0 * nh + nh);
    vVoxelShade = min(${maxShade}.0, floor(${scale}.0 * (max(dot(N, L), 0.0) + max(s, 0.0))));
  }
`;
