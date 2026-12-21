import { fetchArchive } from './preload.ts';

onmessage = async ({ data }: MessageEvent<string>) => {
  const archive = await fetchArchive(data).catch(() => null);
  postMessage(archive, { transfer: archive ? [archive] : [] });
};
