// The roofs of the multi-storey car parks as car parks (src/shared/parking.ts lays out the ones on
// the ground). A car park drawn with the kit's model has that model's own top deck: a row of stalls
// painted along its front and its back, an aisle round the ramp between them, a stair core at one
// end of the front row. The stalls here are those, module by module, so cars stand between the
// lines the model paints (test/garage-decks.test.ts reads the model to hold the two together). Any
// other car park is its mapped outline with a flat roof, laid out by the same rule as a lot on the
// ground.

import type { Building, Layout } from '../../shared/layout.ts';
import { LINE_WIDTH, OUT_MOST, STALL, doorFinder, layOutStalls, type ParkingLot, type Stall } from '../../shared/parking.ts';
import { KIT_BUILDINGS, type KitPlacement } from './kit-buildings.ts';

/**
 * The kit car park's top deck in the model's own frame (x across its front, z from back to front),
 * metres: its height; where a row's stalls begin, at the aisle, and end, at the parapet; the lines
 * painted across a row, either side of the middle, which the stalls lie between; and where the
 * front row's paint ends, a step short of the wall of the stair core that takes the rest of it.
 */
export const KIT_DECK = {
  height: 16.05,
  aisle: 10.87,
  parapet: 15.7,
  lines: [2.75, 5.25, 10.75, 13.25, 18.75, 21.25],
  frontEnd: 15.7,
} as const;

/** The narrowest stall the kit's deck has as painted, metres: the end of a row cut shorter than this is no stall. */
const KIT_NARROWEST = 2.3;

/**
 * The stalls of a row of the kit's deck, the front row or the back: each one's middle and width
 * along x. A gap of two stalls' width between lines is two stalls; the front row stops at the stair
 * core, its last stall as wide as the paint leaves it.
 */
export function kitRow(front: boolean): { x: number; width: number }[] {
  const lines = [...KIT_DECK.lines.map((x) => -x).reverse(), ...KIT_DECK.lines];
  const end = front ? KIT_DECK.frontEnd : Infinity;
  const row: { x: number; width: number }[] = [];
  for (let i = 1; i < lines.length; i += 1) {
    const gap = lines[i] - lines[i - 1];
    const stalls = gap > 4 ? 2 : 1;
    for (let k = 0; k < stalls; k += 1) {
      const from = lines[i - 1] + (k * gap) / stalls;
      const to = Math.min(end, from + gap / stalls);
      if (to - from >= KIT_NARROWEST) row.push({ x: (from + to) / 2, width: to - from });
    }
  }
  return row;
}

/** A roof is the last deck of a car park to fill: between these shares of its stalls. */
export const ROOF_FULL: readonly [number, number] = [0.2, 0.7];
/**
 * The kit paints its stalls shorter than a stall is, and shorter still where the model is fitted to
 * a narrow footprint. A car stands in one as in a stall of the usual depth, its end out past the
 * paint by the difference, up to this many metres: beyond that only shorter cars take the stall.
 */
export const KIT_OUT_MOST = 0.8;

/**
 * The roof of every multi-storey car park as a lot: for one drawn with the kit's model (`placements`,
 * `replaced`), the stalls its model paints; for the rest, stalls by rule over the mapped outline.
 * A roof's number as a lot is below zero, from its building's place in the layout.
 */
export function garageRoofs(layout: Pick<Layout, 'buildings' | 'terminals'>, placements: readonly KitPlacement[], replaced: ReadonlySet<Building>): ParkingLot[] {
  const doors = doorFinder(layout);
  const rows = [
    { front: 1, stalls: kitRow(true) },
    { front: -1, stalls: kitRow(false) },
  ];
  const lots: ParkingLot[] = [];
  layout.buildings.buildings.forEach((b, index) => {
    if (b.kind !== 'garage' || (b.minHeight ?? 0) > 0) return;
    const surface = -1 - index;
    if (!replaced.has(b)) {
      const stalls = layOutStalls(b.poly);
      if (stalls.length) lots.push({ surface, name: b.name, poly: b.poly, stalls, doors: doors(stalls, b.poly), h: b.height, full: ROOF_FULL });
      return;
    }
    const stalls: Stall[] = [];
    let h = b.height;
    let out: number = OUT_MOST;
    for (const p of placements) {
      if (p.building !== b || p.id !== KIT_BUILDINGS.garage.id) continue;
      h = p.h + KIT_DECK.height * p.sy;
      out = Math.min(KIT_OUT_MOST, Math.max(OUT_MOST, STALL.depth - (KIT_DECK.parapet - KIT_DECK.aisle) * p.sz));
      // The model's +z runs along the way it faces, its +x to the left of that.
      const [fx, fy] = [Math.cos(p.facing), Math.sin(p.facing)];
      const z = ((KIT_DECK.aisle + KIT_DECK.parapet) / 2) * p.sz;
      const depth = (KIT_DECK.parapet - KIT_DECK.aisle) * p.sz;
      for (const row of rows) {
        for (const stall of row.stalls) {
          const x = stall.x * p.sx;
          // The model's paint is as wide as a line is and scales with the model, so what is clear
          // between its lines is given as a stall's width between lines of the usual width.
          const width = (stall.width - LINE_WIDTH) * p.sx + LINE_WIDTH;
          stalls.push({ x: p.x - fy * x + fx * z * row.front, y: p.y + fx * x + fy * z * row.front, heading: p.facing + (row.front === 1 ? 0 : Math.PI), width, depth });
        }
      }
    }
    if (stalls.length) lots.push({ surface, name: b.name, poly: b.poly, stalls, doors: doors(stalls, b.poly), h, full: ROOF_FULL, painted: true, out });
  });
  return lots;
}
