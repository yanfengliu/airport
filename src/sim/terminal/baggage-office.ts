// A baggage service office in a claim hall, as the airlines keep one in each: a counter against a
// wall of the hall, its agent behind it and the office's door behind them; in front of it, where
// those come who have a bag to ask after, and a short line; and beside it, along the wall, a pen
// roped off from the hall where the bags the office holds stand in two rows either side of an
// aisle: the bags nobody took off the belts, brought in by a runner from the office, who comes out
// by its door, goes round the end of the counter to the belt, and back the same way, behind the
// counter and into the pen's aisle.
//
// The office is laid out in a frame of its own: from a point on the wall's line at the end where the
// way behind the counter is, `a` metres along the wall towards the pen and `b` into the hall.

/** A baggage service office, laid out (`officeAt`). Points are x, y and, where given, the way someone there faces. */
export interface BaggageService {
  /** The claim hall it serves, by place id, and its floor. */
  place: number;
  floor: number;
  /** Its frame: the point on the wall's line it is laid out from, the unit vector along the wall towards the pen, and the one into the hall. */
  x: number;
  y: number;
  ux: number;
  uy: number;
  nx: number;
  ny: number;
  /** The counter's middle, and the way its front faces, into the hall. */
  counter: [number, number, number];
  /** The agent's place behind the counter, facing the hall; the customer's in front of it, facing the counter; and those after in line, first first. */
  agent: [number, number, number];
  customer: [number, number, number];
  waits: number[];
  /** The office's door at the wall behind the end of the counter, which its staff come out of and go back in by. */
  door: [number, number];
  /** The way a runner walks from the hall into the pen: in front of the end of the counter, behind it to the door, along behind the counter, into the pen's aisle; x, y in twos. */
  into: number[];
  /** Where each bag held stands, x, y and the way it faces, in threes: by pairs across the aisle, the wall's side first, the pair nearest the counter first. */
  pen: number[];
  /** Where a runner stands in the aisle to set down each pair, facing along it, x, y and facing. */
  drops: number[];
  /** The rope round the pen's open sides, from the counter's front corner, as a polyline of x, y pairs. */
  rope: number[];
  /** Where those wait in front of the pen, facing it, for bags of theirs still on the way: x, y and facing, in threes, the far end first. */
  standby: number[];
}

/** The office's measures, metres, in its own frame. */
export const OFFICE = {
  /** The way behind the counter, between the counter's end and the end of the office. */
  gap: 0.9,
  /** From the wall's line to the back of the counter: room for the agent, and to pass behind them. */
  behind: 1.6,
  /** The agent stands this far behind the counter. */
  agentBack: 0.45,
  /** The door, and the way behind the agent, this far from the wall's line. */
  backWay: 0.5,
  /** The pen's length along the wall beyond the counter. */
  pen: 4.0,
  /** The first pair of spots this far beyond the counter, then a pair every `spacing`, `pairs` of them. */
  firstSpot: 0.58,
  spacing: 0.6,
  pairs: 6,
  /** The pen's rows: one this far from the wall's line, the other this far inside the rope; and the middle of the aisle between, from the wall's line. */
  backRow: 0.45,
  frontRow: 0.32,
  aisle: 1.45,
  /** Nothing stands nearer the wall's line than this. */
  offWall: 0.15,
  /** The customer stands this far in front of the counter, and those waiting after, `step` apart, `waits` of them. */
  customer: 0.6,
  step: 0.95,
  waits: 3,
  /** Those waiting for bags on the way stand this far in front of the pen's rope, `standby` of them a metre apart from its far end, the first `standbyEnd` short of it. */
  standbyOut: 0.7,
  standby: 3,
  standbyEnd: 0.6,
  /** A walk this deep kept clear in front of the office, and this much beyond its far end. */
  front: 1.5,
  end: 0.25,
} as const;

