// Front service fittings. Positions below use cabin metres, x forward, y to port.
import { CABIN_STAIRS, type Cabin, type CabinDeck } from '../../shared/cabin.ts';
import { rgb, shade, type RGB } from '../builder.ts';
import { CabinParts } from './cabin-seats.ts';

const DARK = 0x273745, EDGE = 0x788b95, ALLOY = 0xb8c5c9, PORCELAIN = 0xe2e7e4;
const DOOR = 0x536779, BRAKE = 0xb83329, BRASS = 0xe1ca9c;
const warm = shade(rgb(0xfff2d7), 2.75), white = shade(rgb(0xfffdf7), 3.7);

// The light faces and lettering share the existing solid meshes. Draw strokes
// in the plane of a panel, with the writing always upright to the passenger.
function placard(b: CabinParts, x: number, y: number, h: number, nx: number, ny: number) {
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
  const words = (text: string, mid: number, size: number, colour: RGB) => {
    const s = size / 7;
    for (let i = 0; i < text.length; i++) {
      const u = mid + (i - text.length/2) * 7 * s;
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
};

// Red on lit white above each aisle and beside each door. 14 CFR 25.811–812
// for appearance. The arrows during boarding point to the connected bridge.
function exitPanel(b: CabinParts, x: number, y: number, h: number, nx: number, ny: number, to: number): void {
  const { words, line, panel } = placard(b, x, y, h, nx, ny);
  const ink = rgb(0xad120f);
  panel(to ? 0.152 : 0.102, 0.0355, white);
  words('EXIT', -0.025 * to, 0.042, ink);
  if (to) {
    line(0.080*to, 0, 0.13*to, 0, 0.008, ink);
    for (const k of [-1,1]) line(0.129*to, 0, 0.112*to, 0.016*k, 0.008, ink);
  }
}

export function doorMarker(b: CabinParts, c: Cabin, deck: CabinDeck, side: number, open: boolean): void {
  if (deck !== c.decks[0]) return;
  const x = c.door - (open ? 0.671 : 0), h = open ? 1.52 : 1.71;
  const y = side * (deck.wall - (open ? 0.024 : 0.087));
  b.block(x, y, h, 0.226, 0.048, 0.093, DARK, 0.009);
  exitPanel(b, x, y - side * 0.025, h, 0, -side, 0);
}

function plaque(b: CabinParts, x: number, h: number, label: string, facing: number): void {
  const w = label.length * 0.076 + 0.156;
  b.block(x, 0, h, 0.025, w, 0.185, DARK, 0.012);
  const { words, line } = placard(b, x + facing * 0.014, 0, h, facing, 0);
  words(label, 0, 0.076, warm);
  for (const dir of [-1,1]) line(-w/2+0.02, -dir*0.071, w/2-0.02, -dir*0.071, 0.004, rgb(BRASS));
}

// ATLAS half-size meal trolley, Aviopack product 178. Envelope includes
// castors and top corners. Its 407 mm depth fits a 450 mm recess.
const HALF_CART = { width: 0.301, depth: 0.407, height: 1.03 };

function castor(b: CabinParts, x: number, y: number): void {
  const tyre = rgb(0x1a2531), n = b.vertexCount;
  for (let i = 0; i <= 12; i++) {
    const a = i * Math.PI / 6, u = Math.cos(a), v = Math.sin(a), j = b.vertexCount;
    for (const dir of [-1, 1]) b.vertex(x + 0.042*u, y + 0.01*dir, 0.044 + 0.042*v, u, 0, v, tyre);
    if (i) b.quad(j-2,j-1,j+1,j);
    if (i > 1 && i < 12) {
      b.tri(n,j-2,j);
      b.tri(n+1,j+1,j-1);
    }
  }
}

function galleyCart(b: CabinParts, x: number, y: number, colour: number): void {
  const { height, width, depth } = HALF_CART;
  const face = (v: number, h: number, d: number, w: number, z: number, c: number) =>
    b.block(x + 0.022 - d / 2, y + v, h, d, w, z, c);
  b.block(x + (depth + 0.022) / 2, y, (height + 0.106) / 2, depth - 0.022, width, height - 0.106, ALLOY, 0.009);
  face(0, 0.56, 0.004, 0.273, 0.855, DARK);
  face(0, 0.56, 0.006, 0.265, 0.847, colour);
  face(0, 0.902, 0.008, 0.209, 0.072, DARK);
  face(0, 0.919, 0.019, 0.196, 0.022, PORCELAIN);
  face(0.066, 0.778, 0.011, 0.066, 0.094, DARK);
  face(0.066, 0.77, 0.019, 0.045, 0.055, BRAKE);
  face(0, 0.216, 0.01, 0.254, 0.018, EDGE);
  b.block(x + 0.03, y, 0.085, 0.041, 0.193, 0.049, EDGE);
  for (const k of [-1,1]) {
    face(-0.135, 0.554 + k * 0.276, 0.013, 0.023, 0.082, EDGE);
    face(k * 0.047, 0.071, 0.022, 0.061, 0.025, k > 0 ? 0x287861 : BRAKE);
    for (const dir of [-1,1]) {
      castor(b, x + 0.048, k * 0.108 + y + dir * 0.016);
    }
    b.block(x + 0.05, y + k * 0.108, 0.081, 0.044, 0.015, 0.078, EDGE);
    b.block(x + depth - 0.048, y + k * 0.108, 0.081, 0.044, 0.015, 0.078, EDGE);
    castor(b, x + depth - 0.048, y + k * 0.108);
  }
}

function coffeeUnit(b: CabinParts, x: number, y: number): void {
  // Recessed brewer and retained jug in a single galley insert.
  b.block(x + 0.059,y,1.786,0.183,0.224,0.248,ALLOY,0.018);
  b.block(x - 0.04,y,1.735,0.026,0.183,0.086,DARK,0.008);
  for (let j = 0; j < 3; j++) b.block(x - 0.054,y + (j-1)*0.05,1.735,0.012,0.029,0.023,j === 2 ? 0x56ccac : EDGE);
  b.block(x + 0.011,y,1.634,0.124,0.123,0.063,DARK,0.019);
  b.block(x + 0.037,y,1.425,0.172,0.202,0.056,EDGE,0.018);
  b.block(x + 0.031,y,1.53,0.153,0.14,0.152,0xb7ada0,0.056);
  b.block(x + 0.033,y,1.592,0.14,0.125,0.024,DARK,0.008);
  b.block(x - 0.04,y,1.548,0.084,0.026,0.091,DARK,0.012);
  b.block(x - 0.062,y,1.481,0.026,0.224,0.02,ALLOY);
  for (const k of [-1,1]) b.block(x - 0.028, y + k * 0.104, 1.481, 0.081, 0.016, 0.02, ALLOY);
}

/** Open counter between the retaining rail for the carts and upper lockers. */
export function serviceWall(c: Cabin, deck: CabinDeck, ceiling: number): CabinParts {
  const b = new CabinParts(), x = c.fore, back = x - 0.09;
  b.block(x - 0.045, 0, ceiling / 2, 0.09, deck.wall * 2, ceiling, PORCELAIN);
  b.block(back - 0.02, 0, 0.969, 0.041, 0.798, 1.938, DARK, 0.018);
  b.block(back - 0.044, 0, 0.969, 0.019, 0.746, 1.903, DOOR, 0.009);
  b.block(back - 0.055, 0, 0.149, 0.007, 0.704, 0.19, ALLOY);
  b.block(back - 0.062, -0.266, 0.94, 0.026, 0.081, 0.23, DARK, 0.008);
  b.block(back - 0.096, -0.266, 0.94, 0.047, 0.026, 0.185, ALLOY, 0.012);
  placard(b, back - 0.055, 0, 1.555, -1, 0).words('CREW', 0, 0.044, white);

  const bank = deck.wall - 0.439, n = Math.floor((bank - 0.04) / (HALF_CART.width + 0.013));
  // Leave 5 mm between the cart and back panel. The retaining arm
  // projects into the vestibule further than the worktop does.
  const pitch = (bank - 0.04) / n, lip = back - (HALF_CART.depth + 0.019);
  for (const side of [-1, 1]) {
    const y = side * (0.439 + bank / 2);
    b.block(back - 0.003, y, 0.525, 0.012, bank, 1.05, DARK);
    b.block(back - 0.215, y, 0.002, 0.422, bank - 0.04, 0.001, DARK);
    // Stainless splashback, with a warm gradient below the work light.
    const first = b.vertexCount;
    for (const [v,z] of [[1,0],[-1,0],[-1,1],[1,1]]) {
      const tint = z ? rgb(0xfff0d4) : rgb(0x687d8c);
      b.vertex(back - 0.01, y + v * bank/2, 1.11 + 0.26*z, -1,0,0,tint);
    }
    b.quad(first, first+1, first+2, first+3);
    for (const dir of [-1,1]) {
      b.block(back - 0.211, y + dir * (bank / 2 - 0.01), ceiling / 2, 0.422, 0.02, ceiling, ALLOY, 0.008);
    }
    b.block(back - 0.22, y, 1.072, 0.44, bank, 0.054, DARK, 0.01);
    b.block(back - 0.223, y, 1.104, 0.446, bank, 0.014, ALLOY, 0.007);
    b.block(lip - 0.018, y, 1.115, 0.018, bank, 0.041, PORCELAIN, 0.008);
    b.block(back - 0.114, y, 1.69, 0.224, bank - 0.03, 0.62, EDGE);
    b.block(back - 0.207, y, 1.385, 0.408, bank - 0.03, 0.042, EDGE);
    b.block(back - 0.207, y, (ceiling + 1.964) / 2, 0.408, bank - 0.03, ceiling - 1.964, EDGE);
    b.block(back - 0.312, y, 1.361, 0.141, bank - 0.065, 0.009, 0xffedd3);
    light(b, back - 0.312, y, 1.356, 0.116, bank - 0.089, warm);
    for (let i = 0; i < n; i++) {
      const cy = side * (0.459 + pitch * (i + 0.5));
      galleyCart(b, lip + 0.007, cy, i === n - 1 ? 0x6a8287 : DOOR);
      b.block(lip - 0.019, cy, 1.023, 0.024, 0.034, 0.12, BRAKE);
      b.block(lip - 0.036, cy, 1.052, 0.013, 0.015, 0.015, ALLOY);
      const brew = side < 0 && i === 1;
      const oven = i === 0 || (side === 1 && i === 1);
      b.block(lip + 0.155, cy, 1.683, brew ? 0.046 : 0.236, pitch - 0.014, 0.56, oven || brew ? DARK : PORCELAIN);
      if (brew) {
        for (const k of [-1,1]) b.block(lip + 0.154, cy + k*(pitch/2-0.019), 1.682, 0.23, 0.025, 0.56, DARK);
        coffeeUnit(b, lip + 0.05, cy);
      } else if (oven) {
        b.block(lip + 0.028, cy, 1.615, 0.025, pitch - 0.044, 0.369, ALLOY);
        b.block(lip + 0.01, cy, 1.592, 0.022, pitch - 0.106, 0.224, 0x34465a, 0.009);
        for (let j = 0; j < 4; j++) b.block(lip - 0.002, cy, 1.516 + j * 0.051, 0.003, pitch - 0.126, 0.005, 0x41566b);
        b.block(lip - 0.008, cy, 1.754, 0.048, pitch - 0.078, 0.028, PORCELAIN, 0.009);
        for (let j = 0; j < 4; j++) b.block(lip + 0.031, cy - 0.064 + j * 0.044, 1.855, 0.018, 0.023, 0.019, j ? EDGE : 0x72d7af);
        for (let j = 0; j < 3; j++) b.block(lip + 0.031, cy, 1.905 + j * 0.013, 0.016, pitch - 0.089, 0.005, EDGE);
      } else {
        b.block(lip + 0.032, cy, 1.532, 0.024, 0.124, 0.066, DARK);
        b.block(lip + 0.02, cy, 1.537, 0.026, 0.103, 0.041, ALLOY);
      }
    }
  }
  return b;
}

function light(b: CabinParts, x: number, y: number, h: number, w: number, d: number, colour: RGB): void {
  const i = b.vertexCount;
  for (const [u,v] of [[-1,-1],[-1,1],[1,1],[1,-1]]) b.vertex(x + u*w/2, y + v*d/2, h, 0,0,-1,colour);
  b.quad(i,i+1,i+2,i+3);
}

function downlight(b: CabinParts, x: number, y: number, h: number): void {
  const colour = [rgb(DARK), rgb(ALLOY), warm];
  for (const [k, r] of [0.062,0.055,0.042].entries()) {
    const n = b.vertexCount;
    for (let j = 0; j < 16; j++) {
      const a = -j * Math.PI / 8;
      b.vertex(x + r * Math.cos(a), y + r * Math.sin(a), h - k*0.001, 0,0,-1,colour[k]);
      if (j > 1) b.tri(n, n+j-1, n+j);
    }
  }
}

export function cabinLighting(b: CabinParts, c: Cabin, deck: CabinDeck, side: number, ceiling: number): void {
  const lo = c.aft + 0.65, hi = c.door - 0.595, mid = (lo+hi)/2, len = hi-lo;
  const level = c.decks.indexOf(deck);
  for (const aisle of deck.aisles) {
    // The channels clear the overhead luggage doors and the forward stairwell.
    for (const dir of [-1,1]) {
      const y = aisle + dir * 0.198;
      b.block(mid, y, ceiling - 0.007, len, 0.092, 0.015, 0xb4bfc2, 0.007);
      b.block(mid, y, ceiling - 0.014, len, 0.071, 0.008, 0xfff7ed);
      light(b, mid, y, ceiling - 0.019, len, 0.068, warm);
      b.block(mid, y + dir * 0.058, ceiling - 0.006, len, 0.014, 0.014, EDGE);
    }
    const n = Math.ceil(len / 1.39);
    for (let j = 0; j < n; j++) {
      const x = hi - j * len / n;
      b.block(x, aisle, ceiling - 0.009, 0.006, 0.30, 0.019, 0xa7b3b7);
      if (j % 3 === 2) {
        b.block(x - 0.145, aisle, ceiling - 0.008, 0.206, 0.244, 0.014, PORCELAIN);
        for (let k = 0; k < 8; k++) b.block(x - 0.077 - k * 0.019, aisle, ceiling - 0.016, 0.007, 0.178, 0.004, EDGE);
      }
    }
    if (!level) {
      // Keep the header forward of the passage. A hanging locator here
      // would hit a tall passenger before they reach the cross-aisle.
      const header = c.door + (deck.aisles.length > 1 ? 0.615 : 0.975);
      b.block(header, aisle, ceiling - 0.055, 0.044, 0.348, 0.112, DARK, 0.009);
      exitPanel(b, header - 0.024, aisle, ceiling - 0.055, -1, 0, -side);
    }
  }
  // Recessed downlights across the vestibule.
  for (const dir of [-1,1]) {
    const n = Math.ceil(deck.wall / 0.74);
    for (let i = 0; i < n; i++) downlight(b, c.door + 0.19, dir * (i + 0.5) * deck.wall/n, ceiling - 0.002);
  }
  if (c.decks.length === 2) {
    const { start, run, rise } = CABIN_STAIRS;
    if (!level) plaque(b,c.door - start - run - 1.948, rise+1.353, 'UPPER DECK', 1);
    else plaque(b,c.door - start - 0.018, 0.687, 'MAIN DECK', -1);
  }
}
