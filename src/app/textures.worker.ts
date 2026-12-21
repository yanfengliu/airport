// Paint procedural tiles while the main thread sets up WebGL. The same
// generators run on the main thread if OffscreenCanvas isn't supported.
import { laneTexture, laneTileKey, surfaceTiles, type LaneSpec, type PaintedTile } from '../render/textures.ts';

onmessage = ({ data }: MessageEvent<LaneSpec[] | null>) => {
  try {
    const batch: Record<string, PaintedTile> = {};
    const lanes = new Map<string, ReturnType<typeof laneTexture>>();
    for (const spec of data ?? []) {
      const key = laneTileKey(spec);
      if (!lanes.has(key)) lanes.set(key, laneTexture(spec));
    }
    for (const [name, tile] of [...lanes, ...Object.entries(surfaceTiles())]) {
      const canvas = tile.image as OffscreenCanvas;
      const image = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
      batch[name] = { image, u: tile.repeat.x, v: tile.repeat.y, wrapS: tile.wrapS, wrapT: tile.wrapT };
    }
    postMessage(batch, { transfer: Object.values(batch).map(tile => tile.image.data.buffer as ArrayBuffer) });
  } catch {
    postMessage(null);
  }
};
