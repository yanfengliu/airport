// No three.js here. The opening and mesh downloads can keep making progress
// even while the main thread is setting up WebGL and filtering the sky.
import type { ModelInfo } from '../render/models/library.ts';

export interface Assets {
  base: string;
  opening: Promise<ArrayBuffer | null>;
  scenery: Promise<ArrayBuffer | null>;
  library: Promise<ArrayBuffer | null>;
  sky: Promise<ArrayBuffer | null>;
}

export async function fetchModels(base: string) {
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

export interface ArchiveFile {
  url: string;
  size: number;
}

/** Inflate straight into the transferable buffer. Never expose a partial file. */
export async function fetchArchive({ url, size }: ArchiveFile): Promise<ArrayBuffer | null> {
  if (!Number.isSafeInteger(size) || size < 1) return null;
  const response = await fetch(url);
  if (!response.ok || !response.body) return null;
  const bytes = new Uint8Array(size);
  const reader = response.body.pipeThrough(new DecompressionStream('gzip')).getReader();
  let offset = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return offset === size ? bytes.buffer : null;
    if (value.byteLength > size - offset) {
      await reader.cancel();
      return null;
    }
    bytes.set(value, offset);
    offset += value.byteLength;
  }
}
