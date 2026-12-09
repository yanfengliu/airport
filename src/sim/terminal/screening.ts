// A security lane beyond its furniture: who works it and where each stands, where whoever goes
// through it stops and for how long, and the ways they all walk.
//
// Whoever is called from the line comes in by the lane's mouth and stops at a stand where an
// officer looks at their documents; puts their things on the belt, which is what they are served
// at; walks through the body scanner, hands up, or an arch; and takes their things off the belt's
// far end. Some are then gone over with a hand wand by the officer past the scanner, and some
// have a bag opened at the belt's end by the officer who watches it; and of those, now and then,
// one is held there for the police, who lead them away through the staff door. Three officers
// work a lane, then: at the documents, past the scanner, and at the belt's end; and one of the
// airport's police stands by each checkpoint.
//
// Everything is laid out in the lane's own frame: metres along the way through it and across to
// its left, from where its passenger stands at the belt (the line's server). Lanes stand
// 3 m apart, so that one lane's corridor past its scanner runs between its own belt and the next
// lane's, 1.76 m wide (src/sim/terminal/fittings.ts: checkpoint, LANE, SIZE).

import { CONFIG } from '../config.ts';
import { LANE } from './fittings.ts';
import { DOING } from './people.ts';
import type { Stop } from './queue.ts';
import type { Floor, Point, StaffWay } from './staff-doors.ts';

/** A lane: where its passenger stands at the belt, the way through it, and whether it has an arch for a body scanner. */
export interface Lane {
  x: number;
  y: number;
  heading: number;
  arch: boolean;
}

/** What each of those who work a checkpoint does there. */
export const JOB = { belt: 0, scan: 1, documents: 2, police: 3 } as const;

/** Spots of a lane, along and across from its server. */
export const SPOT = {
  /** Where whoever is called shows their documents, on the straight way from the mouth to the belt; the stand, to their left; and the officer behind it. */
  documents: [LANE.standAlong, 0],
  stand: [LANE.standAlong, LANE.stand],
  documentsOfficer: [LANE.standAlong, 1.32],
  /** Before the scanner, and in it. */
  before: [1.85, LANE.scanner],
  scanner: [LANE.scannerAlong, LANE.scanner],
  /** Past the scanner: where someone is gone over with a wand, by the officer who stands there. */
  wand: [4.45, 0.62],
  scanOfficer: [4.75, 1.28],
  /** At the belt's far end: where things are taken off it, where a bag is opened, and the way past whoever stands there. */
  collect: [5.5, 0.3],
  search: [6.4, 0.3],
  pass: [6.4, 0.95],
  /** The officer at the belt's end, on its far side (`postAt`). */
  beltOfficer: [6.6, LANE.belt - 0.9],
  /** Where the lane's further officers turn into its corridor, round the belt's end from the staff's aisle behind it. */
  corner: [6.95, LANE.scanner],
  /** Where the police come to for someone held, on the aisle by the bag being opened. */
  held: [7.4, 0.3],
} as const;

/** How far along a lane the staff's aisle behind the belts' ends runs, and the least any walk behind them keeps: clear of the ends (6.65 m) by a body's half width and more. */
export const AISLE = { along: 7.4, least: 6.9 } as const;
/** Where the police may stand by a lane, off the aisle and out of the way of whoever comes out of a lane or works one: behind the next belt's end, or the lane's own. */
const STANDS = [[8.2, 2.3], [8.2, -0.75], [8.0, 2.3], [8.0, -0.75], [8.8, 2.3], [8.8, -0.75], [9.4, 2.3], [9.4, -0.75]] as const;
/** The most points a staff way has, its door counted: what a script has steps for, walked in from outside. */
const MOST_POINTS = 5;

/** Where a spot of a lane is on the floor. */
export function laneSpot(lane: Readonly<Lane>, [a, c]: readonly [number, number]): Point {
  const [ux, uy] = [Math.cos(lane.heading), Math.sin(lane.heading)];
  return [lane.x + ux * a - uy * c, lane.y + uy * a + ux * c];
}

/** The way from one spot of a lane to another, radians from east. */
function towards(lane: Readonly<Lane>, from: readonly [number, number], to: readonly [number, number]): number {
  return lane.heading + Math.atan2(to[1] - from[1], to[0] - from[0]);
}

const S = CONFIG.screening;
const BESIDE = Math.PI / 2;

