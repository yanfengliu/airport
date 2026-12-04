// Which roads are the terminals' curbs, and for which floor: worked out once, as the layout is
// made (layout-from.ts), so that the passengers' ways in and out (the plan's curb and pick-up
// places) and the road traffic's stops (roads/airport.ts) are at the same curbs.
//
// The map names most curb roads: 'Departures' where people are set down for check-in, 'Arrivals'
// where they are picked up. Such a road is the curb of the floor it is named for in the terminal
// nearest it, where it runs at that floor's kerb height: the map gives the same names to the ramps
// that climb to a departures road, and to the roads that pass under the International Terminal's
// hall and beside it a storey below its floors, and those are no terminal's curb. The hall's own
// curb roads along its west front have no name in the map. So a terminal with no named curb for a
// floor has the public roads that run beside it at that floor's kerb height instead, along the
// stretch that does.

import { flatRingDistance, pointInFlatRing } from './geo.ts';
import type { Curb, IndoorFloor, RoadEdge, Roads, TerminalBuilding } from './layout.ts';
import { ARRIVALS_LEVEL, KERB_STEP, buildingStoreys } from './storeys.ts';

/** How far from its floor's kerb height a road named for a curb may be, metres: one that ramps down a little is still the curb; one a storey away is not. */
const NAMED_SLACK = 3;
/** How near its floor's kerb height an unnamed road runs where it is the curb, metres. */
const LEVEL = 0.8;
/** How far from a building's outline a road runs and is still beside it, metres. */
const BESIDE = 45;
/** The shortest stretch of road that is a curb, metres. */
const LENGTH = 45;
/** How finely a road is followed along, metres. */
const STEP = 2;

const FLOORS: readonly IndoorFloor[] = ['departures', 'arrivals'];

