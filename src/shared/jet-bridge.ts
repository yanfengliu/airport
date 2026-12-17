// Mapped terminal thresholds, fixed bridge landings, and the moving tunnel to an aircraft's front door.
// Coordinates are metres east, north, and above the apron. Both passengers and renderer use this rig.
import { airframe, modelFit, OWN_MODEL, type AirframeType } from './airframe.ts';
import { closestOnSegment } from './geo.ts';
import type { Layout, Stand } from './layout.ts';

export const DEPARTURES_FLOOR_HEIGHT = 7.2;
export const BRIDGE_TRAVEL_SECONDS = 40;
/** A bridge extends after on-block and reverses from its actual position at door closure.
 * This depends only on the visit clock, including the first frame after seeking. */
export function bridgeExtension(visit: { onBlockAt: number; doorsClosed: boolean; doorsClosedAt: number }, now: number): number {
  if (!Number.isFinite(visit.onBlockAt)) return 0;
  const close = visit.doorsClosed ? visit.doorsClosedAt : Infinity;
  const reached = Math.min(1, Math.max(0, (Math.min(now, close) - visit.onBlockAt) / BRIDGE_TRAVEL_SECONDS));
  return Math.max(0, reached - Math.max(0, now - close) / BRIDGE_TRAVEL_SECONDS);
}
export const BRIDGE_FLOOR = 4.1;
export const BRIDGE_ROOF = 6.9;
/**
 * Where the parts of Polyfork's jet bridge are, metres along its length (the model's x: the
 * terminal's end at -16, the cab's face at the aircraft door at +16) and up from the ground. The
 * tests hold these to the models (test/bridges.test.ts).
 */
export const JET_BRIDGE = {
  /** The fixed link, from its end at the terminal to its end inside the rotunda, and half its width. */
  link: [-16, -9.3],
  linkHalf: 1.3,
  linkFloor: 4.05,
  /** The middle of the post under the link. */
  post: -14.2,
  /** The middle of the rotunda, which the tunnel turns on, and how far it reaches round from there. */
  rotunda: -8,
  rotundaReach: 2.6,
  /** The telescoping tunnel: its back inside the rotunda, its front inside the cab's drum. */
  tunnel: [-6.62, 11.72],
  /** The middle of the cab's drum, which the cab turns on; the cab's face, which meets the door; its floor there. */
  drum: 12.8,
  door: 16,
  cabFloor: 3.2,
  /** The middle of the lift under the tunnel, and the bottom and top of its legs. */
  lift: 10.2,
  legs: [1.3, 2.28],
} as const;

/** Metres the end of a bridge pulls back from where it is mapped to, and the shortest it gets with the models (the rotunda and the cab's drum just clear). */
export const BRIDGE_RETRACT = 6;
export const BRIDGE_SHORTEST = 4.6;
/** Of its mapped length, how far a bridge's end reaches parked, with no aircraft at its stand. */
export const BRIDGE_PARKED = 0.5;

/**
 * How far along its mapped line the end of a bridge `mapped` metres long reaches when parked: half
 * of it, and at least BRIDGE_RETRACT short of where it is mapped to, but no shorter than `shortest`.
 */
export function parkedReach(mapped: number, shortest: number): number {
  return Math.min(mapped, Math.max(shortest, Math.min(mapped - BRIDGE_RETRACT, mapped * BRIDGE_PARKED)));
}
/** Metres between the rotunda and the terminal's glass. */
export const ROTUNDA_GAP = 0.3;

/** The last length of a stand's jet bridge, which reaches out to the aircraft door: drawn as it moves. */
export interface BridgeEnd {
  stand: string;
  /** Direction in which the fixed gallery enters the swivel. */
  fixedHeading?: number;
  /** Walking level of the rotunda. */
  height: number;
  /** Where it turns: the rotunda. */
  x0: number;
  y0: number;
  /** Where it ends as mapped. */
  x1: number;
  y1: number;
}

// Mapped bridge ends can be near the aircraft door. At these gates following that
// bearing back can park the cab on the aircraft, turn it through the nose, or fold the
// tunnel back onto a gallery. Degrees from the last fixed link into open apron space.
const STOW_ANGLE: Readonly<Record<string, number>> = {
  B15: -65, B23: -50, C3: 5, C4: -70, C5: -30, C7: -20, C9: 0, C10: -20, C11: -70,
  E4: -40, E5: -40, F5: 0, F10: 0, F18: -20, F20: 60,
};

