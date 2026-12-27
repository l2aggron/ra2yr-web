import * as THREE from 'three';
import { paletteShaderLib } from '@/engine/gfx/material/paletteShaderLib';
import { voxelShadeVertex } from "./voxelShade";

interface PalettePhongMaterialParameters extends THREE.MeshPhongMaterialParameters {
    shadeTable?: THREE.Texture;
    palette?: THREE.Texture;
    paletteCount?: number;
    paletteOffset?: number;
    extraLight?: THREE.Vector3;
}
interface ShaderMaterial {
    uniforms: {
        [uniform: string]: THREE.IUniform;
    };
    vertexShader: string;
    fragmentShader: string;
}
const shaderMaterial: ShaderMaterial = {
    uniforms: THREE.UniformsUtils.merge([
        THREE.ShaderLib.phong.uniforms,
        paletteShaderLib.uniforms,
        { shadeTable: { value: null } },
    ]),
    vertexShader: THREE.ShaderChunk.meshphong_vert
        .replace("#include <common>", "#include <common>\n" + paletteShaderLib.instanceParsVertex + "varying float vVoxelShade;")
        .replace("#include <defaultnormal_vertex>", "#include <defaultnormal_vertex>" + voxelShadeVertex)
        .replace("void main() {", "void main() {\n" + paletteShaderLib.instanceVertex),
    fragmentShader: THREE.ShaderChunk.meshphong_frag
        .replace("#include <common>", "#include <common>\n" + paletteShaderLib.paletteColorParsFrag + `
uniform sampler2D shadeTable;
varying float vVoxelShade;
`)
        .replace("#include <color_fragment>", "#include <color_fragment>\n" + paletteShaderLib.paletteColorFrag.replace(
            "paletteColorIndex = vColor.r;", `
  float index = floor(vColor.r * 255.0 + 0.5);
  vec2 uvTable = (vec2(index, vVoxelShade) + 0.5) / vec2(256.0, 32.0);
  float shaded = texture2D(shadeTable, uvTable).r;
  paletteColorIndex = (floor(shaded * 255.0 + 0.5) + 0.5) / 256.0;`))
        .replace("#include <lights_fragment_end>", "#include <lights_fragment_end>\n" + paletteShaderLib.paletteFullLightFragment)
        // See PaletteBasicMaterial: the output encode is dropped, not wrapped.
        .replace("#include <colorspace_fragment>", paletteShaderLib.paletteOutputFrag),
};
export class PalettePhongMaterial extends THREE.MeshPhongMaterial {
    public uniforms: {
        [uniform: string]: THREE.IUniform;
    };
    public vertexShader: string;
    public fragmentShader: string;
    constructor(parameters: PalettePhongMaterialParameters = {}) {
        const { shadeTable, palette, paletteCount, paletteOffset, extraLight, ...materialParams } = parameters;
        super(materialParams);
        this.uniforms = THREE.UniformsUtils.clone(shaderMaterial.uniforms);
        if (shadeTable) this.uniforms.shadeTable.value = shadeTable;
        if (palette) {
            this.palette = palette;
        }
        if (paletteCount !== undefined) {
            this.paletteCount = paletteCount;
        }
        if (paletteOffset !== undefined) {
            this.paletteOffset = paletteOffset;
        }
        if (extraLight) {
            this.extraLight.copy(extraLight);
        }
        this.vertexShader = shaderMaterial.vertexShader;
        this.fragmentShader = shaderMaterial.fragmentShader;
        this.type = "PalettePhongMaterial";
    }
    get palette(): THREE.Texture {
        return this.uniforms.palette.value;
    }
    set palette(value: THREE.Texture) {
        this.uniforms.palette.value = value;
    }
    get paletteOffset(): number {
        return this.uniforms.paletteOffsetCount.value[0];
    }
    set paletteOffset(value: number) {
        this.uniforms.paletteOffsetCount.value[0] = value;
    }
    get paletteCount(): number {
        return this.uniforms.paletteOffsetCount.value[1];
    }
    set paletteCount(value: number) {
        this.uniforms.paletteOffsetCount.value[1] = value;
    }
    get extraLight(): THREE.Vector3 {
        return this.uniforms?.extraLight.value;
    }
    set extraLight(value: THREE.Vector3) {
        this.uniforms.extraLight.value = value;
    }
    copy(source: PalettePhongMaterial): this {
        super.copy(source);
        this.fragmentShader = source.fragmentShader;
        this.vertexShader = source.vertexShader;
        this.uniforms = THREE.UniformsUtils.clone(source.uniforms);
        this.palette = source.palette;
        this.uniforms.shadeTable.value = source.uniforms.shadeTable.value;
        return this;
    }
}
