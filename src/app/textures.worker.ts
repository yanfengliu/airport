// Paint procedural tiles while the main thread sets up WebGL. The same
// generators run on the main thread if OffscreenCanvas isn't supported.
import { surfaceTiles, type PaintedTile } from '../render/textures.ts';

onmessage = async () => {
  try {
    const batch: Record<string, PaintedTile> = {};
    for (const [name, tile] of Object.entries(surfaceTiles())) {
      const canvas = tile.image as OffscreenCanvas;
      const image = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      batch[name] = { image, u: tile.repeat.x, v: tile.repeat.y, wrapS: tile.wrapS, wrapT: tile.wrapT };
    }
    postMessage(batch, { transfer: Object.values(batch).map(tile => tile.image.data.buffer) });
  } catch {
    postMessage(null);
  }
};
