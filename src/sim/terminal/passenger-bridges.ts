// The passenger handoff between the furnished terminal grid and each docked bridge.
// Fixed threshold approaches are shared by every visit and every party at that stand.
import { boardingSide, bridgeLines, dockedWalkway, BRIDGE_TRAVEL_SECONDS, type BridgeThreshold, type WalkwayPoint } from '../../shared/jet-bridge.ts';
import { splitGateWalls } from '../../shared/gate-openings.ts';
import type { Layout } from '../../shared/layout.ts';
import type { Aircraft } from '../airside/aircraft.ts';
import type { Visit } from '../airside/flights.ts';
import { insidePolygon, InnerWalls, withinAny, type Fittings } from './fittings.ts';
import { hypot } from '../behaviour/geometry.ts';
import { NavGrid, UNREACHABLE } from '../behaviour/walking/grid.ts';
import { Obstacles } from '../behaviour/walking/obstacles.ts';
import { WaysRound } from '../behaviour/walking/ways-round.ts';
import { CONFIG } from '../config.ts';
import { BRIDGE_FLOW, STEP, type People } from './people.ts';
import { FLOOR, type TerminalPlan } from './plan.ts';
import type { Server, ServiceQueue } from './queue.ts';

export type ParkedAircraft = (visit: Visit) => Aircraft | undefined;
/** Metres clear of everything walkers keep clear of that the place those coming in by a gate step onto the floor has: room to walk on from, more than a boarding line's lane has between its ropes; and the least, a body's width. */
const APPROACH_ROOM = 0.75;
const APPROACH_BODY = 0.3;
/** Metres the way in from a gate's doorway keeps from everything walkers keep clear of, but within `APPROACH_DOOR` metres of the doorway itself, which stands in a wall. */
const APPROACH_SIDE = 0.2;
const APPROACH_DOOR = 0.6;

/** Short walks can be checked against the doorway's local set of fittings and seats. */
const LOCAL_WALK = CONFIG.walking.gateAisle.local;
type Wall = [number, number, number, number];
const readerKey = (stand: string, x: number, y: number) => stand + ':' + Math.fround(x) + ':' + Math.fround(y);

/** Try a single bend on either side of the direct walk. On a hairpin, approach
 * the reader at right angles first, leaving the return path clear of the queue.
 * On a chord of length d the perpendicular at fraction f is d √(f (1 − f)). */
function elbow(ax: number, ay: number, bx: number, by: number, fits: (x: number, y: number) => boolean, hairpin = false): [number, number] | undefined {
  const dx = bx - ax, dy = by - ay, d = hypot(dx, dy);
  if (d < 0.01) return;
  const offsets = hairpin ? [d * 0.4, 0.675, 0.45] : [0.45, 0.9, 1.35, 1.8, 2.7, 3.6];
  for (const offset of offsets) {
    for (const f of [0.5, 0.2, 0.8, 0, 1]) for (const side of [-1, 1]) {
      const x = ax + f * dx - side * offset * dy / d, y = ay + f * dy + side * offset * dx / d;
      if (fits(x, y)) return [x, y];
    }
  }
}

function wallsOf(poly: Layout['terminals']['buildings'][number]['poly']): Wall[] {
  const walls: Wall[] = [];
  for (const ring of [poly.outer, ...(poly.holes ?? [])]) {
    for (let i = 0, prev = ring.length - 2; i < ring.length; prev = i, i += 2) {
      walls.push([ring[prev], ring[prev + 1], ring[i], ring[i + 1]]);
    }
  }
  return walls;
}

interface Entrance {
  approach: WalkwayPoint[];
  via: number[];
  door: number;
}

export interface Passage {
  /** Arrivals walk off the bridge onto a reachable grid cell, sometimes well inside the hall. */
  points: readonly WalkwayPoint[];
  /** Departures join the same bridge at the actual doorway, possibly right beside the reader. */
  boarding: readonly WalkwayPoint[];
  door: number;
  via: readonly number[];
}

