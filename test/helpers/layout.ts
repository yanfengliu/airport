// Read the committed layout from disk, for tests and headless runs.

import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Layout, LayoutSection, Provenance } from '../../src/shared/layout.ts';
import { layoutFrom, mappedLayout } from '../../src/shared/layout-from.ts';

export const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const dataDir = join(repoRoot, 'public', 'data');
const section = (name: LayoutSection): unknown => JSON.parse(readFileSync(join(dataDir, `${name}.json`), 'utf8'));

let cached: Layout | null = null;
let mapped: Layout | null = null;

/** The layout the app runs on. */
export function loadLayoutFromDisk(): Layout {
  cached ??= layoutFrom(section);
  return cached;
}

/** The layout as generated from the map, its roads the lines the map draws: for tests of the data itself and of what is made of it. */
export function loadMappedLayoutFromDisk(): Layout {
  mapped ??= mappedLayout(section);
  return mapped;
}

export function loadProvenanceFromDisk(): Provenance {
  return JSON.parse(readFileSync(join(dataDir, 'provenance.json'), 'utf8')) as Provenance;
}
