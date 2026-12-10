// The passenger handoff between the furnished terminal grid and each docked bridge.
// Fixed threshold fields are shared by every visit and every party at that stand.
import { bridgeLines, dockedWalkway, BRIDGE_TRAVEL_SECONDS, type BridgeThreshold, type WalkwayPoint } from '../../shared/jet-bridge.ts';
import { splitGateWalls } from '../../shared/gate-openings.ts';
import type { Layout } from '../../shared/layout.ts';
import type { Aircraft } from '../airside/aircraft.ts';
import type { Visit } from '../airside/flights.ts';
import { insidePolygon, InnerWalls, type Fittings } from './fittings.ts';
import { hypot } from '../behaviour/geometry.ts';
import { UNREACHABLE } from '../behaviour/walking/grid.ts';
import { BRIDGE_FLOW, STEP, type People } from './people.ts';
import { FLOOR, type TerminalPlan } from './plan.ts';

export type ParkedAircraft = (visit: Visit) => Aircraft | undefined;
/** Metres clear of everything walkers keep clear of that the place those coming in by a gate step onto the floor has: room to walk on from, more than a boarding line's lane has between its ropes; and the least, a body's width. */
const APPROACH_ROOM = 0.75;
const APPROACH_BODY = 0.3;
/** Metres the way in from a gate's doorway keeps from everything walkers keep clear of, but within `APPROACH_DOOR` metres of the doorway itself, which stands in a wall. */
const APPROACH_SIDE = 0.2;
const APPROACH_DOOR = 0.6;

export interface Passage { field: number; anchor: number; points: readonly WalkwayPoint[] }

export class PassengerBridges {
  private readonly lines: Map<string, ReturnType<typeof bridgeLines>[number]>;
  private readonly doors = new Map<string, { field: number; anchor: number; approach: WalkwayPoint[] }>();
  private readonly scannerSteps = new Map<string, readonly number[]>();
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
    const facades: [number, number, number, number][] = [];
    for (const building of layout.terminals.buildings) {
      for (const ring of [building.poly.outer, ...(building.poly.holes ?? [])]) {
        for (let i = 0, prev = ring.length - 2; i < ring.length; prev = i, i += 2) {
          facades.push([ring[prev], ring[prev + 1], ring[i], ring[i + 1]]);
        }
      }
    }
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
      door = {
        approach: landing ? [position, landing] : [position],
        field: this.people.addGoalField(FLOOR.airside, [cell], position.x, position.y),
        anchor: this.people.addPoint(position.x, position.y),
      };
      this.doors.set(visit.stand, door);
    }
    passage = { field: door.field, anchor: door.anchor, points: [...door.approach, ...dockedWalkway(line, aircraft)] };
    this.passages.set(visit, passage);
    return passage;
  }

  /** A short straight walk beside the gate must remain inside the hall and clear its furniture and walls. */
  private clearRunAt(at: BridgeThreshold) {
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
      if (this.approachWalls.across(FLOOR.airside, (ax + bx) / 2, (ay + by) / 2, Math.atan2(dy, dx), distance / 2 + 0.09, 0.28)) return false;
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
    const radius = Math.ceil(12 / grid.cell);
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

  /** Connect a fixed scanner exit to the bridge anchor. Near a reader a grid cell is wider
   * than the clearance, so check both sides of the reader before choosing the short walk. */
  fromScanner(visit: Visit, passage: Passage, x: number, y: number): readonly number[] {
    const key = visit.stand + ':' + x + ':' + y;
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
    const at = passage.points[0], dx = at.x - x, dy = at.y - y, length = hypot(dx, dy);
    let steps: readonly number[] = [STEP.walk, passage.field, STEP.point, passage.anchor];
    if (length <= 12) {
      const clear = this.clearRunAt(this.lines.get(visit.stand)!.threshold);
      if (length < 0.01 || clear(x, y, at.x, at.y)) steps = [STEP.point, passage.anchor];
      else {
        // Start on the direct line and offset it either way until one turning point clears both legs.
        search: for (const offset of [0.45, 0.9, 1.35, 1.8, 2.7, 3.6]) {
          for (const fraction of [0.5, 0.2, 0.8, 0, 1]) for (const side of [-1, 1]) {
            const bx = x + fraction * dx - side * offset * dy / length;
            const by = y + fraction * dy + side * offset * dx / length;
            if (!clear(x, y, bx, by) || !clear(bx, by, at.x, at.y)) continue;
            steps = [STEP.point, point(bx, by), STEP.point, passage.anchor];
            break search;
          }
        }
      }
    }
    return steps;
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
    if (journey) this.people.followBridge(person, journey.passage.points, BRIDGE_FLOW.boarding);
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
