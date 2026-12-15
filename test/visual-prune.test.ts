// Of the images made for visual updates, only the newest 100 are kept under artifacts/, as the
// owner asked (tools/visual/prune.ts): the newest run of the sweep and of the controls whole,
// though one `npm run visual` comes to more than 100, and the gallery and what the tools fetch
// left alone. Tried on made-up folders in the system's temporary folder, never on artifacts/.

import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { KEEP, controlsFolder, prune, report, sweepFolder } from '../tools/visual/prune.ts';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const START = Date.UTC(2026, 11, 1) / 1000;
/** A made-up artifacts/ folder: each file named, with the minute (from a fixed start) it was last written. */
function artifacts(files: Record<string, number>): string {
  const root = mkdtempSync(join(tmpdir(), 'airport-prune-'));
  made.push(root);
  for (const [path, minute] of Object.entries(files)) write(root, path, minute);
  return root;
}
function write(root: string, path: string, minute: number): void {
  const file = join(root, path);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, 'not really a picture');
  utimesSync(file, START + minute * 60, START + minute * 60);
}
/** `count` images in `folder`, written one a minute from `from`. */
function run(folder: string, from: number, count: number, extra?: string): Record<string, number> {
  const files: Record<string, number> = {};
  for (let i = 0; i < count; i += 1) files[`${folder}/${String(i + 1).padStart(2, '0')}.png`] = from + i;
  if (extra) files[`${folder}/${extra}`] = from + count;
  return files;
}
/** Compare with the same fixture names on Windows and Unix. */
const nameIn = (root: string, path: string): string => relative(root, path).split(sep).join('/');

/** Every file and folder left, relative to the root, folders ending in a slash. */
function left(root: string, dir = root): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    const name = nameIn(root, path);
    return entry.isDirectory() ? [`${name}/`, ...left(root, path)] : [name];
  }).sort();
}
/** The files, not the folders, of those left that are in `folder`. */
const filesIn = (files: string[], folder: string): string[] => files.filter((f) => f.startsWith(`${folder}/`) && !f.endsWith('/'));

const sweepA = `visual/${sweepFolder(new Date(2026, 11, 1, 9, 0, 0))}`;
const controlsA = `visual/${controlsFolder(new Date(Date.UTC(2026, 11, 1, 10, 0, 0)))}`;
const sweepB = `visual/${sweepFolder(new Date(2026, 11, 2, 9, 0, 0))}`;
const controlsB = `visual/${controlsFolder(new Date(Date.UTC(2026, 11, 2, 10, 0, 0)))}`;
const sweepC = `visual/${sweepFolder(new Date(2026, 11, 3, 9, 0, 0))}`;

