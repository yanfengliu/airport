// A case occupies a place on a conveyor, including while waiting at a merge.
// Its reservation follows the belt, never the tangent of the next bend.
import {
  buildPath3D, samplePath3DInto, type BhsHall, type Path3D, type Pt3, type SampledPose,
} from '../../shared/baggage-network.ts';
import { CONFIG } from '../config.ts';
import { MakeUpSchedule, makeUpPose, type MakeUpRun } from './make-up.ts';
import type { TrackedLogisticsBag } from './baggage-logistics.ts';

/** Offsets along the actual connected path, in metres. */
interface Track {
  code: number;
  path: Path3D;
  gates: number[];
  lanes: number;
  longest: number;
  reader: number;
  encodeAt: number;
  split: number;
  merge: number;
  review: number;
  search: number;
  sorter: number;
}

const { beltSpacing, conveyorSpeed, mergeSpacing, makeUpSpeed } = CONFIG.baggageLogistics;
const clearanceSq = beltSpacing * beltSpacing;
const tracks = new WeakMap<BhsHall, Map<number, Track>>();

function nearest(points: Pt3[], p: Pt3): number {
  let index = 0, best = Infinity;
  for (let i = 0; i < points.length; i++) {
    const dist = (p.x - points[i].x) ** 2 + (p.y - points[i].y) ** 2;
    if (dist < best) { best = dist; index = i; }
  }
  return index;
}

/** Join the conveyors where they physically meet. A transfer joins partway
 * along induction. An unread tag branches before the last straight. A bag
 * needing a search turns off at the console, before its return bend. */
function trackFor(b: TrackedLogisticsBag, hall: BhsHall): Track {
  const transfer = b.direction === 'transfer';
  const review = b.onScreen || b.searched;
  const lane = b.edsLane % hall.edsLanes.length;
  const key = lane * 16 + Number(transfer) + Number(b.keyed) * 2 + Number(review) * 4 + Number(b.searched) * 8;
  let known = tracks.get(hall);
  if (!known) { known = new Map(); tracks.set(hall, known); }
  const found = known.get(key);
  if (found) return found;

  const { induction, transferBelt, encodeSpur, mainConnect, tsaScreenSpur, tsaSearchSpur } = hall;
  const points: Pt3[] = [];
  let length = 0;
  const add = (p: Pt3) => {
    const prev = points.at(-1);
    if (prev) {
      const step = Math.hypot(p.x - prev.x, p.y - prev.y, p.h - prev.h);
      if (step < 1e-6) return;
      length += step;
    }
    points.push(p);
  };
  if (transfer) transferBelt.pts.forEach(add);
  else add(induction.pts[0]);
  const feed = transferBelt.pts.at(-1)!;
  const feedAt = transfer ? length : Math.hypot(feed.x - points[0].x, feed.y - points[0].y);
  add(encodeSpur.pts[0]);
  const reader = length;
  const straight = induction.length - induction.cum[1];
  const encodeAt = .14 * reader / (reader + straight);
  if (b.keyed) encodeSpur.pts.forEach(add);
  add(induction.pts.at(-1)!);
  const split = length;
  hall.edsLanes[lane].pts.forEach(add);
  const merge = length;
  let screenAt = Infinity, searchAt = Infinity;
  if (review) {
    add(tsaScreenSpur.pts[0]);
    screenAt = length;
    if (b.searched) {
      const turn = nearest(tsaScreenSpur.pts, tsaSearchSpur.pts[0]);
      tsaScreenSpur.pts.slice(0, turn + 1).forEach(add);
      add(tsaSearchSpur.pts[0]);
      searchAt = length;
      tsaSearchSpur.pts.forEach(add);
    } else tsaScreenSpur.pts.forEach(add);
  } else {
    mainConnect.pts.forEach(add);
  }
  const sorter = length;
  hall.sorterLoop.pts.forEach(add);
  const path = buildPath3D(points);
  const end = encodeSpur.pts.at(-1)!, fork = induction.pts.at(-1)!;
  const outlet = Math.hypot(end.x - fork.x, end.y - fork.y);
  const reclaim = tsaScreenSpur.length - tsaScreenSpur.cum[tsaScreenSpur.pts.length - 2];
  // The long search returns through the short review's last turn.
  // Use their common transverse station, before they run side by side
  // closer than a case width. Otherwise each belt can trap the other.
  const takeoff = tsaSearchSpur.pts[0], endReview = tsaScreenSpur.pts.at(-1)!;
  const depth = (takeoff.y - endReview.y) * Math.cos(hall.heading)
    - (takeoff.x - endReview.x) * Math.sin(hall.heading);
  const rejoin = review ? sorter - reclaim - depth : Infinity;
  const gates = [feedAt, split - outlet, merge, sorter - reclaim, sorter, rejoin];
  const track = {
    code: key, path, gates, lanes: hall.edsLanes.length, longest: Math.max(...hall.edsLanes.map(l => l.length)),
    reader, encodeAt, split, merge, review: screenAt, search: searchAt, sorter,
  };
  known.set(key, track);
  return track;
}