/** The drum's centre when stowed. Even a short surveyed stub needs room for both joints. */
export function parkedDrum(end: BridgeEnd): { x: number; y: number; length: number } {
  const dx = end.x1 - end.x0, dy = end.y1 - end.y0;
  const angle = STOW_ANGLE[end.stand], mapped = Math.atan2(dy, dx);
  const heading = angle === undefined ? mapped : (end.fixedHeading ?? mapped) + angle * Math.PI / 180;
  const length = Math.max(BRIDGE_SHORTEST, parkedReach(Math.hypot(dx, dy), BRIDGE_SHORTEST));
  return { x: end.x0 + Math.cos(heading) * length, y: end.y0 + Math.sin(heading) * length, length };
}

/** One straight length of a mapped bridge, from its end nearer the terminal to the other. */
export interface WalkwayPoint { x: number; y: number; height: number }
export interface BridgeThreshold extends WalkwayPoint {
  /** TerminalBuilding.id and the starting coordinate index of its exterior wall segment. */
  building: string;
  edge: number;
}
export interface BridgeLine {
  stand: string;
  /** How the plan view between the source endpoints was obtained. All elevations are modelled. */
  alignment: 'mapped' | 'frontage' | 'bend' | 'inferred';
  threshold: BridgeThreshold;
  fixed: FixedLength[];
  end: Length;
  rotundaHeight: number;
}
export interface Length {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  length: number;
  heading: number;
}

/** Fixed segments have a level landing inside the rotunda at the outer end of the final link. */
export interface FixedLength extends Length { startHeight: number; endHeight: number; run: number }

function facadeThreshold(layout: Pick<Layout, 'terminals'>, x: number, y: number): BridgeThreshold | undefined {
  let best = Infinity;
  let found: BridgeThreshold | undefined;
  for (const b of layout.terminals.buildings) {
    const r = b.poly.outer;
    for (let i = 0; i < r.length; i += 2) {
      const j = (i + 2) % r.length;
      const hit = closestOnSegment([x, y], [r[i], r[i + 1]], [r[j], r[j + 1]]);
      if (hit.distance < best) {
        best = hit.distance;
        found = { x: hit.point[0], y: hit.point[1], height: DEPARTURES_FLOOR_HEIGHT, building: b.id, edge: i };
      }
    }
  }
  return found;
}

/** How near a point comes to any of some rings: 0 inside one. */
function fromRings(rings: readonly (readonly number[])[], x: number, y: number): number {
  let least = Infinity;
  for (const ring of rings) {
    let within = false;
    for (let i = 0, j = ring.length - 2; i < ring.length; j = i, i += 2) {
      const [ax, ay, bx, by] = [ring[j], ring[j + 1], ring[i], ring[i + 1]];
      if (by > y !== ay > y && x < ((ax - bx) * (y - by)) / (ay - by) + bx) within = !within;
      const [dx, dy] = [bx - ax, by - ay];
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)));
      least = Math.min(least, Math.hypot(x - ax - dx * t, y - ay - dy * t));
    }
    if (within) return 0;
  }
  return least;
}

/** B1 has a public gate, mapped terminal door and painted nose stop but no mapped bridge centreline.
 * Aim the estimated apron end just to the door side of the nose stop; never infer a remote stand.
 */
function inferredBridge(stand: Stand): number[] | undefined {
  if (!stand.contact || !stand.door) return;
  let nx = -Math.sin(stand.heading), ny = Math.cos(stand.heading);
  if ((stand.door[0] - stand.x) * nx + (stand.door[1] - stand.y) * ny < 0) { nx = -nx; ny = -ny; }
  return [...stand.door, stand.x + 8 * nx, stand.y + 8 * ny];
}

