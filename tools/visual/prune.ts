// Keep only the newest images under artifacts/ and delete the older ones. On 3 December 2026 the
// owner asked that no more than the most recent 100 of the images made for visual updates be kept,
// the rest deleted as new ones come; by then artifacts/ held some 4,700 of them in 11 GB, most of
// them the visual gate's own captures, of which one `npm run visual` writes 124.
//
//   node tools/visual/prune.ts [--keep 100] [--dry-run]
//
// The sweep and the controls run call it as they finish, so it happens as often as images come.
// The newest run of each of those two is kept whole whatever its count, since the gate's captures
// are there to be looked at. The progress gallery (artifacts/gallery/) is a record kept on purpose,
// and the models and the map extract fetched into artifacts/ are inputs: those are left alone.
// Only image files are deleted; then a run folder of the sweep or the controls with none of its
// images left, and any other folder the deletions left empty. A folder another session has just
// made and not yet written to is not touched, and nothing is reached through a link.

import { lstatSync, readdirSync, rmdirSync, rmSync, type Dirent } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** How many of the newest images are kept. */
export const KEEP = 100;

/** This checkout's artifacts/ folder. */
export const ARTIFACTS = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'artifacts');

const IMAGE = /\.(png|jpe?g|webp|gif|avif)$/i;
/** Folders of artifacts/ left alone: the progress gallery, and what the tools fetch. */
const LEFT_ALONE: ReadonlySet<string> = new Set(['gallery', 'models', 'osm-raw']);

const pad = (n: number): string => String(n).padStart(2, '0');
/** The folder of artifacts/visual/ a sweep started at `at` writes to, in local time: 20261203-181500. */
export const sweepFolder = (at: Date): string =>
  `${at.getFullYear()}${pad(at.getMonth() + 1)}${pad(at.getDate())}-${pad(at.getHours())}${pad(at.getMinutes())}${pad(at.getSeconds())}`;
/** The folder of artifacts/visual/ a controls run started at `at` writes to: controls-2026-12-04T02-15-00-000Z. */
export const controlsFolder = (at: Date): string => `controls-${at.toISOString().replace(/[:.]/g, '-')}`;
/** A run of the sweep or of the controls, known by its folder's name; the newest of each is kept whole. */
const RUNS: Readonly<Record<string, RegExp>> = { sweep: /^\d{8}-\d{6}$/, controls: /^controls-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-\d{3}Z$/ };
const kindOf = (folder: string): string | undefined => Object.keys(RUNS).find((kind) => RUNS[kind].test(basename(folder)));

interface Image {
  path: string;
  time: number;
  size: number;
}

/** What a prune did, or in a dry run would do. */
export interface Pruned {
  /** How many images are left. */
  kept: number;
  /** The images deleted, newest first. */
  deleted: string[];
  /** Their size in bytes. */
  bytes: number;
}

/** A folder's entries; none if it has gone meanwhile, as when another session prunes at once. */
function entries(dir: string): Dirent[] {
  try {
    return readdirSync(dir, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
}

/** Every image file under `dir`, but in its folders named in `skip`; links are not followed. */
function imagesUnder(dir: string, skip: ReadonlySet<string> = new Set(), out: Image[] = []): Image[] {
  for (const entry of entries(dir)) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!skip.has(entry.name)) imagesUnder(path, undefined, out);
    } else if (entry.isFile() && IMAGE.test(entry.name)) {
      const stat = lstatSync(path, { throwIfNoEntry: false });
      if (stat) out.push({ path, time: stat.mtimeMs, size: stat.size });
    }
  }
  return out;
}

/** The folder of artifacts/visual/ an image is in, if it is in one. */
function runFolder(visual: string, path: string): string | undefined {
  const inside = relative(visual, path);
  if (inside.startsWith('..') || !inside.includes(sep)) return undefined;
  return join(visual, inside.split(sep)[0]);
}

/**
 * Delete all but the newest `keep` images under `artifacts`, by when each was written, and keep the
 * newest run of the sweep and of the controls whole however many images that comes to.
 */
export function prune(artifacts: string, { keep = KEEP, dryRun = false }: { keep?: number; dryRun?: boolean } = {}): Pruned {
  if (!Number.isInteger(keep) || keep < 0) throw new Error(`prune: cannot keep ${keep} images; give a whole number, 0 or more`);
  const visual = join(artifacts, 'visual');
  const images = imagesUnder(artifacts, LEFT_ALONE).sort((a, b) => b.time - a.time || (a.path < b.path ? 1 : a.path > b.path ? -1 : 0));
  // Newest first, so the first run met of each kind is its newest.
  const newest = new Map<string, string>();
  for (const image of images) {
    const run = runFolder(visual, image.path);
    const kind = run && kindOf(run);
    if (run && kind && !newest.has(kind)) newest.set(kind, run);
  }
  const whole = new Set(newest.values());
  const gone = images.filter((image, i) => i >= keep && !whole.has(runFolder(visual, image.path) ?? ''));
  if (!dryRun) {
    for (const image of gone) rmSync(image.path, { force: true });
    // Deepest first: a folder's path is longer than its parent's.
    for (const dir of [...new Set(gone.map((image) => dirname(image.path)))].sort((a, b) => b.length - a.length)) clear(dir);
  }
  return { kept: images.length - gone.length, deleted: gone.map((image) => image.path), bytes: gone.reduce((sum, image) => sum + image.size, 0) };

  /** Take away a folder the deletions emptied, then its parent likewise; never artifacts/ nor its own folders. */
  function clear(dir: string): void {
    if (!dir.startsWith(artifacts + sep) || dirname(dir) === artifacts) return;
    if (dirname(dir) === visual && kindOf(dir)) {
      // A run with none of its images left goes with what it wrote beside them.
      if (imagesUnder(dir).length > 0) return;
      rmSync(dir, { recursive: true, force: true });
    } else {
      try {
        rmdirSync(dir);
      } catch {
        return; // not empty
      }
    }
    clear(dirname(dir));
  }
}

/** One line on what a prune did. */
export function report({ kept, deleted, bytes }: Pruned, dryRun = false): string {
  const size = bytes >= 2 ** 30 ? `${(bytes / 2 ** 30).toFixed(1)} GB` : `${Math.round(bytes / 2 ** 20)} MB`;
  return `prune: ${kept} images kept under artifacts/, ${deleted.length} older ${dryRun ? 'would be deleted' : 'deleted'} (${size})`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const argv = process.argv.slice(2);
  const keep = argv.includes('--keep') ? Number(argv[argv.indexOf('--keep') + 1]) : KEEP;
  const dryRun = argv.includes('--dry-run');
  console.log(report(prune(ARTIFACTS, { keep, dryRun }), dryRun));
}
