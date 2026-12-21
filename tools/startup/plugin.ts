// Bake the deterministic, default morning into the local build. Never keep the
// binary in source control. Different source or map inputs get a different URL.
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { normalizePath, type Plugin, type ResolvedConfig } from 'vite';
import { prepareLibrary, prepareScenery } from '../scenery/prepare.ts';
import { prepareSky } from '../scenery/sky.ts';
import { fingerprints, prepareOpening } from './prepare.ts';

type Keys = ReturnType<typeof fingerprints>;
const inputs = new WeakMap<ResolvedConfig, Keys>();

export function openingAsset(): Plugin[] {
  return [
    {
      name: 'sfo-preload',
      apply: 'build',
      transformIndexHtml(_html, { bundle, chunk }) {
        if (!bundle || !chunk) return [];
        const main = Object.values(bundle).find(c => c.type === 'chunk' && c.facadeModuleId?.endsWith('/src/app/main.ts'));
        if (!main || main.type !== 'chunk') return [];
        // Vite already preloads the entry's own imports. Include the renderer
        // and its dependencies as soon as the HTML arrives.
        return [main.fileName, ...main.imports].filter(file => !chunk.imports.includes(file)).map(file => ({
          tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: './' + file }, injectTo: 'head-prepend' as const,
        }));
      },
    },
    prepared('opening', prepareOpening),
    prepared('library', prepareLibrary),
    prepared('scenery', prepareScenery),
    prepared('sky', prepareSky),
  ];
}

function prepared(kind: keyof Keys, make: (root: string) => Uint8Array | Promise<Uint8Array | null>): Plugin {
  let root = '';
  let name = '';
  let file = '';
  let size = 0;
  let build = false;
  return {
    name: 'sfo-' + kind,
    apply: (_config, env) => env.mode !== 'test' && !env.isPreview && !process.env.VITEST,
    configResolved(config) {
      build = config.command === 'build';
      root = config.root;
      // A .gz URL invites the server to unpack the stream in the network
      // process. Keep it as binary data so each worker inflates in parallel.
      const keys = inputs.get(config) ?? fingerprints(root);
      inputs.set(config, keys);
      name = kind + '-' + keys[kind] + '.bin';
      file = join(config.root, 'artifacts', 'startup', name + '.gz');
    },
    async buildStart() {
      if (!existsSync(file)) {
        const input = await make(root);
        if (!input) return;
        const bytes = gzipSync(input, { level: 3 });
        mkdirSync(join(root, 'artifacts', 'startup'), { recursive: true });
        const pending = file + '.' + process.pid;
        writeFileSync(pending, bytes);
        renameSync(pending, file);
      }
      // One gzip member, well under 4 GiB. Its trailer has the exact output length.
      if (build) {
        const source = readFileSync(file);
        size = source.readUInt32LE(source.byteLength - 4);
        this.emitFile({ type: 'asset', fileName: name, source });
      } else {
        const stream = await open(file);
        try {
          const trailer = Buffer.alloc(4);
          const length = (await stream.stat()).size;
          await stream.read(trailer, 0, 4, length - 4);
          size = trailer.readUInt32LE();
        } finally {
          await stream.close();
        }
      }
    },
    configureServer(server) {
      // Vite watches config imports. Model and map changes also invalidate the prepared run.
      if (kind === 'opening') server.watcher.on('change', path => {
        if (normalizePath(path).startsWith(server.config.publicDir + '/') && /\.(json|bin)$/.test(path)) void server.restart();
      });
      server.middlewares.use('/' + name, (_req, res, next) => {
        if (!existsSync(file)) return next();
        res.setHeader('Content-Type', 'application/octet-stream');
        res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
        createReadStream(file).on('error', next).pipe(res);
      });
    },
    transformIndexHtml() {
      if (!size || !existsSync(file)) return [];
      return [
        { tag: 'meta', attrs: { name: 'sfo-' + kind, content: './' + name, 'data-size': String(size) }, injectTo: 'head-prepend' },
      ];
    },
  };
}