// The map fixes the facade and stand endpoints, but supplies neither deck elevations nor the
// movable hinge. These fitted elevations minimise the steepest fixed or moving deck across the
// fleet that can park at each SFO gate. Regenerate with node tools/sim/bridge-grades.ts.
// A frontage return or a local bend is modelled only where
// even that elevation alone leaves an excessive grade. test/bridges.test.ts exercises the fleet.
const ROTUNDA_ELEVATIONS: Readonly<Record<string, number>> = {
  A6: 5.6838, A7: 6.2998, A8: 5.5896, A9: 6.1253, A10: 6.1893, A11: 5.0465,
  A12: 5.0026, A13: 4.2274, A14: 6.3878, A15: 5.099,
  B3: 4.7843, B6: 4.4746, B7: 5.59, B9: 5.9027, B10: 4.7329, B12: 5.8199,
  B13: 5.9057, B14: 5.8745, B15: 6.8592, B17: 5.8556, B18: 5.776, B19: 5.6387,
  B20: 5.8477, B21: 5.169, B22: 4.8537, B23: 4.5379, B24: 5.0006, B25: 5.5225,
  B26: 4.6115, B27: 4.2578,
  C1: 5.3235, C3: 3.3494, C4: 3.2421, C5: 3.199, C6: 3.5296, C7: 3.2921,
  C8: 4.6223, C9: 3.8576, C10: 3.6626, C11: 3.2266,
  D1: 4.7381, D3: 5.5249, D4: 5.6936, D5: 6.9393, D6: 6.2806, D7: 5.6882,
  D8: 6.6343, D9: 5.6701, D10: 5.4434, D11: 5.0441, D12: 5.5942, D14: 4.8478,
  D15: 5.2846, D16: 4.5333,
  E2: 6.9280, E3: 5.9602, E4: 4.0007, E5: 3.5252, E6: 4.8157, E7: 4.103,
  E8: 5.0599, E9: 4.8576, E10: 5.2469, E11: 4.7107, E12: 3.8404, E13: 3.6269,
  F5: 3.3114, F6: 5.0933, F7: 6.4975, F8: 6.0031, F9: 5.3204, F10: 3.3065,
  F11: 5.1687, F12: 4.7884, F13: 3.9526, F14: 3.8003, F15: 5.3886, F16: 4.7981,
  F17: 3.7654, F18: 7.0256, F19: 3.9464, F20: 3.8295, F21: 4.0068, F22: 4.9238,
  G2: 5.1793, G4: 4.8785, G5: 5.5404, G6: 5.5835, G7: 4.4799, G8: 4.4689,
  G9: 6.4289,
};

// Metres along the wall, out from it, and back along a parallel return when needed.
const FRONTAGE: Readonly<Record<string, readonly [along: number, out: number, back: number]>> = {
  A8: [7.5, 7.5, 0], A13: [16.25, 9, 0], A15: [11, 7.5, 0],
  C8: [-5.75, 15, 11], C11: [-5.75, 15, 14],
  D3: [4, 3.3, 3.3], D4: [-4, 3.3, 3.3], D6: [-5.75, 3.3, 0],
  D7: [-4, 3.3, 3.3], D9: [-4, 3.3, 3.3], D10: [-4, 3.3, 5.5],
  D11: [5.75, 3.3, 5.5], D12: [-4, 3.3, 3.3], D14: [-7.5, 3.3, 5.5],
  D15: [4, 3.3, 5.5], D16: [12.75, 15, 0],
  E3: [4, 7.5, 0], E6: [-12.75, 3.3, 3.3], E7: [11, 3.3, 8], E8: [5.75, 3.3, 5.5],
  E9: [-5.75, 3.3, 8], E10: [4, 3.3, 5.5], E11: [4, 11, 5.5],
  E12: [18, 11, 0], E13: [16.25, 3.3, 8],
  F5: [14.5, 3.3, 11], F7: [-4, 3.3, 0], F8: [4, 7.5, 0],
  F9: [-4, 13, 0], F10: [-4, 7.5, 17], F12: [-12.75, 15, 3.3],
  F16: [-12.75, 7.5, 3.3], F17: [-4, 15, 5.5], F22: [-5.75, 3.3, 8],
  G2: [-5.75, 3.3, 5.5], G4: [-7.5, 3.3, 5.5], G5: [-4, 3.3, 3.3],
  G6: [-4, 3.3, 3.3], G7: [-9.25, 3.3, 8], G8: [-9.25, 3.3, 8],
};
// Single lateral offset at the middle of a numbered mapped fixed segment; its hinge stays put.
const BENDS: Readonly<Record<string, readonly [lateral: number, segment: number]>> = {
  A11: [-6.5, 1], A12: [-6.5, 1], B21: [-6.5, 1], C3: [10, 1],
  C7: [2, 2], E5: [-12, 1], F6: [-5, 2],
  F14: [-10, 1], F19: [-6.5, 2], F20: [10, 1], F21: [-10, 1],
};