/** Each road's curb, by its place in the list of roads: undefined for a road that is none. */
export function curbsOf(edges: readonly RoadEdge[], buildings: readonly TerminalBuilding[]): (Curb | undefined)[] {
  const storeys = buildingStoreys(buildings);
  const terminals = buildings.flatMap((b, i) => (ARRIVALS_LEVEL.has(b.name) ? [i] : []));
  const kerb = (building: number, floor: IndoorFloor): number => storeys[building][floor === 'departures' ? 1 : 0] - KERB_STEP;
  const inside = (i: number, x: number, y: number): boolean => {
    const p = buildings[i].poly;
    return pointInFlatRing(x, y, p.outer) && !(p.holes ?? []).some((h) => pointInFlatRing(x, y, h));
  };
  const nearest = (x: number, y: number): number => {
    let best = -1;
    let least = Infinity;
    for (const i of terminals) {
      const d = inside(i, x, y) ? 0 : flatRingDistance(x, y, buildings[i].poly.outer);
      if (d < least) [best, least] = [i, d];
    }
    return best;
  };
  const curbs: (Curb | undefined)[] = edges.map(() => undefined);
  const named = new Set<string>();
  edges.forEach((e, k) => {
    const floor: IndoorFloor | null = e.name === 'Departures' ? 'departures' : e.name === 'Arrivals' ? 'arrivals' : null;
    if (!floor) return;
    const { pts, len } = e.mapped ?? e;
    const mid = Math.floor(pts.length / 6) * 3;
    const [x, y, z] = [pts[mid], pts[mid + 1], pts[mid + 2]];
    const building = nearest(x, y);
    if (building < 0 || Math.abs(z - kerb(building, floor)) > NAMED_SLACK) return;
    curbs[k] = { floor, building, from: 0, to: len, at: [x, y] };
    named.add(`${building} ${floor}`);
  });
  // A terminal's floor with no named curb: the public roads beside it at its kerb height, each the
  // curb of the floor it runs beside the longest. Beside a terminal is outside every one, within
  // reach of its outline and nearer it than any other: a road that runs past one terminal's
  // corner to the next is beside the next.
  const boxes = terminals.map((i) => {
    const o = buildings[i].poly.outer;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let j = 0; j < o.length; j += 2) [x0, y0, x1, y1] = [Math.min(x0, o[j]), Math.min(y0, o[j + 1]), Math.max(x1, o[j]), Math.max(y1, o[j + 1])];
    return [x0 - BESIDE, y0 - BESIDE, x1 + BESIDE, y1 + BESIDE];
  });
  const near = (box: number[], x: number, y: number): boolean => x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3];
  edges.forEach((e, k) => {
    if (e.name === 'Departures' || e.name === 'Arrivals' || e.cls === 'service' || e.cls === 'airside' || Math.max(e.lanes, e.back) < 2) return;
    const { pts } = e.mapped ?? e;
    const reached = terminals.flatMap((_, t) => {
      for (let i = 0; i < pts.length; i += 3) if (near(boxes[t], pts[i], pts[i + 1])) return [t];
      return [];
    });
    if (!reached.length) return;
    // The middle of each short piece of the road, how far along it is, how high, and the terminal
    // it is beside, if any.
    const pieces: { s: number; x: number; y: number; z: number; long: number; by: number }[] = [];
    let along = 0;
    for (let i = 3; i < pts.length; i += 3) {
      const length = Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]);
      const n = Math.max(1, Math.ceil(length / STEP));
      for (let j = 0; j < n; j += 1) {
        const t = (j + 0.5) / n;
        const [x, y] = [pts[i - 3] + (pts[i] - pts[i - 3]) * t, pts[i - 2] + (pts[i + 1] - pts[i - 2]) * t];
        let by = -1;
        let least = BESIDE;
        for (const r of reached) {
          if (!near(boxes[r], x, y)) continue;
          const building = terminals[r];
          if (inside(building, x, y)) {
            by = -1;
            break;
          }
          const d = flatRingDistance(x, y, buildings[building].poly.outer);
          if (d <= least) [by, least] = [building, d];
        }
        pieces.push({ s: along + (length * j) / n, x, y, z: pts[i - 1] + (pts[i + 2] - pts[i - 1]) * t, long: length / n, by });
      }
      along += length;
    }
    let best: Curb | undefined;
    for (const building of reached.map((r) => terminals[r])) {
      for (const floor of FLOORS) {
        if (named.has(`${building} ${floor}`)) continue;
        const level = kerb(building, floor);
        let start = -1;
        for (let j = 0; j <= pieces.length; j += 1) {
          const p = pieces[j];
          const by = p !== undefined && p.by === building && Math.abs(p.z - level) <= LEVEL;
          if (by && start < 0) start = j;
          if (by || start < 0) continue;
          const from = pieces[start].s;
          const to = pieces[j - 1].s + pieces[j - 1].long;
          start = -1;
          if (to - from < LENGTH || (best && to - from <= best.to - best.from)) continue;
          best = { floor, building, from, to, at: pointAlong(pts, (from + to) / 2) };
        }
      }
    }
    curbs[k] = best;
  });
  return curbs;
}

/** How far along a line of x, y, z triples the point of it nearest a place is, metres: the first such, where two are as near. */
export function alongLine(pts: readonly number[], x: number, y: number): number {
  let along = 0;
  let best = 0;
  let least = Infinity;
  for (let i = 3; i < pts.length; i += 3) {
    const [ax, ay, dx, dy] = [pts[i - 3], pts[i - 2], pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]];
    const length = Math.hypot(dx, dy);
    const t = length > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (length * length))) : 0;
    const d = Math.hypot(x - ax - dx * t, y - ay - dy * t);
    if (d < least) [least, best] = [d, along + length * t];
    along += length;
  }
  return best;
}

/** The point `s` metres along a line of x, y, z triples. */
export function pointAlong(pts: readonly number[], s: number): [number, number] {
  let along = 0;
  for (let i = 3; i < pts.length; i += 3) {
    const length = Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]);
    if (along + length >= s && length > 0) {
      const t = (s - along) / length;
      return [pts[i - 3] + (pts[i] - pts[i - 3]) * t, pts[i - 2] + (pts[i + 1] - pts[i - 2]) * t];
    }
    along += length;
  }
  return [pts[pts.length - 3], pts[pts.length - 2]];
}

/** The roads with each curb marked on its road. */
export function withCurbs(roads: Roads, buildings: readonly TerminalBuilding[]): Roads {
  const curbs = curbsOf(roads.edges, buildings);
  return { ...roads, edges: roads.edges.map((e, k) => (curbs[k] ? { ...e, curb: curbs[k] } : e)) };
}
