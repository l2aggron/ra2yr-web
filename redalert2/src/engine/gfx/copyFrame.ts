import type * as THREE from 'three';

export function copyFrame(renderer: THREE.WebGLRenderer, texture: THREE.FramebufferTexture, origin: THREE.Vector2) {
    if (!renderer.getRenderTarget()?.samples) {
        renderer.copyFramebufferToTexture(texture, origin);
        return;
    }
    renderer.initTexture(texture);
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const reader = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    const previous = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
    const dest = gl.createFramebuffer();
    if (!dest) throw new Error('Cannot allocate wave framebuffer');
    try {
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, previous);
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dest);
        gl.framebufferTexture2D(gl.DRAW_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D,
            (renderer.properties.get(texture) as any).__webglTexture, 0);
        const { width, height } = texture.image;
        gl.blitFramebuffer(0, 0, width, height, 0, 0, width, height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    } finally {
        gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, previous);
        gl.bindFramebuffer(gl.READ_FRAMEBUFFER, reader);
        gl.deleteFramebuffer(dest);
    }
}
