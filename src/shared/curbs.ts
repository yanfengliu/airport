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
// floor has the unnamed public roads that run beside it at that floor's kerb height instead.
// Either way a road is followed a couple of metres at a time, judged where it runs and not at one
// point of it, and its curb is its longest stretch beside one terminal at the kerb, if that is
// long enough to pull up along; and a curb is a public road with two lanes or more one way, one
// to pull up in and one to drive on in, so that vehicles stop wherever passengers come and go.

import { flatRingDistance, pointInFlatRing } from './geo.ts';
import type { Curb, IndoorFloor, RoadEdge, Roads, TerminalBuilding } from './layout.ts';
import { ARRIVALS_LEVEL, KERB_STEP, buildingStoreys } from './storeys.ts';

/** How far from its floor's kerb height a road named for a curb may be, metres: one that ramps down a little is still the curb; one a storey away is not. */
const NAMED_SLACK = 3;
/** How near its floor's kerb height an unnamed road runs where it is the curb, metres. */
const LEVEL = 0.8;
/** How far from a building's outline an unnamed road runs and is still beside it, metres. */
const BESIDE = 45;
/** The shortest stretch of road that is a curb, metres. */
const LENGTH = 45;
/** How finely a road is followed along, metres. */
const STEP = 2;

const FLOORS: readonly IndoorFloor[] = ['departures', 'arrivals'];

/** A short piece of a road: how far along the road it starts and how long it is, its middle and how high that is, and the terminal it is beside, or -1. */
interface Piece {
  s: number;
  long: number;
  x: number;
  y: number;
  z: number;
  by: number;
}

