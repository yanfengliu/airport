import { createHash, type Hash } from 'node:crypto';
import { join } from 'node:path';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { layoutFrom } from '../../src/shared/layout-from.ts';
import { CONFIG, OPENING } from '../../src/sim/config.ts';
import { readOpening } from '../../src/sim/opening.ts';
import { Sim } from '../../src/sim/sim.ts';
import { WEATHER_PRESETS } from '../../src/sim/weather.ts';
import { simuFingerprint } from '../simu.ts';
import { writeOpening } from './encode.ts';

export const SKY_INPUTS = [
  'src/render/stage.ts', 'src/render/reflections.ts', 'tools/scenery/sky.ts', 'tools/scenery/capture-sky.ts',
];
export const TILE_INPUTS = ['src/app/textures.worker.ts', 'tools/scenery/tiles.ts', 'tools/scenery/sky.ts'];

function addFiles(root: string, hash: Hash, folders: string[]): Hash {
  for (const folder of folders) {
    const base = join(root, folder);
    if (statSync(base).isFile()) {
      hash.update(folder).update(readFileSync(base));
      continue;
    }
    for (const file of readdirSync(base, { recursive: true, encoding: 'utf8' }).sort()) {
      if (/\.(ts|json|bin)$/.test(file)) hash.update(file).update(readFileSync(join(base, file)));
    }
  }
  return hash;
}

/** Read the inputs just once per Vite config. Keep all the related URLs in sync. */
export function fingerprints(root: string) {
  const key = (hash: Hash) => hash.digest('hex').slice(0, 20);
  const common = addFiles(root, createHash('sha256').update(simuFingerprint(root)), [
    'package-lock.json', 'src/sim', 'src/shared', 'public/data', 'tools/startup',
  ]);
  const geometry = key(addFiles(root, common.copy(), ['src/render', 'tools/scenery/prepare.ts', 'public/models']));
  const sky = key(addFiles(root, common.copy(), SKY_INPUTS));
  const tiles = key(addFiles(root, createHash('sha256').update(geometry), TILE_INPUTS));
  return { opening: key(common), library: geometry, scenery: geometry, sky, tiles };
}

export function prepareOpening(root: string): Uint8Array {
  const layout = layoutFrom(name => JSON.parse(readFileSync(join(root, 'public/data', name + '.json'), 'utf8')));
  const { seed, time, weather } = OPENING;
  const { seconds, roads } = CONFIG.warmUp;
  const sim = new Sim(layout, {
    seed, startTime: time - seconds, roads: true, people: true,
    weather: WEATHER_PRESETS.find(p => p.id === weather)!.weather,
  });
  sim.warmUp(seconds, roads);
  const bytes = writeOpening(sim);
  const check = readOpening(Uint8Array.from(bytes).buffer);
  check.step();
  sim.step();
  if (check.checksum() !== sim.checksum()) throw new Error('Prepared airport diverged at the first step');
  return bytes;
}
