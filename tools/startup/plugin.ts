// Bake the deterministic, default morning into the local build. Never keep the
// binary in source control. Different source or map inputs get a different URL.
import { once } from 'node:events';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { Worker } from 'node:worker_threads';
import { gzip } from 'node:zlib';
import { normalizePath, type HtmlTagDescriptor, type Plugin } from 'vite';
import { prepareLibrary, prepareScenery } from '../scenery/prepare.ts';
import { prepareSky } from '../scenery/sky.ts';
import { prepareTiles } from '../scenery/tiles.ts';
import { fingerprints, SKY_INPUTS, TILE_INPUTS } from './prepare.ts';

const OPENING_WORKER = 'tools/startup/opening.worker.ts';
type Kind = keyof ReturnType<typeof fingerprints>;
interface Asset {
  kind: Kind;
  name: string;
  file: string;
  size: number;
}
const compress = promisify(gzip);

// Only on a cache miss. The longest job, simulating the opening, can run
// alongside all the mesh and reflection work. Node 24 runs this TS directly.
async function prepareOpening(root: string): Promise<Uint8Array> {
  const worker = new Worker(join(root, OPENING_WORKER), { workerData: root });
  try {
    const [bytes] = await once(worker, 'message');
    return bytes;
  } finally {
    await worker.terminate();
  }
}

async function cache(root: string, { file }: Asset, prepare: () => Uint8Array | Promise<Uint8Array | null>): Promise<void> {
  if (existsSync(file)) return;
  const input = await prepare();
  if (!input) return;
  const bytes = await compress(input, { level: 3 });
  mkdirSync(join(root, 'artifacts', 'startup'), { recursive: true });
  const pending = file + '.' + process.pid;
  writeFileSync(pending, bytes);
  renameSync(pending, file);
}

// One gzip member, well under 4 GiB. Read only the trailer for the dev server.
async function decodedSize(file: string): Promise<number> {
  const stream = await open(file);
  try {
    const trailer = Buffer.alloc(4);
    const length = (await stream.stat()).size;
    await stream.read(trailer, 0, 4, length - 4);
    return trailer.readUInt32LE();
  } finally {
    await stream.close();
  }
}

export function openingAsset(): Plugin {
  let root = '';
  let build = false;
  let assets: Asset[];
  return {
    name: 'sfo-opening',
    apply: (_config, env) => env.mode !== 'test' && !env.isPreview && !process.env.VITEST,
    configResolved(config) {
      build = config.command === 'build';
      root = config.root;
      // The worker and the browser bundles are loaded by path. Vite
      // cannot discover their inputs by following imports from vite.config.
      if (!build) {
        for (const file of [OPENING_WORKER, ...SKY_INPUTS, ...TILE_INPUTS]) {
          const path = normalizePath(join(root, file));
          if (!config.configFileDependencies.includes(path)) config.configFileDependencies.push(path);
        }
      }
      const keys = fingerprints(root);
      assets = (Object.keys(keys) as Kind[]).map(kind => {
        // Keep the URL binary so each browser worker can inflate its own
        // stream instead of the server or network process unpacking it.
        const name = kind + '-' + keys[kind] + '.bin';
        return { kind, name, file: join(root, 'artifacts', 'startup', name + '.gz'), size: 0 };
      });
    },
    async buildStart() {
      // Vite can run separate plugins' build hooks in series. Launch all jobs
      // in this hook and let every resource close even when one job fails.
      const byKind = (kind: Kind) => assets.find(asset => asset.kind === kind)!;
      const scenery = byKind('scenery');
      const jobs = await Promise.allSettled([
        cache(root, byKind('opening'), () => prepareOpening(root)),
        cache(root, byKind('library'), () => prepareLibrary(root)),
        cache(root, scenery, () => prepareScenery(root))
          .then(() => cache(root, byKind('tiles'), () => prepareTiles(root, scenery.file))),
        cache(root, byKind('sky'), () => prepareSky(root)),
      ]);
      const failed = jobs.find(job => job.status === 'rejected');
      if (failed) throw failed.reason;
      for (const asset of assets) {
        if (!existsSync(asset.file)) continue;
        if (build) {
          const source = readFileSync(asset.file);
          asset.size = source.readUInt32LE(source.byteLength - 4);
          this.emitFile({ type: 'asset', fileName: asset.name, source });
        } else asset.size = await decodedSize(asset.file);
      }
    },
    configureServer(server) {
      // Vite watches config imports. Model and map changes also invalidate the prepared run.
      server.watcher.on('change', path => {
        if (normalizePath(path).startsWith(server.config.publicDir + '/') && /\.(json|bin)$/.test(path)) void server.restart();
      });
      for (const { file, name } of assets) {
        server.middlewares.use('/' + name, (_req, res, next) => {
          if (!existsSync(file)) return next();
          res.setHeader('Content-Type', 'application/octet-stream');
          res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          createReadStream(file).on('error', next).pipe(res);
        });
      }
    },
    transformIndexHtml(_html, { bundle, chunk }) {
      const tags: HtmlTagDescriptor[] = assets.filter(a => a.size && existsSync(a.file)).map(({ kind, name, size }) => ({
        tag: 'meta', attrs: { name: 'sfo-' + kind, content: './' + name, 'data-size': String(size) }, injectTo: 'head-prepend',
      }));
      if (!bundle || !chunk) return tags;
      const main = Object.values(bundle).find(c => c.type === 'chunk' && c.facadeModuleId?.endsWith('/src/app/main.ts'));
      if (!main || main.type !== 'chunk') return tags;
      // Vite already preloads the entry's own imports.
      for (const file of [main.fileName, ...main.imports]) {
        if (file !== chunk.fileName && !chunk.imports.includes(file)) {
          tags.push({ tag: 'link', attrs: { rel: 'modulepreload', crossorigin: true, href: './' + file }, injectTo: 'head-prepend' });
        }
      }
      return tags;
    },
  };
}
