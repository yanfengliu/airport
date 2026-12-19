// Seat map in the aircraft frame, metres. +x looks towards the nose and +y towards
// the left wing. These are example fits for our fleet capacities and drawn hulls.
import { airframe, type AirframeType } from './airframe.ts';
import { frontSillRadius } from './jet-bridge.ts';

/** Depth below the door sill shared with the hold above the cargo hatch. */
export const CABIN_FLOOR_DEPTH = 0.08;
/** Upper deck access, measured back from the lobby centre. */
export const CABIN_STAIRS = { start: 0.95, run: 3.77, steps: 13, rise: 2.20, half: 0.52, landing: 0.92, vestibule: 2.03 };

/** Cabin service class for each seat bay, from front-cabin suites to main-cabin economy. */
export type CabinClass = 'first' | 'business' | 'premium' | 'economy';
export type SeatPosition = 'window' | 'middle' | 'aisle';

export const CABIN_CLASS_LABEL: Record<CabinClass, string> = {
  first: 'First Class',
  business: 'Business Class',
  premium: 'Premium Economy',
  economy: 'Economy',
};

/** Total airline boarding groups (Group 1 First Class through Group 9 Basic Economy). */
export const BOARDING_GROUP_COUNT = 9;

export interface CabinSeat {
  index: number;
  label: string;
  row: number;
  deck: number;
  /** Hip position, and the centre of the clear aisle which serves this seat. */
  x: number;
  y: number;
  aisle: number;
  /** Seat bay including its share of the armrests. */
  width: number;
  pitch: number;
  /** Which end of a block needs an end panel. */
  left: boolean;
  right: boolean;
  /** Service class of this seat. */
  cabinClass: CabinClass;
  /** True for enclosed widebody/transcon lie-flat suites and pods (`pitch > 1.2`). */
  suite: boolean;
  /** Front extra-legroom economy section (Economy Plus / Main Cabin Extra). */
  economyPlus: boolean;
  /** Lateral seat position within its block. */
  position: SeatPosition;
  /** Airline boarding group (1 through 9: Group 1 boards first, Group 9 last). */
  boardingGroup: number;
}

/** Class divider bulkhead/curtain station between two adjacent cabin classes on the same deck. */
export interface CabinDivider {
  x: number;
  foreClass: CabinClass;
  aftClass: CabinClass;
}

/** Longitudinal carpet/floor span belonging to one cabin class on a deck. */
export interface CabinSection {
  fore: number;
  aft: number;
  cabinClass: CabinClass;
}

export interface CabinDeck {
  floor: number;
  /** Outer limit of the seating blocks, then the inner lining at the armrest. */
  half: number;
  wall: number;
  aisles: number[];
  seats: CabinSeat[];
  dividers: CabinDivider[];
  sections: CabinSection[];
}

export interface Cabin {
  /** Limits of the room cut from the skin, including the entrance lobby. */
  fore: number;
  aft: number;
  door: number;
  radius: number;
  /** Centre and outer width of each pair of exit panels between seating zones. */
  exits: { x: number; width: number }[];
  decks: CabinDeck[];
  seats: CabinSeat[];
}

type Run = [rows: number, blocks: string, pitch: number, cabinClass: CabinClass, gap?: number, economyPlus?: boolean];
type Fit = [bay: number, aisle: number, ...zones: Run[][]];

// Authentic multi-class SFO configurations matching fleet capacities and drawn hulls.
// Narrowbodies/regionals carry Domestic First Class + Economy Plus + Economy; B752 carries
// transcon lie-flat Business + Economy; B789 carries Business + Premium Economy + Economy;
// A359, B77W and A388 carry all four classes: First Class Suites, Business Class lie-flat
// pods, Premium Economy, and Economy. Leave a continuous clear aisle across every class change.
const FIT: Record<string, Fit> = {
  E75L: [0.495, 0.54, [[4, '12', 0.94, 'first'], [5, '22', 0.85, 'economy', 0.20, true], [11, '22', 0.78, 'economy']]],
  BCS3: [0.50, 0.54, [[3, '22', 0.92, 'first'], [5, '23', 0.78, 'economy', 0.16, true], [19, '23', 0.76, 'economy']]],
  A320: [0.49, 0.54, [[3, '22', 0.88, 'first'], [4, '33', 0.77, 'economy', 0.12, true], [20, '33', 0.76, 'economy']]],
  A21N: [0.49, 0.54, [[4, '22', 0.91, 'first'], [6, '33', 0.78, 'economy', 0.14, true], [22, '33', 0.76, 'economy']]],
  B738: [0.48, 0.54, [[4, '22', 0.91, 'first'], [5, '33', 0.78, 'economy', 0.14, true], [19, '33', 0.76, 'economy']]],
  B39M: [0.48, 0.54, [[4, '22', 0.91, 'first'], [6, '33', 0.78, 'economy', 0.14, true], [20, '33', 0.76, 'economy']]],
  B752: [0.49, 0.55, [[5, '22', 1.36, 'business'], [6, '33', 0.79, 'economy', 0.20, true], [20, '33', 0.76, 'economy']]],
  B789: [0.475, 0.54, [[5, '121', 1.85, 'business']], [[1, '121', 1.85, 'business'], [5, '232', 0.97, 'premium', 0.35], [11, '333', 0.80, 'economy', 0.28]], [[11, '333', 0.80, 'economy']]],
  A359: [0.48, 0.55, [[2, '121', 2.02, 'first'], [3, '121', 1.82, 'business', 0.28]], [[1, '121', 1.80, 'business'], [6, '242', 0.93, 'premium', 0.18], [14, '333', 0.78, 'economy', 0.16]], [[13, '333', 0.79, 'economy']]],
  B77W: [0.475, 0.55, [[2, '121', 2.02, 'first'], [4, '121', 1.80, 'business', 0.28]], [[7, '242', 0.97, 'premium'], [15, '343', 0.80, 'economy', 0.35]], [[12, '343', 0.80, 'economy']]],
  A388: [0.50, 0.56, [[12, '343', 0.82, 'economy'], [12, '343', 0.82, 'economy', 1.25], [12, '343', 0.82, 'economy', 1.25]]],
};
const UPSTAIRS: Fit = [0.48, 0.55, [[3, '121', 2.00, 'first'], [9, '121', 1.82, 'business', 0.30], [11, '232', 0.97, 'premium', 1.1]]];