export class PassengerBridges {
  private readonly lines: Map<string, ReturnType<typeof bridgeLines>[number]>;
  private readonly doors = new Map<string, Entrance>();
  private readonly scannerSteps = new Map<string, readonly number[]>();
  private readonly distant = new Map<string, [number, number][]>();
  private readonly passages = new WeakMap<Visit, Passage>();
  private readonly journeys = new Map<number, { visit: Visit; passage: Passage }>();
  private readonly accepted = new Map<number, number>();
  private readonly people: People;
  private readonly plan: TerminalPlan;
  private readonly parked?: ParkedAircraft;
  private readonly layout: Layout;
  private readonly fittings: Fittings;
  private readonly approachWalls: InnerWalls;

  constructor(layout: Layout, plan: TerminalPlan, people: People, fittings: Fittings, parked?: ParkedAircraft) {
    this.lines = new Map(bridgeLines(layout).map((line) => [line.stand, line]));
    this.plan = plan;
    this.layout = layout;
    this.fittings = fittings;
    const doors = [...this.lines.values()].map((line) => line.threshold);
    const facades = layout.terminals.buildings.flatMap(b => wallsOf(b.poly));
    // The mullions at both edges of a doorway still occupy space. A shallow diagonal
    // from the nearest cell can clip one even when its centre line remains inside the hall.
    const panels = splitGateWalls(facades, doors).panels;
    this.approachWalls = new InnerWalls([...plan.walls, ...panels.map((pts) => ({ floor: 'departures' as const, pts }))], plan.closed, plan.piecesOn);
    this.people = people;
    this.parked = parked;
  }

  contact(visit: Visit): boolean {
    return !!this.parked && this.lines.has(visit.stand);
  }

  side(visit: Visit): 1 | -1 | undefined {
    const line = this.lines.get(visit.stand), aircraft = this.parked?.(visit);
    if (line && aircraft?.phase === 'parked') return boardingSide(aircraft, line.end.x0, line.end.y0);
  }

  /** Once the hall is furnished, keep a reader's straight exit if it leads towards the
   * door. Where it overshoots, runs up against furniture, or the gate is across the hall,
   * let the walker turn at the reader. The exit always stays inside its reserved space. */
  fitReaderExits(queues: ReadonlyMap<number, ServiceQueue>): void {
    for (const [stand, { threshold: at }] of this.lines) {
      const gate = this.plan.holdroom.get(stand);
      const queue = gate && queues.get(gate.id);
      if (!queue) continue;
      const head = { x: 0, y: 0, dx: 0, dy: 0 };
      queue.headExit(head);
      let clear: ReturnType<PassengerBridges['clearRunAt']> | undefined;
      for (const s of queue.servers) {
        const dx = s.exitX - s.x, dy = s.exitY - s.y;
        if (dx || dy) {
          clear ??= this.clearRunAt(at);
          if ((at.x - s.x) * dx + (at.y - s.y) * dy < 0 || hypot(at.x - s.exitX, at.y - s.exitY) > LOCAL_WALK ||
              (!clear(at.x, at.y, s.exitX, s.exitY) && clear(at.x, at.y, s.x, s.y))) {
            s.exitX = s.x;
            s.exitY = s.y;
          }
        }
        this.approachReader(head.x, head.y, s, at);
      }
      const starts = queue.servers.filter(s => hypot(at.x - s.exitX, at.y - s.exitY) > LOCAL_WALK);
      if (starts.length) this.distant.set(stand, starts.map(s => [Math.fround(s.exitX), Math.fround(s.exitY)]));
    }
  }

