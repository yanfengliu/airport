import type { BridgeLine } from './jet-bridge.ts';
import type { IndoorWall } from './layout.ts';

type Wall = [number, number, number, number];

/** The clear doorway inside the 2.6 m wide fixed link. */
export const GATE_DOOR_HALF = 1.15;
export const GATE_DOOR_HEIGHT = 2.35;

export type GateDoor = Pick<BridgeLine['threshold'], 'x' | 'y'>;
type Interval = [number, number];

/** Fractions of this wall inside an open doorway. Allow survey rounding and
 * both faces when the threshold sits on a vertex. At F22 the opening ends
 * at a corner. Extending it round the return wall left a 51 cm gap over the
 * apron. Only the indoor lining can be set well back from the threshold. */
export function gateOpenings([ax, ay, bx, by]: Wall, doors: readonly GateDoor[], lining = false): Interval[] {
  const dx = bx - ax, dy = by - ay;
  const length = Math.hypot(dx, dy);
  if (length < 0.01) return [];
  const ux = dx / length, uy = dy / length;
  const intervals: Interval[] = [];
  for (const door of doors) {
    const x = door.x - ax, y = door.y - ay;
    const across = Math.abs(x * uy - y * ux);
    if (across >= GATE_DOOR_HALF || (!lining && across > 0.12)) continue;
    const along = x * ux + y * uy;
    const reach = Math.sqrt(GATE_DOOR_HALF ** 2 - across ** 2);
    const from = Math.max(0, (along - reach) / length), to = Math.min(1, (along + reach) / length);
    if (from < to) intervals.push([from, to]);
  }
  intervals.sort((a, b) => a[0] - b[0]);
  const merged: Interval[] = [];
  for (const interval of intervals) {
    const previous = merged.at(-1);
    if (previous && previous[1] >= interval[0]) previous[1] = Math.max(previous[1], interval[1]);
    else merged.push(interval);
  }
  return merged;
}

/** Full-height neighbouring panels and the narrower run of glazing above each doorway. */
export function splitGateWalls(walls: readonly Wall[], doors: readonly GateDoor[], lining = false): { panels: Wall[]; headers: Wall[] } {
  const panels: Wall[] = [], headers: Wall[] = [];
  for (const wall of walls) {
    const [ax, ay, bx, by] = wall;
    const segment = (from: number, to: number): Wall =>
      [ax + (bx - ax) * from, ay + (by - ay) * from, ax + (bx - ax) * to, ay + (by - ay) * to];
    let at = 0;
    for (const [from, to] of gateOpenings(wall, doors, lining)) {
      if (from > at) panels.push(segment(at, from));
      headers.push(segment(from, to));
      at = to;
    }
    if (at < 1) panels.push(segment(at, 1));
  }
  return { panels, headers };
}

/** The indoor map sometimes traces a second wall along the curtain wall. Leave the same doorway in both. */
export function indoorGateWalls(walls: readonly IndoorWall[], doors: readonly GateDoor[]): IndoorWall[] {
  const result: IndoorWall[] = [];
  for (const wall of walls) {
    if (wall.floor === 'arrivals') { result.push(wall); continue; }
    const points = wall.pts;
    for (let i = 2; i < points.length; i += 2) {
      const edge: Wall = [points[i - 2], points[i - 1], points[i], points[i + 1]];
      const { panels } = splitGateWalls([edge], doors, true);
      for (const pts of panels) result.push({ floor: wall.floor, pts });
    }
  }
  return result;
}