/** The stop on the way in: at the stand, turned to the officer behind it, documents held out. */
export function documentsStop(lane: Readonly<Lane>): { checkX: number; checkY: number; check: Omit<Stop, 'x' | 'y'> } {
  const [checkX, checkY] = laneSpot(lane, SPOT.documents);
  return { checkX, checkY, check: { ...S.documents, doing: DOING.show, facing: lane.heading + BESIDE } };
}

/** What whoever is served at the belt does there, and the way they face: the belt, to their right. */
export function atBelt(lane: Readonly<Lane>): { doing: number; facing: number } {
  return { doing: DOING.load, facing: lane.heading - BESIDE };
}

/**
 * The way out of a lane from the belt, short of its exit: before the scanner and into it, hands up
 * for as long as it takes (through an arch nobody stops); for some, a stop past it to be gone over
 * with a wand for `seconds`; to the belt's end for their things; and either past the end, or to it
 * while a bag of theirs is opened for `seconds`.
 */
export function wayOut(lane: Readonly<Lane>, more: 'none' | 'wand' | 'search' = 'none', seconds = 0): Stop[] {
  const stop = (spot: readonly [number, number], time: Pick<Stop, 'stop' | 'each' | 'most'>, doing: number, facing: number): Stop => {
    const [x, y] = laneSpot(lane, spot);
    return { x, y, ...time, doing, facing };
  };
  const none = { stop: 0, each: 0, most: 0 };
  const exactly = { stop: seconds, each: 0, most: seconds };
  const way = [stop(SPOT.before, none, DOING.none, NaN), stop(SPOT.scanner, lane.arch ? none : S.scan, DOING.scan, lane.heading - BESIDE)];
  if (more === 'wand') way.push(stop(SPOT.wand, exactly, DOING.arms, towards(lane, SPOT.wand, SPOT.scanOfficer)));
  way.push(stop(SPOT.collect, more === 'search' ? S.pulled : S.collect, DOING.collect, lane.heading - BESIDE));
  if (more === 'search') way.push(stop(SPOT.search, exactly, DOING.watch, lane.heading - BESIDE));
  else way.push(stop(SPOT.pass, none, DOING.none, NaN));
  return way;
}

/** Where the holder of a lane's post stands, and the way they face there: the belt, the scanner's way out, the stand. */
export function postOf(lane: Readonly<Lane>, job: number): { at: Point; facing: number } {
  if (job === JOB.scan) return { at: laneSpot(lane, SPOT.scanOfficer), facing: towards(lane, SPOT.scanOfficer, [4.3, 0.7]) };
  if (job === JOB.documents) return { at: laneSpot(lane, SPOT.documentsOfficer), facing: lane.heading - BESIDE };
  return { at: laneSpot(lane, SPOT.beltOfficer), facing: lane.heading + BESIDE };
}

/** Where along a lane's belt its trays ride: from where things are put on it to where they are taken off, or to its end for a bag to be opened; and across. */
export const BELT = { from: -0.45, collect: 5.55, search: 6.35, across: LANE.belt } as const;

/**
 * A checkpoint's staff ways with those of its lanes' further posts after them: for `n` lanes, the
 * `n` ways to the belts' ends as given, then one to each lane's post past the scanner, one to
 * each lane's stand, and last the police's. A lane's further officers come as the one at its
 * belt's end does, from the same door, as far as they must along the aisle behind the belts'
 * ends, turn into the lane's corridor round its belt's end, and go up it, through the scanner for
 * the stand. Each walk is clear of the walls, or as much of it from the post back as is (then
 * `makeshift`). The police stand off the end of the aisle its door opens onto, or by a lane a
 * step behind the aisle, wherever a body fits with a clear walk from a staff door; where nowhere
 * does, there is no way for them (the ways end with the stands') and the checkpoint has none
 * standing by.
 *
 * The doors differ from one fit-out of the terminal to the next (each seed's own): one at an end
 * of the aisle for all the lanes, or, with a wall close behind the belts, one behind each lane;
 * and a wall may come down to a belt's end, as at Checkpoint C's last lane. The ways are made
 * from each lane's own, not from the first's.
 */
