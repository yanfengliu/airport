// The layout everything is built on, from the sections under public/data/.
//
// The sections are the map's, and every road in them is the line the map draws it as. What is
// driven on and drawn has the airside roads on the apron they are painted on (apron-roads.ts) and
// the lanes of the one-way roads put where they lie (road-fit.ts), and each road that is a
// terminal's curb marked with the floor it serves (curbs.ts). So every reader of the layout makes
// it here, not out of the sections for itself: the app, the tests and the studies then all see
// the same roads.

import { onTheApron } from './apron-roads.ts';
import { withCurbs } from './curbs.ts';
import { LAYOUT_FILES, type Layout, type LayoutSection } from './layout.ts';
import { fitRoads } from './road-fit.ts';

/** The layout exactly as generated from the map, for what is about the map itself. */
export function mappedLayout(section: (name: LayoutSection) => unknown): Layout {
  return Object.fromEntries(LAYOUT_FILES.map((name) => [name, section(name)])) as unknown as Layout;
}

/** The layout to run and to draw, given each of its sections as generated. */
export function layoutFrom(section: (name: LayoutSection) => unknown): Layout {
  const mapped = mappedLayout(section);
  // The curbs are told from the map's lines, so they are marked before the lanes are put where
  // they lie, and the roads are fitted last: once fitted, they are not fitted again.
  return { ...mapped, roads: fitRoads(withCurbs(onTheApron(mapped.roads), mapped.terminals.buildings)) };
}
