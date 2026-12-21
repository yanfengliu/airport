import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { layoutFrom } from '../../src/shared/layout-from.ts';
import { CONFIG, OPENING } from '../../src/sim/config.ts';
import { readOpening } from '../../src/sim/opening.ts';
import { Sim } from '../../src/sim/sim.ts';
import { WEATHER_PRESETS } from '../../src/sim/weather.ts';
import { simuFingerprint } from '../simu.ts';
import { writeOpening } from './encode.ts';

export function fingerprint(root: string, extra: string[] = []): string {
  const hash = createHash('sha256').update(simuFingerprint(root));
  for (const folder of ['package-lock.json', 'src/sim', 'src/shared', 'public/data', 'tools/startup/prepare.ts', 'tools/startup/encode.ts', ...extra]) {
    const base = join(root, folder);
    if (statSync(base).isFile()) {
      hash.update(folder).update(readFileSync(base));
      continue;
    }
    for (const file of readdirSync(base, { recursive: true, encoding: 'utf8' }).sort()) {
      if (/\.(ts|json|bin)$/.test(file)) hash.update(file).update(readFileSync(join(base, file)));
    }
  }
  return hash.digest('hex').slice(0, 20);
}

export function prepareOpening(): Uint8Array {
  const layout = layoutFrom(name => JSON.parse(readFileSync(`public/data/${name}.json`, 'utf8')));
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
