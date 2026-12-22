// A green light gives entry to a street. A left turn across the oncoming
// lanes must still wait for a gap. Resolution is by the actual lanes each
// driver takes across the junction, including both halves of a divided road.
import { angleDiff } from '../../shared/geo.ts';
import { freeRun, stoppingDistance } from '../behaviour/driving/following.ts';
import { CONFIG } from '../config.ts';
import { entryLane } from './lane-choice.ts';
import { LanePath } from './lane-path.ts';
import { JUNCTION_LENGTH, LEVELS_APART, RUNS_ON, type Link, type RoadNet } from './net.ts';
import type { Vehicle } from './traffic.ts';

const { crossing: RULE, follow: FOLLOW, signal: SIGNAL } = CONFIG.driving;

/** Distance between samples of the same lane path used to draw the vehicle. */
const SAMPLE = 1;

interface Box {
  x: number;
  y: number;
  z: number;
  ux: number;
  uy: number;
  half: number;
  side: number;
}

interface Movement {
  entry: Link;
  left: boolean;
  straight: boolean;
  long: boolean;
  exit: Link;
  lane: number;
  direct: boolean;
  /** First sample at or beyond the stop line. */
  line: number;
  boxes: Box[];
  /** How far beyond the stop line until the rear clears the other swept path. */
  conflicts: Map<Movement, { enter: number; leave: number }>;
}

interface Approach {
  vehicle: Vehicle;
  entry: Link;
  lane: number;
  /** Entry link relative to the current one. Negative on the vehicle's trail. */
  index: number;
  /** Front bumper to stop line. Negative once inside. */
  distance: number;
}

interface Request extends Approach {
  /** Already crossing, clearing a turn, committed at the line, or able to wait. */
  priority: 0 | 1 | 2 | 3;
  score: number;
  move?: Movement;
}

// Geometry only. Decisions are rebuilt from the traffic each step, also
// on the first step after loading a prepared morning.
interface Crossings {
  group: Int32Array;
  enter: Int32Array;
  toLine: Float64Array;
  reach: number;
  cache: Map<string, Movement>;
}

const known = new WeakMap<RoadNet, Crossings>();

