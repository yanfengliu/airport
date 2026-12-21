import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { readScenery } from '../../src/render/scenery.ts';
import type { PaintedTile } from '../../src/render/textures.ts';
import { writeArchive } from '../startup/encode.ts';
import { captureAsset } from './sky.ts';

/** Paint the real road specifications and facades with the same OffscreenCanvas
 * worker the viewer uses. A build without Chromium can skip this entire file. */
export function prepareTiles(root: string, sceneryFile: string): Promise<Uint8Array | null> {
  return captureAsset(root, 'src/app/textures.worker.ts', 'Surface textures', async (page, code) => {
    const bytes = gunzipSync(readFileSync(sceneryFile));
    const data = bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : Uint8Array.from(bytes).buffer;
    const specs = Array.from(readScenery(data).streets.roads.painted.values(), entry => entry.spec);
    const { meta, pixels } = await page.evaluate(async ({ code, specs }) => {
      const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
      const worker = new Worker(url);
      try {
        const batch = await new Promise<Record<string, PaintedTile>>((resolve, reject) => {
          worker.onmessage = event => event.data ? resolve(event.data) : reject(new Error('Could not paint textures'));
          worker.onerror = worker.onmessageerror = reject;
          worker.postMessage(specs);
        });
        const meta = Object.entries(batch).map(([name, { image, u, v, wrapS, wrapT }]) =>
          ({ name, width: image.width, height: image.height, u, v, wrapS, wrapT }));
        // Compress the RGBA planes for the trip from Chromium to the build.
        const raw = new Blob(Object.values(batch).map(tile => tile.image.data.buffer as ArrayBuffer));
        const zipped = new Uint8Array(await new Response(raw.stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
        const parts: string[] = [];
        for (let i = 0; i < zipped.length; i += 16384) parts.push(String.fromCharCode(...zipped.subarray(i, i + 16384)));
        return { meta, pixels: btoa(parts.join('')) };
      } finally {
        worker.terminate();
        URL.revokeObjectURL(url);
      }
    }, { code, specs });

    const rgba = gunzipSync(Buffer.from(pixels, 'base64'));
    const tiles: Record<string, PaintedTile> = {};
    let at = 0;
    for (const { name, width, height, ...settings } of meta) {
      const data = new Uint8Array(rgba.buffer, rgba.byteOffset + at, width * height * 4);
      tiles[name] = { ...settings, image: { width, height, data } };
      at += data.length;
    }
    if (at !== rgba.byteLength) throw new Error('Incorrect surface texture size');
    return writeArchive(tiles, [Object], meta.length);
  });
}