/** Each road's curb, by its place in the list of roads: undefined for a road that is none. */
export function curbsOf(edges: readonly RoadEdge[], buildings: readonly TerminalBuilding[]): (Curb | undefined)[] {
  const storeys = buildingStoreys(buildings);
  const terminals = buildings.flatMap((b, i) => (ARRIVALS_LEVEL.has(b.name) ? [i] : []));
  const kerb = (building: number, floor: IndoorFloor): number => storeys[building][floor === 'departures' ? 1 : 0] - KERB_STEP;
  const inside = (i: number, x: number, y: number): boolean => {
    const p = buildings[i].poly;
    return pointInFlatRing(x, y, p.outer) && !(p.holes ?? []).some((h) => pointInFlatRing(x, y, h));
  };
  // Each terminal's outline's box, grown by BESIDE: no road outside it runs beside the terminal.
  const boxes = terminals.map((i) => {
    const o = buildings[i].poly.outer;
    let [x0, y0, x1, y1] = [Infinity, Infinity, -Infinity, -Infinity];
    for (let j = 0; j < o.length; j += 2) [x0, y0, x1, y1] = [Math.min(x0, o[j]), Math.min(y0, o[j + 1]), Math.max(x1, o[j]), Math.max(y1, o[j + 1])];
    return [x0 - BESIDE, y0 - BESIDE, x1 + BESIDE, y1 + BESIDE];
  });
  /**
   * The terminal a point of a road is beside: outside every one, and nearer this one's outline
   * than any other's, within `reach` of it; -1 for none. A road that runs past one terminal's
   * corner to the next is beside the next.
   */
  const besideOf = (x: number, y: number, reach: number): number => {
    let by = -1;
    let least = reach;
    for (let t = 0; t < terminals.length; t += 1) {
      const [x0, y0, x1, y1] = boxes[t];
      if (reach <= BESIDE && (x < x0 || x > x1 || y < y0 || y > y1)) continue;
      const building = terminals[t];
      if (inside(building, x, y)) return -1;
      const d = flatRingDistance(x, y, buildings[building].poly.outer);
      if (d <= least) [by, least] = [building, d];
    }
    return by;
  };
  /** A road's line followed along in pieces of about STEP metres, each with the terminal it is beside within `reach`. */
  const piecesOf = (pts: readonly number[], reach: number): Piece[] => {
    const pieces: Piece[] = [];
    let along = 0;
    for (let i = 3; i < pts.length; i += 3) {
      const length = Math.hypot(pts[i] - pts[i - 3], pts[i + 1] - pts[i - 2]);
      const n = Math.max(1, Math.ceil(length / STEP));
      for (let j = 0; j < n; j += 1) {
        const t = (j + 0.5) / n;
        const [x, y] = [pts[i - 3] + (pts[i] - pts[i - 3]) * t, pts[i - 2] + (pts[i + 1] - pts[i - 2]) * t];
        pieces.push({ s: along + (length * j) / n, long: length / n, x, y, z: pts[i - 1] + (pts[i + 2] - pts[i - 1]) * t, by: besideOf(x, y, reach) });
      }
      along += length;
    }
    return pieces;
  };
  /**
   * The longest stretch of a road whose pieces are beside one terminal and `fit` that terminal's
   * curb of `floor`, as that curb, if it is at least LENGTH long and longer than `best`; else `best`.
   */
  const longest = (pts: readonly number[], pieces: readonly Piece[], floor: IndoorFloor, fits: (p: Piece) => boolean, best: Curb | undefined): Curb | undefined => {
    const keys = pieces.map((p) => (p.by >= 0 && fits(p) ? p.by : -1));
    for (let start = 0, j = 1; j <= pieces.length; j += 1) {
      if (j < pieces.length && keys[j] === keys[start]) continue;
      const from = pieces[start].s;
      const to = pieces[j - 1].s + pieces[j - 1].long;
      if (keys[start] >= 0 && to - from >= LENGTH && !(best && to - from <= best.to - best.from)) best = { floor, building: keys[start], from, to, at: pointAlong(pts, (from + to) / 2) };
      start = j;
    }
    return best;
  };
  /** A public road with a lane to pull up in and another to drive on in, one way at least. */
  const public2 = (e: RoadEdge): boolean => e.cls !== 'service' && e.cls !== 'airside' && Math.max(e.lanes, e.back) >= 2;

  const curbs: (Curb | undefined)[] = edges.map(() => undefined);
  // The roads named for a curb, each the curb of the floor it is named for in the terminal nearest
  // it, along its longest stretch at that floor's kerb.
  const named = new Set<string>();
  edges.forEach((e, k) => {
    const floor: IndoorFloor | null = e.name === 'Departures' ? 'departures' : e.name === 'Arrivals' ? 'arrivals' : null;
    if (!floor || !public2(e)) return;
    const { pts } = e.mapped ?? e;
    const curb = longest(pts, piecesOf(pts, Infinity), floor, (p) => Math.abs(p.z - kerb(p.by, floor)) <= NAMED_SLACK, undefined);
    if (!curb) return;
    curbs[k] = curb;
    named.add(`${curb.building} ${floor}`);
  });
  // A terminal's floor with no named curb: the unnamed public roads beside it at its kerb height,
  // within BESIDE of its outline, each the curb of the floor it runs beside the longest. A road is
  // looked at where any piece of it comes within the box of a terminal's outline grown by BESIDE,
  // not only where one of its points does.
  const reaches = (pts: readonly number[]): boolean => {
    for (let i = 3; i < pts.length; i += 3) {
      const [x0, x1] = [Math.min(pts[i - 3], pts[i]), Math.max(pts[i - 3], pts[i])];
      const [y0, y1] = [Math.min(pts[i - 2], pts[i + 1]), Math.max(pts[i - 2], pts[i + 1])];
      if (boxes.some((b) => x0 <= b[2] && x1 >= b[0] && y0 <= b[3] && y1 >= b[1])) return true;
    }
    return false;
  };
  edges.forEach((e, k) => {
    if (e.name || !public2(e)) return;
    const { pts } = e.mapped ?? e;
    if (!reaches(pts)) return;
    const pieces = piecesOf(pts, BESIDE);
    let best: Curb | undefined;
    for (const floor of FLOORS) best = longest(pts, pieces, floor, (p) => !named.has(`${p.by} ${floor}`) && Math.abs(p.z - kerb(p.by, floor)) <= LEVEL, best);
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
