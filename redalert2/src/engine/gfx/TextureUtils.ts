import type { VplFile } from "@/data/VplFile";
import { RgbaBitmap } from "../../data/Bitmap";
import { Palette } from "../../data/Palette";
import { fnv32a } from "../../util/math";
import { CanvasUtils } from "./CanvasUtils";
import { PalDrawable } from "./drawable/PalDrawable";
import * as THREE from 'three';
class TextureUtilsClass {
    static textureFromVpl(file: VplFile): THREE.DataTexture {
        const texture = new THREE.DataTexture(file.table, 256, 32, THREE.RedFormat, THREE.UnsignedByteType);
        texture.minFilter = texture.magFilter = THREE.NearestFilter;
        texture.generateMipmaps = false;
        texture.colorSpace = THREE.NoColorSpace;
        texture.unpackAlignment = 1;
        texture.needsUpdate = true;
        return texture;
    }
    static cache = new Map<number, THREE.Texture>();
    static textureFromPalette(palette: Palette): THREE.Texture {
        const hash = palette.hash;
        let texture = TextureUtilsClass.cache.get(hash);
        if (texture) {
            return texture;
        }
        const bitmap = new PalDrawable(palette).draw();
        texture = this.textureFromPalBitmap(bitmap);
        TextureUtilsClass.cache.set(hash, texture);
        return texture;
    }
    static textureFromPalettes(palettes: Palette[]): THREE.Texture {
        if (!palettes.length) {
            throw new Error("At least one palette is required");
        }
        const hash = fnv32a(palettes.map((palette) => palette.hash));
        let texture = TextureUtilsClass.cache.get(hash);
        if (texture) {
            return texture;
        }
        const bitmaps = palettes.map((palette) => new PalDrawable(palette).draw());
        let combinedBitmap = new RgbaBitmap(bitmaps[0].width, bitmaps.length);
        let row = 0;
        for (const bitmap of bitmaps) {
            combinedBitmap.drawRgbaImage(bitmap, 0, row++);
        }
        texture = this.textureFromPalBitmap(combinedBitmap);
        TextureUtilsClass.cache.set(hash, texture);
        return texture;
    }
    static textureFromPalBitmap(bitmap: RgbaBitmap): THREE.Texture {
        const canvas = CanvasUtils.canvasFromRgbaImageData(bitmap.data, bitmap.width, bitmap.height);
        let texture = new THREE.Texture(canvas);
        texture.minFilter = THREE.NearestFilter;
        texture.magFilter = THREE.NearestFilter;
        texture.needsUpdate = true;
        texture.flipY = false;
        // Untagged on purpose. Retail lighting multiplies the palette's stored
        // display-referred bytes directly, and the palette materials write their
        // result straight to the drawing buffer with no output encode, so the
        // sampler must hand back the raw byte rather than a linearized one.
        texture.colorSpace = THREE.NoColorSpace;
        return texture;
    }
}
export const textureFromPalette = TextureUtilsClass.textureFromPalette.bind(TextureUtilsClass);
export const textureFromPalettes = TextureUtilsClass.textureFromPalettes.bind(TextureUtilsClass);
export const textureFromPalBitmap = TextureUtilsClass.textureFromPalBitmap.bind(TextureUtilsClass);
export const TextureUtils = TextureUtilsClass;
