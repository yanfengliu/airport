// A mapped baggage belt follows its surveyed outside edge. All offsets below are
// in metres perpendicular to that edge and meet at the same corner in plan.
export interface ClaimTrack {
  outline: number[];
  inner: number[];
  path: number[];
  perimeter: number;
}

export function offsetClaimRing(ring: readonly number[], inset: number): number[] {
  const out: number[] = [], n = ring.length;
  for (let i = 0; i < n; i += 2) {
    const prev = (i + n - 2) % n, next = (i + 2) % n;
    const ax = ring[i] - ring[prev], ay = ring[i + 1] - ring[prev + 1];
    const bx = ring[next] - ring[i], by = ring[next + 1] - ring[i + 1];
    const a = Math.hypot(ax, ay), b = Math.hypot(bx, by);
    const nx = -ay / a - by / b, ny = ax / a + bx / b;
    const miter = inset / (1 + (ax * bx + ay * by) / (a * b));
    out.push(ring[i] + nx * miter, ring[i + 1] + ny * miter);
  }
  return out;
}

export function ringLength(ring: readonly number[]): number {
  let length = 0;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length;
    length += Math.hypot(ring[j] - ring[i], ring[j + 1] - ring[i + 1]);
  }
  return length;
}

/** Plan point and forward heading after travelling this distance around a closed loop. */
export function pointOnClaimRing(ring: readonly number[], perimeter: number, distance: number): [number, number, number] {
  let along = ((distance % perimeter) + perimeter) % perimeter;
  for (let i = 0; i < ring.length; i += 2) {
    const j = (i + 2) % ring.length, dx = ring[j] - ring[i], dy = ring[j + 1] - ring[i + 1];
    const length = Math.hypot(dx, dy);
    if (along < length || j === 0) return [ring[i] + dx * along / length, ring[i + 1] + dy * along / length, Math.atan2(dy, dx)];
    along -= length;
  }
  throw new Error('Empty claim ring');
}

export function claimTrack(source: readonly number[]): ClaimTrack {
  const outline: number[] = [];
  let area = 0;
  for (let i = 0; i < source.length; i += 2) {
    const j = (i + 2) % source.length;
    area += source[i] * source[j + 1] - source[j] * source[i + 1];
  }
  // Always walk with the island on the left.
  for (let i = 0; i < source.length; i += 2) {
    const j = area > 0 ? i : source.length - 2 - i;
    outline.push(source[j], source[j + 1]);
  }
  const path = offsetClaimRing(outline, 0.6);
  return { outline, inner: offsetClaimRing(outline, 1.2), path, perimeter: ringLength(path) };
}

type Terminal2ClaimNumber = 1 | 2 | 3 | 4;

// SFO interactive map, Terminal 2 / Level 1, checked 2026-11-28:
// https://www.flysfo.com/maps . From Courtyard 3 southwards the units by doors
// 5, 4, 2 and 1 are labelled 1, 2, 3 and 4. Paired opposite survey corners
// identify each existing OSM outline independently of array order and winding.
const terminal2Belts: readonly [Terminal2ClaimNumber, number, number, number, number][] = [
  [1, -802.2, -195.2, -779.1, -191.2], // OSM way 1337534405, Door 5
  [2, -797.5, -210.3, -774.7, -205.4], // OSM way 1337534404, Door 4
  [3, -761.0, -250.2, -783.8, -255.2], // OSM way 1337534403, Door 2
  [4, -756.2, -265.3, -779.3, -269.5], // OSM way 1337534402, Door 1
];

export function terminal2ClaimNumber(outline: readonly number[]): Terminal2ClaimNumber | undefined {
  const corner = (x: number, y: number): boolean => {
    for (let i = 0; i < outline.length; i += 2)
      if (Math.hypot(outline[i] - x, outline[i+1] - y) < 0.5) return true;
    return false;
  };
  return terminal2Belts.find(([, ax, ay, bx, by]) => corner(ax, ay) && corner(bx, by))?.[0];
}