describe('pruning the images under artifacts/', () => {
  it('names the run folders as the sweep and the controls always have', () => {
    expect(sweepFolder(new Date(2026, 11, 3, 18, 5, 9))).toBe('20261203-180509');
    expect(controlsFolder(new Date(Date.UTC(2026, 11, 4, 2, 15, 0, 7)))).toBe('controls-2026-12-04T02-15-00-007Z');
    expect(KEEP).toBe(100);
  });

  it('keeps the newest 100 and deletes the older ones', () => {
    const root = artifacts(run('lab/shots', 0, 150));
    const result = prune(root);
    expect(left(root).filter((f) => f.endsWith('.png'))).toEqual(Array.from({ length: 100 }, (_, i) => `lab/shots/${51 + i}.png`).sort());
    expect(result).toMatchObject({ kept: 100, bytes: 50 * 'not really a picture'.length });
    expect(result.deleted.map((f) => nameIn(root, f))).toEqual(Array.from({ length: 50 }, (_, i) => `lab/shots/${String(50 - i).padStart(2, '0')}.png`));
  });

  it('keeps the last sweep and the last controls run whole, though they come to more than 100, and takes away the older runs with what they wrote', () => {
    const root = artifacts({
      ...run(sweepA, 0, 84, 'manifest.json'),
      ...run(controlsA, 100, 40, 'results.json'),
      ...run('lab/older', 150, 10),
      ...run(sweepB, 200, 84, 'manifest.json'),
      ...run(controlsB, 300, 40, 'results.json'),
    });
    const result = prune(root);
    expect(result.kept).toBe(124);
    expect(result.deleted).toHaveLength(134);
    expect(left(root)).toEqual(
      ['lab/', 'visual/', `${sweepB}/`, ...Object.keys(run(sweepB, 0, 84, 'manifest.json')), `${controlsB}/`, ...Object.keys(run(controlsB, 0, 40, 'results.json'))].sort(),
    );
  });

  it('keeps whole only the newest run of each, of an older one only the newest images that fit', () => {
    // Two sweeps after the last controls run: that run is still kept whole, the sweep before last
    // only for its newest 16, which with the last sweep's 84 make the 100.
    const root = artifacts({ ...run(sweepA, 0, 84, 'manifest.json'), ...run(controlsA, 100, 40, 'results.json'), ...run(sweepB, 200, 84, 'manifest.json'), ...run(sweepC, 300, 84, 'manifest.json') });
    const result = prune(root);
    expect(result.kept).toBe(140);
    const files = left(root);
    expect(filesIn(files, sweepC)).toHaveLength(85);
    expect(filesIn(files, controlsA)).toHaveLength(41);
    expect(filesIn(files, sweepB)).toEqual(['manifest.json', ...Array.from({ length: 16 }, (_, i) => `${69 + i}.png`)].map((f) => `${sweepB}/${f}`).sort());
    expect(existsSync(join(root, sweepA))).toBe(false);
  });

  it('leaves the gallery and what the tools fetch alone', () => {
    const root = artifacts({ 'gallery/shots/first.png': 0, 'gallery/index.html': 0, 'models/polyfork/skin.png': 0, 'osm-raw/tile.png': 0, ...run('updates/latest', 10, 101) });
    prune(root);
    const files = left(root);
    expect(files).toEqual(expect.arrayContaining(['gallery/shots/first.png', 'gallery/index.html', 'models/polyfork/skin.png', 'osm-raw/tile.png']));
    expect(filesIn(files, 'updates/latest')).toHaveLength(100);
  });

  it('deletes only images, and takes away only the folders it emptied', () => {
    const fresh = `visual/${sweepFolder(new Date(2026, 11, 3, 9, 0, 0))}`;
    const root = artifacts({
      'lab/notes/a.png': 0,
      'lab/notes/try.ts': 0,
      'lab/gone/deeper/b.png': 0,
      'visual/before-fix/c.png': 0,
      'visual/before-fix/what.txt': 0,
      'visual/d.png': 0,
      ...run('updates/latest', 10, 100),
    });
    // Made a moment ago by another session's sweep, which has not written to it yet.
    mkdirSync(join(root, fresh), { recursive: true });
    mkdirSync(join(root, 'lab/empty'), { recursive: true });
    prune(root);
    const files = left(root);
    expect(files).toEqual(expect.arrayContaining(['lab/notes/try.ts', 'visual/before-fix/what.txt', `${fresh}/`, 'lab/empty/', 'visual/']));
    expect(files.filter((f) => /^(lab|visual)\/.*\.png$/.test(f))).toEqual([]);
    expect(existsSync(join(root, 'lab/gone'))).toBe(false);
  });

  it('follows no link out of the folder', () => {
    const outside = artifacts(run('elsewhere', 0, 5));
    const root = artifacts(run('updates/latest', 10, 100));
    const folder = join(outside, 'elsewhere');
    const linkedImage = join(root, 'updates/linked.png');
    // An ordinary Windows account can make directory junctions even when
    // Windows disallows file symlinks. Still exercise both a tree escape and
    // a real symbolic link whose name matches the image filter on that host.
    symlinkSync(folder, join(root, 'lab-link'), process.platform === 'win32' ? 'junction' : 'dir');
    try {
      symlinkSync(join(folder, '01.png'), linkedImage);
    } catch (e) {
      if (process.platform !== 'win32' || (e as NodeJS.ErrnoException).code !== 'EPERM') throw e;
      symlinkSync(folder, linkedImage, 'junction');
    }
    expect(lstatSync(linkedImage).isSymbolicLink()).toBe(true);
    const result = prune(root);
    expect(result.deleted).toEqual([]);
    expect(left(outside).filter((f) => f.endsWith('.png'))).toHaveLength(5);
    expect(lstatSync(linkedImage).isSymbolicLink()).toBe(true);
  });

  it('says in a dry run what it would delete and deletes nothing', () => {
    const root = artifacts(run('lab/shots', 0, 103));
    const before = left(root);
    const result = prune(root, { dryRun: true });
    expect(result.deleted.map((f) => nameIn(root, f))).toEqual(['lab/shots/03.png', 'lab/shots/02.png', 'lab/shots/01.png']);
    expect(left(root)).toEqual(before);
    expect(report(result, true)).toBe('prune: 100 images kept under artifacts/, 3 older would be deleted (0 MB)');
  });

  it('has nothing more to do the second time, and nothing at all without an artifacts folder', () => {
    const root = artifacts({ ...run(sweepA, 0, 84, 'manifest.json'), ...run(controlsA, 100, 40, 'results.json'), ...run(sweepB, 200, 84, 'manifest.json') });
    prune(root);
    const after = left(root);
    expect(prune(root).deleted).toEqual([]);
    expect(left(root)).toEqual(after);
    expect(prune(join(root, 'not-there'))).toEqual({ kept: 0, deleted: [], bytes: 0 });
  });

  it('keeps as many as it is told to, and refuses a count that is not one', () => {
    const root = artifacts(run('lab/shots', 0, 12));
    expect(prune(root, { keep: 5 }).kept).toBe(5);
    expect(() => prune(root, { keep: -1 })).toThrow(/whole number/);
    expect(() => prune(root, { keep: Number.NaN })).toThrow(/whole number/);
  });
});
