// Fetch the map state and models in parallel with the renderer module.
import { OPENING } from '../sim/config.ts';
import type { PaintedTile } from '../render/textures.ts';
import { fetchArchive, type Assets } from './preload.ts';

function parseClock(value: string | null, fallback: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value ?? '');
  if (!match) return fallback;
  return (Number(match[1]) % 24) * 3600 + Number(match[2]) * 60;
}

async function background<T>(make: () => Worker, request: unknown): Promise<T> {
  let worker: Worker | undefined;
  try {
    worker = make();
    const loader = worker;
    return await new Promise<T>((resolve, reject) => {
      loader.onmessage = event => resolve(event.data);
      loader.onerror = loader.onmessageerror = reject;
      loader.postMessage(request);
    });
  } finally {
    worker?.terminate();
  }
}

const params = new URLSearchParams(location.search);
const time = parseClock(params.get('t'), OPENING.time);
const seed = Number(params.get('seed') ?? OPENING.seed) || OPENING.seed;
const weather = params.get('weather') ?? OPENING.weather;
const base = new URL(import.meta.env.BASE_URL, document.baseURI).href;
function archive(name: string, enabled = true) {
  const meta = enabled && document.querySelector<HTMLMetaElement>(`meta[name="sfo-${name}"]`);
  if (!meta || !meta.content) return Promise.resolve(null);
  const file = { url: new URL(meta.content, base).href, size: Number(meta.dataset.size) };
  return background<ArrayBuffer | null>(() => new Worker(new URL('./preload.worker.ts', import.meta.url), { type: 'module' }), file)
    .catch(() => fetchArchive(file).catch(() => null));
}

const opening = time === OPENING.time && seed === OPENING.seed && weather === OPENING.weather;
const assets: Assets = {
  base, opening: archive('opening', opening), scenery: archive('scenery'),
  library: archive('library'), sky: archive('sky', opening),
};
async function loadTiles() {
  const bytes = await archive('tiles');
  if (bytes) return bytes;
  return background<Record<string, PaintedTile> | null>(() => new Worker(new URL('./textures.worker.ts', import.meta.url), { type: 'module' }), null)
    .catch(() => null);
}
const tiles = loadTiles();
import('./main.ts').then(({ start }) => start(assets, time, seed, opening, tiles)).catch((error: unknown) => {
  const loadingText = document.querySelector<HTMLElement>('#loading-text')!;
  console.error(error);
  loadingText.classList.add('error');
  loadingText.textContent = `Could not start: ${error instanceof Error ? error.message : String(error)}`;
});