  /** F22's line ends around a corner of the glass. At E11 the first lane doubles
   * back across itself. Put the turn in the shared queue walk, so both the next
   * person called and companions still behind the reader take the same path. */
  private approachReader(ax: number, ay: number, s: Server, door: BridgeThreshold): void {
    if (!Number.isNaN(s.approachX)) return;
    const floor = this.people.obstacles?.[FLOOR.airside];
    const across = (x: number, y: number, u: number, v: number, width: number) =>
      this.approachWalls.across(FLOOR.airside, (x + u) / 2, (y + v) / 2, Math.atan2(v - y, u - x), hypot(u - x, v - y) / 2, width);
    const dx = door.x - s.x, dy = door.y - s.y;
    const facing = (x: number, y: number) => ((s.x - x) * dx + (s.y - y) * dy) / (hypot(s.x - x, s.y - y) * hypot(dx, dy) || 1);
    const hairpin = s.x === s.exitX && s.y === s.exitY && facing(ax, ay) < -0.85;
    if (!hairpin && !across(ax, ay, s.x, s.y, 0.01)) return;
    const poly = this.layout.terminals.buildings.find(b => b.id === door.building)!.poly;
    const clear = (x: number, y: number, u: number, v: number) =>
      !across(x, y, u, v, CONFIG.walking.gateAisle.clear) && !floor?.within(x, y, u, v, APPROACH_SIDE);
    const bend = elbow(ax, ay, s.x, s.y, (x, y) => {
      if (hairpin && facing(x, y) < -0.3) return false;
      // Keep the head behind the final leg. Otherwise the line first steps
      // backwards towards the row of readers, as at a security lane.
      if ((ax - x) * (s.x - x) + (ay - y) * (s.y - y) > 1e-6) return false;
      return insidePolygon(poly, x, y) && clear(ax, ay, x, y) && clear(x, y, s.x, s.y);
    }, hairpin);
    if (bend) [s.approachX, s.approachY] = bend;
  }

  /** F5 has a 1.74 m aisle between the restroom and the glass. The 2.5 m hall grid
   * misses much of it. Resolve just the space from the readers to the door against
   * the real outline and furniture. Only the turns survive the first visit. */
  private fitAisle(stand: string, at: BridgeThreshold, starts: [number, number][]): void {
    const floor = this.people.obstacles?.[FLOOR.airside];
    if (!floor) return;
    const { poly } = this.layout.terminals.buildings.find(b => b.id === at.building)!;
    const inside = withinAny([poly]);
    const spec = CONFIG.walking.gateAisle;
    const margin = spec.reach + 2;
    const x0 = Math.min(at.x, ...starts.map(p => p[0])) - margin, x1 = Math.max(at.x, ...starts.map(p => p[0])) + margin;
    const y0 = Math.min(at.y, ...starts.map(p => p[1])) - margin, y1 = Math.max(at.y, ...starts.map(p => p[1])) + margin;
    const closed = withinAny(this.plan.closed.filter(r => r.floor === 'departures').map(r => r.poly));
    const grid = new NavGrid([{ outer: [x0, y0, x1, y0, x1, y1, x0, y1] }], spec.step,
      this.plan.grids[FLOOR.airside].way, (x, y) => inside(x, y) && !closed(x, y));
    const walls = new Obstacles();
    floor.each(x0, y0, x1, y1, (ax, ay, bx, by) => walls.add(ax, ay, bx, by));
    for (const panel of splitGateWalls(wallsOf(poly), [at]).panels) walls.add(...panel);
    const round = new WaysRound(grid, walls, spec);
    const ring = poly.outer, j = (at.edge + 2) % ring.length;
    const dx = ring[j] - ring[at.edge], dy = ring[j + 1] - ring[at.edge + 1];
    let offset = spec.landing / Math.hypot(dx, dy);
    if (!inside(at.x - offset * dy, at.y + offset * dx)) offset *= -1;
    const x = at.x - offset * dy, y = at.y + offset * dx;
    if (!inside(x, y) || walls.within(x, y, at.x, at.y, spec.clear)) return;
    for (const start of starts) {
      const path = round.route(...start, x, y);
      if (!path) continue;
      const corners: [number, number][] = [];
      for (let i = 0; i < path.length; i += 2) corners.push([path[i], path[i + 1]]);
      const walk = this.people.addWay(start, corners, [at.x, at.y]);
      this.scannerSteps.set(readerKey(stand, ...start), [STEP.point, walk]);
    }
  }