/** Keep the scheduled work and sort completion times. Only delay an
 * individual motion when its planned position is still occupied. */
function demand(track: Track, keyed: boolean, u: number): number {
  let start = .14;
  const { reader, encodeAt, split, review, search, sorter, path } = track;
  if (keyed) {
    if (u < encodeAt) return reader * u / encodeAt;
    start = .34;
    if (u < start) return reader + (split - reader) * (u - encodeAt) / (start - encodeAt);
  } else if (u < start) return u * split / start;
  if (review === Infinity) {
    if (u < .82) return split + (sorter - split) * (u - start) / (.82 - start);
    return sorter + (path.length - sorter) * (u - .82) / .18;
  }
  if (u < .50) return split + (review - split) * (u - start) / (.50 - start);
  if (search === Infinity) return review + (sorter - review) * (u - .50) / .50;
  if (u < .66) return review + (search - review) * (u - .50) / .16;
  return search + (sorter - search) * (u - .66) / .34;
}

export interface ScreeningProgress {
  track: Track;
  distance: number;
  wanted: number;
  time: number;
  step: number;
  active: boolean;
  priority: number;
  queuedAt: number;
  crossing?: {
    hall: BhsHall;
    run: MakeUpRun;
    pier: number;
    entry: number;
    island: number;
    pick: number;
  };
}

export function planScreening(b: TrackedLogisticsBag, hall: BhsHall, u: number, elapsed: number, now: number, init: boolean): void {
  const track = trackFor(b, hall);
  const f = b.screening ??= {
    track, distance: 0, wanted: 0, time: -Infinity, step: 0, active: false, priority: 0, queuedAt: Infinity,
  };
  const dt = now - f.time;
  f.wanted = demand(track, b.keyed, u);
  const entering = init || f.track.code !== track.code || dt > CONFIG.dt + 1e-6 || dt < 0;
  if (entering) {
    f.distance = elapsed <= CONFIG.dt ? 0 : f.wanted;
    f.active = false;
  }
  if (entering || f.distance >= track.merge) f.queuedAt = Infinity;
  if (f.distance >= track.merge - mergeSpacing - 1e-5 && f.distance < track.merge)
    f.queuedAt = Math.min(f.queuedAt, now);
  f.track = track;
  f.step = entering ? 0 : dt * conveyorSpeed;
  f.time = now;
  // Order the three paths by distance to the common merge. An occupied
  // slot takes precedence over someone waiting to enter the room.
  f.priority = f.distance < track.split ? f.distance - track.split - track.longest
    : f.distance < track.merge ? f.distance - track.merge
    : f.distance < track.sorter ? 1 + (f.distance - track.merge) / (track.sorter - track.merge)
    : 2 + (f.distance - track.sorter) % (track.path.length - track.sorter);
  b.onBelt = true;
  b.zone = 'baggage';
  b.workerId = null;
}

const approaches = new WeakMap<BhsHall, MakeUpRun[]>();

/** Allow a direct case already circling the sorter to take its own
 * feed on the last approach. This read-only estimate never reserves
 * the handler. Replace it with the real booking as soon as available. */