function fitFixedLine(stand: string, threshold: BridgeThreshold, wall: number[], points: number[][]): number[][] {
  const frontage = FRONTAGE[stand];
  if (frontage) {
    const i = threshold.edge, j = (i + 2) % wall.length;
    const length = Math.hypot(wall[j] - wall[i], wall[j + 1] - wall[i + 1]);
    if (!length) return points;
    const ux = (wall[j] - wall[i]) / length, uy = (wall[j + 1] - wall[i + 1]) / length;
    let nx = -uy, ny = ux;
    if (fromRings([wall], threshold.x + nx * 0.1, threshold.y + ny * 0.1) === 0) { nx = -nx; ny = -ny; }
    const point = (t: number, n: number) => [threshold.x + ux * t + nx * n, threshold.y + uy * t + ny * n];
    const [along, out, back] = frontage;
    const route = [point(0, 0), point(0, out), point(along, out)];
    // The parallel galleries are 2.6 m wide, with 1.7 m clear between their sides.
    if (back) route.push(point(along, out + 4.3), point(along - Math.sign(along) * back, out + 4.3));
    return route;
  }
  const bend = BENDS[stand];
  if (bend) {
    const [offset, i] = bend, a = points[i - 1], b = points[i];
    if (a && b) {
      const dx = b[0] - a[0], dy = b[1] - a[1], length = Math.hypot(dx, dy);
      if (length > 0) points.splice(i, 0, [(a[0] + b[0]) / 2 - dy * offset / length, (a[1] + b[1]) / 2 + dx * offset / length]);
    }
  }
  return points;
}

// A visit and its articulated cab are transient. These fixed lines depend only on the immutable map.
const cachedLines = new WeakMap<Layout['airfield'], WeakMap<Layout['terminals'], BridgeLine[]>>();

/**
 * Each stand's mapped bridge, from the terminal door out to the aircraft, as straight lengths of at
 * least half a metre: all but the last are the fixed walkway; the last moves, turning where it
 * starts, at the rotunda. The map draws some bridges the other way round; without a door, the end
 * nearer where the nose stops is the aircraft's. Where the map turns the end at the terminal's
 * glass, or inside it, the walkway comes out along the end's line until the rotunda clears the
 * glass, if the end stays as long as the models need.
 */
