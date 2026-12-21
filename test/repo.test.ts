// Repository rules that a script can hold: file size limits on what is tracked, and the boundary
// that keeps the simulation runnable without a browser. Bound: reads the tracked file list and
// import statements; it does not follow dynamic imports.

import { execFileSync } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { join, posix } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SIMU_REVISION, SIMU_RULES, simuFingerprint } from '../tools/simu.ts';
import { Facility, NavGrid, ServiceLine, profileAt } from '../../Simu/src/index.ts';
import { Facility as TerminalFacility } from '../src/sim/behaviour/lines/facility.ts';
import { ServiceLine as TerminalLine } from '../src/sim/behaviour/lines/line.ts';
import { profileAt as trafficAt } from '../src/sim/behaviour/time/day.ts';
import { NavGrid as WalkingGrid } from '../src/sim/behaviour/walking/grid.ts';
import { repoRoot } from './helpers/layout.ts';

// Tracked files, and new ones not ignored that are about to be: both would reach the repository.
const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: repoRoot, encoding: 'utf8' })
  .split('\0')
  .filter(Boolean)
  // A nested repository (a worktree an agent left inside the checkout) is listed as a directory: it is not this repository's file.
  .filter((file) => existsSync(join(repoRoot, file)) && !statSync(join(repoRoot, file)).isDirectory());
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|pdf|zip|gz|woff2?|ttf|otf|mp4|webm|wasm|glb|bin|ktx2|hdr|exr|mp3|wav|ogg)$/i;

/** A binary by its name or, whatever its name, by a NUL byte in its first 8 KiB, as git judges. */
function isBinary(file: string): boolean {
  if (BINARY.test(file)) return true;
  const fd = openSync(join(repoRoot, file), 'r');
  try {
    const head = Buffer.alloc(8192);
    const read = readSync(fd, head, 0, head.length, 0);
    return head.subarray(0, read).includes(0);
  } finally {
    closeSync(fd);
  }
}

