import { gzipSync } from 'node:zlib';
import { afterEach, expect, it, vi } from 'vitest';
import { fetchArchive } from '../src/app/preload.ts';

afterEach(() => vi.unstubAllGlobals());

const data = Uint8Array.from({ length: 180_000 }, (_, i) => (i >> 3) ^ i);
const compressed = Uint8Array.from(gzipSync(data));
const file = { url: '/airport.bin', size: data.length };

it('inflates a streamed archive into one buffer and rejects a mismatched size', async () => {
  vi.stubGlobal('fetch', async () => new Response(new ReadableStream({
    start(controller) {
      for (let at = 0; at < compressed.length; at += 31) controller.enqueue(compressed.subarray(at, at + 31));
      controller.close();
    },
  })));
  const decoded = await fetchArchive(file);
  expect(decoded).toBeInstanceOf(ArrayBuffer);
  expect(Buffer.from(decoded!).equals(data)).toBe(true);
  for (const size of [NaN, 0, 1, data.length - 1, data.length + 1]) {
    expect(await fetchArchive({ ...file, size })).toBeNull();
  }
});

it('does not return a partial archive for a missing or interrupted file', async () => {
  vi.stubGlobal('fetch', async () => new Response(null, { status: 404 }));
  expect(await fetchArchive(file)).toBeNull();
  vi.stubGlobal('fetch', async () => new Response(compressed.slice(0, -3)));
  await expect(fetchArchive(file)).rejects.toThrow();
});
