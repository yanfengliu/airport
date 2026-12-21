import { fetchArchive, type ArchiveFile } from './preload.ts';

onmessage = async ({ data }: MessageEvent<ArchiveFile>) => {
  const archive = await fetchArchive(data).catch(() => null);
  postMessage(archive, { transfer: archive ? [archive] : [] });
};