export function approachCrossing(b: TrackedLogisticsBag, hall: BhsHall, now: number): boolean {
  const f = b.screening;
  if (!f?.active || b.sortReadyAt < b.makeUpOpensAt || b.sortReadyAt > b.makeUpClosesAt
    || b.sortReadyAt - now > hall.sorterLoop.length / conveyorSpeed || f.distance < f.track.sorter) return false;
  if (f.crossing) return planCrossing(b, hall, f.crossing.run, now);
  let paths = approaches.get(hall);
  if (!paths) {
    paths = hall.piers.map(p => new MakeUpSchedule(hall).book(p.index, 0));
    approaches.set(hall, paths);
  }
  const pattern = paths[b.pierIndex % hall.piers.length];
  const run = { approach: pattern.approach, leaveAt: b.sortReadyAt, loopAt: b.sortReadyAt + pattern.loopAt,
    liftAt: b.sortReadyAt + pattern.liftAt };
  return planCrossing(b, hall, run, now);
}

/** A receipt can be released on a different part of the loop from its
 * planned starting point. Keep its actual position, choose the reachable
 * feed on this or the next lap and follow the booked route from there. */
export function planCrossing(b: TrackedLogisticsBag, hall: BhsHall, run: MakeUpRun, now: number): boolean {
  const f = b.screening;
  if (!f?.active || now - f.time > CONFIG.dt + 1e-6 || now < f.time) return false;
  if (!f.crossing) {
    const pier = b.pierIndex % hall.piers.length;
    const loop = hall.sorterLoop.length, turn = hall.piers[pier].sorterD;
    const ahead = f.distance - f.track.sorter;
    const laps = Math.max(0, Math.ceil((ahead - turn) / loop));
    const entry = f.track.sorter + laps * loop;
    const island = entry + run.approach.length;
    const pick = island + hall.piers[pier].belt.length / 2;
    f.crossing = { hall, run, pier, entry, island, pick };
  }
  f.crossing.run = run;
  const { island } = f.crossing;
  const belt = hall.piers[f.crossing.pier].belt;
  const ready = f.time + Math.max(0, island - f.distance) / conveyorSpeed;
  // The island is a closed loop. An early case can make complete
  // laps, then approach the handler on the last available half lap.
  const possible = Math.max(0, run.liftAt - ready) * makeUpSpeed + Math.max(0, f.distance - island);
  const loops = Math.max(0, Math.floor(possible / belt.length - .5));
  const pick = island + (.5 + Math.max(loops, Math.ceil((f.distance - island) / belt.length - .5))) * belt.length;
  f.crossing.pick = pick;
  const speed = f.distance < island ? conveyorSpeed : makeUpSpeed;
  const dt = now - f.time;
  f.step = dt * speed;
  f.wanted = f.distance + f.step;
  if (f.distance >= island && run.liftAt > f.time) {
    f.wanted = Math.min(f.wanted, f.distance + (pick - f.distance) * dt / (run.liftAt - f.time));
  }
  if (f.distance < island && f.wanted > island) {
    f.wanted = island + (f.wanted - island) * makeUpSpeed / conveyorSpeed;
  }
  f.time = now;
  const t = f.track;
  f.priority = f.distance < t.merge ? f.distance - t.merge
    : f.distance < t.sorter ? 1 + (f.distance - t.merge) / (t.sorter - t.merge)
    : f.distance < f.crossing.entry ? 2 + (f.distance - t.sorter) % (t.path.length - t.sorter)
    : f.distance < island ? 2 + t.path.length - t.sorter + f.distance - f.crossing.entry
    : 2 + 2 * (t.path.length - t.sorter) + (f.distance - island) % belt.length;
  b.onBelt = true;
  b.zone = 'baggage';
  b.workerId = null;
  return true;
}

/** Earliest feasible pickup at the next pass of the handler. If a queue
 * has left the feed behind, the handler must not take a remote case. */