  passage(visit: Visit, now: number): Passage | undefined {
    const line = this.lines.get(visit.stand);
    const aircraft = this.parked?.(visit);
    if (!line || aircraft?.phase !== 'parked' || visit.doorsClosed || now < visit.onBlockAt + BRIDGE_TRAVEL_SECONDS) return;
    let passage = this.passages.get(visit);
    if (passage) return passage;
    let door = this.doors.get(visit.stand);
    if (!door) {
      const grid = this.plan.grids[FLOOR.airside];
      const threshold = line.threshold;
      const gate = this.plan.holdroom.get(visit.stand);
      if (!gate) return;
      const reach = this.plan.field(gate);
      const approach = this.thresholdApproach(threshold, reach);
      if (!approach) return;
      const { cell, landing } = approach;
      const position = { x: grid.cx[cell], y: grid.cy[cell], height: this.plan.heights[FLOOR.airside][cell] };
      const wayIn = landing ? [position, landing] : [position];
      const starts = this.distant.get(visit.stand);
      if (starts) this.fitAisle(visit.stand, threshold, starts);
      door = {
        approach: wayIn,
        via: wayIn.flatMap(p => [STEP.point, this.people.addPoint(p.x, p.y)]),
        // The last walk to the door is already checked against the actual jambs. A
        // generic grid walk here could turn the traveller back inside at the facade.
        door: this.people.addPoint(threshold.x, threshold.y, NaN, true),
      };
      this.doors.set(visit.stand, door);
    }
    const boarding = dockedWalkway(line, aircraft);
    passage = { door: door.door, via: door.via, boarding, points: [...door.approach, ...boarding] };
    this.passages.set(visit, passage);
    return passage;
  }

  /** A short straight walk beside the gate must remain inside the hall and clear its furniture and walls. */
  private clearRunAt(at: BridgeThreshold, jamb = 0.28) {
    const building = this.layout.terminals.buildings.find((b) => b.id === at.building)!;
    const fittings = this.fittings.items.filter((f) => f.floor !== FLOOR.arrivals && f.kind !== 'board' && hypot(f.x - at.x, f.y - at.y) < 20);
    const seats: number[] = [];
    for (const group of this.fittings.groups) {
      if (group.floor === FLOOR.arrivals) continue;
      for (let i = group.first; i < group.first + group.count; i++) {
        const x = this.fittings.seats[i * 3], y = this.fittings.seats[i * 3 + 1];
        if (hypot(x - at.x, y - at.y) < 16) seats.push(x, y);
      }
    }
    const clear = (x: number, y: number): boolean => {
      if (!insidePolygon(building.poly, x, y) || this.plan.closed.some((r) => r.floor === 'departures' && insidePolygon(r.poly, x, y))) return false;
      for (const f of fittings) {
        const dx = x - f.x, dy = y - f.y, c = Math.cos(f.heading), s = Math.sin(f.heading);
        if (Math.abs(dx * c + dy * s) < f.length / 2 + 0.02 && Math.abs(-dx * s + dy * c) < f.width / 2 + 0.02) return false;
      }
      for (let i = 0; i < seats.length; i += 2) if (hypot(x - seats[i], y - seats[i + 1]) < 0.33) return false;
      return true;
    };
    return (ax: number, ay: number, bx: number, by: number): boolean => {
      const dx = bx - ax, dy = by - ay, distance = hypot(dx, dy);
      if (this.approachWalls.across(FLOOR.airside, (ax + bx) / 2, (ay + by) / 2, Math.atan2(dy, dx), distance / 2 + 0.09, jamb)) return false;
      const steps = Math.max(1, Math.ceil(distance / 0.2));
      for (let i = 1; i <= steps; i++) if (!clear(ax + dx * i / steps, ay + dy * i / steps)) return false;
      return true;
    };
  }

