// A make-up handler takes one case at a time. Reserve the handler and
// the shared crossing at the end of early storage before releasing a case.
import {
  buildPath3D, EARLY_STORE, samplePath3DInto, storeBayOffset,
  type BhsHall, type Path3D, type SampledPose,
} from '../../shared/baggage-network.ts';
import { CONFIG } from '../config.ts';

const { conveyorSpeed, makeUpSpeed, mergeSpacing, handlerLiftSeconds, handlerReturnSeconds } = CONFIG.baggageLogistics;
const mergeD = EARLY_STORE.exit - EARLY_STORE.entry;

export interface MakeUpRun {
  approach: Path3D;
  leaveAt: number;
  loopAt: number;
  liftAt: number;
}

/** A timetable for one hall. Most cases use the plain sorter path. Only
 * build a rack route once it is used, then share it with later cases. */
export class MakeUpSchedule {
  private readonly hall: BhsHall;
  private readonly free: number[];
  private readonly crossings: number[] = [];
  private readonly paths = new Map<number, Path3D>();

  constructor(hall: BhsHall) {
    this.hall = hall;
    this.free = hall.piers.map(() => -Infinity);
  }

  private approach(index: number, lane: number, slot: number): Path3D {
    const { piers, sorterLoop, ebsLanes, heading, h } = this.hall;
    const key = index + piers.length * (lane < 0 ? 0 : 1 + slot * ebsLanes.length + lane);
    const cached = this.paths.get(key);
    if (cached) return cached;
    const pier = piers[index];
    const pts = [];
    const surface = h + EARLY_STORE.roller;
    if (lane >= 0) {
      const [, , end, exit] = ebsLanes[lane].pts;
      const setback = EARLY_STORE.exit - EARLY_STORE.u - storeBayOffset(slot % EARLY_STORE.depth);
      const rise = slot < EARLY_STORE.depth ? 0 : EARLY_STORE.deck - EARLY_STORE.roller;
      // Leave an upper shelf horizontally. Lower the platform where
      // the frame ends, before the cross transfer to the sorter.
      pts.push({ x: end.x - Math.cos(heading) * setback, y: end.y - Math.sin(heading) * setback, h: surface + rise });
      pts.push({ x: end.x, y: end.y, h: surface + rise });
      pts.push({ ...end, h: surface }, { ...exit, h: surface });
    } else pts.push({ ...sorterLoop.pts[0], h: surface });
    for (let i = 1; sorterLoop.cum[i] < pier.sorterD - 1e-5; i++) pts.push({ ...sorterLoop.pts[i], h: surface });
    for (const p of pier.feed.pts) pts.push({ ...p, h: surface });
    const path = buildPath3D(pts);
    this.paths.set(key, path);
    return path;
  }

  book(index: number, readyAt: number, lane = -1, slot = -1): MakeUpRun {
    const pier = this.hall.piers[index];
    const approach = this.approach(index, lane, slot);
    const after = (pier.sorterD - mergeD + pier.feed.length) / conveyorSpeed;
    const before = approach.length / conveyorSpeed - after;
    const onLoop = pier.belt.length / (2 * makeUpSpeed);
    let cross = Math.max(readyAt + before, this.free[index] - after - onLoop);
    const gap = mergeSpacing / conveyorSpeed;
    // The next bag may have a shorter run or a different handler. Fill
    // the available gap instead of holding every belt for the longest run.
    const slots = this.crossings;
    while (slots.length && slots[0] + gap < readyAt) slots.shift();
    let i = 0;
    while (i < slots.length && slots[i] < cross + gap) {
      cross = Math.max(cross, slots[i++] + gap);
    }
    slots.splice(i, 0, cross);
    const loopAt = cross + after;
    const liftAt = loopAt + onLoop;
    this.free[index] = liftAt + handlerLiftSeconds + handlerReturnSeconds;
    return { approach, leaveAt: Math.max(readyAt, cross - before), loopAt, liftAt };
  }

  /** Overflow can take a newly available shelf without losing its
   * crossing or its handler. Do not reroute a case already on its way. */
  fromShelf(run: MakeUpRun, index: number, lane: number, slot: number, now: number): boolean {
    const approach = this.approach(index, lane, slot);
    const leaveAt = run.loopAt - approach.length / conveyorSpeed;
    if (leaveAt < now || run.leaveAt <= now) return false;
    run.approach = approach;
    run.leaveAt = leaveAt;
    return true;
  }
}

export function makeUpDistance(run: MakeUpRun, time: number): number {
  return time < run.loopAt
    ? Math.max(0, (time - run.leaveAt) * conveyorSpeed)
    : (time - run.loopAt) * makeUpSpeed;
}

/** Keep a case flat on the lift and cross tables. Only the curves of
 * the final island turn it. A missed case circles the closed part. */
export function makeUpPose(hall: BhsHall, index: number, run: MakeUpRun, time: number, out: SampledPose): void {
  const d = makeUpDistance(run, time);
  if (time < run.leaveAt) {
    // Working back from the booked entry puts a waiting case on the
    // moving return, even when it needs another lap in a busy period.
    const loop = hall.sorterLoop;
    const remaining = (run.leaveAt - time) * conveyorSpeed;
    samplePath3DInto(loop, loop.length - remaining % loop.length, out);
    out.h = hall.h + EARLY_STORE.roller;
  } else if (time < run.loopAt) {
    samplePath3DInto(run.approach, d, out);
    out.heading = hall.heading;
    out.cosH = Math.cos(hall.heading);
    out.sinH = Math.sin(hall.heading);
  } else {
    const belt = hall.piers[index].belt;
    samplePath3DInto(belt, d % belt.length, out);
    out.h = hall.h + EARLY_STORE.roller;
    // A quarter turn on the square receiving table, ending before
    // the case reaches the rails of the loop.
    if (d < 0.4) {
      out.heading = hall.heading - Math.PI / 2 * (d / 0.4);
      out.cosH = Math.cos(out.heading);
      out.sinH = Math.sin(out.heading);
    }
  }
  out.pitch = 0;
}