export function earliestPickup(f: ScreeningProgress): number {
  const c = f.crossing!;
  const belt = c.hall.piers[c.pier].belt;
  const before = Math.max(0, c.island - f.distance);
  const after = Math.max(0, f.distance - c.island);
  const pass = Math.max(0, Math.ceil((after - 1e-6) / belt.length - .5));
  return f.time + before / conveyorSpeed + ((pass + .5) * belt.length - after) / makeUpSpeed;
}

function pathDistance(t: Track, d: number): number {
  return d < t.sorter ? d : t.sorter + (d - t.sorter) % (t.path.length - t.sorter);
}

const pose: SampledPose = { x: 0, y: 0, h: 0, heading: 0, pitch: 0 };
function sample(f: ScreeningProgress, d: number): void {
  const end = f.crossing;
  if (end && d >= end.entry) {
    const time = d < end.island
      ? end.run.leaveAt + (d - end.entry) / conveyorSpeed
      : end.run.loopAt + (d - end.island) / makeUpSpeed;
    makeUpPose(end.hall, end.pier, end.run, time, pose);
  } else samplePath3DInto(f.track.path, pathDistance(f.track, d), pose);
}

export function placeScreening(b: TrackedLogisticsBag, distance: number, fresh: boolean): void {
  const f = b.screening!;
  const { reader, split, review, search, sorter } = f.track;
  sample(f, distance);
  b.x = pose.x; b.y = pose.y; b.h = pose.h;
  b.heading = pose.heading; b.pitch = pose.pitch;
  b.cosH = pose.cosH!; b.sinH = pose.sinH!;
  f.distance = distance;
  if (fresh) {
    b.px = b.x; b.py = b.y; b.ph = b.h;
    b.pheading = b.heading; b.ppitch = b.pitch;
  }
  if (f.crossing && distance >= f.crossing.entry) {
    // A screening path marks the nominal rubber belt surface. The
    // island uses the actual roller height for both interpolation ends.
    if (b.stage !== 'makeUpBelt') b.ph = b.h;
    b.stage = 'makeUpBelt';
    return;
  }
  b.stage = distance >= sorter ? 'sorterLoop'
    : distance >= search ? 'tsaSearch'
    : distance >= review ? 'tsaScreen'
    : distance >= split ? 'edsScanner'
    : b.keyed && distance >= reader ? 'manualEncode'
    : b.direction === 'transfer' ? 'transferBelt' : 'atrPortal';
}

// Positions at the beginning of this tick. Two cases can each travel
// one step towards one another, so look one maximum step beyond each end.
const stepLength = CONFIG.dt * conveyorSpeed;
const cell = 2 * mergeSpacing + stepLength;
const head = new Int32Array(1024);
const next: number[] = [];
const nearby: TrackedLogisticsBag[] = [];
const first = (i: number, j: number) => (Math.imul(i, 73856093) ^ Math.imul(j, 19349663)) & (head.length - 1);

function reserve(queue: TrackedLogisticsBag[], index: number): void {
  const b = queue[index];
  const key = first(Math.floor(b.px / cell), Math.floor(b.py / cell));
  next[index] = head[key];
  head[key] = index;
}

function neighbours(queue: TrackedLogisticsBag[], b: TrackedLogisticsBag, x: number, y: number): void {
  const i = Math.floor(x / cell), j = Math.floor(y / cell);
  nearby.length = 0;
  for (let a = i - 1; a <= i + 1; a++) for (let c = j - 1; c <= j + 1; c++) {
    for (let k = head[first(a, c)]; k >= 0; k = next[k]) {
      const other = queue[k];
      if (other === b || Math.abs(x - other.px) > cell || Math.abs(y - other.py) > cell) continue;
      nearby.push(other);
    }
  }
}

/** Both cases interpolate between their submitted poses. Test the full
 * relative segment. Clear endpoints on diverging paths are not enough. */