export function bridgeLines(layout: Pick<Layout, 'airfield' | 'terminals'>): BridgeLine[] {
  let maps = cachedLines.get(layout.airfield);
  const cached = maps?.get(layout.terminals);
  if (cached) return cached;
  if (!maps) { maps = new WeakMap(); cachedLines.set(layout.airfield, maps); }
  const out: BridgeLine[] = [];
  const terminals = layout.terminals.buildings.map((b) => b.poly.outer);
  const clear = (x: number, y: number): boolean => fromRings(terminals, x, y) >= JET_BRIDGE.rotundaReach + ROTUNDA_GAP;
  for (const stand of layout.airfield.stands) {
    const mapped = stand.bridge ?? inferredBridge(stand);
    if (!mapped || mapped.length < 4) continue;
    const n = mapped.length;
    const [tx, ty] = stand.door ?? [Number.NaN, Number.NaN];
    const fromDoor = (k: number): number => Math.hypot(mapped[k] - tx, mapped[k + 1] - ty);
    const fromStop = (k: number): number => Math.hypot(mapped[k] - stand.x, mapped[k + 1] - stand.y);
    const reversed = stand.door ? fromDoor(n - 2) < fromDoor(0) : fromStop(0) < fromStop(n - 2);
    const line: number[] = [];
    for (let i = 0; i < n; i += 2) {
      const k = reversed ? n - 2 - i : i;
      line.push(mapped[k], mapped[k + 1]);
    }
    const lengths: Length[] = [];
    for (let i = 2; i < line.length; i += 2) {
      const [x0, y0, x1, y1] = [line[i - 2], line[i - 1], line[i], line[i + 1]];
      const length = Math.hypot(x1 - x0, y1 - y0);
      if (length >= 0.5) lengths.push({ x0, y0, x1, y1, length, heading: Math.atan2(y1 - y0, x1 - x0) });
    }
    let end = lengths.pop();
    if (!end) continue;
    if (!clear(end.x0, end.y0)) {
      const [ux, uy] = [Math.cos(end.heading), Math.sin(end.heading)];
      const most = end.length - BRIDGE_SHORTEST;
      let s = 0.5;
      while (s <= most && !clear(end.x0 + ux * s, end.y0 + uy * s)) s += 0.5;
      if (s <= most) {
        const [x, y] = [end.x0 + ux * s, end.y0 + uy * s];
        lengths.push({ x0: end.x0, y0: end.y0, x1: x, y1: y, length: s, heading: end.heading });
        end = { x0: x, y0: y, x1: end.x1, y1: end.y1, length: end.length - s, heading: end.heading };
      }
    }
    const threshold = facadeThreshold(layout, line[0], line[1]);
    if (!threshold) continue;
    // Start from the mapped rotunda and bends. The terminal end can fall just inside the wall,
    // or well outside it: E13's apron line starts almost five metres from the glazed facade.
    const mappedFixed = [[threshold.x, threshold.y], ...lengths.map(l => [l.x1, l.y1])];
    const previous = mappedFixed[mappedFixed.length - 1];
    if (Math.hypot(previous[0] - end.x0, previous[1] - end.y0) > 1e-5) mappedFixed.push([end.x0, end.y0]);
    const facade = layout.terminals.buildings.find(b => b.id === threshold.building)!;
    const path = fitFixedLine(stand.id, threshold, facade.poly.outer, mappedFixed);
    const pivot = path[path.length - 1];
    end = { x0: pivot[0], y0: pivot[1], x1: end.x1, y1: end.y1, length: Math.hypot(end.x1 - pivot[0], end.y1 - pivot[1]), heading: Math.atan2(end.y1 - pivot[1], end.x1 - pivot[0]) };
    const fixed: FixedLength[] = [];
    let x = threshold.x, y = threshold.y;
    for (const pt of path.slice(1)) {
      const [x1, y1] = pt;
      const length = Math.hypot(x1 - x, y1 - y);
      if (length < 1e-5) continue;
      fixed.push({ x0: x, y0: y, x1, y1, length, heading: Math.atan2(y1 - y, x1 - x), startHeight: 0, endHeight: 0, run: length });
      x = x1;
      y = y1;
    }
    const last = fixed.at(-1);
    if (last) last.run = Math.max(0, last.length - (JET_BRIDGE.rotunda - JET_BRIDGE.link[1]));
    const run = fixed.reduce((sum, l) => sum + l.run, 0);
    // A gentle grade on a long fixed link shares the level change with the telescoping section.
    const fittedHeight = ROTUNDA_ELEVATIONS[stand.id] ?? Math.max(JET_BRIDGE.linkFloor, threshold.height - run / 12);
    const grade = run > 0 ? (threshold.height - fittedHeight) / run : 0;
    let height = threshold.height;
    for (const l of fixed) {
      l.startHeight = height;
      height -= grade * l.run;
      l.endHeight = height;
    }
    const alignment = !stand.bridge ? 'inferred' : FRONTAGE[stand.id] ? 'frontage' : BENDS[stand.id] ? 'bend' : 'mapped';
    out.push({ stand: stand.id, alignment, threshold, fixed, end, rotundaHeight: height });
  }
  maps.set(layout.terminals, out);
  return out;
}

export interface BridgeAircraft { x: number; y: number; heading: number; type: AirframeType }
/** Clearance between the modelled cab face and the fuselage side. */
export const DOOR_GAP = 0.4;
/** Forward passenger opening at the sliding plate, metres to each jamb. */
export const ENTRY_HALF = 0.53;

/** Pilot's left (+1) or right (−1), chosen from the apron hinge position. */
export function boardingSide(a: BridgeAircraft, px: number, py: number): 1 | -1 {
  return (px - a.x) * -Math.sin(a.heading) + (py - a.y) * Math.cos(a.heading) < 0 ? -1 : 1;
}

