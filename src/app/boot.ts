// Fetch the map state and models in parallel with the renderer module.
import { OPENING } from '../sim/config.ts';
import { fetchAssets, type AssetRequest, type Assets } from './preload.ts';

function parseClock(value: string | null, fallback: number): number {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value ?? '');
  if (!match) return fallback;
  return (Number(match[1]) % 24) * 3600 + Number(match[2]) * 60;
}

async function preload(request: AssetRequest): Promise<Assets> {
  let worker: Worker | undefined;
  try {
    worker = new Worker(new URL('./preload.worker.ts', import.meta.url), { type: 'module' });
    const loader = worker;
    return await new Promise<Assets>((resolve, reject) => {
      loader.onmessage = event => resolve(event.data);
      loader.onerror = loader.onmessageerror = reject;
      loader.postMessage(request);
    });
  } catch {
    return fetchAssets(request);
  } finally {
    worker?.terminate();
  }
}

const params = new URLSearchParams(location.search);
const time = parseClock(params.get('t'), OPENING.time);
const seed = Number(params.get('seed') ?? OPENING.seed) || OPENING.seed;
const weather = params.get('weather') ?? OPENING.weather;
const opening = time === OPENING.time && seed === OPENING.seed && weather === OPENING.weather
  ? document.querySelector<HTMLMetaElement>('meta[name="sfo-opening"]')?.content
  : undefined;
const assets = preload({ base: new URL(import.meta.env.BASE_URL, document.baseURI).href, opening });
import('./main.ts').then(({ start }) => start(assets, time, seed, !!opening)).catch((error: unknown) => {
  const loadingText = document.querySelector<HTMLElement>('#loading-text')!;
  console.error(error);
  loadingText.classList.add('error');
  loadingText.textContent = `Could not start: ${error instanceof Error ? error.message : String(error)}`;
});
