// Fetch the layout sections the app is built from.

import { LAYOUT_FILES, type Layout, type Provenance } from '../shared/layout.ts';
import { layoutFrom } from '../shared/layout-from.ts';

export interface LoadedLayout {
  layout: Layout;
  provenance: Provenance;
}

async function section<T>(name: string): Promise<T> {
  const response = await fetch(`${import.meta.env.BASE_URL}data/${name}.json`);
  if (!response.ok) throw new Error(`Could not load ${name}.json (${response.status})`);
  return response.json();
}

export function loadProvenance(): Promise<Provenance> {
  return section('provenance');
}

export async function loadLayout(onProgress: (done: number, total: number) => void): Promise<LoadedLayout> {
  const total = LAYOUT_FILES.length + 1;
  let done = 0;
  const get = async <T,>(name: string): Promise<T> => {
    const data = await section<T>(name);
    done += 1;
    onProgress(done, total);
    return data;
  };
  const [sections, provenance] = await Promise.all([Promise.all(LAYOUT_FILES.map((name) => get<unknown>(name))), get<Provenance>('provenance')]);
  const layout = layoutFrom((name) => sections[LAYOUT_FILES.indexOf(name)]);
  return { layout, provenance };
}