describe('tracked files', () => {
  it('stay under 1 MiB, and binaries under 512 KiB', () => {
    const over: string[] = [];
    for (const file of tracked) {
      const size = statSync(join(repoRoot, file)).size;
      const limit = isBinary(file) ? 512 * 1024 : 1024 * 1024;
      if (size > limit) over.push(`${file}: ${(size / 1024).toFixed(0)} KiB`);
    }
    expect(over).toEqual([]);
  });

  it('do not include task output', () => {
    expect(tracked.filter((f) => f.startsWith('artifacts/') || f.startsWith('dist/') || f.startsWith('node_modules/'))).toEqual([]);
  });

  it('do not include committed Polyfork .mjs source modules', () => {
    const modelMjs = tracked.filter((f) => /^(public|src\/render)\/models\/.*\.mjs$/i.test(f));
    const polyforkMjsRefs = tracked.filter(
      (f) => /^(src|tools|public)\//.test(f) && /\.mjs$/i.test(f) && /polyfork\.dev/i.test(readFileSync(join(repoRoot, f), 'utf8')),
    );
    const polyforkMjsImports = tracked.filter(
      (f) => /^(src|tools)\/.*\.(ts|mjs)$/.test(f) && /(?:from\s+|import\s*\(\s*|import\s+)['"][^'"]*polyfork[^'"]*\.mjs['"]/i.test(code(f)),
    );
    expect({ modelMjs, polyforkMjsRefs, polyforkMjsImports }).toEqual({
      modelMjs: [],
      polyforkMjsRefs: [],
      polyforkMjsImports: [],
    });
  });
});

/** A file's code without its comments. */
const code = (file: string): string =>
  readFileSync(join(repoRoot, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\/\/.*$/gm, '');

describe('the layout', () => {
  // Every road in the generated sections is the line the map draws it as; what is driven on and drawn has the
  // lanes put where they lie. A reader that makes the layout out of the sections for itself sees other roads.
  const readers = tracked.filter((f) => /^(src|tools|test)\/.*\.ts$/.test(f) && !f.startsWith('tools/osm/'));

  it('is made from its sections in one place, by every tool and test that reads them', () => {
    const fromDisk = readers.filter((f) => /public\W{1,8}data\b/.test(code(f)));
    // The eight studies under tools/sim and the tests' own loader.
    expect(fromDisk.length).toBeGreaterThanOrEqual(9);
    expect(fromDisk.filter((f) => !/\b(layoutFrom|mappedLayout)\(/.test(code(f)))).toEqual([]);
    expect(readers.filter((f) => /Object\.fromEntries\(\s*LAYOUT_FILES/.test(code(f)))).toEqual(['src/shared/layout-from.ts']);
    // A made-up layout in a test is cast to one; nothing else is.
    expect(readers.filter((f) => !f.startsWith('test/') && /\bas\s+(unknown\s+as\s+)?Layout\b/.test(code(f)))).toEqual(['src/shared/layout-from.ts']);
  });
});

describe('floor heights', () => {
  // Each terminal building's floors stand as high as that building has them: the International
  // Terminal's a storey higher than the domestic terminals'. So the plan alone turns a floor into a
  // height (its `storeys`, `heights` and `heightAt`), and whatever stands on a floor asks it where.
  // This holds only that nothing else reads the table of a floor's one height: a height written
  // out would pass it. What holds the drawing to the heights the floors are walked at, where the
  // buildings' storeys differ, is test/split-floor.test.ts.
  it('come from the plan alone: nothing in the app or its tools but the plan reads the table of floor heights', () => {
    const readers = tracked.filter((f) => /^(src|tools)\/.*\.(ts|mjs)$/.test(f) && f !== 'src/sim/terminal/plan.ts');
    expect(readers.length).toBeGreaterThan(100);
    expect(readers.filter((f) => /\bFLOOR_HEIGHT\b/.test(code(f)))).toEqual([]);
  });
});

describe('simulation boundary', () => {
  const sharedRules = SIMU_RULES.map(rule => '../Simu/src/' + rule);
  const sources = [...tracked.filter((f) => /^src\/(sim|shared)\/.*\.ts$/.test(f)), ...sharedRules];

  it('runs the pinned Simu rules directly, including the grid used by the prepared morning', () => {
    expect(simuFingerprint(repoRoot), 'Simu ' + SIMU_REVISION).toBe('a254bc13aa55d2b1156842a3ed2d337a60456169f1252db4ced048a343927563');
    expect(TerminalFacility).toBe(Facility);
    expect(TerminalLine).toBe(ServiceLine);
    expect(trafficAt).toBe(profileAt);
    expect(WalkingGrid).toBe(NavGrid);
  });

  it('has sources to check', () => {
    expect(sources.length).toBeGreaterThan(0);
  });

  it('imports neither three.js nor the renderer, and touches no browser globals', () => {
    const offenders: string[] = [];
    for (const file of sources) {
      const text = readFileSync(join(repoRoot, file), 'utf8');
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      // Any way of loading a module: `from '…'`, a bare `import '…'`, `import('…')` or `require('…')`.
      const loads = (pattern: string): RegExp => new RegExp(`(?:from\\s+|import\\s*\\(\\s*|import\\s+|require\\s*\\(\\s*)['"]${pattern}`);
      if (loads('three').test(code)) offenders.push(`${file}: imports three`);
      if (loads(`[^'"]*\\/(render|ui|app)\\/`).test(code)) offenders.push(`${file}: imports from render, ui or app`);
      if (/\b(document|window|navigator|requestAnimationFrame|performance)\s*[.(]/.test(code)) offenders.push(`${file}: uses a browser global`);
      if (/\bMath\.random\s*\(/.test(code) || /\bcrypto\s*\./.test(code)) offenders.push(`${file}: uses a random number not from the simulation's source`);
      if (/\bDate\.now\s*\(|\bnew Date\s*\(|\bDate\s*\(/.test(code)) offenders.push(`${file}: reads the wall clock`);
      if (/\b(setTimeout|setInterval|setImmediate|queueMicrotask)\s*\(/.test(code)) offenders.push(`${file}: uses a timer`);
    }
    expect(offenders).toEqual([]);
  });

  it('keeps behaviour and its shared Simu rules free of airport dependencies', () => {
    // A rule here is for any simulation (docs/design/behaviour.md): the airport's numbers, and its
    // random source, come in as parameters, so the folder can be lifted out whole.
    const library = [...tracked.filter((f) => f.startsWith('src/sim/behaviour/')), ...sharedRules];
    const offenders: string[] = [];
    expect(library.length).toBeGreaterThan(0);
    for (const file of library) {
      // Only TypeScript, which the lines below read: a script or data file here would go unread.
      if (!file.endsWith('.ts')) offenders.push(`${file}: is not TypeScript`);
      const text = readFileSync(join(repoRoot, file), 'utf8');
      if (/^\s*\/\/\/\s*<reference\b/m.test(text)) offenders.push(`${file}: has a reference directive`);
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      // A load at run time can name anything, so there is none, in whatever form it is written.
      if (/\bimport\s*\(|\brequire\s*\(/.test(code)) offenders.push(`${file}: loads at run time`);
      for (const match of code.matchAll(/\b(?:from|import)\s*['"`]([^'"`]+)['"`]/g)) {
        const target = match[1].startsWith('.') ? posix.normalize(posix.join(posix.dirname(file), match[1])) : match[1];
        if (!library.includes(target)) offenders.push(`${file}: loads ${target}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('uses only erasable TypeScript with explicit .ts imports', () => {
    const offenders: string[] = [];
    for (const file of tracked.filter((f) => /^(src|tools|test)\/.*\.ts$/.test(f))) {
      const text = readFileSync(join(repoRoot, file), 'utf8');
      for (const match of text.matchAll(/from\s+['"](\.{1,2}\/[^'"]+)['"]/g)) {
        if (!/\.(ts|mjs|json|css)$/.test(match[1])) offenders.push(`${file}: import of ${match[1]} has no extension`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
