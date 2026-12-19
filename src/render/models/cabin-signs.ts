import { rgb, shade, type RGB } from '../builder.ts';
import { SHELF, type Locker } from './cabin-bin.ts';
import type { CabinParts } from './cabin-seats.ts';

// The light faces and lettering share the existing solid meshes. Draw strokes
// in the plane of a panel, with the writing always upright to the passenger.
export function placard(b: CabinParts, x: number, y: number, h: number, nx: number, ny: number) {
  const quad = (points: number[][], colour: RGB, offset: number) => {
    const i = b.vertexCount;
    for (const [u, v] of points) b.vertex(x + nx * offset - ny * u, y + ny * offset + nx * u, h + v, nx, ny, 0, colour);
    b.quad(i, i + 1, i + 2, i + 3);
  };
  const panel = (w: number, z: number, colour: RGB) => quad([[-w,-z],[w,-z],[w,z],[-w,z]], colour, 0);
  const line = (a: number, c: number, d: number, e: number, width: number, colour: RGB) => {
    const k = 0.5 * width / Math.hypot(a - d, c - e), u = k * (c - e), v = k * (d - a);
    quad([[a-u-v,c-v+u],[d-u+v,e-v-u],[d+u+v,e+v-u],[a+u-v,c+v+u]], colour, 0.001);
  };
  const words = (text: string, mid: number, size: number, colour: RGB, tracking = 0) => {
    const s = size / 7;
    for (let i = 0; i < text.length; i++) {
      const u = mid + (i - text.length/2) * size + (i - (text.length-1)/2) * tracking;
      for (const path of LETTERS[text[i]]) for (let j = 2; j < path.length; j += 2) {
        line(u + path[j-2] * s, (path[j-1]-3) * s, u + path[j] * s, (path[j+1]-3) * s, s, colour);
      }
    }
  };
  return { words, panel, line };
}

const LETTERS: Record<string, number[][]> = {
  ' ': [], E: [[6,6,1,6,1,0,6,0],[1,3,5,3]], X: [[1,6,6,0],[1,0,6,6]],
  I: [[3.5,0,3.5,6],[2,6,5,6],[2,0,5,0]], T: [[1,6,6,6],[3.5,6,3.5,0]],
  C: [[6,6,2,6,1,5,1,1,2,0,6,0]], D: [[1,0,1,6,4,6,6,5,6,1,4,0,1,0]],
  K: [[1,0,1,6],[1,2,5.5,6],[3,4,6,0]], U: [[1,6,1,1,2,0,5,0,6,1,6,6]],
  P: [[1,0,1,6,5,6,6,5,6,4,5,3,1,3]], R: [[1,0,1,6,5,6,6,5,6,4,5,3,1,3],[3,3,6,0]],
  M: [[1,0,1,6,3.5,2,6,6,6,0]], A: [[1,0,3,6,4,6,6,0],[2,2,5,2]],
  N: [[1,0,1,6,6,0,6,6]], W: [[1,6,2,0,3.5,3,5,0,6,6]],
  B: [[1,0,1,6,5,6,6,5,6,4,5,3,1,3],[5,3,6,2,6,1,5,0,1,0]],
  F: [[1,0,1,6,6,6],[1,3,5,3]], G: [[6,5,5,6,2,6,1,5,1,1,2,0,6,0,6,3,4,3]],
  H: [[1,0,1,6],[1,3,6,3],[6,0,6,6]], J: [[2,6,6,6],[5,6,5,1,4,0,2,0,1,1,1,2]],
  L: [[1,6,1,0,6,0]], O: [[2,0,1,1,1,5,2,6,5,6,6,5,6,1,5,0,2,0]],
  S: [[6,5,5,6,2,6,1,5,1,4,2,3,5,3,6,2,6,1,5,0,2,0,1,1]],
  Y: [[1,6,3.5,3,6,6],[3.5,3,3.5,0]],
  0: [[2,0,1,1,1,5,2,6,5,6,6,5,6,1,5,0,2,0]], 1: [[1.5,4,3.5,6,3.5,0],[1,0,6,0]],
  2: [[1,5,2,6,5,6,6,5,6,4,1,0,6,0]], 3: [[1,6,5,6,6,5,6,4,5,3,3,3],[5,3,6,2,6,1,5,0,1,0]],
  4: [[5,0,5,6,4,6,1,2,6,2]], 5: [[6,6,1,6,1,3,5,3,6,2,6,1,5,0,1,0]],
  6: [[6,6,2,6,1,5,1,1,2,0,5,0,6,1,6,2,5,3,1,3]], 7: [[1,6,6,6,3,0]],
  8: [[2,3,1,4,1,5,2,6,5,6,6,5,6,4,5,3,2,3,1,2,1,1,2,0,5,0,6,1,6,2,5,3]],
  9: [[1,0,5,0,6,1,6,5,5,6,2,6,1,5,1,4,2,3,6,3]],
};

const enamel = rgb(0x102337), ink = shade(rgb(0xfff9e9), 1.9), teal = shade(rgb(0x46c6d0), 1.5);

/** As seen walking aft. The aisle seat is on the left of a port bank
 * and the right of a starboard bank. A centre section can split unevenly
 * between aisles, so use the same seats as the luggage reservations. */
export function seatSymbols({ seats, side, centre }: Locker): string[] {
  const letters = seats.map(s => s.label.slice(-1)).reverse();
  if (!centre) letters.splice(side > 0 ? letters.length : 0, 0, 'window');
  return letters;
}

export function rowMarker(b: CabinParts, box: Locker): void {
  const { x, side, aisle, row } = box;
  const y = aisle + side * (SHELF.front - 0.012);
  const { panel, line, words } = placard(b, x, y, SHELF.floor - 0.0125, 0, -side);
  const pitch = 0.026, symbols = seatSymbols(box);
  const split = (0.058 - pitch * symbols.length) / 2;
  panel(0.063 - split, 0.012, enamel);
  words(String(row), split - 0.033, 0.019, ink, 0.002);
  line(split-0.003, -0.008, split-0.003, 0.008, 0.002, teal);
  for (const [i, symbol] of symbols.entries()) {
    const u = split + pitch * (i + 0.5);
    if (symbol === 'window') {
      // Window surround with a partly lowered shade.
      words('0', u, 0.015, teal);
      line(u-0.004, 0.002, u+0.004, 0.002, 0.002, teal);
    } else {
      words(symbol, u, 0.016, ink);
    }
  }
}
