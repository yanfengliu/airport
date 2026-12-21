import { fetchAssets, type AssetRequest } from './preload.ts';

onmessage = async ({ data }: MessageEvent<AssetRequest>) => {
  const assets = await fetchAssets(data);
  const transfer = assets.models.map(model => model.data);
  if (assets.bytes) transfer.push(assets.bytes);
  postMessage(assets, { transfer });
};
