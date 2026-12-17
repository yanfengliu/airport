// Seat map in the aircraft frame, metres. +x looks towards the nose and +y towards
// the left wing. These are example fits for our fleet capacities and drawn hulls.
import { airframe, type AirframeType } from './airframe.ts';
import { frontSillRadius } from './jet-bridge.ts';

/** Depth below the door sill shared with the hold above the cargo hatch. */
export const CABIN_FLOOR_DEPTH = 0.08;
/** Upper deck access, measured back from the lobby centre. */
export const CABIN_STAIRS = { start: 0.95, run: 3.77, steps: 13, rise: 2.20, half: 0.52, landing: 0.92, vestibule: 2.03 };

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
}

export interface CabinDeck {
  floor: number;
  /** Outer limit of the seating blocks, then the inner lining at the armrest. */
  half: number;
  wall: number;
  aisles: number[];
  seats: CabinSeat[];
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

type Run = [rows: number, blocks: string, pitch: number, gap?: number];
type Fit = [bay: number, aisle: number, ...zones: Run[][]];

// A320 AC Characteristics §2-5-0, six abreast. Leave a continuous clear aisle
// even where the rows switch to wider seats. A zone fits between two doors.
// The extra breaks on the main A380 deck leave cross-aisles between sections.
const FIT: Record<string, Fit> = {
  E75L: [0.495, 0.54, [[4, '12', 0.92], [16, '22', 0.81]]],
  BCS3: [0.50, 0.54, [[28, '23', 0.77]]],
  A320: [0.49, 0.54, [[27, '33', 0.78]]],
  A21N: [0.49, 0.54, [[1, '22', 0.90], [32, '33', 0.76]]],
  B738: [0.48, 0.54, [[1, '22', 0.95], [27, '33', 0.79]]],
  B39M: [0.48, 0.54, [[1, '22', 0.95], [29, '33', 0.785]]],
  B752: [0.49, 0.55, [[5, '22', 0.94], [26, '33', 0.805]]],
  B789: [0.475, 0.54, [[5, '121', 1.85]], [[3, '121', 1.85], [14, '333', 0.80, 0.35]], [[11, '333', 0.80]]],
  A359: [0.48, 0.55, [[5, '121', 1.88]], [[1, '121', 1.82], [6, '242', 0.96], [14, '333', 0.79]], [[13, '333', 0.79]]],
  B77W: [0.475, 0.55, [[6, '121', 1.85]], [[7, '242', 0.97], [15, '343', 0.80, 0.35]], [[12, '343', 0.80]]],
  A388: [0.50, 0.56, [[12, '343', 0.82], [12, '343', 0.82, 1.25], [12, '343', 0.82, 1.25]]],
};
const UPSTAIRS: Fit = [0.48, 0.55, [[12, '121', 1.88], [11, '232', 0.97, 1.1]]];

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
    cabin.decks.push({ floor, half, wall, aisles, seats });
    for (const [zone, runs] of zones.entries()) {
      const length = runs.reduce((s, [n, , pitch, gap = 0]) => s + n * pitch + gap, 0);
      const centre = double ? 3 : (cuts[zone] + cuts[zone + 1]) / 2;
      let x = centre + length / 2;
      for (const [rows, blocks, pitch, gap = 0] of runs) {
        x -= gap;
        for (let r = 0; r < rows; r++) {
          row++;
          x -= pitch;
          let letter = 0;
          for (let b = 0; b < blocks.length; b++) {
            const count = Number(blocks[b]), width = widths[b] / count;
            for (let j = 0; j < count; j++) {
              const y = left[b] - (j + 0.5) * width;
              const access = aisles.reduce((p, a) => Math.abs(a - y) < Math.abs(p - y) ? a : p);
              const seat = { index: cabin.seats.length, label: row + 'ABCDEFGHJK'[letter++], row, deck,
                x: x + Math.min(0.52, 0.32 * pitch), y, aisle: access, width, pitch, left: !j, right: j === count - 1 };
              seats.push(seat);
              cabin.seats.push(seat);
            }
          }
        }
      }
    }
  }
  cabins.set(type, cabin);
  return cabin;
}