function clear(x: number, y: number, px: number, py: number): boolean {
  for (let i = 0; i < nearby.length; i++) {
    const b = nearby[i];
    const fx = x - b.x, fy = y - b.y;
    if (fx * fx + fy * fy < clearanceSq) return false;
    const sx = px - b.px, sy = py - b.py;
    if (sx * sx + sy * sy < clearanceSq) return false;
    const dx = fx - sx, dy = fy - sy;
    const n = dx * dx + dy * dy, dot = -(sx * dx + sy * dy);
    if (dot > 0 && dot < n && sx * sx + sy * sy - dot * dot / n < clearanceSq) return false;
  }
  return true;
}

function order(a: TrackedLogisticsBag, b: TrackedLogisticsBag): number {
  const p = a.screening!, q = b.screening!;
  // Finish placing cases already on a belt before admitting a new one.
  // A queued case with an unread tag has farther to go than its
  // neighbours. Comparing distances at admission would starve that spur.
  if (p.active !== q.active) return Number(q.active) - Number(p.active);
  if (!p.active) {
    if (!p.distance && !q.distance) return a.sortReadyAt - b.sortReadyAt || a.id - b.id;
    if (!p.distance || !q.distance) return p.distance ? -1 : 1;
  }
  const sameLimit = Math.abs(q.priority - p.priority) < 1e-5;
  return (sameLimit ? p.queuedAt - q.queuedAt : q.priority - p.priority)
    || a.sortReadyAt - b.sortReadyAt || a.id - b.id;
}

/** A single lane owns the last part of the fan-in at any instant.
 * Without this, opposite approaches can box each other in at the nose. */
function candidate(b: TrackedLogisticsBag, backlog: boolean): number {
  const f = b.screening!, { merge, path } = f.track;
  const margin = mergeSpacing;
  const d = f.distance;
  const { gates, split, sorter, review, reader } = f.track;
  let target = f.wanted;
  const passage = d < split + margin && (!b.keyed || d < reader + margin || d > split - margin)
    || d >= merge - margin && d < Math.min(sorter, review) + margin;
  const pushed = nearby.some(other => {
    const x = b.x - other.x, y = b.y - other.y;
    return x * x + y * y < margin * margin && x * b.cosH + y * b.sinH > 0;
  });
  if (f.crossing && d >= f.crossing.entry) {
    // Give either the returning or the new case the whole transfer
    // square. Two half-arrivals would block both belts.
    const exit = f.crossing, belt = exit.hall.piers[exit.pier].belt;
    const direct = d < exit.island;
    const gap = direct ? exit.island - d : belt.length - (d - exit.island) % belt.length;
    if (gap <= margin + f.step) for (const other of nearby) {
      const of = other.screening!, cross = of.crossing;
      if (!cross || cross.pier !== exit.pier || direct === (of.distance < cross.island)) continue;
      const ahead = !direct ? cross.island - of.distance : belt.length - (of.distance - cross.island) % belt.length;
      if (ahead < margin - 1e-6 && ahead < gap) return d + Math.max(0, gap - margin);
    }
    return f.wanted;
  }
  const capacity = Math.floor((path.length - sorter - 2 * margin) / beltSpacing);
  const full = (occupancy.get(b.hallId) ?? 0) >= capacity;
  if (d >= sorter) {
    // The return meets fresh cases at right angles. Once either has
    // entered the square, the other waits outside until it is clear.
    const remaining = path.length - pathDistance(f.track, d);
    if (remaining < margin + f.step) for (const other of nearby) {
      const o = other.screening!, gap = o.track.sorter - o.distance;
      if (gap > 0 && gap <= margin + 1e-6 && gap <= remaining + 1e-6 && (gap < margin - 1e-6 || !full))
        return d + Math.max(0, remaining - margin);
    }
    return d + f.step;
  }
  // Leave clearance for a return through the right-angle transfer.
  if (!f.crossing && full && d <= sorter - margin + 1e-6 && d + f.step >= sorter - margin) {
    return Math.max(d, sorter - margin);
  }
  if (d > target) target = d + (path.length - d) / Math.max(1, (b.sortReadyAt - f.time) / CONFIG.dt);
  if (passage && (pushed || d >= merge - margin || d > f.wanted)) target = Math.max(target, d + f.step);
  // When the inlet is backed up, release the encode spur at belt
  // speed. Otherwise long inspection paths can miss the downstream merge.
  if (backlog && b.keyed && d >= reader && d < merge) target = d + f.step;
  // The scanner bank shares one outbound line. Meter waiting feeds
  // evenly until the nose of one lane has permission to continue.
  if (pushed && d < merge) target = Math.max(target, d + f.step / f.track.lanes);
  if (pushed && d >= merge && d < sorter) target = Math.max(target, d + f.step);
  if (d >= merge - margin && (d < Math.min(sorter, review) + 2 * margin || d >= sorter - 2 * margin)) target = d + f.step;
  // Meter the transfer, encode return, EDS fan-in, inspection return,
  // recirculation and the additional search-to-review merge.
  for (let k = 0; k < gates.length; k++) {
    const gate = gates[k];
    if (d >= gate || d + f.step < gate - margin) continue;
    for (const other of nearby) {
      const o = other.screening!;
      let lead = o.distance - o.track.gates[k];
      if (k === 4) lead = pathDistance(o.track, o.distance) - o.track.path.length;
      const timeout = k === 2 && Number.isFinite(o.track.review) ? o.track.review - o.track.merge + 2 * margin : 0;
      if (lead > -margin + 1e-6 && lead < timeout && (lead > d - gate || lead === d - gate && other.id < b.id)) {
        target = Math.min(target, gate - margin);
        break;
      }
    }
  }
  return Math.min(path.length, Math.max(d, Math.min(d + f.step, target)));
}