/** Deterministic hash in [0, 1) from a seat index so Basic Economy & zone scatter stays repeatable. */
function seatHash(index: number, row: number): number {
  let h = Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(row + 17, 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 15), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/**
 * Assign realistic airline boarding groups (1 through 9) to every seat of a cabin:
 *   Group 1: First Class (or front Business Class when no First cabin exists)
 *   Group 2: Business Class (or priority elite front Economy Plus on 2-class jets)
 *   Group 3: Premium Economy (or Economy Plus / extra-legroom Economy)
 *   Groups 4–8: Main Cabin Economy split into realistic boarding zones (not strict
 *     row-by-row or window-middle-aisle perfection, with realistic scatter across rows)
 *   Group 9: Basic Economy (boards last, scattered across remaining Economy seats)
 */
function assignBoardingGroups(seats: CabinSeat[]): void {
  const hasFirst = seats.some(s => s.cabinClass === 'first');
  const hasBusiness = seats.some(s => s.cabinClass === 'business');
  const businessRows = [...new Set(seats.filter(s => s.cabinClass === 'business').map(s => s.row))].sort((a, b) => a - b);
  const businessMidRow = businessRows[Math.max(0, Math.floor((businessRows.length - 1) / 2))] ?? 0;

  const econPlusRows = [...new Set(seats.filter(s => s.cabinClass === 'economy' && s.economyPlus).map(s => s.row))].sort((a, b) => a - b);
  const eliteCutRow = econPlusRows[Math.min(econPlusRows.length - 1, 1)] ?? 0;

  const mainEconomy = seats.filter(s => s.cabinClass === 'economy' && !s.economyPlus);
  const econRows = [...new Set(mainEconomy.map(s => s.row))].sort((a, b) => a - b);
  const econRowIndex = new Map(econRows.map((r, i) => [r, i]));
  const econSpan = Math.max(1, econRows.length - 1);

  for (const s of seats) {
    if (s.cabinClass === 'first') {
      s.boardingGroup = 1;
    } else if (s.cabinClass === 'business') {
      s.boardingGroup = !hasFirst && s.row <= businessMidRow ? 1 : 2;
    } else if (s.cabinClass === 'premium') {
      s.boardingGroup = 3;
    } else if (s.economyPlus) {
      s.boardingGroup = !hasBusiness && s.row <= eliteCutRow ? 2 : 3;
    } else {
      const h = seatHash(s.index, s.row);
      // ~14% of main cabin seats are Basic Economy tickets -> Group 9 (scattered across rows).
      if (h < 0.14) {
        s.boardingGroup = 9;
        continue;
      }
      // Remaining Main Cabin splits across Groups 4–8 using coarse zone + mild window bias
      // plus realistic noise (elites, credit-card holders, fare classes scattered across rows).
      const rel = (econRowIndex.get(s.row) ?? 0) / econSpan; // 0 = front of main cabin, 1 = aft
      const posBias = s.position === 'window' ? -0.10 : s.position === 'aisle' ? 0.10 : 0.02;
      const jitter = (seatHash(s.index * 7 + 3, s.row * 5) - 0.5) * 0.52;
      // Gently favour aft-to-fore zones in Groups 4..8, mixed with fare-tier scatter.
      const score = (1 - rel) * 0.65 + 0.18 + posBias + jitter;
      const clamped = Math.max(0, Math.min(0.9999, score));
      s.boardingGroup = 4 + Math.floor(clamped * 5); // 4, 5, 6, 7, or 8
    }
  }
}

const cabins = new WeakMap<AirframeType, Cabin>();

export function cabinOf(type: AirframeType): Cabin {
  const existing = cabins.get(type);
  if (existing) return existing;
  const { doors: { front, rear } } = airframe(type);
  const double = type.id === 'A388';
  // The two intermediate pairs of doors on the 64 m wide-body mesh are
  // centred at +12.8 and -6.6. Scale their stations exactly as the exterior.
  const span = type.length / 64;
  const cuts = type.body === 'wide' ? [front.x, 12.8 * span, -6.6 * span, rear.x] : [front.x, rear.x];
  // The cabin replaces the original fuselage while it is visible. Keep
  // the intermediate exits at the same stations on both skins. The shared
  // wide-body shell has two intermediate pairs, even on the longer 777.
  // Panel widths from the 777 AC 2.7.3, 787 AC 2.7.2 and A350 AC 2-7-0.
  const width = type.id === 'B77W' ? 1.24 : type.id === 'B789' ? 1.257 : 1.26;
  const exits = cuts.slice(1, -1).map(x => ({ x, width }));
  const radius = frontSillRadius(type);
  const cabin: Cabin = { fore: front.x + 1.20, aft: double ? -16.6 : rear.x - 0.56,
    door: front.x, radius, exits, decks: [], seats: [] };
  let row = 0;
  for (const [bay, aisle, ...zones] of double ? [FIT[type.id], UPSTAIRS] : [FIT[type.id]]) {
    const deck = cabin.decks.length;
    const widths = Array.from(zones[0][0][1], (_, b) => bay * Math.max(...zones.flat().map(([, blocks]) => Number(blocks[b]))));
    const half = (widths.reduce((a, b) => a + b) + (widths.length - 1) * aisle) / 2;
    const left = widths.map((_, i) => half - widths.slice(0, i).reduce((a, b) => a + b + aisle, 0));
    const aisles = left.slice(1).map(y => y + aisle / 2);
    const floor = front.sill + deck * CABIN_STAIRS.rise;
    const wall = deck ? half + 0.14 : Math.min(radius, half + 0.20);
    const seats: CabinSeat[] = [];
    const dividers: CabinDivider[] = [];
    const sections: CabinSection[] = [];
    cabin.decks.push({ floor, half, wall, aisles, seats, dividers, sections });
    for (const [zone, runs] of zones.entries()) {
      const length = runs.reduce((s, [n, , pitch, , gap = 0]) => s + n * pitch + gap, 0);
      const centre = double ? 3 : (cuts[zone] + cuts[zone + 1]) / 2;
      let x = centre + length / 2;
      let prevClass: CabinClass | null = null;
      let prevRunEnd = x;
      for (const [rows, blocks, pitch, cabinClass, gap = 0, economyPlus = false] of runs) {
        if (prevClass && prevClass !== cabinClass) {
          // Place class divider bulkhead/curtain cleanly between the last row of the higher
          // class and the first row of the next class (behind the forward seatback).
          dividers.push({ x: prevRunEnd - gap * 0.45, foreClass: prevClass, aftClass: cabinClass });
        }
        x -= gap;
        const runFore = x;
        const isSuite = pitch > 1.2;
        for (let r = 0; r < rows; r++) {
          row++;
          x -= pitch;
          let letter = 0;
          for (let b = 0; b < blocks.length; b++) {
            const count = Number(blocks[b]), seatWidth = widths[b] / count;
            for (let j = 0; j < count; j++) {
              const y = left[b] - (j + 0.5) * seatWidth;
              const access = aisles.reduce((p, a) => Math.abs(a - y) < Math.abs(p - y) ? a : p);
              const isOuterLeft = b === 0 && j === 0;
              const isOuterRight = b === blocks.length - 1 && j === count - 1;
              const isAisleEdge = (b > 0 && j === 0) || (b < blocks.length - 1 && j === count - 1);
              const position: SeatPosition = isOuterLeft || isOuterRight ? 'window' : isAisleEdge ? 'aisle' : 'middle';
              const seat: CabinSeat = {
                index: cabin.seats.length,
                label: row + 'ABCDEFGHJK'[letter++],
                row,
                deck,
                x: x + Math.min(0.52, 0.32 * pitch),
                y,
                aisle: access,
                width: seatWidth,
                pitch,
                left: !j,
                right: j === count - 1,
                cabinClass,
                suite: isSuite,
                economyPlus,
                position,
                boardingGroup: 5,
              };
              seats.push(seat);
              cabin.seats.push(seat);
            }
          }
        }
        const runAft = x;
        const prevSec = sections.at(-1);
        if (prevSec && prevSec.cabinClass === cabinClass && Math.abs(prevSec.aft - runFore) < 2.0) {
          prevSec.aft = runAft;
        } else {
          sections.push({ fore: runFore, aft: runAft, cabinClass });
        }
        prevClass = cabinClass;
        prevRunEnd = x;
      }
    }
  }
  assignBoardingGroups(cabin.seats);
  cabins.set(type, cabin);
  return cabin;
}