/**
 * Where a parked aircraft's forward door is for a bridge whose pivot is at (px, py): on the side
 * of the fuselage facing the pivot, at the door of the aircraft as drawn, just off its skin.
 */
export function doorFor(a: BridgeAircraft, px: number, py: number): { x: number; y: number; nx: number; ny: number } {
  const fx = Math.cos(a.heading);
  const fy = Math.sin(a.heading);
  // Left of the way the nose points; the right if the bridge comes from that side.
  const side = boardingSide(a, px, py);
  const sx = -fy * side, sy = fx * side;
  // The front left door of the aircraft as drawn, and the side of its fuselage.
  const f = airframe(a.type);
  const along = f.doors.front.x;
  const out = f.ry + DOOR_GAP;
  return { x: a.x + fx * along + sx * out, y: a.y + fy * along + sy * out, nx: sx, ny: sy };
}

// At the centre x and sill height of the forward door, cast a horizontal ray inwards to
// the first triangle of the drawn aircraft on either side (see test/aircraft-sill.test.ts).
// Values are metres in the unscaled source meshes, before AircraftLayer's across-span fit.
const SILL_RADIUS: Record<string, number> = {
  'narrow-body-airliner-619183': 1.80759,
  'widebody-airliner-ae0a5a': 2.91834,
  'double-deck-airliner': 3.3420,
};

/** Lateral reach of the forward sill, in metres from the aircraft centreline. */
export function frontSillRadius(type: AirframeType): number {
  const fit = modelFit(type);
  const radius = SILL_RADIUS[fit?.id ?? OWN_MODEL[type.id]];
  return radius === undefined ? airframe(type).ry : radius * (fit?.across ?? 1);
}

const spans = new WeakMap<AirframeType, number>();
export function sillPlateLength(type: AirframeType): number {
  let span = spans.get(type);
  if (span !== undefined) return span;
  span = airframe(type).ry + DOOR_GAP - frontSillRadius(type);
  spans.set(type, span);
  return span;
}

/** Ordered floor centreline of a fully docked bridge, from the terminal wall to the front door. */
export function dockedWalkway(line: BridgeLine, aircraft: BridgeAircraft): WalkwayPoint[] {
  const points: WalkwayPoint[] = [line.threshold];
  for (const l of line.fixed) {
    if (l.run > 0 && l.run < l.length) {
      points.push({ x: l.x0 + Math.cos(l.heading) * l.run, y: l.y0 + Math.sin(l.heading) * l.run, height: l.endHeight });
    }
    points.push({ x: l.x1, y: l.y1, height: l.endHeight });
  }
  const pivot = line.end, door = doorFor(aircraft, pivot.x0, pivot.y0);
  const cab = JET_BRIDGE.door - JET_BRIDGE.drum;
  const drum = { x: door.x + door.nx * cab, y: door.y + door.ny * cab, height: airframe(aircraft.type).doors.front.sill };
  const length = Math.hypot(drum.x - pivot.x0, drum.y - pivot.y0);
  if (length > 1e-5) {
    const ux = (drum.x - pivot.x0) / length, uy = (drum.y - pivot.y0) / length;
    const { back, front } = tunnelSpan(length);
    points.push({ x: pivot.x0 + ux * back, y: pivot.y0 + uy * back, height: line.rotundaHeight });
    points.push({ x: pivot.x0 + ux * front, y: pivot.y0 + uy * front, height: drum.height });
  }
  points.push(drum, { x: door.x, y: door.y, height: drum.height });
  const plate = sillPlateLength(aircraft.type);
  points.push({ x: door.x - door.nx * plate, y: door.y - door.ny * plate, height: drum.height });
  return points;
}

/** Floor joints on the tunnel axis, metres from the rotunda pivot to the cab drum. */
export function tunnelSpan(length: number): { back: number; front: number } {
  const backGap = JET_BRIDGE.tunnel[0] - JET_BRIDGE.rotunda;
  const cabGap = JET_BRIDGE.drum - JET_BRIDGE.tunnel[1];
  const fit = Math.min(1, length / (backGap + cabGap + 0.5));
  return { back: fit * backGap, front: length - fit * cabGap };
}