const backlogs = new Set<string>();
const occupancy = new Map<string, number>();

export function advanceScreening(
  queue: TrackedLogisticsBag[],
  available: (x: number, y: number, h: number) => boolean,
): void {
  head.fill(-1);
  queue.sort(order);
  backlogs.clear();
  occupancy.clear();
  for (let i = 0; i < queue.length; i++) {
    const f = queue[i].screening!;
    if (f.active) {
      reserve(queue, i);
      if (f.distance >= f.track.sorter && (!f.crossing || f.distance < f.crossing.entry
        + f.crossing.hall.piers[f.crossing.pier].sorterD)) {
        occupancy.set(queue[i].hallId, (occupancy.get(queue[i].hallId) ?? 0) + 1);
      }
    }
    else if (f.step > 0) backlogs.add(queue[i].hallId);
  }
  for (let i = 0; i < queue.length; i++) {
    const b = queue[i], f = b.screening!;
    const path = f.track.path;
    if (!f.active) {
      // If the airport opens mid-journey, fill in running order. Backing
      // up is allowed here only before the first ever submitted position.
      let d = f.distance;
      for (;;) {
        samplePath3DInto(path, pathDistance(f.track, d), pose);
        neighbours(queue, b, pose.x, pose.y);
        const availableGate = f.track.gates.every((gate, k) => {
          if (d <= gate - mergeSpacing || d >= gate) return true;
          return nearby.every(other => {
            const o = other.screening!, lead = o.distance - o.track.gates[k];
            return lead <= -mergeSpacing || lead >= 0;
          });
        });
        if (availableGate && available(pose.x, pose.y, pose.h) && clear(pose.x, pose.y, pose.x, pose.y)) {
          placeScreening(b, d, true);
          f.active = true;
          reserve(queue, i);
          break;
        }
        if (d === 0) {
          placeScreening(b, 0, true);
          break;
        }
        d = Math.max(0, d - beltSpacing);
      }
      continue;
    }
    neighbours(queue, b, b.px, b.py);
    // The start pose remains reserved. Bisect the requested movement
    // down to millimetres if the case ahead advanced only partway.
    let low = f.distance, high = candidate(b, backlogs.has(b.hallId));
    let d = high;
    for (;;) {
      sample(f, d);
      if (available(pose.x, pose.y, pose.h) && clear(pose.x, pose.y, b.px, b.py)) {
        low = d;
        if (d === high) break;
      } else high = d;
      if (high - low < .002) break;
      d = (low + high) / 2;
    }
    placeScreening(b, low, false);
  }
  nearby.length = 0;
}
