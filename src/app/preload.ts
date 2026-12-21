// No three.js here. The opening and mesh downloads can keep making progress
// even while the main thread is setting up WebGL and filtering the sky.
import type { ModelInfo } from '../render/models/library.ts';

export interface AssetRequest {
  base: string;
  opening?: string;
}

async function fetchModels(base: string) {
  const banks = await Promise.all(['', 'foundry/'].map(async folder => {
    const response = await fetch(base + folder + 'index.json');
    if (!response.ok) throw new Error('Could not load ' + folder + ' model index (' + response.status + ')');
    const index = await response.json() as { models: ModelInfo[] };
    return Promise.all(index.models.map(async info => {
      const file = await fetch(base + folder + info.file);
      if (!file.ok) throw new Error('Could not load ' + info.file + ' (' + file.status + ')');
      return { info, data: await file.arrayBuffer() };
    }));
  }));
  return banks.flat();
}

async function fetchOpening(url: string): Promise<ArrayBuffer | null> {
  const response = await fetch(url);
  if (!response.ok || !response.body) return null;
  // Vite serves with Content-Encoding. A plain file server can send raw gzip.
  if (response.headers.get('Content-Encoding') === 'gzip') return response.arrayBuffer();
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

export async function fetchAssets({ base, opening }: AssetRequest) {
  const [bytes, models] = await Promise.all([
    opening ? fetchOpening(new URL(opening, base).href).catch(() => null) : null,
    fetchModels(base + 'models/').catch((error: unknown) => {
      console.warn('Could not load models', error);
      return [];
    }),
  ]);
  return { bytes, models };
}

export type Assets = Awaited<ReturnType<typeof fetchAssets>>;