  /** On a coarse grid the nearest cell can be behind the podium. Pick the nearest reachable
   * cell whose final short walk lies inside this hall and clears the actual furnishings. */
  private thresholdApproach(at: BridgeThreshold, reach: Uint16Array): { cell: number; landing?: WalkwayPoint } | undefined {
    const grid = this.plan.grids[FLOOR.airside];
    const building = this.layout.terminals.buildings.find((b) => b.id === at.building)!;
    const near: { cell: number; distance: number }[] = [];
    const radius = Math.ceil(LOCAL_WALK / grid.cell);
    const col = Math.floor((at.x - grid.x0) / grid.cell), row = Math.floor((at.y - grid.y0) / grid.cell);
    for (let j = Math.max(0, row - radius); j <= Math.min(grid.rows - 1, row + radius); j++) {
      for (let i = Math.max(0, col - radius); i <= Math.min(grid.cols - 1, col + radius); i++) {
        const cell = grid.index[j * grid.cols + i];
        if (cell >= 0 && reach[cell] !== UNREACHABLE) near.push({ cell, distance: hypot(grid.cx[cell] - at.x, grid.cy[cell] - at.y) });
      }
    }
    near.sort((a, b) => a.distance - b.distance);
    const clearRun = this.clearRunAt(at);
    // Where those who come in by the gate step onto the floor has room to walk on from: a body's
    // width and more clear of the boarding line's ropes, the podium and the walls, and come to
    // across none of them. Until 8 December only the walls and the furniture were asked about, and
    // at a gate whose line stands by its podium the place was the 0.4 m between the two: everyone
    // off a flight stepped out there, and on through the rope. Where no place has the room, the
    // nearest with a body's width; where none has that, the nearest as before.
    const level = this.people.obstacles?.[FLOOR.airside];
    const ring = building.poly.outer, next = (at.edge + 2) % ring.length;
    const tangent = Math.atan2(ring[next + 1] - ring[at.edge + 1], ring[next] - ring[at.edge]);
    for (const room of level ? [APPROACH_ROOM, APPROACH_BODY, 0] : [0]) {
      const roomy = (cell: number): boolean => !room || level!.clearance(grid.cx[cell], grid.cy[cell], room) >= room;
      // The way in crosses none of them either, nor passes hard by the end of one: straight past
      // the end of a wall by a hand's breadth crosses nothing, and goes through the wall as it is
      // built, 16 cm thick (E7's did).
      const run = (ax: number, ay: number, bx: number, by: number): boolean => {
        if (!clearRun(ax, ay, bx, by)) return false;
        if (!room) return true;
        if (level!.crosses(ax, ay, bx, by)) return false;
        const distance = hypot(bx - ax, by - ay);
        for (let s = 0; s <= distance; s += 0.2) {
          const [x, y] = [ax + ((bx - ax) * s) / (distance || 1), ay + ((by - ay) * s) / (distance || 1)];
          if (hypot(x - at.x, y - at.y) > APPROACH_DOOR && level!.clearance(x, y, APPROACH_SIDE) < APPROACH_SIDE) return false;
        }
        return true;
      };
      const cellFrom = (x: number, y: number) => near.find(({ cell }) => roomy(cell) && run(x, y, grid.cx[cell], grid.cy[cell]))?.cell;
      const direct = cellFrom(at.x, at.y);
      if (direct !== undefined) return { cell: direct };
      // At a corner or a gate with a podium alongside its jamb, turn inside the entrance
      // before joining the grid. Sample from the wall normal around the doorway; the footprint and furnishings limit the usable directions.
      for (const radius of [0.8, 1.5, 2.5]) {
        for (let direction = 0; direction < 16; direction++) {
          const heading = tangent + Math.PI / 2 + direction * Math.PI / 8;
          const x = at.x + radius * Math.cos(heading), y = at.y + radius * Math.sin(heading);
          if (!run(at.x, at.y, x, y)) continue;
          const cell = cellFrom(x, y);
          if (cell !== undefined) return { cell, landing: { x, y, height: at.height } };
        }
      }
    }
  }