/** A rectangle in the office's frame: from `a0` to `a1` along the wall and `b0` to `b1` into the hall. */
export interface OfficeRect {
  a0: number;
  a1: number;
  b0: number;
  b1: number;
}

/** The office's length along the wall, and the room it takes up: the office itself, the line in front of the counter, and the walk kept clear in front of both. */
export function officeRects(counter: readonly [number, number]): { length: number; office: OfficeRect; line: OfficeRect; front: OfficeRect } {
  const [cl, cw] = counter;
  const length = OFFICE.gap + cl + OFFICE.pen + OFFICE.end;
  const face = OFFICE.behind + cw;
  const middle = OFFICE.gap + cl / 2;
  const lineEnd = face + OFFICE.customer + OFFICE.step * OFFICE.waits + 0.5;
  return {
    length,
    office: { a0: 0, a1: length, b0: OFFICE.offWall, b1: face + 0.15 },
    line: { a0: middle - 0.65, a1: middle + 0.65, b0: face + 0.15, b1: lineEnd },
    front: { a0: 0, a1: length, b0: face + 0.15, b1: face + 0.15 + OFFICE.front },
  };
}

/**
 * The office laid out from a point (`x`, `y`) on a wall's line, along the wall by the unit vector
 * (`ux`, `uy`) and into the hall by (`nx`, `ny`), for a counter `counter` long and deep.
 */
export function officeAt(place: number, floor: number, x: number, y: number, ux: number, uy: number, nx: number, ny: number, counter: readonly [number, number]): BaggageService {
  const [cl, cw] = counter;
  const at = (a: number, b: number): [number, number] => [x + ux * a + nx * b, y + uy * a + ny * b];
  const toHall = Math.atan2(ny, nx);
  const toWall = toHall + Math.PI;
  const along = Math.atan2(uy, ux);
  const middle = OFFICE.gap + cl / 2;
  const face = OFFICE.behind + cw;
  const penStart = OFFICE.gap + cl;
  const penEnd = penStart + OFFICE.pen;
  const waits: number[] = [];
  for (let k = 1; k <= OFFICE.waits; k += 1) waits.push(...at(middle, face + OFFICE.customer + OFFICE.step * k), toWall);
  const pen: number[] = [];
  const drops: number[] = [];
  for (let k = 0; k < OFFICE.pairs; k += 1) {
    const a = penStart + OFFICE.firstSpot + OFFICE.spacing * k;
    pen.push(...at(a, OFFICE.backRow), toHall, ...at(a, face - OFFICE.frontRow), toHall);
    drops.push(...at(a, OFFICE.aisle), along);
  }
  const door = at(OFFICE.gap / 2, OFFICE.backWay);
  return {
    place,
    floor,
    x,
    y,
    ux,
    uy,
    nx,
    ny,
    counter: [...at(middle, OFFICE.behind + cw / 2), toHall],
    agent: [...at(middle, OFFICE.behind - OFFICE.agentBack), toHall],
    customer: [...at(middle, face + OFFICE.customer), toWall],
    waits,
    door,
    into: [...at(OFFICE.gap / 2, face + OFFICE.front * 0.6), ...door, ...at(penStart + 0.2, OFFICE.backWay), ...at(penStart + 0.2, OFFICE.aisle)],
    pen,
    drops,
    rope: [...at(penStart, face), ...at(penEnd, face), ...at(penEnd, OFFICE.offWall + 0.15)],
    standby: Array.from({ length: OFFICE.standby }, (_, k) => [...at(penEnd - OFFICE.standbyEnd - k, face + OFFICE.standbyOut), toWall]).flat(),
  };
}

/** A point of the office's frame, `a` along the wall and `b` into the hall. */
export function officePoint(s: Pick<BaggageService, 'x' | 'y' | 'ux' | 'uy' | 'nx' | 'ny'>, a: number, b: number): [number, number] {
  return [s.x + s.ux * a + s.nx * b, s.y + s.uy * a + s.ny * b];
}