function crossings(net: RoadNet): Crossings {
  const group = new Int32Array(net.nodeCount).fill(-1);
  const enter = new Int32Array(net.links.length).fill(-1);
  // Wide turns on the short links inside compound interchanges already
  // have a reciprocal lane-by-lane merge controller (Connection.crossing).
  // Reserving all the way to their shared exit from the outer signals
  // holds streams that are still tens of metres apart against each other.
  const local = new Set(net.links.filter(l => l.next.some(c => c.crossing)).map(l => l.junction));
  let reach = 0;
  for (const l of net.links) {
    reach = Math.max(reach, l.hold);
    // A signal may be on a separate node well before the crossing.
    // It controls entry, but drivers still follow one another along the
    // stretch from the signal to the first road that actually crosses.
    if (!l.hold) continue;
    if (l.junction >= 0) group[l.to] = local.has(l.junction) ? -1 : l.junction;
    else if (l.next.length > 1 || l.next.some(c => net.links[c.link].prev.length > 1)) group[l.to] = l.to;
  }
  // The two crossings of a divided street form one junction even without
  // signals. A driver must see across both before entering the median.
  for (const l of net.links) {
    if (!l.opposing || l.junction >= 0 || l.len >= JUNCTION_LENGTH || group[l.from] !== l.from || group[l.to] !== l.to) continue;
    const arms = (node: number): Link[] => net.outOf[node].map(id => net.links[id]).filter(a => !a.opposing && a.junction < 0);
    if (arms(l.from).some(a => arms(l.to).some(b => a.name === b.name && Math.abs(angleDiff(a.headIn, b.headIn)) > Math.PI - RUNS_ON))) {
      group[l.to] = l.from;
    }
  }
  for (const l of net.links) {
    if (group[l.to] !== group[l.from]) enter[l.id] = group[l.to];
  }
  // A lower bound from each link's end to the end of any link where
  // the look ahead can encounter a crossing or signal. Include every
  // exit, even those the lane or route cannot take. Each pass covers at
  // least one more link, up to the same limit as the driver looks.
  const toLine = Float64Array.from(net.links, l => l.signal || enter[l.id] >= 0 ? 0 : Infinity);
  for (let i = 1; i < CONFIG.driving.trail; ++i) {
    let changed = false;
    for (const l of net.links) {
      if (!toLine[l.id]) continue;
      for (const c of l.next) {
        const d = net.links[c.link].len + toLine[c.link];
        if (d < toLine[l.id]) {
          toLine[l.id] = d;
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  const data = { group, enter, toLine, reach, cache: new Map() };
  known.set(net, data);
  return data;
}

/** Blocks crossing either carriageway as long as any part of the body sweeps it. */
function overlap(a: Box, b: Box): boolean {
  const x = b.x - a.x;
  const y = b.y - a.y;
  const far = a.half + b.half + a.side + b.side;
  if (Math.abs(x) > far || Math.abs(y) > far || Math.abs(a.z - b.z) >= LEVELS_APART) return false;
  // Separating axes of the two oriented bodies.
  const cos = Math.abs(a.ux * b.ux + a.uy * b.uy);
  const sin = Math.abs(a.ux * b.uy - a.uy * b.ux);
  return Math.abs(x * a.ux + y * a.uy) <= a.half + b.half * cos + b.side * sin &&
    Math.abs(y * a.ux - x * a.uy) <= a.side + b.half * sin + b.side * cos &&
    Math.abs(x * b.ux + y * b.uy) <= b.half + a.half * cos + a.side * sin &&
    Math.abs(y * b.ux - x * b.uy) <= b.side + a.half * sin + a.side * cos;
}

/** The interval of each path that occupies the other. */
function conflict(a: Movement, b: Movement): { enter: number; leave: number } {
  const cached = a.conflicts.get(b);
  if (cached !== undefined) return cached;
  const first = { enter: Infinity, leave: -Infinity };
  const second = { ...first };
  // A bus turning into a narrow road can swing into the opposite lane,
  // further up it than the ordinary stop line. Include the waiting area
  // of that approach, but never count two drivers waiting behind lines.
  const startA = b.long && !b.straight && a.entry !== b.entry ? 0 : a.line;
  const startB = a.long && !a.straight && a.entry !== b.entry ? 0 : b.line;
  for (let i = startA; i < a.boxes.length; ++i) {
    for (let j = i < a.line ? b.line : startB; j < b.boxes.length; ++j) {
      if (overlap(a.boxes[i], b.boxes[j])) {
        first.enter = Math.min(first.enter, (i - a.line) * SAMPLE);
        first.leave = (i - a.line + 1) * SAMPLE;
        second.enter = Math.min(second.enter, (j - b.line) * SAMPLE);
        second.leave = Math.max(second.leave, (j - b.line + 1) * SAMPLE);
      }
    }
  }
  a.conflicts.set(b, first);
  b.conflicts.set(a, second);
  return first;
}

/** The path around the line until the back of the vehicle is past the last crossing. */
function movement(net: RoadNet, request: Approach, { group, cache, reach }: Crossings): Movement {
  const { vehicle: v, entry } = request;
  let link = entry;
  let lane = request.lane;
  let key = v.kind + ':' + link.id + '.' + lane;
  const route: [Link, number][] = [];
  for (let i = request.index + 1; i <= CONFIG.driving.trail; i++) {
    if (i < 0) {
      link = net.links[v.trail[-1 - i]];
      lane = v.trailLanes[-1 - i];
    } else if (i === 0) {
      link = net.links[v.link];
      lane = v.entered;
    } else {
      const at = v.routeAt + i - 1;
      const c = net.leadsTo(link, lane, v.route[at]);
      if (!c) break;
      lane = c.link === v.route[at] ? entryLane(net, c, lane, v.route, at + 1, v.stopLink, v.length) : net.landingLane(c, lane);
      link = net.links[c.link];
    }
    key += ':' + link.id + '.' + lane;
    route.push([link, lane]);
    if (group[link.to] !== group[entry.to]) break;
  }
  const cached = cache.get(key);
  if (cached) return cached;
  const path = new LanePath(net);
  path.add(entry, request.lane, 0);
  const line = entry.len - entry.hold;
  let exit = entry.len;
  for (const [out, into] of route) {
    exit = path.end;
    path.add(out, into, exit);
  }
  path.close();
  const boxes: Box[] = [];
  const p = { x: 0, y: 0, z: 0 };
  const u = { ...p };
  const before = entry.lanes === 1 && entry.opposing === 1 ? Math.floor(Math.min(SIGNAL.zone, line) / SAMPLE) : 0;
  for (let d = -before * SAMPLE; d <= exit - line + v.length + reach; d += SAMPLE) {
    path.rear(line + d - v.rearAxle, v.halfSpan, p, u);
    const length = Math.hypot(u.x, u.y) || 1;
    const ux = u.x / length;
    const uy = u.y / length;
    const ahead = v.rearAxle - v.length / 2;
    // Extend the ends to cover the half sample either side.
    boxes.push({ x: p.x + ahead * ux, y: p.y + ahead * uy, z: p.z + ahead * u.z, ux, uy,
      half: (v.length + SAMPLE) / 2, side: RULE.widths[v.kind] / 2 });
  }
  const angle = angleDiff(link.headIn, entry.headOut);
  const move = { entry, left: angle > RUNS_ON, straight: Math.abs(angle) < RUNS_ON, exit: link, lane,
    direct: route.length === 1, long: wideSwing(v), line: before, boxes, conflicts: new Map() };
  cache.set(key, move);
  return move;
}

/** Who has the junction first. Ties have one order for the whole crossing. */
function order(a: Request, b: Request): number {
  return a.priority - b.priority || a.score - b.score || a.distance - b.distance || a.vehicle.id - b.vehicle.id;
}

/** A wheelbase longer than the turn radius used by the smaller vehicles. */
function wideSwing(v: Vehicle): boolean {
  return v.halfSpan > CONFIG.driving.turnRadius * Math.SQRT2;
}

type Stops = (vehicle: Vehicle, link: Link, distance: number) => boolean;

/** A long vehicle needs the full width of some narrow exits. Someone
 * arriving at red who sees it coming leaves room. If the space is
 * occupied, clear that queue first and keep newcomers out of the gap
 * once the turn is waiting. Otherwise a fresh queue can fill the space
 * again before every green. */
function leaveRoom(net: RoadNet, data: Crossings, turn: Approach, car: Approach, red: boolean, holds: Map<Vehicle, number>): void {
  const b = movement(net, car, data);
  const a = movement(net, turn, data);
  const space = conflict(b, a).enter;
  if (space >= 0) return;
  const room = car.distance + space;
  if (room < 0) {
    if (red && turn.distance >= 0) holds.set(turn.vehicle, turn.distance);
    return;
  }
  const v = car.vehicle;
  if (red || (turn.distance <= FOLLOW.minGap && turn.vehicle.stuck > 0 && v.v * v.v / (2 * FOLLOW.hardest) <= room + SIGNAL.short)) {
    holds.set(v, room);
  }
}

/** Stop lines still to wait at, in metres ahead of the front bumper. */
export function crossingHolds(net: RoadNet, vehicles: readonly Vehicle[], stops: Stops): Map<Vehicle, number> {
  const data = known.get(net) ?? crossings(net);
  const { reach, group, enter, toLine } = data;
  const requests = new Map<number, Request[]>();
  const holds = new Map<Vehicle, number>();
  const turns = new Map<number, Approach>();
  const red: Approach[] = [];
  const add = (vehicle: Vehicle, entry: Link, lane: number, index: number, distance: number): void => {
    const key = enter[entry.id];
    let list = requests.get(key);
    if (!list) requests.set(key, list = []);
    // Only the first in each lane can enter. A whole queue has no claim
    // on the space ahead of someone crossing in the other direction.
    if (distance >= 0) {
      for (let i = list.length - 1; i >= 0; --i) {
        const prior = list[i];
        if (prior.distance < 0 || prior.entry !== entry) continue;
        if (prior.lane !== lane) {
          // Two turning lanes that have only just sprung from one still
          // share pavement. The leader cannot wait for its own follower.
          const front = distance < prior.distance ? vehicle : prior.vehicle;
          const rear = entry.len - entry.hold - Math.min(distance, prior.distance) - front.length;
          if (!entry.twins[lane].some(t => t.link === entry.id && t.lane === prior.lane && rear < t.until)) continue;
        }
        if (distance >= prior.distance) return;
        list.splice(i, 1);
      }
    }
    const request: Request = { vehicle, entry, lane, index, distance, priority: 0, score: -Infinity };
    list.push(request);
    if (index < 0 && wideSwing(vehicle)) {
      const out = net.links[vehicle.link];
      if (out.lanes === 1 && out.opposing === 1 && (net.connection(entry.id, out.id)?.turn ?? 0) < -RUNS_ON) turns.set(out.edge, request);
    }
  };
  for (const v of vehicles) {
    const current = net.links[v.link];
    // The vehicle's rear can still be sweeping a lane after its front
    // bumper has left the junction. Trace back to the original approach.
    if (group[current.from] >= 0 && (v.s <= reach + v.length || group[current.from] === group[current.to])) {
      let past = v.s;
      for (let i = 0; i < v.trail.length; ++i) {
        const previous = net.links[v.trail[i]];
        if (enter[previous.id] >= 0) {
          add(v, previous, v.trailLanes[i], -i - 1, -past - previous.hold);
          break;
        }
        if (group[previous.to] < 0) break;
        past += previous.len;
      }
    }
    if (v.gone || v.stoppedUntil >= 0) continue;
    // Several short links may stand between here and the line.
    let link = current;
    let lane = v.lane;
    let end = link.len - v.s;
    // A bus may still be behind another vehicle in the queue for its
    // turn when someone on the road it is turning into comes up to red.
    if (wideSwing(v) && enter[link.id] >= 0 && end - link.hold < CONFIG.driving.merge.file) {
      const c = net.connection(link.id, v.route[v.routeAt]);
      if (c && c.turn < -RUNS_ON) {
        const out = net.links[c.link];
        const distance = end - link.hold;
        if (out.lanes === 1 && out.opposing === 1 && distance < (turns.get(out.edge)?.distance ?? Infinity)) {
          turns.set(out.edge, { vehicle: v, entry: link, lane, index: 0, distance });
        }
      }
    }
    const look = Math.max(SIGNAL.zone + v.v * RULE.look, stoppingDistance(FOLLOW, v.v) + v.v * CONFIG.dt);
    // Skip the lane-by-lane search only when even the shortest route
    // cannot reach a line. Allow a metre for sums taken in reverse.
    if (end + toLine[current.id] > look + reach + 1) continue;
    for (let i = 0; end <= look + reach && i < CONFIG.driving.trail; ++i) {
      if (link.id === v.stopLink && lane === link.lanes - 1 && (i || v.stopS > v.s)) break;
      if (link.signal && enter[link.id] < 0 && stops(v, link, end - link.hold)) break;
      if (enter[link.id] >= 0) {
        const distance = end - link.hold;
        if (distance <= look) {
          if (distance < 0 || !link.signal || !stops(v, link, distance)) add(v, link, lane, i, distance);
          else if (link.lanes === 1 && link.opposing === 1) red.push({ vehicle: v, entry: link, lane, index: i, distance });
        }
        break;
      }
      const at = v.routeAt + i;
      const c = net.leadsTo(link, lane, v.route[at]);
      if (!c) break;
      lane = c.link === v.route[at] ? entryLane(net, c, lane, v.route, at + 1, v.stopLink, v.length) : net.landingLane(c, lane);
      link = net.links[c.link];
      end += link.len;
    }
  }
  for (const car of red) {
    const turn = turns.get(car.entry.edge);
    if (turn) leaveRoom(net, data, turn, car, true, holds);
  }
  const run = { t: 0, v: 0 };
  for (const list of requests.values()) {
    if (list.length < 2 && !turns.size) continue;
    for (const r of list) {
      const turn = turns.get(r.entry.edge);
      if (turn && r.distance >= 0 && r.entry.signal) leaveRoom(net, data, turn, r, false, holds);
      if (list.length < 2) continue;
      r.move = movement(net, r, data);
      if (r.distance < 0) continue;
      const v = r.vehicle;
      freeRun(FOLLOW, r.distance, v.v, v.keenness * r.entry.speed, run);
      // Keep priority once a driver is too close to stop comfortably or
      // has just pulled away from the line and reset the stationary timer.
      r.priority = v.stuck === 0 && v.v > 0 && r.distance < Math.max(v.v * v.v / (2 * FOLLOW.brake), FOLLOW.minGap) ? 2 : 3;
      r.score = run.t + (r.move.left ? RULE.gap : 0) - (r.entry.junction >= 0 ? 0 : RULE.lane * r.entry.lanes) -
        Math.max(0, v.stuck - RULE.patience);
    }
    // The nose of a long turn would strike someone already inside its
    // swept path. Let that driver out first.
    for (const turn of list) {
      if (turn.distance < 0 || !turn.move?.long || turn.move.straight) continue;
      for (const r of list) {
        if (r.distance >= 0 && r.entry !== turn.entry && r.distance + conflict(r.move!, turn.move).enter < 0) r.priority = 1;
      }
    }
    list.sort(order);
    for (let i = 1; i < list.length; ++i) {
      const mine = list[i];
      if (mine.distance < 0) continue;
      for (let j = 0; j < i; ++j) {
        const other = list[j];
        if (other.vehicle === mine.vehicle) continue;
        const a = other.move!, b = mine.move!;
        // A held vehicle normally leaves the way open to everyone else.
        // Keep its place in a queue for the same lane after a long wait.
        // A truck needs a larger opening than the cars beside it.
        if (other.distance >= 0 && holds.has(other.vehicle) &&
          (other.vehicle.stuck < RULE.patience || a.exit !== b.exit || a.lane !== b.lane)) continue;
        if (a.exit === b.exit) {
          // Don't follow a crawling queue into the junction until it
          // leaves room for the whole vehicle on the far side. Otherwise
          // the cross street never gets a gap between successive tails.
          const lead = other.vehicle;
          if (a.lane === b.lane && other.distance < 0) {
            const v = mine.vehicle;
            const room = mine.entry.hold + v.length + FOLLOW.minGap;
            // At consecutive junctions the leader may still be moving
            // when a truck commits. If they cannot both wait at the
            // next line, the trailer would shut the crossing behind it.
            const short = b.long && b.exit.hold > 0 && b.exit.len - b.exit.hold - SIGNAL.short < room + lead.length;
            if ((short || lead.v < FOLLOW.slowest) && (lead.link !== a.exit.id || lead.s - lead.length < room)) {
              // On a bend the truck's nose can swing across the opposing
              // lane before the axle reaches the line. Leave a nose length
              // to the junction if the driver can still stop comfortably.
              let line = mine.distance;
              if (short && mine.entry.opposing) {
                const stop = SIGNAL.short + v.v * v.v / (2 * FOLLOW.brake);
                line = Math.min(line, Math.max(stop, line + mine.entry.hold - v.rearAxle));
              }
              holds.set(v, Math.min(line, holds.get(v) ?? Infinity));
              break;
            }
          }
          // On a short approach, two adjacent lanes can take the
          // same right turn even if only one feeds the exit in the
          // merge table. Reserve the turn for one of them at a time.
          if (other.entry === mine.entry && (other.lane === mine.lane || a.straight && b.straight)) continue;
          if (a.lane === b.lane && a.direct && b.direct && !a.left && !b.left &&
            (other.entry !== mine.entry || a.straight || b.straight)) continue;
        }
        const remaining = other.distance + conflict(a, b).leave;
        if (remaining <= 0) continue;
        if (other.distance < 0 && other.vehicle.v > 0 && other.vehicle.accel >= -FOLLOW.brake) {
          const v = mine.vehicle;
          freeRun(FOLLOW, Math.max(0, mine.distance + conflict(b, a).enter), v.v, v.keenness * mine.entry.speed, run);
          if (run.t > remaining / other.vehicle.v + FOLLOW.reaction) continue;
        }
        const room = mine.distance + Math.min(0, conflict(b, a).enter);
        holds.set(mine.vehicle, Math.min(room, holds.get(mine.vehicle) ?? Infinity));
        break;
      }
    }
  }
  return holds;
}
