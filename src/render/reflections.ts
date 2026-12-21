import * as THREE from 'three';

/**
 * All faces and prefiltered mip levels of the morning sky, as RGBA16F.
 * Keep the render-target convention for cube orientation and roughness.
 * Other times of day still use the normal live PMREMGenerator.
 */
export function loadReflections(renderer: THREE.WebGLRenderer, data: ArrayBuffer): THREE.WebGLCubeRenderTarget | null {
  const gl = renderer.getContext();
  if (!('HALF_FLOAT' in gl)) return null;
  const [size, levels] = new Uint32Array(data, 0, 2);
  if (!Number.isInteger(Math.log2(size)) || levels < 1 || levels > Math.log2(size) + 1) return null;
  const mipmaps = Array.from({ length: levels }, (_, i) => ({ width: size >> i, height: size >> i, data: new Uint8Array(0) }));
  if (data.byteLength !== 8 + mipmaps.reduce((n, m) => n + 6 * m.width * m.height * 8, 0)) return null;

  const target = new THREE.WebGLCubeRenderTarget(size, {
    minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: false,
    type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace, depthBuffer: false,
  });
  target.texture.mipmaps = mipmaps;
  target.texture.isPMREMTexture = true;
  const before = renderer.getRenderTarget();
  let ok = false;
  try {
    // Obtain the colour attachment from WebGL itself. No renderer internals.
    renderer.setRenderTarget(target);
    const texture = gl.getFramebufferAttachmentParameter(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.FRAMEBUFFER_ATTACHMENT_OBJECT_NAME);
    renderer.setRenderTarget(null);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, texture);
    let offset = 8;
    for (const [level, { width, height }] of mipmaps.entries()) {
      for (let face = 0; face < 6; face++) {
        const pixels = new Uint16Array(data, offset, width * height * 4);
        gl.texSubImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + face, level, 0, 0, width, height, gl.RGBA, gl.HALF_FLOAT, pixels);
        offset += pixels.byteLength;
      }
    }
    ok = gl.getError() === gl.NO_ERROR;
    return ok ? target : null;
  } finally {
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);
    renderer.resetState();
    renderer.setRenderTarget(before);
    if (!ok) target.dispose();
  }
}
