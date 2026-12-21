// Browser entry for the optional build step. Use the actual sky, camera and
// filtering code so the file contains exactly the data WebGL otherwise makes.
import * as THREE from 'three';
import { Stage } from '../../src/render/stage.ts';
import { OPENING } from '../../src/sim/config.ts';

export function capture(): string {
  const stage = new Stage({ canvas: document.createElement('canvas') });
  const renderer = stage.renderer;
  try {
    stage.update(OPENING.time, new THREE.Vector3(), 2600);
    const target = stage.reflections!;
    const gl = renderer.getContext();
    const levels = target.texture.mipmaps.length;
    const widths = Array.from({ length: levels }, (_, i) => target.width >> i);
    const pixels = new Uint16Array(4 + widths.reduce((n, w) => n + 6 * w * w * 4, 0));
    new Uint32Array(pixels.buffer, 0, 2).set([target.width, levels]);
    let at = 4;
    for (const [level, width] of widths.entries()) {
      const face = new Float32Array(width * width * 4);
      for (let i = 0; i < 6; i++) {
        renderer.setRenderTarget(target, i, level);
        gl.readPixels(0, 0, width, width, gl.RGBA, gl.FLOAT, face);
        if (gl.getError() !== gl.NO_ERROR || gl.isContextLost()) throw new Error('Could not read sky reflections');
        // The render target is half float. Every value survives this round trip.
        for (const n of face) pixels[at++] = THREE.DataUtils.toHalfFloat(n);
      }
    }
    const bytes = new Uint8Array(pixels.buffer);
    const chunks: string[] = [];
    for (let i = 0; i < bytes.length; i += 16384) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 16384)));
    return btoa(chunks.join(''));
  } finally {
    renderer.setRenderTarget(null);
    stage.dispose();
  }
}
