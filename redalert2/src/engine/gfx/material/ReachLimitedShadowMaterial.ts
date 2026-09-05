import { Coords } from "@/game/Coords";
import * as THREE from "three";

/**
 * Shadow-map depth (the [0,1] range of `vDirectionalShadowCoord.z`) spanned by
 * `tileHeights` tile-heights of height difference between two points that lie
 * on the SAME light ray.
 *
 * three's directional shadow camera is orthographic, so the depth it stores is
 * linear in light-space distance: `LightShadow._shadowMatrix` maps clip z from
 * [-1,1] to [0,1] with the 0.5/0.5 bias matrix, and clip z for an ortho camera
 * runs linearly from `near` to `far`. A world gap `g` along the light axis is
 * therefore `g / (far - near)` in shadow depth.
 *
 * The conversion from a height to that gap is a DIVISION by cos(light, up), and
 * this is the whole subtlety. The two taps of the reach-limited mask share one
 * `vDirectionalShadowCoord.xy`: they are not two points offset vertically in
 * world space, they are two points on one light ray, separated only in depth.
 * Walking down a ray by `s` while descending `h` in world Y costs
 * `s = h / cos(light, up)`, because the ray is tilted away from vertical by
 * that angle -- the ray is the hypotenuse, the height is the adjacent side.
 * Multiplying instead (`h * cos`) is the projection a purely VERTICAL offset
 * would make onto the light axis, which is a different pair of points and not
 * the pair the shader compares. That mistake shipped in round 1 of
 * yr-bridge-shadows and made the reach short by cos^2 = 0.4771, so a stated 3
 * tile-heights acted as 1.43: a Rhino (1.15) still fitted and every check
 * passed, while an MCV (1.88) lost 55% of its ground shadow and a Battle
 * Fortress (2.29) 38%, the far down-light end of each simply truncated.
 * `ShadowMap.test.ts` pins the ratio, not one number, for that reason.
 */
export function shadowReachDepth(tileHeights: number, lightOffset: THREE.Vector3, near: number, far: number): number {
    const verticalWorld = Coords.tileHeightToWorld(tileHeights);
    const alongLight = verticalWorld / (lightOffset.y / lightOffset.length());
    return alongLight / (far - near);
}

export interface ReachLimitedShadowMaterialParameters extends THREE.ShadowMaterialParameters {
    /** Maximum occluder distance above the receiver, in shadow-map depth. */
    reach: number;
}

// Stock line from THREE.ShaderLib.shadow.fragmentShader (three r183).
const STOCK_MASK_LINE = "gl_FragColor = vec4( color, opacity * ( 1.0 - getShadowMask() ) );";
const SHADOWMASK_INCLUDE = "#include <shadowmask_pars_fragment>";

// Two-compare mask. getShadow() returns the LIT fraction: 1.0 when nothing in
// the map is closer to the light than the fragment, 0.0 when fully occluded,
// in between under PCF. With the default non-reversed depth (LessEqualCompare)
// a smaller z is closer to the light, so pulling the test point towards the
// light by `shadowReach` (z -= shadowReach) asks "is there an occluder further
// than `reach` above this fragment?".
//
//   nearLit = getShadow(z)              lit fraction, any occluder counts
//   farLit  = getShadow(z - reach)      lit fraction, only occluders beyond reach
//
// A fragment is shadowed by an occluder WITHIN reach when the near compare says
// shadowed and the far compare says lit:
//   shadowedWithinReach = (1 - nearLit) - (1 - farLit) = farLit - nearLit
//   lit = 1 - shadowedWithinReach = 1 + nearLit - farLit
// farLit >= nearLit always (moving towards the light can only remove
// occluders), so the clamp only guards PCF rounding. getShadow divides by w
// before comparing, hence the `* w` on the offset (w is 1 for an ortho light,
// kept so the expression stays exact).
//
// The USE_SHADOWMAP && NUM_DIR_LIGHT_SHADOWS > 0 branch drops the spot/point
// shadow terms the stock getShadowMask() would multiply in; fine because the
// scene has a single directional light.
const REACH_LIMITED_MASK = /* glsl */`
uniform float shadowReach;

float getReachLimitedShadowMask() {

	float shadow = 1.0;

	#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0

	DirectionalLightShadow directionalLight;
	vec4 reachCoord;
	float nearLit;
	float farLit;

	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {

		directionalLight = directionalLightShadows[ i ];
		reachCoord = vDirectionalShadowCoord[ i ];
		// Non-reversed depth: subtracting moves the test point towards the light.
		reachCoord.z -= shadowReach * reachCoord.w;
		nearLit = getShadow( directionalShadowMap[ i ], directionalLight.shadowMapSize, directionalLight.shadowIntensity, directionalLight.shadowBias, directionalLight.shadowRadius, vDirectionalShadowCoord[ i ] );
		farLit = getShadow( directionalShadowMap[ i ], directionalLight.shadowMapSize, directionalLight.shadowIntensity, directionalLight.shadowBias, directionalLight.shadowRadius, reachCoord );
		shadow *= receiveShadow ? clamp( 1.0 + nearLit - farLit, 0.0, 1.0 ) : 1.0;

	}
	#pragma unroll_loop_end

	#else

	shadow = getShadowMask();

	#endif

	return shadow;

}
`;

/**
 * A ShadowMaterial that only darkens under occluders at most `reach` (in
 * shadow-map depth) above the receiving fragment. The ground quad under a high
 * bridge would otherwise catch the deck traffic's shadow ~1.7 tiles down-right
 * of the caster; retail draws a unit's shadow flat at its own coordinate.
 */
export class ReachLimitedShadowMaterial extends THREE.ShadowMaterial {
    uniforms: { shadowReach: THREE.IUniform<number> };

    // `type` stays "ShadowMaterial": WebGLPrograms.js:60 resolves the ShaderLib
    // entry via shaderIDs[material.type], and only the stock name maps to
    // 'shadow'. A renamed type falls into the custom-shader branch with no
    // shaders and throws on the first shadow-enabled frame.
    // Parameters default so Material.clone() (`new this.constructor().copy(this)`) works.
    constructor(parameters: ReachLimitedShadowMaterialParameters = { reach: 0 }) {
        const { reach, ...rest } = parameters;
        super(rest);
        this.uniforms = { shadowReach: { value: reach } };
        this.onBeforeCompile = (shader: any) => {
            // Share the live uniform object so later edits to reach apply
            // without a recompile (UniformsUtils.merge would clone it).
            shader.uniforms.shadowReach = this.uniforms.shadowReach;
            shader.fragmentShader = shader.fragmentShader
                .replace(SHADOWMASK_INCLUDE, SHADOWMASK_INCLUDE + "\n" + REACH_LIMITED_MASK)
                .replace(STOCK_MASK_LINE, "gl_FragColor = vec4( color, opacity * ( 1.0 - getReachLimitedShadowMask() ) );");
        };
    }

    copy(source: this): this {
        super.copy(source);
        this.uniforms = { shadowReach: { value: source.uniforms.shadowReach.value } };
        return this;
    }

    // Without a distinct key three reuses the cached stock ShadowMaterial
    // program and onBeforeCompile never runs (finding recorded in
    // kflow/tasks/ACTIVE/yr-vehicle-shadows-desktop/yr-vehicle-shadows-desktop.md).
    customProgramCacheKey(): string {
        return "ReachLimitedShadowMaterial";
    }
}
