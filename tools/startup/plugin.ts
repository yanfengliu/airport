// Bake the deterministic, default morning into the local build. Never keep the
// binary in source control. Different source or map inputs get a different URL.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';
import { fingerprint, prepareOpening } from './prepare.ts';

export function openingAsset(): Plugin {
  let name = '';
  let file = '';
  let build = false;
  return {
    name: 'sfo-opening',
    apply: (_config, env) => env.mode !== 'test' && !process.env.VITEST,
    configResolved(config) {
      build = config.command === 'build';
      name = 'opening-' + fingerprint(config.root) + '.bin.gz';
      file = join(config.root, 'artifacts', 'startup', name);
    },
    buildStart() {
      if (!existsSync(file)) {
        const bytes = gzipSync(prepareOpening(), { level: 3 });
        mkdirSync(join('artifacts', 'startup'), { recursive: true });
        const pending = file + '.' + process.pid;
        writeFileSync(pending, bytes);
        renameSync(pending, file);
      }
      if (build) this.emitFile({ type: 'asset', fileName: name, source: readFileSync(file) });
    },
    configureServer(server) {
      // Vite watches config imports. Map changes also invalidate the prepared run.
      server.watcher.on('change', path => {
        if (path.startsWith(server.config.publicDir) && path.endsWith('.json')) void server.restart();
      });
      server.middlewares.use('/' + name, (_req, res, next) => {
        if (!existsSync(file)) return next();
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Encoding', 'gzip');
        res.end(readFileSync(file));
      });
    },
    transformIndexHtml() {
      if (!build && !existsSync(file)) return [];
      return [
        { tag: 'meta', attrs: { name: 'sfo-opening', content: './' + name }, injectTo: 'head-prepend' },
      ];
    },
  };
}
