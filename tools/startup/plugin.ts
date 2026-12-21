// Bake the deterministic, default morning into the local build. Never keep the
// binary in source control. Different source or map inputs get a different URL.
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Plugin } from 'vite';
import { prepareLibrary, prepareScenery } from '../scenery/prepare.ts';
import { fingerprint, prepareOpening } from './prepare.ts';

export function openingAsset(): Plugin[] {
  return [
    prepared('opening', prepareOpening),
    prepared('library', prepareLibrary, ['src/render/models', 'tools/scenery', 'public/models']),
    prepared('scenery', prepareScenery, ['src/render', 'tools/scenery', 'public/models']),
  ];
}

function prepared(kind: string, make: (root: string) => Uint8Array, extra: string[] = []): Plugin {
  let root = '';
  let name = '';
  let file = '';
  let build = false;
  return {
    name: 'sfo-' + kind,
    apply: (_config, env) => env.mode !== 'test' && !process.env.VITEST,
    configResolved(config) {
      build = config.command === 'build';
      root = config.root;
      name = kind + '-' + fingerprint(root, extra) + '.bin.gz';
      file = join(config.root, 'artifacts', 'startup', name);
    },
    buildStart() {
      if (!existsSync(file)) {
        const bytes = gzipSync(make(root), { level: 3 });
        mkdirSync(join(root, 'artifacts', 'startup'), { recursive: true });
        const pending = file + '.' + process.pid;
        writeFileSync(pending, bytes);
        renameSync(pending, file);
      }
      if (build) this.emitFile({ type: 'asset', fileName: name, source: readFileSync(file) });
    },
    configureServer(server) {
      // Vite watches config imports. Map changes also invalidate the prepared run.
      if (kind === 'opening') server.watcher.on('change', path => {
        if (path.startsWith(server.config.publicDir) && path.endsWith('.json')) void server.restart();
      });
      server.middlewares.use('/' + name, (_req, res, next) => {
        if (!existsSync(file)) return next();
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Content-Encoding', 'gzip');
        createReadStream(file).on('error', next).pipe(res);
      });
    },
    transformIndexHtml() {
      if (!build && !existsSync(file)) return [];
      return [
        { tag: 'meta', attrs: { name: 'sfo-' + kind, content: './' + name }, injectTo: 'head-prepend' },
      ];
    },
  };
}