  /** Connect a fixed scanner exit to the bridge door. Near a reader a grid cell is wider
   * than the clearance, so check both sides of the reader before choosing the short walk. */
  fromScanner(visit: Visit, passage: Passage, x: number, y: number): readonly number[] {
    const key = readerKey(visit.stand, x, y);
    const kept = this.scannerSteps.get(key);
    if (kept) return kept;
    const steps = this.scannerWay(visit, passage, x, y, (bx, by) => this.people.addPoint(bx, by));
    this.scannerSteps.set(key, steps);
    return steps;
  }

  /**
   * The steps of `fromScanner`, worked out and not kept, its turning point made by `point`: for
   * `fromScanner` itself, and for showing someone still in the gate's line the way they will walk
   * from its reader, which keeps nothing.
   */
  scannerWay(visit: Visit, passage: Passage, x: number, y: number, point: (x: number, y: number) => number): readonly number[] {
    const fixed = this.scannerSteps.get(readerKey(visit.stand, x, y));
    if (fixed) return fixed;
    const at = passage.boarding[0], dx = at.x - x, dy = at.y - y, length = hypot(dx, dy);
    if (length <= LOCAL_WALK) {
      const clear = this.clearRunAt(this.lines.get(visit.stand)!.threshold, CONFIG.walking.gateAisle.clear);
      // Check from the doorway inwards. The doorway itself lies on the polygon boundary.
      if (length < 0.01 || clear(at.x, at.y, x, y)) return [STEP.point, passage.door];
      const bend = elbow(x, y, at.x, at.y, (bx, by) => clear(x, y, bx, by) && clear(at.x, at.y, bx, by));
      if (bend) return [STEP.point, point(...bend), STEP.point, passage.door];
    }
    // A distant or screened reader takes the indoor route, with the same obstacle
    // detours as other point walks, then the verified path out through the opening.
    return [...passage.via, STEP.point, passage.door];
  }

  /**
   * The way aboard `visit` as `passage` made it, for showing where someone will walk: none before
   * anyone has been sent along it, nor once it is shut. It makes nothing, as `passage` does the
   * first time it is asked.
   */
  passageShown(visit: Visit, now: number): Passage | undefined {
    const aircraft = this.parked?.(visit);
    if (aircraft?.phase !== 'parked' || visit.doorsClosed || now < visit.onBlockAt + BRIDGE_TRAVEL_SECONDS) return undefined;
    return this.passages.get(visit);
  }

  begin(person: number, visit: Visit, passage: Passage): void {
    this.journeys.set(person, { visit, passage });
    this.accepted.set(visit.id, (this.accepted.get(visit.id) ?? 0) + 1);
  }

  flightOf(person: number): Visit | undefined { return this.journeys.get(person)?.visit; }
  occupied(visit: Visit): boolean { return this.accepted.has(visit.id); }

  board(person: number): void {
    const journey = this.journeys.get(person);
    if (journey) this.people.followBridge(person, journey.passage.boarding, BRIDGE_FLOW.boarding);
  }

  finish(person: number): Visit | undefined {
    const journey = this.journeys.get(person);
    if (!journey) return;
    this.journeys.delete(person);
    const left = this.accepted.get(journey.visit.id)! - 1;
    if (left) this.accepted.set(journey.visit.id, left);
    else this.accepted.delete(journey.visit.id);
    return journey.visit;
  }
}
