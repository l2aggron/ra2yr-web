import { describe, expect, test } from "bun:test";
import { Renderer } from "../../engine/gfx/Renderer";

function rendererWith(context: object, extensionGet: (n: string) => unknown = () => null): Renderer {
    const r = new Renderer(10, 10);
    (r as any).renderer = { getContext: () => context, extensions: { get: extensionGet } };
    return r;
}

describe("Renderer.supportsInstancing", () => {
    test("AC-28 WebGL2 context reports instancing without ANGLE_instanced_arrays", () => {
        const gl2 = { drawElementsInstanced() {}, vertexAttribDivisor() {} };
        expect(rendererWith(gl2).supportsInstancing()).toBe(true);
    });

    test("AC-28 WebGL1-like context without the functions reports false", () => {
        expect(rendererWith({}).supportsInstancing()).toBe(false);
        expect(rendererWith({ drawElementsInstanced() {} }).supportsInstancing()).toBe(false);
    });
});