export function screeningWays(lanes: readonly Readonly<Lane>[], primary: StaffWay, floor: Floor): StaffWay {
  let makeshift = primary.makeshift;
  const through = (a: Point, b: Point): boolean => floor.through(a[0], a[1], b[0], b[1]);
  const along = (lane: Readonly<Lane>, [x, y]: Point): number => (x - lane.x) * Math.cos(lane.heading) + (y - lane.y) * Math.sin(lane.heading);
  const tidy = (way: Point[]): Point[] => way.filter((p, k) => k === 0 || Math.hypot(p[0] - way[k - 1][0], p[1] - way[k - 1][1]) > 0.05);
  // As much of a walk, from its end back, as crosses no wall, in no more points than a script walks.
  const clearOf = (way: Point[]): Point[] => {
    for (let k = way.length - 1; k > 0; k -= 1) {
      if (!through(way[k - 1], way[k])) continue;
      makeshift = true;
      return way.slice(k);
    }
    if (way.length <= MOST_POINTS) return way;
    makeshift = true;
    return way.slice(way.length - MOST_POINTS);
  };
  // Into a lane's corridor: as its belt's officer comes, but no further along that way than the
  // first point of it behind the belts' ends with a clear walk from there to the corridor's
  // corner; then up the corridor by `up`, as far as a script has steps for.
  const into = (i: number, lane: Readonly<Lane>, up: readonly Point[], post: Point): Point[] => {
    const lead = primary.ways[i].slice(0, -1);
    const corner = laneSpot(lane, SPOT.corner);
    const from = lead.findIndex((p) => along(lane, p) >= AISLE.least && !through(p, corner));
    const to = tidy([...(from >= 0 ? lead.slice(0, from + 1) : lead), corner]);
    return clearOf(tidy([...to, ...(to.length + up.length < MOST_POINTS ? up : []), post]));
  };
  const scan = lanes.map((lane, i) => into(i, lane, [], postOf(lane, JOB.scan).at));
  // For the stand, through the scanner by its middle, as passengers come the other way.
  const documents = lanes.map((lane, i) => into(i, lane, [laneSpot(lane, SPOT.before)], postOf(lane, JOB.documents).at));
  const police: Point[] = [];
  const stands = (lead: readonly Point[], at: Point): boolean => {
    const from = lead[lead.length - 1];
    if (police.length || !floor.stand(at[0], at[1]) || !floor.clear(from[0], from[1], at[0], at[1])) return police.length > 0;
    police.push(...lead, at);
    return true;
  };
  // Off the end of the aisle the first lane's door opens onto, towards the door and a step out
  // from the belts; or, with a wall close behind the aisle, a step back beside the end belt.
  const first = primary.ways[0] ?? [];
  if (lanes.length && first.length >= 3) {
    const [door, end] = first;
    const d = Math.hypot(door[0] - end[0], door[1] - end[1]) || 1;
    const [vx, vy] = [(door[0] - end[0]) / d, (door[1] - end[1]) / d];
    const [ux, uy] = [Math.cos(lanes[0].heading), Math.sin(lanes[0].heading)];
    for (const [out, on] of [[1.0, 1.0], [1.0, 0.6], [1.6, 1.0], [0.6, 1.4], [1.0, 1.6], [1.0, -0.6], [1.2, -0.9], [2.2, -0.6], [0.9, 0.1], [2.2, 0]] as const) {
      if (stands([door, end], [end[0] + vx * out + ux * on, end[1] + vy * out + uy * on])) break;
    }
  }
  // Or by a lane, the nearest to the first's door that has the room: a step behind the aisle, by the walk its belt's officer comes by.
  if (lanes.length && first.length && !police.length) {
    const near = lanes.map((lane, i) => ({ lane, i, far: Math.hypot(lane.x - first[0][0], lane.y - first[0][1]) })).sort((a, b) => a.far - b.far || a.i - b.i);
    for (const { lane, i } of near) {
      const lead = primary.ways[i].slice(0, -1);
      if (lead.length && lead.length < MOST_POINTS && STANDS.some((spot) => stands(lead, laneSpot(lane, spot)))) break;
    }
  }
  return { ways: police.length ? [...primary.ways, ...scan, ...documents, police] : [...primary.ways, ...scan, ...documents], makeshift };
}

/** Which of a checkpoint's staff ways a lane's post goes by, of `n` lanes; and the police's. */
export const wayIndex = (n: number, lane: number, job: number): number => (job === JOB.police ? 3 * n : job === JOB.scan ? n + lane : job === JOB.documents ? 2 * n + lane : lane);
