import { join } from 'node:path';
import { normalizePath, resolveConfig } from 'vite';
import { expect, it } from 'vitest';
import { openingAsset } from '../tools/startup/plugin.ts';
import { repoRoot } from './helpers/layout.ts';

it('watches the worker and the separate browser build that prepares sky reflections', async () => {
  // Exercise the serve hook without running a server or preparing the airport.
  const config = await resolveConfig({
    root: repoRoot, configFile: false, plugins: [{ ...openingAsset(), apply: 'serve' }],
  }, 'serve');
  for (const input of ['tools/startup/opening.worker.ts', 'tools/scenery/capture-sky.ts', 'src/render/stage.ts', 'src/render/reflections.ts']) {
    expect(config.configFileDependencies).toContain(normalizePath(join(repoRoot, input)));
  }
});
